import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { PrismaPGlite } from "pglite-prisma-adapter";

// An in-memory Postgres built from the real migrations. Nothing connects to
// these addresses; Prisma only checks that they are set.
process.env.DATABASE_URL = "postgresql://test@localhost:5432/test";
process.env.DIRECT_URL = process.env.DATABASE_URL;
// Blank values win over .env, so tests never reach a real service
for (const name of [
  "SHOPIFY_PARTNER_API_ACCESS_TOKEN",
  "SHOPIFY_PARTNER_ORG_ID",
  "SHOPIFY_APP_GID",
  "SHOPIFY_APP_HANDLE",
  "METALFLOW_API_KEY",
])
  process.env[name] = "";

const pg = new PGlite();
for (const name of fs.readdirSync("prisma/migrations").sort()) {
  const file = path.join("prisma/migrations", name, "migration.sql");
  if (fs.existsSync(file)) await pg.exec(fs.readFileSync(file, "utf8"));
}
global.prismaTestAdapter = new PrismaPGlite(pg);

export async function close() {
  const { default: db } = await import("../app/db.server.js");
  await db.$disconnect();
  await pg.close();
}
