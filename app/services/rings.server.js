import { isDeepStrictEqual } from "node:util";
import db from "../db.server.js";
import { detectMetal, isMetalKey, ringSize } from "../lib/metals.js";
import { SHAPES } from "../lib/gems.js";
import { toNumber } from "../lib/numbers.js";
import { priceSetting, weightAtSize } from "../lib/pricing.js";
import { findPlaces } from "./diamonds.server.js";

const PRODUCT = `#graphql
  query SettingProduct($id: ID!, $after: String, $channel: ID!) {
    product(id: $id) {
      id
      title
      handle
      status
      publishedOnPublication(publicationId: $channel)
      media(first: 2) { nodes { preview { image { url } } } }
      variants(first: 250, after: $after) {
        nodes {
          id
          title
          price
          availableForSale
          selectedOptions { name value }
        }
        pageInfo { hasNextPage endCursor }
      }
    }
  }`;

const SAVE_FIT = `#graphql
  mutation SaveFit($metafields: [MetafieldsSetInput!]!) {
    metafieldsSet(metafields: $metafields) {
      userErrors { field message code }
    }
  }`;

const REMOVE_FIT = `#graphql
  mutation RemoveFit($metafields: [MetafieldIdentifierInput!]!) {
    metafieldsDelete(metafields: $metafields) {
      userErrors { field message }
    }
  }`;

export const productGid = (id) =>
  String(id).startsWith("gid://") ? String(id) : `gid://shopify/Product/${id}`;
export const numericId = (gid) => String(gid).split("/").pop();

async function readProduct({ shop, gql, id }) {
  // Not onlineStoreUrl: that is empty while a store has a password
  const { publicationId: channel } = await findPlaces(shop, gql);
  let product = null;
  let after = null;
  do {
    const page = (await gql(PRODUCT, { id, after, channel })).product;
    if (!page) return null;
    if (product) product.variants.push(...page.variants.nodes);
    else product = { ...page, variants: page.variants.nodes };
    after = page.variants.pageInfo.hasNextPage
      ? page.variants.pageInfo.endCursor
      : null;
  } while (after);
  return product;
}

export const findRing = (shop, productId) =>
  db.ring.findUnique({
    where: { shop_productId: { shop, productId } },
    include: { variants: { orderBy: { position: "asc" } } },
  });

// What one variant costs now. Uses its own size to adjust the weight.
export function priceVariant(ring, variant, context) {
  const weight = weightAtSize(variant.weight, ringSize(variant.options), ring);
  return priceSetting({ ...variant, weight }, context);
}

// What a shopper can't do without. Returns null when the ring can be shown.
export function ringProblem(ring) {
  if (!ring.shapes.length) return "Choose which diamonds fit it";
  if (ring.minCarat === null || ring.maxCarat === null)
    return "Add the smallest and largest diamond that fit it";
  if (ring.priceMode !== "formula") return null;
  const missing = ring.variants.filter(
    (variant) =>
      !variant.metal ||
      weightAtSize(variant.weight, ringSize(variant.options), ring) === null,
  ).length;
  if (missing)
    return `Add the metal and weight for ${missing} variant${missing === 1 ? "" : "s"}`;
  // A formula ring is hidden until the app has priced it at least once.
  if (ring.variants.some((variant) => !variant.breakdown))
    return "Waiting for its first price update";
  return null;
}

// Works out `ready` and the price range again after anything changed.
export async function refreshRing(shop, productId) {
  const ring = await findRing(shop, productId);
  if (!ring) return null;
  const problem = ringProblem(ring);
  const onSale = ring.variants.filter((variant) => variant.available);
  const prices = (onSale.length ? onSale : ring.variants).map(
    ({ price }) => price,
  );
  const data = {
    problem,
    ready: problem === null,
    minPrice: prices.length ? Math.min(...prices) : 0,
    maxPrice: prices.length ? Math.max(...prices) : 0,
  };
  await db.ring.update({
    where: { shop_productId: { shop, productId } },
    data,
  });
  return { ...ring, ...data };
}

const pick = (row, like) =>
  Object.fromEntries(Object.keys(like).map((key) => [key, row[key]]));

