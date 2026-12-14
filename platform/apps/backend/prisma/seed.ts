import { PrismaClient } from "@prisma/client";
import { hashPassword } from "../src/auth/password";

const prisma = new PrismaClient();

async function main() {
  await prisma.user.upsert({
    where: { email: "demo@voice.local" },
    update: {},
    create: {
      email: "demo@voice.local",
      name: "Rehan",
      passwordHash: hashPassword("demo"),
      settings: { create: {} },
      memories: { create: [{ note: "Prefers short spoken answers." }] },
      reminders: { create: [{ title: "Call the client", dueAt: new Date("2026-12-15T09:00:00.000Z") }] },
    },
  });
}

main().finally(async () => {
  await prisma.$disconnect();
});
