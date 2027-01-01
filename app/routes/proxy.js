import db from "../db.server";
import { authenticate } from "../shopify.server";
import { createGql } from "../services/gql.server";
import { getPlan } from "../services/plans.server";
import { findShop } from "../services/shop.server";
import {
  listRings,
  listStones,
  prepareRing,
  readChoices,
  ShopperError,
} from "../services/storefront.server";

const reply = (body, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

// Requests from the storefront come through Shopify, which signs them.
// authenticate refuses anything else, so `shop` can be trusted.
async function openStore(request) {
  const { admin } = await authenticate.public.appProxy(request);
  const query = new URL(request.url).searchParams;
  const shop = await findShop(query.get("shop"));
  const isOpen =
    admin &&
    shop &&
    !shop.uninstalledAt &&
    (await getPlan(shop, { trustSaved: true }));
  return isOpen ? { shop, query, admin } : null;
}

export const loader = async ({ request, params }) => {
  const store = await openStore(request);
  if (!store) return reply({ error: "closed" }, 404);
  const { shop, query } = store;
  if (!shop.blockSeenAt)
    await db.shop.updateMany({
      where: { shop: shop.shop },
      data: { blockSeenAt: new Date() },
    });
  switch (params["*"]) {
    case "settings":
      return reply(await listRings(shop.shop, query));
    case "stones":
      return reply(await listStones(shop.shop, query));
    case "choices":
      return reply(await readChoices(shop.shop, query, shop.settings));
    default:
      return reply({ error: "not_found" }, 404);
  }
};

export const action = async ({ request, params }) => {
  const store = await openStore(request);
  if (!store) return reply({ error: "closed" }, 404);
  if (params["*"] !== "prepare" || request.method !== "POST")
    return reply({ error: "not_found" }, 404);
  const body = await request.json().catch(() => null);
  try {
    return reply(
      await prepareRing({
        shop: store.shop.shop,
        gql: createGql(store.admin),
        body,
      }),
    );
  } catch (error) {
    if (error instanceof ShopperError)
      return reply({ error: error.code }, error.status);
    console.error(`Preparing a ring for ${store.shop.shop}:`, error);
    return reply({ error: "failed" }, 500);
  }
};
