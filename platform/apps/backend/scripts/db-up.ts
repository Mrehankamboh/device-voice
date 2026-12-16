import { existsSync } from "node:fs";
import { join } from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import { Client } from "pg";

const databaseDir = join(__dirname, "../.pgdata");
const pg = new EmbeddedPostgres({
  databaseDir,
  port: 5432,
  user: "voice",
  password: "voice",
  persistent: true,
  postgresFlags: ["-c", "listen_addresses=127.0.0.1"],
});

async function main() {
  if (!existsSync(join(databaseDir, "PG_VERSION"))) await pg.initialise();
  await pg.start();
  const admin = new Client({ user: "voice", password: "voice", host: "127.0.0.1", port: 5432, database: "postgres" });
  await admin.connect();
  const existing = await admin.query("SELECT 1 FROM pg_database WHERE datname = 'voice'");
  if (existing.rowCount === 0) {
    await admin.query("CREATE DATABASE voice WITH ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C' TEMPLATE template0");
  }
  await admin.end();
  console.log("Local PostgreSQL is ready at 127.0.0.1:5432. Leave this window open.");
  await new Promise(() => undefined);
}

void main();