// Copies a product's details from Shopify. Keeps what the merchant typed.
// Removes the ring when its product is gone.
export async function syncRing({ shop, gql, productId, create = false }) {
  const product = await readProduct({ shop, gql, id: productId });
  const key = { shop_productId: { shop, productId } };
  if (!product) {
    await db.ring.deleteMany({ where: { shop, productId } });
    return null;
  }
  const details = {
    handle: product.handle,
    title: product.title,
    image: product.media.nodes[0]?.preview?.image?.url ?? null,
    image2: product.media.nodes[1]?.preview?.image?.url ?? null,
    sellable:
      ["ACTIVE", "UNLISTED"].includes(product.status) &&
      product.publishedOnPublication &&
      product.variants.some((variant) => variant.availableForSale),
  };
  if (create)
    await db.ring.upsert({
      where: key,
      // Starts on the Shopify price, so adding a ring never changes what another
      // app, such as a gold rate app, has set
      create: {
        shop,
        productId,
        shapes: [],
        priceMode: "shopify",
        ...details,
      },
      update: details,
    });
  else {
    const { count } = await db.ring.updateMany({
      where: { shop, productId },
      data: details,
    });
    if (!count) return null;
  }

  const saved = new Map(
    (await db.ringVariant.findMany({ where: { shop, productId } })).map(
      (row) => [row.variantId, row],
    ),
  );
  // Only Shopify's own details are written to existing rows. This can run while
  // the merchant is saving, and must not put back the old metal or weight.
  const writes = [
    db.ringVariant.deleteMany({
      where: {
        shop,
        productId,
        variantId: { notIn: product.variants.map(({ id }) => id) },
      },
    }),
  ];
  const fresh = [];
  const changed = [];
  product.variants.forEach((variant, position) => {
    const options = Object.fromEntries(
      variant.selectedOptions.map(({ name, value }) => [name, value]),
    );
    const details = {
      title: variant.title,
      options,
      position,
      price: Number(variant.price),
      available: variant.availableForSale,
    };
    const old = saved.get(variant.id);
    if (!old)
      fresh.push({
        shop,
        productId,
        variantId: variant.id,
        metal: detectMetal(options),
        ...details,
      });
    else if (!isDeepStrictEqual(details, pick(old, details)))
      changed.push({ variantId: variant.id, ...details });
  });
  // One statement however many variants there are: a ring often has over 100
  if (changed.length)
    writes.push(db.$executeRaw`
      UPDATE "RingVariant" AS v SET
        "title" = n."title", "options" = n."options", "position" = n."position",
        "price" = n."price", "available" = n."available"
      FROM jsonb_to_recordset(${JSON.stringify(changed)}::jsonb) AS n(
        "variantId" text, "title" text, "options" jsonb, "position" int,
        "price" float8, "available" boolean)
      WHERE v."shop" = ${shop} AND v."variantId" = n."variantId"`);
  if (fresh.length)
    writes.push(
      db.ringVariant.createMany({ data: fresh, skipDuplicates: true }),
    );
  await db.$transaction(writes);
  return refreshRing(shop, productId);
}

// Adds products as settings. Returns how many were added and how many did not
// fit the plan.
export async function addRings({ shop, gql, plan, productIds }) {
  const ids = [...new Set(productIds.map(productGid))].slice(0, 250);
  const existing = new Set(
    (
      await db.ring.findMany({ where: { shop }, select: { productId: true } })
    ).map((ring) => ring.productId),
  );
  const fresh = ids.filter((id) => !existing.has(id));
  const room = Math.max(0, plan.rings - existing.size);
  for (const productId of fresh.slice(0, room))
    await syncRing({ shop, gql, productId, create: true });
  return {
    added: Math.min(fresh.length, room),
    refused: Math.max(0, fresh.length - room),
    // One ring on its own opens straight away
    only: fresh.length === 1 && room ? fresh[0] : null,
  };
}

// Rows that differ only by ring size share their metal and weight, so the
// merchant fills in one row for all of them.
export function variantGroups(variants) {
  const groups = new Map();
  for (const variant of variants) {
    const others = Object.entries(variant.options).filter(
      ([name]) => !/size/i.test(name),
    );
    const label = others.map(([, value]) => value).join(" / ");
    const group = groups.get(label) ?? {
      label,
      ids: [],
      sizes: [],
      first: variant,
    };
    group.ids.push(variant.variantId);
    const size = Object.entries(variant.options).find(([name]) =>
      /size/i.test(name),
    )?.[1];
    if (size) group.sizes.push(size);
    groups.set(label, group);
  }
  return [...groups.values()].map(({ first, ...group }, index) => ({
    ...group,
    index,
    label:
      group.label && group.label !== "Default Title"
        ? group.label
        : "All variants",
    metal: first.metal,
    weight: first.weight,
    making: first.making,
    sideStones: first.sideStones,
    price: first.price,
  }));
}

