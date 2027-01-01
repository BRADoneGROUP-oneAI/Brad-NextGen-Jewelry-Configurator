import { Prisma } from "@prisma/client";
import db from "../db.server.js";
import { capital, ORIGIN_LABELS, stoneName } from "../lib/gems.js";
import { diamondFactor, priceDiamond } from "../lib/pricing.js";

const PLACES = `#graphql
  query StonePlaces {
    publications(first: 50, catalogType: APP) {
      nodes {
        id
        catalog { ... on AppCatalog { apps(first: 1) { nodes { handle } } } }
      }
    }
    locations(first: 1, query: "active:true") { nodes { id } }
  }`;

const SAVE_PRODUCT = `#graphql
  mutation SaveStoneProduct($input: ProductSetInput!, $identifier: ProductSetIdentifiers) {
    productSet(synchronous: true, input: $input, identifier: $identifier) {
      product {
        id
        variants(first: 1) { nodes { id } }
      }
      userErrors { field message code }
    }
  }`;

const PUBLISH = `#graphql
  mutation PublishStone($id: ID!, $input: [PublicationInput!]!) {
    publishablePublish(id: $id, input: $input) {
      userErrors { field message }
    }
  }`;

const STATE = `#graphql
  query StoneState($id: ID!) {
    product(id: $id) {
      id
      status
      variants(first: 1) {
        nodes {
          id
          price
          inventoryQuantity
          inventoryItem { id tracked }
        }
      }
    }
    locations(first: 1, query: "active:true") { nodes { id } }
  }`;

const SET_PRICE = `#graphql
  mutation UpdateStone($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
    productVariantsBulkUpdate(productId: $productId, variants: $variants) {
      userErrors { field message code }
    }
  }`;

const SET_STATUS = `#graphql
  mutation SetStoneStatus($product: ProductUpdateInput!) {
    productUpdate(product: $product) {
      userErrors { field message }
    }
  }`;

const SET_STOCK = `#graphql
  mutation SetStoneStock($input: InventorySetQuantitiesInput!, $key: String!) {
    inventorySetQuantities(input: $input) @idempotent(key: $key) {
      userErrors { field message code }
    }
  }`;

const check = (payload, action) => {
  const problem = payload.userErrors[0];
  if (problem)
    throw new Error(`Shopify could not ${action}: ${problem.message}`);
  return payload;
};

export const inStock = { OR: [{ quantity: null }, { quantity: { gt: 0 } }] };

export const findDiamond = (shop, id) =>
  Number.isInteger(id) && id > 0 && id < 2 ** 31
    ? db.diamond.findFirst({ where: { shop, id } })
    : null;

// Saves one diamond from the form. Editing by hand puts a sold one back on
// sale when the merchant gives it a quantity.
export async function saveDiamond({ shop, settings, id, diamond, visible }) {
  const old = id ? await findDiamond(shop, id) : null;
  const data = {
    ...diamond,
    visible,
    price: priceDiamond(diamond.cost, settings),
    soldAt: diamond.quantity === 0 ? (old?.soldAt ?? null) : null,
  };
  if (!old) return db.diamond.create({ data: { shop, ...data } });
  return db.diamond.update({
    where: { id: old.id },
    data: { ...data, outOfDate: Boolean(old.productId) },
  });
}

const CHUNK = 500;

// Adds or updates diamonds by SKU. With `replace`, diamonds missing from the
// file are hidden. A diamond already sold through Shopify stays sold, because
// the merchant's file is often older than the sale.
export async function importDiamonds({ shop, settings, diamonds, replace }) {
  const now = new Date();
  // As text, so the database's own time zone can't shift it
  const stamp = Prisma.sql`CAST(${now.toISOString()}::text AS timestamp(3))`;
  for (let at = 0; at < diamonds.length; at += CHUNK) {
    const rows = diamonds
      .slice(at, at + CHUNK)
      .map(
        (d) =>
          Prisma.sql`(${shop}, ${d.sku}, ${d.origin}, ${d.shape}, ${d.carat}::float8, ${d.color}, ${d.clarity}, ${d.cut}, ${d.lab}, ${d.certificate}, ${d.certificateUrl}, ${d.image}, ${d.cost}::float8, ${priceDiamond(d.cost, settings)}::float8, ${d.quantity}::int, true, ${stamp}, ${stamp})`,
      );
    await db.$executeRaw`
      INSERT INTO "Diamond" ("shop", "sku", "origin", "shape", "carat", "color", "clarity", "cut", "lab", "certificate", "certificateUrl", "image", "cost", "price", "quantity", "visible", "createdAt", "updatedAt")
      VALUES ${Prisma.join(rows)}
      ON CONFLICT ("shop", "sku") DO UPDATE SET
        "origin" = EXCLUDED."origin", "shape" = EXCLUDED."shape", "carat" = EXCLUDED."carat",
        "color" = EXCLUDED."color", "clarity" = EXCLUDED."clarity", "cut" = EXCLUDED."cut",
        "lab" = EXCLUDED."lab", "certificate" = EXCLUDED."certificate",
        "certificateUrl" = EXCLUDED."certificateUrl", "image" = EXCLUDED."image",
        "cost" = EXCLUDED."cost", "price" = EXCLUDED."price",
        "quantity" = CASE WHEN "Diamond"."soldAt" IS NULL THEN EXCLUDED."quantity" ELSE "Diamond"."quantity" END,
        "visible" = true,
        "outOfDate" = "Diamond"."productId" IS NOT NULL,
        "updatedAt" = EXCLUDED."updatedAt"`;
  }
  let hidden = 0;
  if (replace) {
    // Everything in the file was just stamped with `now`
    const where = { shop, visible: true, updatedAt: { lt: now } };
    const [inShopify, others] = await db.$transaction([
      db.diamond.updateMany({
        where: { ...where, productId: { not: null } },
        data: { visible: false, outOfDate: true },
      }),
      db.diamond.updateMany({
        where: { ...where, productId: null },
        data: { visible: false },
      }),
    ]);
    hidden = inShopify.count + others.count;
  }
  return { saved: diamonds.length, hidden };
}

