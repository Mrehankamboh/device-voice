// Copies the Voice service into apps/desktop/build/backend so electron-builder can put it in
// the installer as resources/backend. Run it from anywhere: node packaging/stage-backend.cjs
// It compiles the backend, then copies dist, the database migrations, the runner, and only the
// packages the service loads at run time, taken from platform/node_modules.
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const DESKTOP = path.resolve(__dirname, "..");
const PLATFORM = path.resolve(DESKTOP, "..", "..");
const BACKEND = path.join(PLATFORM, "apps", "backend");
const OUT = path.join(DESKTOP, "build", "backend");

const SKIP_FILE = /\.(map|d\.ts|d\.mts|d\.cts|md|markdown|ts\.map)$|^(CHANGELOG|HISTORY|README|AUTHORS)(\.(md|txt|markdown))?$/i;

function run(command, cwd) {
  console.log(`> ${command}`);
  execSync(command, { cwd, stdio: "inherit" });
}

function copyDir(from, to, { skipNodeModules = true, filter = () => true } = {}) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (skipNodeModules && entry.name === "node_modules") continue;
    const src = path.join(from, entry.name);
    const dest = path.join(to, entry.name);
    if (entry.isDirectory()) copyDir(src, dest, { skipNodeModules, filter });
    else if (entry.isFile() && !SKIP_FILE.test(entry.name) && filter(src)) fs.copyFileSync(src, dest);
  }
}

// Node's own lookup: node_modules next to the requiring package, then each parent folder.
function locate(name, fromDir) {
  let dir = fromDir;
  while (true) {
    const candidate = path.join(dir, "node_modules", name);
    if (fs.existsSync(path.join(candidate, "package.json"))) return fs.realpathSync(candidate);
    const parent = path.dirname(dir);
    if (parent === dir || !parent.startsWith(PLATFORM)) return null;
    dir = parent;
  }
}

function collect(roots) {
  const seen = new Map();
  const queue = roots.map((name) => ({ name, from: BACKEND, required: true }));
  while (queue.length) {
    const { name, from, required } = queue.shift();
    const dir = locate(name, from);
    if (!dir) {
      if (required) throw new Error(`Cannot find ${name} (needed from ${path.relative(PLATFORM, from) || "."})`);
      continue;
    }
    if (seen.has(dir)) continue;
    if (dir.startsWith(path.join(PLATFORM, "apps")) || dir.startsWith(path.join(PLATFORM, "packages"))) continue;
    seen.set(dir, name);
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    for (const dep of Object.keys(pkg.dependencies || {})) queue.push({ name: dep, from: dir, required: true });
    for (const dep of Object.keys(pkg.optionalDependencies || {})) queue.push({ name: dep, from: dir, required: false });
    const optionalPeers = pkg.peerDependenciesMeta || {};
    for (const dep of Object.keys(pkg.peerDependencies || {})) {
      if (!(optionalPeers[dep] && optionalPeers[dep].optional)) queue.push({ name: dep, from: dir, required: false });
    }
  }
  return [...seen.keys()];
}

function main() {
  run("npx tsc -p apps/backend/tsconfig.json", PLATFORM);
  try {
    run("npx prisma generate --schema apps/backend/prisma/schema.prisma", PLATFORM);
  } catch {
    // A running backend locks the engine file. The client generated last time is used.
    console.warn("prisma generate failed; using the existing generated client.");
  }

  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });

  copyDir(path.join(BACKEND, "dist"), path.join(OUT, "dist"));
  copyDir(path.join(BACKEND, "prisma", "migrations"), path.join(OUT, "prisma", "migrations"));
  fs.copyFileSync(path.join(BACKEND, "prisma", "schema.prisma"), path.join(OUT, "prisma", "schema.prisma"));
  fs.copyFileSync(path.join(__dirname, "backend-run.cjs"), path.join(OUT, "run.cjs"));
  fs.writeFileSync(path.join(OUT, "package.json"), JSON.stringify({ name: "voice-service", private: true }, null, 2));

  const backendPkg = JSON.parse(fs.readFileSync(path.join(BACKEND, "package.json"), "utf8"));
  const roots = Object.keys(backendPkg.dependencies).filter((name) => !name.startsWith("@voice/"));
  roots.push("embedded-postgres", "pg");
  const dirs = collect(roots);
  for (const dir of dirs) {
    const rel = path.relative(PLATFORM, dir);
    if (rel.startsWith("..")) throw new Error(`${dir} is outside platform/`);
    copyDir(dir, path.join(OUT, rel));
  }

  // @prisma/client loads the generated client from node_modules/.prisma. Only the Windows engine is needed.
  copyDir(path.join(PLATFORM, "node_modules", ".prisma", "client"), path.join(OUT, "node_modules", ".prisma", "client"), {
    filter: (file) => !/\.tmp\d*$|wasm|edge/i.test(path.basename(file)),
  });

  // The library engine is the only runtime the Windows service loads. The WASM, edge, and
  // React Native runtimes and the code generator are dead weight in the installer.
  const runtime = path.join(OUT, "node_modules", "@prisma", "client", "runtime");
  for (const file of fs.readdirSync(runtime)) {
    if (/wasm|edge|react-native|\.mjs$/i.test(file)) fs.rmSync(path.join(runtime, file), { force: true });
  }
  fs.rmSync(path.join(OUT, "node_modules", "@prisma", "client", "generator-build"), { recursive: true, force: true });

  const size = (dir) =>
    fs.readdirSync(dir, { withFileTypes: true }).reduce((sum, entry) => {
      const full = path.join(dir, entry.name);
      return sum + (entry.isDirectory() ? size(full) : fs.statSync(full).size);
    }, 0);
  console.log(`Staged ${dirs.length} packages in ${path.relative(PLATFORM, OUT)} (${(size(OUT) / 1048576).toFixed(1)} MB).`);
}

main();
