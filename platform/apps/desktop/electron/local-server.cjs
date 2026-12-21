const { spawn } = require("child_process");
const fs = require("fs");
const net = require("net");
const path = require("path");

const API = "http://127.0.0.1:3040/health";
let dbChild = null;
let apiChild = null;
let pending = null;

function platformRoot() {
  const starts = [process.execPath, __dirname, process.cwd()];
  for (const start of starts) {
    let dir = start;
    for (let i = 0; i < 10; i += 1) {
      if (fs.existsSync(path.join(dir, "apps", "backend", "package.json"))) return dir;
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  return "";
}

function nodeBin() {
  const roots = [process.env.ProgramFiles, process.env["ProgramFiles(x86)"]].filter(Boolean);
  for (const root of roots) {
    const file = path.join(root, "nodejs", "node.exe");
    if (fs.existsSync(file)) return file;
  }
  return "node";
}

function cleanEnv() {
  const env = { ...process.env };
  delete env.DATABASE_URL;
  delete env.GEMINI_API_KEY;
  return env;
}

function portOpen(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    const done = (open) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(700);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

async function healthy() {
  try {
    const response = await fetch(API);
    if (!response.ok) return false;
    const body = await response.json();
    return body.ok === true && body.database === "up";
  } catch {
    return false;
  }
}

function alive(child) {
  return Boolean(child && child.exitCode === null && !child.killed);
}

function startNpm(root, args) {
  const node = nodeBin();
  const npm = path.join(path.dirname(node), "node_modules", "npm", "bin", "npm-cli.js");
  const command = fs.existsSync(npm) ? node : "npm.cmd";
  const commandArgs = fs.existsSync(npm) ? [npm, ...args] : args;
  const child = spawn(command, commandArgs, {
    cwd: root,
    env: cleanEnv(),
    windowsHide: true,
    stdio: "ignore",
    shell: !fs.existsSync(npm),
  });
  child.on("error", () => {});
  return child;
}

async function waitFor(check, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return false;
}

async function boot() {
  if (await healthy()) return true;
  const root = platformRoot();
  if (!root) return false;
  if (!(await portOpen(5432)) && !alive(dbChild)) {
    dbChild = startNpm(root, ["run", "db:up", "-w", "@voice/backend"]);
    dbChild.on("exit", () => {
      dbChild = null;
    });
  }
  await waitFor(() => portOpen(5432), 40000);
  if (await healthy()) return true;
  if (!(await portOpen(3040)) && !alive(apiChild)) {
    apiChild = startNpm(root, ["start", "-w", "@voice/backend"]);
    apiChild.on("exit", () => {
      apiChild = null;
    });
  }
  return waitFor(healthy, 90000);
}

function ensureLocalBackend() {
  if (!pending) {
    pending = boot().finally(() => {
      pending = null;
    });
  }
  return pending;
}

module.exports = { ensureLocalBackend, platformRoot };
