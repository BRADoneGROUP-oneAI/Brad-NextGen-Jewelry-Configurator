import { authenticate } from "../shopify.server";
import { markUninstalled } from "../services/shop.server";

export const action = async ({ request }) => {
  const { shop, topic } = await authenticate.webhook(request);

  console.log(`Received ${topic} webhook for ${shop}`);

  await markUninstalled(shop);

  return new Response();
};
