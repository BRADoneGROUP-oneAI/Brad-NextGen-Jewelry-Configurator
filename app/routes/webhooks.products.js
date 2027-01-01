import db from "../db.server";
import { authenticate } from "../shopify.server";
import { readStockFromWebhook } from "../services/diamonds.server";
import { createGql } from "../services/gql.server";
import { productGid, syncRing } from "../services/rings.server";

export const action = async ({ request }) => {
  const { shop, topic, payload, admin } = await authenticate.webhook(request);
  const productId = productGid(payload.id);

  if (topic === "PRODUCTS_DELETE") {
    await db.ring.deleteMany({ where: { shop, productId } });
    await db.diamond.updateMany({
      where: { shop, productId },
      data: { productId: null, variantId: null },
    });
    return new Response();
  }

  const isDiamond = await readStockFromWebhook({
    shop,
    productId,
    variant: payload.variants?.[0],
  });
  if (isDiamond) return new Response();

  // Most products are not rings, so look before asking Shopify anything.
  // `admin` is missing when the store has just uninstalled the app.
  const ring = await db.ring.findUnique({
    where: { shop_productId: { shop, productId } },
    select: { productId: true },
  });
  if (ring && admin) await syncRing({ shop, gql: createGql(admin), productId });
  return new Response();
};
