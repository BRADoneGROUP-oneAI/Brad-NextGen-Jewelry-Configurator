import "../env.server.js";
import db from "../db.server.js";
import { PLANS, planForHandle } from "../lib/plans.js";

const CACHE_MINUTES = 5;
const GRACE_DAYS = 3;

// Plans are sold through Shopify App Pricing. Billing starts once all four
// values are set; until then every store gets the largest plan for testing.
const config = () => ({
  token: process.env.SHOPIFY_PARTNER_API_ACCESS_TOKEN,
  orgId: process.env.SHOPIFY_PARTNER_ORG_ID,
  appGid: process.env.SHOPIFY_APP_GID,
  appHandle: process.env.SHOPIFY_APP_HANDLE,
});

export const billingIsLive = () => Object.values(config()).every(Boolean);

export const planPageUrl = (shop) =>
  `https://admin.shopify.com/store/${shop.replace(".myshopify.com", "")}/charges/${config().appHandle}/pricing_plans`;

// The store's plan, or null when it has not chosen one. The admin always checks
// again after a null, so a plan chosen a moment ago works at once. The
// storefront and the worker pass trustSaved to accept a recent null.
export async function getPlan(shop, { trustSaved = false } = {}) {
  if (!billingIsLive()) return PLANS.growth;

  const age = Date.now() - (shop.planCheckedAt?.getTime() ?? 0);
  const saved = planForHandle(shop.plan);
  if ((saved || trustSaved) && age < CACHE_MINUTES * 60000) return saved;

  let plan;
  try {
    plan = await fetchPlan(shop.shopGid);
  } catch (error) {
    // A short outage must not lock out a paying store.
    if (saved && age < GRACE_DAYS * 86400000) return saved;
    throw error;
  }
  await db.shop.updateMany({
    where: { shop: shop.shop },
    data: { plan: plan?.id ?? null, planCheckedAt: new Date() },
  });
  return plan;
}

async function fetchPlan(shopGid) {
  const { token, orgId, appGid } = config();
  const response = await fetch(
    `https://partners.shopify.com/${orgId}/api/2026-07/graphql.json`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Shopify-Access-Token": token,
      },
      body: JSON.stringify({
        query: `query StorePlan($appId: ID!, $shopId: ID!) {
          activeSubscription(appId: $appId, shopId: $shopId) { items { handle } }
        }`,
        variables: { appId: appGid, shopId: shopGid },
      }),
      signal: AbortSignal.timeout(15000),
    },
  );
  const body = await response.json().catch(() => null);
  if (!response.ok || !body || body.errors)
    throw new Error(`Could not check the store's plan (${response.status})`);
  return (
    (body.data.activeSubscription?.items ?? [])
      .map((item) => planForHandle(item.handle))
      .filter(Boolean)
      .sort((a, b) => b.diamonds - a.diamonds)[0] ?? null
  );
}