// How many diamonds the store would have after importing these.
export async function countAfterImport({ shop, skus }) {
  const saved = await db.diamond.findMany({
    where: { shop },
    select: { sku: true },
  });
  return new Set([...saved.map(({ sku }) => sku), ...skus]).size;
}

// Applies a new markup or tax to every diamond.
export const repriceDiamonds = (shop, settings) => db.$executeRaw`
  UPDATE "Diamond" SET
    "price" = ROUND((ROUND(("cost" * ${diamondFactor(settings)}::float8)::numeric / ${settings.priceStep}::numeric) * ${settings.priceStep}::numeric), 2)::float8,
    "outOfDate" = "outOfDate" OR "productId" IS NOT NULL
  WHERE "shop" = ${shop}`;

const places = new Map();

// The store's Online Store channel and first location, remembered for a while.
export async function findPlaces(shop, gql) {
  const saved = places.get(shop);
  if (saved && Date.now() - saved.at < 600000) return saved;
  const data = await gql(PLACES);
  const online = data.publications.nodes.find((node) =>
    node.catalog?.apps?.nodes.some((app) => app.handle === "online_store"),
  );
  const location = data.locations.nodes[0];
  if (!online) throw new Error("The store has no Online Store channel");
  const found = {
    at: Date.now(),
    publicationId: online.id,
    locationId: location?.id,
  };
  places.set(shop, found);
  return found;
}

const handleFor = (diamond) =>
  `diamond-${diamond.id}-${diamond.sku
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60)}`.replace(/-$/, "");

const working = new Map();

// Makes sure the diamond exists in Shopify at today's price, and returns its
// variant ID. Two shoppers asking at once share the same work; across servers,
// the fixed handle keeps it to one product.
export function ensureProduct({ shop, gql, diamond }) {
  if (!working.has(diamond.id))
    working.set(
      diamond.id,
      saveProduct({ shop, gql, diamond }).finally(() =>
        working.delete(diamond.id),
      ),
    );
  return working.get(diamond.id);
}

async function saveProduct({ shop, gql, diamond }) {
  if (diamond.variantId && !diamond.outOfDate) return diamond.variantId;
  if (diamond.variantId) {
    const updated = await updateProduct({ gql, diamond });
    if (updated) return diamond.variantId;
    // The merchant deleted the product: make it again below.
  }
  const { publicationId, locationId } = await findPlaces(shop, gql);
  const tracked = diamond.quantity !== null;
  if (tracked && !locationId)
    throw new Error("The store has no active location");

  const facts = [
    ["Shape", capital(diamond.shape)],
    ["Carat", diamond.carat.toFixed(2)],
    ["Colour", diamond.color],
    ["Clarity", diamond.clarity],
    ["Cut", diamond.cut],
    ["Origin", ORIGIN_LABELS[diamond.origin]],
    [
      "Certificate",
      [diamond.lab, diamond.certificate].filter(Boolean).join(" "),
    ],
  ].filter(([, value]) => value);
  const escape = (value) =>
    value.replace(
      /[&<>]/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c],
    );
  const handle = handleFor(diamond);
  const title = `${stoneName(diamond)} diamond, ${diamond.color} ${diamond.clarity}`;
  const input = {
    title,
    handle,
    // Reachable by link and sellable, but kept out of search and collections
    status: "UNLISTED",
    productType: "Loose diamond",
    tags: ["ring-builder-diamond"],
    descriptionHtml: `<ul>${facts.map(([name, value]) => `<li>${name}: ${escape(value)}</li>`).join("")}</ul>`,
    productOptions: [{ name: "Title", values: [{ name: "Default Title" }] }],
    ...(diamond.image
      ? {
          files: [
            { originalSource: diamond.image, contentType: "IMAGE", alt: title },
          ],
        }
      : {}),
    metafields: [
      {
        namespace: "$app",
        key: "ring_stone",
        type: "json",
        value: JSON.stringify({ shape: diamond.shape, carat: diamond.carat }),
      },
    ],
    variants: [
      {
        optionValues: [{ optionName: "Title", name: "Default Title" }],
        price: diamond.price.toFixed(2),
        sku: diamond.sku,
        inventoryPolicy: "DENY",
        inventoryItem: { tracked, requiresShipping: true },
        ...(tracked
          ? {
              inventoryQuantities: [
                { locationId, name: "available", quantity: diamond.quantity },
              ],
            }
          : {}),
      },
    ],
  };
  const { product } = check(
    (await gql(SAVE_PRODUCT, { input, identifier: { handle } })).productSet,
    "save the diamond",
  );
  check(
    (await gql(PUBLISH, { id: product.id, input: [{ publicationId }] }))
      .publishablePublish,
    "show the diamond in the online store",
  );
  const variantId = product.variants.nodes[0].id;
  // Only clears outOfDate if nothing changed while Shopify was answering
  await db.diamond.updateMany({
    where: { id: diamond.id },
    data: { productId: product.id, variantId },
  });
  await db.diamond.updateMany({
    where: {
      id: diamond.id,
      price: diamond.price,
      quantity: diamond.quantity,
    },
    data: { outOfDate: false },
  });
  return variantId;
}

