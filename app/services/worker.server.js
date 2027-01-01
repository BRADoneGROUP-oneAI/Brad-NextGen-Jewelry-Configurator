import db from "../db.server.js";
import { createGql } from "./gql.server.js";
import { getPlan } from "./plans.server.js";
import { runPriceUpdate } from "./priceUpdate.server.js";
import { findShop } from "./shop.server.js";

const EVERY_SECONDS = 30;
const AT_ONCE = 3;

// Runs due price updates for as long as the server is up. The lock in
// runPriceUpdate keeps two servers from updating the same store.
export function startWorker() {
  if (global.ringBuilderWorker || process.env.NODE_ENV === "test") return;
  let busy = false;
  global.ringBuilderWorker = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await runDue();
    } catch (error) {
      console.error("Price update worker:", error);
    } finally {
      busy = false;
    }
  }, EVERY_SECONDS * 1000);
  global.ringBuilderWorker.unref();
}

async function runDue() {
  const now = new Date();
  const due = await db.shop.findMany({
    where: {
      uninstalledAt: null,
      nextRunAt: { lte: now },
      OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }],
    },
    orderBy: { nextRunAt: "asc" },
    take: AT_ONCE,
    select: { shop: true },
  });
  await Promise.all(due.map(({ shop }) => runForShop(shop)));
}

async function runForShop(shop) {
  const { unauthenticated } = await import("../shopify.server.js");
  try {
    if (!(await getPlan(await findShop(shop), { trustSaved: true }))) {
      // No plan: wait until the merchant opens the app and chooses one
      await db.shop.updateMany({ where: { shop }, data: { nextRunAt: null } });
      return;
    }
    const { admin } = await unauthenticated.admin(shop);
    await runPriceUpdate({ shop, gql: createGql(admin) });
  } catch (error) {
    console.error(`Price update for ${shop}:`, error);
    // No session: try again later rather than every 30 seconds
    await db.shop.updateMany({
      where: { shop },
      data: { nextRunAt: new Date(Date.now() + 3600000) },
    });
  }
}
