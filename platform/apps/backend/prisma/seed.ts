import { PrismaClient } from "@prisma/client";
import { hashPassword } from "../src/auth/password";

// The desktop app signs in to this local demo account automatically, so its email and password stay as they are.
// The password is public, so the account must never exist on a server that other people can reach.
export const DEMO_EMAIL = "demo@voice.local";

export function seedRefusal(env: NodeJS.ProcessEnv = process.env): string | null {
  if ((env.NODE_ENV || "").trim().toLowerCase() === "production") {
    return "Refusing to seed: NODE_ENV is production. The demo account (demo@voice.local / demo) has a public password and is only for a local development database.";
  }
  return null;
}

async function main() {
  const refusal = seedRefusal();
  if (refusal) {
    console.error(refusal);
    process.exitCode = 1;
    return;
  }
  console.warn(`Warning: seeding the local demo account ${DEMO_EMAIL} with the public password "demo". Use this database on this computer only.`);
  const prisma = new PrismaClient();
  try {
    await prisma.user.upsert({
      where: { email: DEMO_EMAIL },
      update: {},
      create: {
        email: DEMO_EMAIL,
        name: "Rehan",
        passwordHash: hashPassword("demo"),
        settings: { create: {} },
        memories: { create: [{ note: "Prefers short spoken answers." }] },
        reminders: { create: [{ title: "Call the client", dueAt: new Date("2026-12-15T09:00:00.000Z") }] },
      },
    });
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  void main();
}