// Brings an existing product level with the diamond. Returns false when the
// product no longer exists.
async function updateProduct({ gql, diamond }) {
  const state = await gql(STATE, { id: diamond.productId });
  const variant = state.product?.variants.nodes[0];
  if (!variant) {
    await db.diamond.update({
      where: { id: diamond.id },
      data: { productId: null, variantId: null },
    });
    return false;
  }
  // A hidden diamond becomes a draft, so carts that still hold it can't buy it
  const status = diamond.visible ? "UNLISTED" : "DRAFT";
  if (state.product.status !== status)
    check(
      (
        await gql(SET_STATUS, {
          product: { id: diamond.productId, status },
        })
      ).productUpdate,
      "update the diamond",
    );
  const tracked = diamond.quantity !== null;
  if (
    Number(variant.price) !== diamond.price ||
    variant.inventoryItem.tracked !== tracked
  )
    check(
      (
        await gql(SET_PRICE, {
          productId: diamond.productId,
          variants: [
            {
              id: variant.id,
              price: diamond.price.toFixed(2),
              inventoryItem: { tracked },
            },
          ],
        })
      ).productVariantsBulkUpdate,
      "update the diamond",
    );
  if (tracked && variant.inventoryQuantity !== diamond.quantity)
    check(
      (
        await gql(SET_STOCK, {
          key: crypto.randomUUID(),
          input: {
            name: "available",
            reason: "correction",
            quantities: [
              {
                inventoryItemId: variant.inventoryItem.id,
                locationId: state.locations.nodes[0].id,
                quantity: diamond.quantity,
                // Refused if a sale happened in between
                changeFromQuantity: variant.inventoryQuantity,
              },
            ],
          },
        })
      ).inventorySetQuantities,
      "update the diamond's stock",
    );
  await db.diamond.updateMany({
    where: { id: diamond.id, price: diamond.price, quantity: diamond.quantity },
    data: { outOfDate: false },
  });
  return true;
}

// Updates diamonds already in Shopify whose price or stock changed here.
export async function updateStaleProducts({ shop, gql }) {
  let failed = 0;
  let updated = 0;
  let after = 0;
  for (;;) {
    const rows = await db.diamond.findMany({
      where: {
        shop,
        outOfDate: true,
        productId: { not: null },
        id: { gt: after },
      },
      orderBy: { id: "asc" },
      take: 50,
    });
    if (!rows.length) return { updated, failed };
    for (const diamond of rows) {
      after = diamond.id;
      try {
        await updateProduct({ gql, diamond });
        updated += 1;
      } catch (error) {
        failed += 1;
        console.error(`Diamond ${diamond.id}: ${error.message}`);
      }
    }
  }
}

// Shopify told us about one of our diamond products: copy its stock.
export async function readStockFromWebhook({ shop, productId, variant }) {
  const diamond = await db.diamond.findFirst({ where: { shop, productId } });
  if (!diamond) return false;
  // An edit made here is on its way to Shopify, so this stock is old news.
  if (diamond.quantity === null || diamond.outOfDate) return true;
  const left = Math.max(
    0,
    Number(variant?.inventory_quantity ?? diamond.quantity),
  );
  if (left !== diamond.quantity)
    await db.diamond.update({
      where: { id: diamond.id },
      data: {
        quantity: left,
        soldAt: left === 0 ? new Date() : null,
      },
    });
  return true;
}

// Deletes a diamond here, and archives its Shopify product if it has one, so
// past orders keep their details.
export async function deleteDiamond({ shop, gql, id }) {
  const diamond = await findDiamond(shop, id);
  if (!diamond) return;
  if (diamond.productId) {
    const { product } = await gql(STATE, { id: diamond.productId });
    if (product)
      check(
        (
          await gql(SET_STATUS, {
            product: { id: diamond.productId, status: "ARCHIVED" },
          })
        ).productUpdate,
        "archive the diamond",
      );
  }
  await db.diamond.deleteMany({ where: { shop, id } });
}
