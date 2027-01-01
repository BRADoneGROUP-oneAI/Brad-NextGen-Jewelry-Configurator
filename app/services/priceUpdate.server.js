import db from "../db.server.js";
import { roundTo } from "../lib/numbers.js";
import { rateProblem, resolveRates } from "../lib/rates.js";
import { updateStaleProducts } from "./diamonds.server.js";
import { getSnapshot, latestSnapshot } from "./rates.server.js";
import { priceVariant, refreshRing } from "./rings.server.js";
import { checkCurrency, findShop } from "./shop.server.js";

const UPDATE = `#graphql
  mutation UpdateSettingPrices($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
    productVariantsBulkUpdate(productId: $productId, variants: $variants, allowPartialUpdates: true) {
      userErrors { field message code }
    }
  }`;

const LEASE_MINUTES = 10;
const BATCH = 250;

// The rates a store would use right now, for showing on screen.
export async function currentRates(shop) {
  const snapshot =
    shop.settings.rateSource === "manual" ? null : await latestSnapshot();
  return resolveRates({
    snapshot,
    settings: shop.settings,
    currency: shop.currency,
  });
}

// Returns when the store would run again if this run never finished, or null
// when another run holds the lock.
async function takeLock(shop) {
  const now = new Date();
  const fallback = new Date(now.getTime() + LEASE_MINUTES * 60000);
  const { count } = await db.shop.updateMany({
    where: {
      shop,
      uninstalledAt: null,
      OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }],
    },
    data: { lockedUntil: fallback, nextRunAt: fallback },
  });
  return count === 1 ? fallback : null;
}

const extendLock = (shop) =>
  db.shop.updateMany({
    where: { shop },
    data: { lockedUntil: new Date(Date.now() + LEASE_MINUTES * 60000) },
  });

// Reprices every setting from today's rates, then sends changed prices to
// Shopify. `accepted` is true when the merchant pressed the button, which also
// accepts an unusual rate move.
export async function runPriceUpdate({ shop: name, gql, accepted = false }) {
  const fallback = await takeLock(name);
  if (!fallback) return { skipped: true };
  let result = { updated: 0, failed: 0, message: null };
  let paused = null;
  let rates = null;
  let retryMinutes = null;
  try {
    let shop = await findShop(name);
    if (await checkCurrency({ shop, gql })) return { skipped: true };
    const { settings } = shop;
    const rings = await db.ring.findMany({
      where: { shop: name, priceMode: "formula" },
      include: { variants: true },
    });
    const used = new Set(
      rings
        .flatMap((ring) => ring.variants.map(({ metal }) => metal))
        .filter(Boolean),
    );

    let snapshot = null;
    let problem = null;
    if (settings.rateSource !== "manual" && used.size) {
      try {
        snapshot = await getSnapshot({
          maxAgeMinutes: 60,
          currency: shop.currency,
        });
      } catch (error) {
        problem = {
          review: false,
          message: `${error.message} Prices were left as they are.`,
        };
      }
    }
    rates = resolveRates({ snapshot, settings, currency: shop.currency });
    problem ??= rateProblem({
      snapshot,
      rates,
      previous: shop.rates,
      used,
      settings,
      accepted,
    });

    if (problem) {
      result.message = problem.message;
      rates = null;
      if (problem.review) paused = problem.message;
      else retryMinutes = 30;
    } else {
      for (const ring of rings) {
        const outcome = await updateRing({
          shop: name,
          gql,
          ring,
          rates,
          settings,
        });
        result.updated += outcome.updated;
        result.failed += outcome.failed;
        result.message ??= outcome.message;
        await extendLock(name);
      }
      if (result.failed) retryMinutes = 30;
    }
    // Diamond prices don't depend on metal rates, so they always go out.
    const stones = await updateStaleProducts({ shop: name, gql });
    result.updated += stones.updated;
    result.failed += stones.failed;
  } catch (error) {
    console.error(`Price update for ${name}:`, error);
    result = {
      ...result,
      failed: result.failed || 1,
      message:
        "The update stopped early because Shopify did not answer. It will try again.",
    };
    rates = null;
    retryMinutes = 30;
  } finally {
    await finish({ name, result, rates, paused, retryMinutes, fallback });
  }
  return result;
}

