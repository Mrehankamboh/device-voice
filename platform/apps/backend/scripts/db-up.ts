import { join } from "node:path";
import EmbeddedPostgres from "embedded-postgres";

const pg = new EmbeddedPostgres({
  databaseDir: join(__dirname, "../.pgdata"),
  port: 5432,
  user: "voice",
  password: "voice",
  persistent: true,
  postgresFlags: ["-c", "listen_addresses=127.0.0.1"],
});

async function main() {
  await pg.initialise();
  await pg.start();
  try {
    await pg.createDatabase("voice");
  } catch (error) {
    if (!String(error).includes("already exists")) throw error;
  }
  console.log("Local PostgreSQL is ready at 127.0.0.1:5432. Leave this window open.");
  await new Promise(() => undefined);
}

void main();