// Reads the ring form. Returns { data, groups, errors }.
export function parseRing(form, ring) {
  const errors = {};
  const chosen = form.getAll("shapes");
  const shapes = SHAPES.filter((shape) => chosen.includes(shape));
  const positive = (name, label, { required = false, zero = false } = {}) => {
    const value = toNumber(form.get(name));
    if (value === null) {
      if (required) errors[name] = `Add ${label}`;
      return null;
    }
    if (!(zero ? value >= 0 : value > 0)) {
      errors[name] = `Enter a number ${zero ? "of 0 or more" : "above 0"}`;
      return null;
    }
    return value;
  };
  if (!shapes.length) errors.shapes = "Choose at least one shape";
  const minCarat = positive("minCarat", "the smallest carat", {
    required: true,
  });
  const maxCarat = positive("maxCarat", "the largest carat", {
    required: true,
  });
  if (minCarat && maxCarat && minCarat > maxCarat)
    errors.maxCarat = "Must be the same as the smallest carat, or more";

  const priceMode = form.get("priceMode") === "shopify" ? "shopify" : "formula";
  const data = {
    visible: form.get("visible") !== null,
    shapes,
    minCarat,
    maxCarat,
    priceMode,
    baseSize: ring.baseSize,
    gramsPerSize: ring.gramsPerSize,
  };
  let groups = [];
  if (priceMode === "formula") {
    data.baseSize = positive("baseSize", "the size");
    data.gramsPerSize = positive("gramsPerSize", "the weight", { zero: true });
    if (data.gramsPerSize && !data.baseSize && !errors.baseSize)
      errors.baseSize = "Add the size your weights are for";
    groups = variantGroups(ring.variants).map((group) => {
      const at = group.index;
      const metal = String(form.get(`metal-${at}`) ?? "");
      if (!isMetalKey(metal)) errors[`metal-${at}`] = "Choose the metal";
      return {
        ids: group.ids,
        metal: isMetalKey(metal) ? metal : null,
        weight: positive(`weight-${at}`, "the weight", { required: true }),
        making: positive(`making-${at}`, "the making charge", { zero: true }),
        sideStones: positive(`sideStones-${at}`, "the value", { zero: true }),
      };
    });
  }
  return { data, groups, errors };
}

// Saves the ring, and its fit on the product for the checkout rule to read.
export async function saveRing({ shop, gql, productId, data, groups }) {
  const result = await gql(SAVE_FIT, {
    metafields: [
      {
        ownerId: productId,
        namespace: "$app",
        key: "ring_setting",
        type: "json",
        value: JSON.stringify({
          shapes: data.shapes,
          minCarat: data.minCarat,
          maxCarat: data.maxCarat,
        }),
      },
    ],
  });
  const problem = result.metafieldsSet.userErrors[0];
  if (problem)
    throw new Error(`Shopify did not save the ring: ${problem.message}`);
  await db.$transaction([
    db.ring.update({ where: { shop_productId: { shop, productId } }, data }),
    ...groups.map(({ ids, ...values }) =>
      db.ringVariant.updateMany({
        where: { shop, variantId: { in: ids } },
        data: values,
      }),
    ),
  ]);
  return refreshRing(shop, productId);
}

// Gives every ring that has no diamonds set yet the same ones as this ring.
export async function copyFit({ shop, gql, from }) {
  const rings = await db.ring.findMany({
    where: { shop, shapes: { isEmpty: true } },
    select: { productId: true, visible: true, priceMode: true },
    take: 500,
  });
  const { shapes, minCarat, maxCarat } = from;
  for (const { productId, ...ring } of rings)
    await saveRing({
      shop,
      gql,
      productId,
      data: { ...ring, shapes, minCarat, maxCarat },
      groups: [],
    });
  return rings.length;
}

export async function removeRing({ shop, gql, productId }) {
  await gql(REMOVE_FIT, {
    metafields: [
      { ownerId: productId, namespace: "$app", key: "ring_setting" },
    ],
  });
  await db.ring.deleteMany({ where: { shop, productId } });
}