async function finish({ name, result, rates, paused, retryMinutes, fallback }) {
  const shop = await findShop(name);
  if (!shop) return;
  const { auto, intervalMinutes } = shop.settings;
  const minutes = retryMinutes
    ? Math.min(retryMinutes, intervalMinutes)
    : intervalMinutes;
  // A currency change already paused the store and explained why
  const reason = paused ?? (rates ? null : shop.pausedReason);
  // Something was saved while this ran, so it asked for one more run
  const askedAgain =
    shop.nextRunAt && shop.nextRunAt.getTime() !== fallback.getTime();
  let nextRunAt = null;
  if (shop.uninstalledAt) nextRunAt = null;
  else if (askedAgain) nextRunAt = shop.nextRunAt;
  else if (auto && !reason) nextRunAt = new Date(Date.now() + minutes * 60000);
  await db.shop.update({
    where: { shop: name },
    data: {
      lockedUntil: null,
      pausedReason: reason,
      lastRun: { at: new Date().toISOString(), ...result },
      ...(rates ? { rates, ratesUpdatedAt: new Date() } : {}),
      nextRunAt,
    },
  });
}

async function updateRing({ shop, gql, ring, rates, settings }) {
  const priced = [];
  for (const variant of ring.variants) {
    const outcome = priceVariant(ring, variant, { rates, settings });
    if (outcome.ok) priced.push({ variant, ...outcome });
  }
  const changed = priced.filter(
    ({ variant, price }) =>
      roundTo(variant.price, 0.01) !== roundTo(price, 0.01),
  );
  const refused = new Map();
  for (let at = 0; at < changed.length; at += BATCH) {
    const batch = changed.slice(at, at + BATCH);
    const { userErrors } = (
      await gql(UPDATE, {
        productId: ring.productId,
        variants: batch.map(({ variant, price }) => ({
          id: variant.variantId,
          price: price.toFixed(2),
        })),
      })
    ).productVariantsBulkUpdate;
    for (const { field, message } of userErrors) {
      const index = Number(field?.[1]);
      // An error without a position means the whole batch was refused
      const hit =
        Number.isInteger(index) && batch[index] ? [batch[index]] : batch;
      for (const { variant } of hit) refused.set(variant.variantId, message);
    }
  }
  const saved = priced
    .filter(({ variant }) => !refused.has(variant.variantId))
    .map(({ variant, price, rows }) => ({
      variantId: variant.variantId,
      price,
      breakdown: rows,
    }));
  if (saved.length)
    await db.$executeRaw`
      UPDATE "RingVariant" AS v SET "price" = n."price", "breakdown" = n."breakdown"
      FROM jsonb_to_recordset(${JSON.stringify(saved)}::jsonb) AS n(
        "variantId" text, "price" float8, "breakdown" jsonb)
      WHERE v."shop" = ${shop} AND v."variantId" = n."variantId"`;
  await refreshRing(shop, ring.productId);
  return {
    updated: changed.length - refused.size,
    failed: refused.size,
    message: refused.size ? `${ring.title}: ${[...refused.values()][0]}` : null,
  };
}

// Saves that change prices ask for an update. It starts at once, or right after
// the one already running.
export async function updateSoon({ shop, gql }) {
  await db.shop.updateMany({
    where: { shop },
    data: { nextRunAt: new Date() },
  });
  startUpdate({ shop, gql });
}

// Starts an update without making the page wait for it.
export function startUpdate({ shop, gql, accepted = false }) {
  runPriceUpdate({ shop, gql, accepted }).catch((error) =>
    console.error(`Price update for ${shop}:`, error),
  );
}
