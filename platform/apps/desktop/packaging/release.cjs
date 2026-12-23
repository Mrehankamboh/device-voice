// Builds every file a Voice release needs and puts them in release/v<version>/ at the repo root:
//
//   Voice-<version>-windows-x64-setup.exe   Windows installer, versioned name
//   Voice-windows-x64-setup.exe             the same installer under a fixed name
//   Voice-<version>-android.apk             phone app (Voice.apk from the repo root)
//   Voice-android.apk                       the same APK under a fixed name
//   SHA256SUMS.txt                          checksums for all of them
//
// The site's download buttons link to the fixed names, so every release must carry them.
// Usage, from platform/apps/desktop:  npm run release            (build, then collect)
//                                     npm run release -- --skip-build   (collect only)
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const DESKTOP = path.resolve(__dirname, "..");
const REPO = path.resolve(DESKTOP, "..", "..", "..");
const { version } = JSON.parse(fs.readFileSync(path.join(DESKTOP, "package.json"), "utf8"));
const OUT = path.join(REPO, "release", `v${version}`);

if (!process.argv.includes("--skip-build")) {
  execSync("npm run pack", { cwd: DESKTOP, stdio: "inherit" });
}

const installer = path.join(DESKTOP, "release", version, `Voice-${version}-windows-x64-setup.exe`);
const apk = path.join(REPO, "Voice.apk");
for (const file of [installer, apk]) {
  if (!fs.existsSync(file)) throw new Error(`Missing ${path.relative(REPO, file)}. Build it first.`);
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const files = [
  [installer, `Voice-${version}-windows-x64-setup.exe`],
  [installer, "Voice-windows-x64-setup.exe"],
  [apk, `Voice-${version}-android.apk`],
  [apk, "Voice-android.apk"],
];
const sums = [];
for (const [from, name] of files) {
  fs.copyFileSync(from, path.join(OUT, name));
  const hash = crypto.createHash("sha256").update(fs.readFileSync(from)).digest("hex");
  sums.push(`${hash}  ${name}`);
}
fs.writeFileSync(path.join(OUT, "SHA256SUMS.txt"), sums.join("\n") + "\n");

console.log(`\nRelease files are in ${path.relative(REPO, OUT)}:`);
for (const name of fs.readdirSync(OUT)) {
  const size = fs.statSync(path.join(OUT, name)).size;
  console.log(`  ${name.padEnd(40)} ${(size / 1048576).toFixed(1)} MB`);
}
console.log(`\nPublish them with the notes in docs/releases/v${version}.md (see docs/RELEASING.md).`);
