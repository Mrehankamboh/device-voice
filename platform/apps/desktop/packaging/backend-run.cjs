// Starts the local Voice service inside an installed copy of the app.
// The desktop app runs this file with its own Electron binary (ELECTRON_RUN_AS_NODE=1),
// so the PC needs no Node.js, PostgreSQL, or project folder.
// It is copied to resources/backend/run.cjs by packaging/stage-backend.cjs.
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const HERE = __dirname;
const DATA = process.env.VOICE_DATA;
const PG_PORT = Number(process.env.VOICE_PG_PORT || 54329);
const API_PORT = 3040;
const DEMO_EMAIL = "demo@voice.local";

function log(line) {
  process.stdout.write(`[${new Date().toISOString()}] ${line}\n`);
}

// A value that is made once on this PC and then kept, such as the sign-in secret.
function keep(name, make) {
  const file = path.join(DATA, name);
  if (fs.existsSync(file)) {
    const value = fs.readFileSync(file, "utf8").trim();
    if (value) return value;
  }
  const value = make();
  fs.writeFileSync(file, value, { mode: 0o600 });
  return value;
}

function pgBin(name) {
  return path.join(HERE, "node_modules", "@embedded-postgres", "windows-x64", "native", "bin", name);
}

// Electron ends this process with TerminateProcess when it cannot stop it politely, which leaves
// postgres.exe running. Stop a server left over from that before starting a new one.
function stopLeftover(dir) {
  if (!fs.existsSync(path.join(dir, "postmaster.pid"))) return;
  log("Stopping a database server left from the last run.");
  spawnSync(pgBin("pg_ctl.exe"), ["stop", "-D", dir, "-m", "fast", "-w", "-t", "20"], { windowsHide: true, stdio: "ignore" });
}

async function migrate(client) {
  await client.query("CREATE TABLE IF NOT EXISTS _voice_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
  const done = new Set((await client.query("SELECT name FROM _voice_migrations")).rows.map((row) => row.name));
  const root = path.join(HERE, "prisma", "migrations");
  const names = fs.readdirSync(root).filter((name) => fs.existsSync(path.join(root, name, "migration.sql"))).sort();
  for (const name of names) {
    if (done.has(name)) continue;
    log(`Applying database change ${name}.`);
    await client.query("BEGIN");
    try {
      await client.query(fs.readFileSync(path.join(root, name, "migration.sql"), "utf8"));
      await client.query("INSERT INTO _voice_migrations (name) VALUES ($1)", [name]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  }
}

// The desktop window signs in to this account by itself. It lives only in this PC's database,
// which listens on 127.0.0.1 alone.
async function ensureAccount() {
  const { PrismaClient } = require("@prisma/client");
  const { hashPassword } = require(path.join(HERE, "dist", "auth", "password.js"));
  const prisma = new PrismaClient();
  try {
    const name = (os.userInfo().username || "").trim().slice(0, 60) || "there";
    await prisma.user.upsert({
      where: { email: DEMO_EMAIL },
      update: {},
      create: { email: DEMO_EMAIL, name, passwordHash: hashPassword("demo"), settings: { create: {} } },
    });
  } finally {
    await prisma.$disconnect();
  }
}

async function main() {
  if (!DATA) throw new Error("VOICE_DATA is not set.");
  fs.mkdirSync(DATA, { recursive: true });
  const secret = keep("session-secret", () => crypto.randomBytes(32).toString("hex"));
  const dbPassword = keep("db-password", () => crypto.randomBytes(18).toString("hex"));
  const dbDir = path.join(DATA, "pgdata");

  const { default: EmbeddedPostgres } = await import("embedded-postgres");
  const { Client } = require("pg");
  const pg = new EmbeddedPostgres({
    databaseDir: dbDir,
    port: PG_PORT,
    user: "voice",
    password: dbPassword,
    persistent: true,
    onLog: () => {},
    onError: (message) => log(`database: ${String(message).trim()}`),
    postgresFlags: ["-c", "listen_addresses=127.0.0.1"],
  });

  stopLeftover(dbDir);
  if (!fs.existsSync(path.join(dbDir, "PG_VERSION"))) {
    log("Creating the local database.");
    await pg.initialise();
  }
  await pg.start();
  log(`Database is running on 127.0.0.1:${PG_PORT}.`);

  let stopping = false;
  const stop = async (code) => {
    if (stopping) return;
    stopping = true;
    log("Stopping the database.");
    // pg_ctl shuts down cleanly. embedded-postgres alone uses taskkill /f on Windows.
    spawnSync(pgBin("pg_ctl.exe"), ["stop", "-D", dbDir, "-m", "fast", "-w", "-t", "15"], { windowsHide: true, stdio: "ignore" });
    await pg.stop().catch(() => {});
    process.exit(code);
  };
  process.on("message", (message) => {
    if (message && message.cmd === "stop") void stop(0);
  });
  process.on("disconnect", () => void stop(0));
  process.on("SIGTERM", () => void stop(0));
  process.on("SIGINT", () => void stop(0));

  const admin = new Client({ user: "voice", password: dbPassword, host: "127.0.0.1", port: PG_PORT, database: "postgres" });
  await admin.connect();
  const exists = await admin.query("SELECT 1 FROM pg_database WHERE datname = 'voice'");
  if (exists.rowCount === 0) await admin.query("CREATE DATABASE voice WITH ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C' TEMPLATE template0");
  await admin.end();

  const db = new Client({ user: "voice", password: dbPassword, host: "127.0.0.1", port: PG_PORT, database: "voice" });
  await db.connect();
  await migrate(db);
  await db.end();

  process.env.DATABASE_URL = `postgresql://voice:${dbPassword}@127.0.0.1:${PG_PORT}/voice?schema=public`;
  process.env.SESSION_SECRET = secret;
  process.env.PORT = String(API_PORT);
  await ensureAccount();

  // Settings the user adds later, such as GEMINI_API_KEY, go in .env in this folder.
  process.chdir(DATA);
  log(`Starting the Voice service on 127.0.0.1:${API_PORT}.`);
  // main.js starts itself only when it is the entry file, so start it the same way here.
  const { createApp, listenPort } = require(path.join(HERE, "dist", "main.js"));
  const app = await createApp();
  await app.listen(listenPort(), "127.0.0.1");
  log("The Voice service is ready.");
}

main().catch((error) => {
  log(`The Voice service could not start: ${error && error.stack ? error.stack : error}`);
  if (DATA) stopLeftover(path.join(DATA, "pgdata"));
  process.exit(1);
});
