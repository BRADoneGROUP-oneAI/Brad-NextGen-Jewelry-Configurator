import db from "../db.server.js";
import { defaultSettings, withDefaults } from "../lib/settings.js";

const SHOP_INFO = `#graphql
  query ShopInfo {
    shop {
      id
      name
      currencyCode
      ianaTimezone
    }
  }`;

const hydrate = (row) =>
  row && { ...row, settings: withDefaults(row.settings, row.currency) };

export const findShop = async (shop) =>
  hydrate(await db.shop.findUnique({ where: { shop } }));

// Loads the store's record, creating it on first use or after a reinstall.
export async function loadShop({ shop, gql }) {
  const row = await db.shop.findUnique({ where: { shop } });
  if (row && !row.uninstalledAt) return hydrate(row);

  const info = (await gql(SHOP_INFO)).shop;
  const details = {
    shopGid: info.id,
    name: info.name,
    currency: info.currencyCode,
    timezone: info.ianaTimezone,
  };
  return hydrate(
    await db.shop.upsert({
      where: { shop },
      create: {
        shop,
        ...details,
        settings: defaultSettings(info.currencyCode),
        rates: {},
      },
      update: { ...details, uninstalledAt: null, nextRunAt: null },
    }),
  );
}

// Returns true when the store's currency changed. Rates and charges typed in
// the old currency mean nothing now, so updates stop until the merchant checks.
export async function checkCurrency({ shop, gql }) {
  const { currencyCode } = (await gql(SHOP_INFO)).shop;
  if (currencyCode === shop.currency) return false;
  await db.shop.update({
    where: { shop: shop.shop },
    data: {
      currency: currencyCode,
      rates: {},
      ratesUpdatedAt: null,
      nextRunAt: null,
      settings: defaultSettings(currencyCode),
      pausedReason: `Your store's currency changed to ${currencyCode}. Check the Pricing page and your diamond prices, then save to start updates again.`,
    },
  });
  return true;
}

// Signs the store out and stops updates. Its details stay until Shopify sends
// shop/redact, so a quick reinstall loses nothing. The plan is forgotten,
// because uninstalling cancels it. Shopify may send this more than once.
export const markUninstalled = (shop) =>
  db.$transaction([
    db.session.deleteMany({ where: { shop } }),
    db.shop.updateMany({
      where: { shop },
      data: {
        uninstalledAt: new Date(),
        nextRunAt: null,
        plan: null,
        planCheckedAt: null,
      },
    }),
  ]);

export const deleteShopData = (shop) =>
  db.$transaction([
    db.ringVariant.deleteMany({ where: { shop } }),
    db.ring.deleteMany({ where: { shop } }),
    db.diamond.deleteMany({ where: { shop } }),
    db.shop.deleteMany({ where: { shop } }),
    db.session.deleteMany({ where: { shop } }),
  ]);

export function formatDate(date, timezone) {
  if (!date) return null;
  const options = { dateStyle: "medium", timeStyle: "short" };
  try {
    return new Intl.DateTimeFormat("en-IN", {
      ...options,
      timeZone: timezone,
    }).format(new Date(date));
  } catch {
    return new Intl.DateTimeFormat("en-IN", {
      ...options,
      timeZone: "UTC",
    }).format(new Date(date));
  }
}
