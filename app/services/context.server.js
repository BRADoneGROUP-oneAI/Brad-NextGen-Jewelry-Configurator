import { authenticate } from "../shopify.server.js";
import { createGql } from "./gql.server.js";
import db from "../db.server.js";
import { getPlan, planPageUrl } from "./plans.server.js";
import { loadShop } from "./shop.server.js";

// Every admin page starts here. The store always comes from Shopify's signed
// session, never from the request's own data.
export async function appContext(request) {
  const { admin, session, redirect } = await authenticate.admin(request);
  const gql = createGql(admin);
  const shop = await loadShop({ shop: session.shop, gql });
  const plan = await getPlan(shop);
  if (!plan) throw redirect(planPageUrl(session.shop), { target: "_top" });
  // Updates stop while a store has no plan. This starts them again.
  const { auto } = shop.settings;
  if (auto && !shop.nextRunAt && !shop.pausedReason && shop.pricingSavedAt) {
    shop.nextRunAt = new Date();
    await db.shop.updateMany({
      where: { shop: shop.shop, nextRunAt: null },
      data: { nextRunAt: shop.nextRunAt },
    });
  }
  return { shop, plan, gql, redirect };
}
