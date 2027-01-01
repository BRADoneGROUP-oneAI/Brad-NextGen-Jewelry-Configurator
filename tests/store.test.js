import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { close } from "./database.js";
import { createFakeStore } from "./fake-store.js";

const SHOP = "test.myshopify.com";
const OTHER = "other.myshopify.com";
const ID = "gid://shopify/Product/1";
const plan = { rings: 50, diamonds: 2000 };
let db, shops, rings, diamonds, prices, storefront, rule;

before(async () => {
  db = (await import("../app/db.server.js")).default;
  shops = await import("../app/services/shop.server.js");
  rings = await import("../app/services/rings.server.js");
  diamonds = await import("../app/services/diamonds.server.js");
  prices = await import("../app/services/priceUpdate.server.js");
  storefront = await import("../app/services/storefront.server.js");
  rule = await import("../app/services/checkoutRule.server.js");
});
after(close);
beforeEach(async () => {
  await shops.deleteShopData(SHOP);
  await shops.deleteShopData(OTHER);
  await db.rateSnapshot.deleteMany();
});

const PRODUCTS = [
  {
    id: 1,
    title: "Aria Ring",
    variants: [
      { id: 11, price: 1, options: { Metal: "18K Gold", "Ring size": "6" } },
      { id: 12, price: 1, options: { Metal: "18K Gold", "Ring size": "8" } },
      { id: 13, price: 1, options: { Metal: "Platinum", "Ring size": "6" } },
    ],
  },
  { id: 2, title: "Plain Ring", variants: [{ id: 21, price: 500 }] },
];
const addRates = (gold = 12000, at = new Date()) =>
  db.rateSnapshot.create({
    data: {
      base: "INR",
      ratesAt: at,
      metals: { gold: 10000, ibja_gold: gold, ibja_platinum: 4000 },
      currencies: { INR: 1, USD: 90 },
    },
  });
const formFor = (values, shapes = ["oval", "round"]) => {
  const form = new FormData();
  for (const shape of shapes) form.append("shapes", shape);
  for (const [key, value] of Object.entries({
    visible: "on",
    minCarat: "1",
    maxCarat: "2",
    priceMode: "formula",
    ...values,
  }))
    form.set(key, value);
  return form;
};
const FILLED = {
  "metal-0": "gold18",
  "weight-0": "4",
  "metal-1": "platinum",
  "weight-1": "6",
  "making-1": "20",
  baseSize: "6",
  gramsPerSize: "0.1",
};

async function saveRing(store, values = FILLED, productId = ID, shapes) {
  const ring = await rings.findRing(SHOP, productId);
  const { data, groups, errors } = rings.parseRing(
    formFor(values, shapes),
    ring,
  );
  assert.deepEqual(errors, {});
  return rings.saveRing({
    shop: SHOP,
    gql: store.gql,
    productId,
    data,
    groups,
  });
}
async function setUp({ products = PRODUCTS, settings = {} } = {}) {
  const store = createFakeStore({ products });
  const shop = await shops.loadShop({ shop: SHOP, gql: store.gql });
  Object.assign(shop.settings, { making: 10, taxPct: 3, ...settings });
  await db.shop.update({
    where: { shop: SHOP },
    data: { settings: shop.settings },
  });
  await rings.addRings({
    shop: SHOP,
    gql: store.gql,
    plan,
    productIds: products.map(({ id }) => id),
  });
  return { store, shop };
}
const stone = (changes = {}) => ({
  sku: "S1",
  origin: "natural",
  shape: "oval",
  carat: 1.5,
  color: "F",
  clarity: "VS1",
  cut: "",
  lab: "GIA",
  certificate: "123",
  certificateUrl: "",
  image: "",
  cost: 100000,
  quantity: 1,
  ...changes,
});
const importStones = (shop, list, replace = false, name = SHOP) =>
  diamonds.importDiamonds({
    shop: name,
    settings: shop.settings,
    diamonds: list,
    replace,
  });
const stoneBySku = (sku = "S1", shop = SHOP) =>
  db.diamond.findUnique({ where: { shop_sku: { shop, sku } } });
const update = (store, accepted) =>
  prices.runPriceUpdate({ shop: SHOP, gql: store.gql, accepted });
const query = (values = {}) => new URLSearchParams(values);

test("adding a ring reads every variant and its metal", async () => {
  await setUp();
  const ring = await rings.findRing(SHOP, ID);
  assert.deepEqual(
    ring.variants.map(({ metal }) => metal),
    ["gold18", "gold18", "platinum"],
  );
  assert.equal(ring.priceMode, "shopify");
  assert.equal(ring.ready, false);
  assert.match(ring.problem, /which diamonds fit/);
  assert.deepEqual(
    rings
      .variantGroups(ring.variants)
      .map(({ label, sizes }) => [label, sizes]),
    [
      ["18K Gold", ["6", "8"]],
      ["Platinum", ["6"]],
    ],
  );
});

test("the plan limits how many rings are added", async () => {
  const { store } = await setUp({ products: [PRODUCTS[0]] });
  store.products.set("gid://shopify/Product/2", {
    ...store.products.get(ID),
    id: "gid://shopify/Product/2",
  });
  const result = await rings.addRings({
    shop: SHOP,
    gql: store.gql,
    plan: { rings: 1 },
    productIds: [1, 2],
  });
  assert.deepEqual([result.added, result.refused], [0, 1]);
});

test("an update prices each variant from metal, size and making, then shows the ring", async () => {
  const { store } = await setUp();
  await addRates();
  const saved = await saveRing(store);
  assert.match(saved.problem, /first price update/);
  const result = await update(store);
  assert.deepEqual([result.updated, result.failed], [3, 0]);
  const at = (rate, grams, making) =>
    Math.round(rate * grams * (1 + making / 100) * 1.03);
  const ring = await rings.findRing(SHOP, ID);
  const { rates } = await shops.findShop(SHOP);
  assert.deepEqual(store.prices(1), [
    at(rates.gold18, 4, 10),
    at(rates.gold18, 4.2, 10),
    at(4000, 6, 20),
  ]);
  assert.equal(ring.ready, true);
  assert.equal(ring.minPrice, Math.min(...store.prices(1)));
  assert.deepEqual(store.products.get(ID).metafields.ring_setting, {
    shapes: ["round", "oval"],
    minCarat: 1,
    maxCarat: 2,
  });
  const again = await update(store);
  assert.equal(again.updated, 0);
  assert.equal(store.count("UpdateSettingPrices"), 1);
});

test("a ring priced in Shopify is never touched", async () => {
  const { store } = await setUp();
  await addRates();
  const ring = await saveRing(
    store,
    { priceMode: "shopify" },
    "gid://shopify/Product/2",
  );
  assert.equal(ring.ready, true);
  await update(store);
  assert.deepEqual(store.prices(2), [500]);
  assert.equal(store.count("UpdateSettingPrices"), 0);
});

test("a big rate move waits for the merchant", async () => {
  const { store } = await setUp();
  await addRates();
  await saveRing(store);
  await update(store);
  const before = store.prices(1);
  await db.rateSnapshot.deleteMany();
  await addRates(14000);
  await update(store);
  assert.deepEqual(store.prices(1), before);
  let shop = await shops.findShop(SHOP);
  assert.match(shop.pausedReason, /unusual/);
  assert.equal(shop.nextRunAt, null);
  await update(store, true);
  assert.notDeepEqual(store.prices(1), before);
  shop = await shops.findShop(SHOP);
  assert.equal(shop.pausedReason, null);
  assert.ok(shop.nextRunAt > new Date());
});

test("old rates leave prices alone and try again", async () => {
  const { store } = await setUp();
  await addRates(12000, new Date(Date.now() - 30 * 3600000));
  await saveRing(store);
  const result = await update(store);
  assert.match(result.message, /24 hours/);
  assert.deepEqual(store.prices(1), [1, 1, 1]);
  assert.ok((await shops.findShop(SHOP)).nextRunAt);
});

test("a refused price is reported and not saved", async () => {
  const { store } = await setUp();
  await addRates();
  await saveRing(store);
  store.refuse.set("gid://shopify/ProductVariant/12", "Price is locked");
  const result = await update(store);
  assert.deepEqual([result.updated, result.failed], [2, 1]);
  assert.match(result.message, /Aria Ring: Price is locked/);
  const ring = await rings.findRing(SHOP, ID);
  assert.equal(ring.variants[1].price, 1);
  assert.equal(ring.ready, false);
});

test("two updates never run together, and a save during one asks for another", async () => {
  const { store } = await setUp();
  await addRates();
  await saveRing(store);
  let second;
  const soon = new Date(Date.now() - 1000);
  store.before.UpdateSettingPrices = async () => {
    second = await update(store);
    await db.shop.update({ where: { shop: SHOP }, data: { nextRunAt: soon } });
  };
  await update(store);
  assert.deepEqual(second, { skipped: true });
  const shop = await shops.findShop(SHOP);
  assert.equal(shop.nextRunAt.getTime(), soon.getTime());
  assert.equal(shop.lockedUntil, null);
});

test("a currency change stops updates until pricing is saved", async () => {
  const { store } = await setUp();
  await addRates();
  await saveRing(store);
  store.currency = "USD";
  await update(store);
  const shop = await shops.findShop(SHOP);
  assert.equal(shop.currency, "USD");
  assert.match(shop.pausedReason, /currency/);
  assert.equal(shop.nextRunAt, null);
  assert.deepEqual(store.prices(1), [1, 1, 1]);
});

test("a product change keeps what the merchant typed", async () => {
  const { store } = await setUp();
  await saveRing(store);
  const product = store.products.get(ID);
  product.title = "Aria II";
  product.variants.shift();
  product.variants[0].price = "77.00";
  const ring = await rings.syncRing({
    shop: SHOP,
    gql: store.gql,
    productId: ID,
  });
  assert.equal(ring.title, "Aria II");
  assert.deepEqual(
    ring.variants.map(({ weight, price }) => [weight, price]),
    [
      [4, 77],
      [6, 1],
    ],
  );
  store.products.delete(ID);
  assert.equal(
    await rings.syncRing({ shop: SHOP, gql: store.gql, productId: ID }),
    null,
  );
  assert.equal(await rings.findRing(SHOP, ID), null);
});

test("removing a ring clears its fit from the product", async () => {
  const { store } = await setUp();
  await saveRing(store);
  await rings.removeRing({ shop: SHOP, gql: store.gql, productId: ID });
  assert.deepEqual(store.products.get(ID).metafields, {});
  assert.equal(
    await db.ringVariant.count({ where: { shop: SHOP, productId: ID } }),
    0,
  );
});

test("importing adds, updates, hides, and keeps sold diamonds sold", async () => {
  const { shop } = await setUp();
  await importStones(shop, [
    stone(),
    stone({ sku: "S2", cost: 50 }),
    stone({ sku: "S3" }),
  ]);
  await db.diamond.update({
    where: { shop_sku: { shop: SHOP, sku: "S2" } },
    data: { quantity: 0, soldAt: new Date() },
  });
  await new Promise((resolve) => setTimeout(resolve, 5));
  const result = await importStones(
    shop,
    [stone({ cost: 200000 }), stone({ sku: "S2", cost: 60 })],
    true,
  );
  assert.deepEqual(result, { saved: 2, hidden: 1 });
  assert.equal((await stoneBySku()).price, 206000);
  assert.equal((await stoneBySku("S2")).quantity, 0);
  assert.equal((await stoneBySku("S3")).visible, false);
  assert.equal(
    await diamonds.countAfterImport({ shop: SHOP, skus: ["S1", "S9"] }),
    4,
  );
});

test("repricing in the database matches pricing in code", async () => {
  const { shop } = await setUp();
  const { priceDiamond } = await import("../app/lib/pricing.js");
  const list = Array.from({ length: 120 }, (_, i) =>
    stone({ sku: `R${i}`, cost: 10 + i * 137.37 }),
  );
  await importStones(shop, list);
  for (const priceStep of [0.01, 1, 10]) {
    const settings = { ...shop.settings, priceStep, diamondMarkupPct: 17.5 };
    await diamonds.repriceDiamonds(SHOP, settings);
    for (const row of await db.diamond.findMany({ where: { shop: SHOP } }))
      assert.equal(
        row.price,
        priceDiamond(row.cost, settings),
        `${row.cost} at ${priceStep}`,
      );
  }
});

async function ready(options) {
  const all = await setUp(options);
  await addRates();
  await saveRing(all.store);
  await update(all.store);
  return all;
}
const prepare = (store, body) =>
  storefront.prepareRing({ shop: SHOP, gql: store.gql, body });
const code = (expected) => (error) => error.code === expected;

test("adding a ring makes the diamond a real product, once", async () => {
  const { store, shop } = await ready();
  await importStones(shop, [stone()]);
  const { id, price } = await stoneBySku();
  const body = { setting: "aria-ring", variant: 11, stone: id };
  const [first, second] = await Promise.all([
    prepare(store, body),
    prepare(store, body),
  ]);
  assert.deepEqual(first, second);
  assert.equal(store.count("SaveStoneProduct"), 1);
  const saved = await stoneBySku();
  const product = store.products.get(saved.productId);
  assert.equal(product.status, "UNLISTED");
  assert.equal(product.published, "gid://shopify/Publication/2");
  assert.equal(Number(product.price), price);
  assert.equal(product.quantity, 1);
  assert.deepEqual(product.metafields.ring_stone, {
    shape: "oval",
    carat: 1.5,
  });
  assert.equal(saved.outOfDate, false);
  await prepare(store, body);
  assert.equal(store.count("SaveStoneProduct"), 1);
  assert.equal(store.count("StoneState"), 0);
});

test("only a pair that fits and is for sale can be prepared", async () => {
  const { store, shop } = await ready();
  await importStones(shop, [
    stone(),
    stone({ sku: "BIG", carat: 3 }),
    stone({ sku: "GONE", quantity: 0 }),
  ]);
  const id = async (sku) => (await stoneBySku(sku)).id;
  const body = { setting: "aria-ring", variant: 11, stone: await id("S1") };
  await assert.rejects(
    prepare(store, { ...body, stone: await id("BIG") }),
    code("no_fit"),
  );
  await assert.rejects(
    prepare(store, { ...body, stone: await id("GONE") }),
    code("stone_gone"),
  );
  await assert.rejects(
    prepare(store, { ...body, stone: "1; drop" }),
    code("stone_gone"),
  );
  await assert.rejects(
    prepare(store, { ...body, variant: 21 }),
    code("setting_gone"),
  );
  await assert.rejects(
    prepare(store, { ...body, setting: "plain-ring", variant: 21 }),
    code("setting_gone"),
  );
  await assert.rejects(
    prepare(store, { ...body, setting: { not: "x" } }),
    code("setting_gone"),
  );
  await assert.rejects(prepare(store, null), code("setting_gone"));
  await importStones(shop, [stone({ sku: "THEIRS" })], false, OTHER);
  const theirs = (await stoneBySku("THEIRS", OTHER)).id;
  await assert.rejects(
    prepare(store, { ...body, stone: theirs }),
    code("stone_gone"),
  );
  assert.equal(store.count("SaveStoneProduct"), 0);
});

test("a changed diamond is brought up to date before it is added", async () => {
  const { store, shop } = await ready();
  await importStones(shop, [stone()]);
  const body = {
    setting: "aria-ring",
    variant: 11,
    stone: (await stoneBySku()).id,
  };
  await prepare(store, body);
  await importStones(shop, [stone({ cost: 300000, quantity: 3 })]);
  assert.equal((await stoneBySku()).outOfDate, true);
  await prepare(store, body);
  const saved = await stoneBySku();
  const product = store.products.get(saved.productId);
  assert.deepEqual([Number(product.price), product.quantity], [309000, 3]);
  assert.equal(saved.outOfDate, false);
  // The merchant deletes the product: the next shopper gets a new one
  store.products.delete(saved.productId);
  await db.diamond.update({
    where: { id: saved.id },
    data: { outOfDate: true },
  });
  await prepare(store, body);
  assert.notEqual((await stoneBySku()).productId, saved.productId);
});

test("a hidden diamond can't be bought from an old cart, and deleting archives it", async () => {
  const { store, shop } = await ready();
  await importStones(shop, [stone()]);
  const { id } = await stoneBySku();
  await prepare(store, { setting: "aria-ring", variant: 11, stone: id });
  await new Promise((resolve) => setTimeout(resolve, 5));
  await importStones(shop, [stone({ sku: "S2" })], true);
  await update(store);
  const { productId } = await stoneBySku();
  assert.equal(store.products.get(productId).status, "DRAFT");
  await diamonds.deleteDiamond({ shop: OTHER, gql: store.gql, id });
  assert.ok(await stoneBySku());
  await diamonds.deleteDiamond({ shop: SHOP, gql: store.gql, id });
  assert.equal(await stoneBySku(), null);
  assert.equal(store.products.get(productId).status, "ARCHIVED");
});

test("a sale in Shopify marks the diamond sold", async () => {
  const { store, shop } = await ready();
  await importStones(shop, [stone()]);
  await prepare(store, {
    setting: "aria-ring",
    variant: 11,
    stone: (await stoneBySku()).id,
  });
  const { productId } = await stoneBySku();
  const read = (inventory_quantity) =>
    diamonds.readStockFromWebhook({
      shop: SHOP,
      productId,
      variant: { inventory_quantity },
    });
  assert.equal(await read(0), true);
  const sold = await stoneBySku();
  assert.equal(sold.quantity, 0);
  assert.ok(sold.soldAt);
  assert.equal((await storefront.listStones(SHOP, query())).total, 0);
  await read(1); // the order was cancelled and restocked
  assert.equal((await stoneBySku()).soldAt, null);
  assert.equal(
    await diamonds.readStockFromWebhook({ shop: SHOP, productId: ID }),
    false,
  );
});

test("the storefront lists only what fits, without costs", async () => {
  const { store, shop } = await ready();
  await importStones(shop, [
    stone(),
    stone({
      sku: "ROUND",
      shape: "round",
      carat: 1.1,
      color: "D",
      origin: "lab",
      cost: 5000,
    }),
    stone({ sku: "PEAR", shape: "pear" }),
    stone({ sku: "BIG", carat: 5 }),
    stone({ sku: "ORDER", quantity: null, cost: 90000 }),
  ]);
  const all = await storefront.listStones(SHOP, query());
  assert.equal(all.total, 5);
  const list = await storefront.listStones(
    SHOP,
    query({ setting: "aria-ring" }),
  );
  assert.equal(list.total, 3);
  assert.deepEqual(list.facets.shape, ["round", "oval"]);
  assert.deepEqual(list.facets.carat, [1.1, 1.5]);
  assert.deepEqual(
    list.items.map(({ shape }) => shape),
    ["round", "oval", "oval"],
  );
  assert.ok(
    !("cost" in list.items[0]) &&
      !("sku" in list.items[0]) &&
      !("shop" in list.items[0]),
  );
  const filtered = await storefront.listStones(
    SHOP,
    query({
      color: "D,nonsense",
      origin: "lab",
      priceMax: "6000",
      page: "abc",
      sort: "constructor",
    }),
  );
  assert.equal(filtered.total, 1);

  const pear = (await stoneBySku("PEAR")).id;
  assert.equal(
    (await storefront.listRings(SHOP, query({ stone: pear }))).total,
    0,
  );
  const forOval = await storefront.listRings(
    SHOP,
    query({ stone: (await stoneBySku()).id }),
  );
  assert.deepEqual(
    forOval.items.map(({ handle }) => handle),
    ["aria-ring"],
  );
  // Plain Ring has no details yet, so nobody sees it
  assert.equal((await storefront.listRings(SHOP, query())).total, 1);
  assert.equal((await storefront.listRings(OTHER, query())).total, 0);

  const choices = await storefront.readChoices(
    SHOP,
    query({ setting: "aria-ring", stone: pear }),
    { ...shop.settings, showBreakdown: true },
  );
  assert.equal(choices.fits, false);
  const rows = choices.setting.breakdowns[11];
  assert.equal(
    rows.reduce((sum, row) => sum + row.amount, 0),
    store.prices(1)[0],
  );
});

test("the checkout rule turns on once", async () => {
  const store = createFakeStore();
  assert.equal(await rule.ruleIsOn(store.gql), false);
  await rule.turnOnRule(store.gql);
  await rule.turnOnRule(store.gql);
  assert.equal(await rule.ruleIsOn(store.gql), true);
  assert.equal(store.count("AddRingCheck"), 1);
  store.rule.enabled = false;
  await rule.turnOnRule(store.gql);
  assert.equal(await rule.ruleIsOn(store.gql), true);
  assert.equal(store.count("AddRingCheck"), 1);
});

test("uninstalling stops updates, and redacting deletes one store only", async () => {
  const { store, shop } = await ready();
  await importStones(shop, [stone()]);
  await importStones(shop, [stone()], false, OTHER);
  await shops.markUninstalled(SHOP);
  assert.deepEqual(await update(store), { skipped: true });
  const back = await shops.loadShop({ shop: SHOP, gql: store.gql });
  assert.equal(back.uninstalledAt, null);
  assert.equal(back.settings.making, 10);
  await shops.deleteShopData(SHOP);
  assert.equal(await db.diamond.count(), 1);
  assert.equal(await db.ring.count(), 0);
});

test("every table is closed to Supabase's public API", async () => {
  const open = await db.$queryRaw`
    SELECT relname::text AS name FROM pg_class
    WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace AND NOT relrowsecurity`;
  assert.deepEqual(open, []);
});

test("shoppers only get photos hosted by Shopify", async () => {
  const { shop } = await setUp();
  const hosted = "https://cdn.shopify.com/s/files/1/a.jpg";
  await importStones(shop, [
    stone({ sku: "A", cost: 1000, image: hosted }),
    stone({ sku: "B", cost: 2000, image: "https://photos.example.com/b.jpg" }),
    stone({
      sku: "C",
      cost: 3000,
      image: "https://cdn.shopify.com.example.com/c.jpg",
    }),
  ]);
  const { items } = await storefront.listStones(SHOP, query());
  assert.deepEqual(
    items.map(({ image }) => image),
    [hosted, "", ""],
  );
});

test("opening an unchanged ring writes no variants, and a change is one statement", async () => {
  // Names whose order Postgres changes when it saves them
  const options = (size) => ({
    Purity: "9KT",
    "Ring Size": size,
    "Metal Colour": "Yellow",
    A: "1",
  });
  const { store } = await setUp({
    products: [
      {
        id: 1,
        title: "Big",
        variants: Array.from({ length: 126 }, (_, i) => ({
          id: 1000 + i,
          price: 10 + i,
          options: options(String(i)),
        })),
      },
    ],
  });
  const stamp = () =>
    db.$queryRaw`SELECT COUNT(DISTINCT xmin::text)::int AS writes, MAX(xmin::text::bigint)::text AS last FROM "RingVariant" WHERE "shop" = ${SHOP}`;
  const sync = () =>
    rings.syncRing({ shop: SHOP, gql: store.gql, productId: ID });
  const before = await stamp();
  await sync();
  assert.deepEqual(await stamp(), before);
  for (const row of store.products.get(ID).variants) row.price = "999.00";
  const ring = await sync();
  assert.equal(ring.variants.length, 126);
  assert.ok(
    ring.variants.every(
      ({ price, options: saved }) => price === 999 && saved.Purity === "9KT",
    ),
  );
  assert.equal((await stamp())[0].writes, 1);
});

test("a ring not on the online store is not for sale", async () => {
  const { store } = await setUp();
  const sellable = async () => (
    await rings.syncRing({ shop: SHOP, gql: store.gql, productId: ID }),
    (await rings.findRing(SHOP, ID)).sellable
  );
  assert.equal(await sellable(), true);
  store.products.get(ID).publishedOnPublication = false;
  assert.equal(await sellable(), false);
});

test("one ring's diamonds can be copied to rings not set up yet", async () => {
  const { store } = await setUp();
  await saveRing(store, { priceMode: "shopify" });
  const from = { shapes: ["pear"], minCarat: 0.5, maxCarat: 1 };
  assert.equal(await rings.copyFit({ shop: SHOP, gql: store.gql, from }), 1);
  const other = await rings.findRing(SHOP, "gid://shopify/Product/2");
  assert.deepEqual(
    [other.shapes, other.minCarat, other.ready],
    [["pear"], 0.5, true],
  );
  assert.deepEqual(
    store.products.get(other.productId).metafields.ring_setting,
    from,
  );
  assert.deepEqual((await rings.findRing(SHOP, ID)).shapes, ["round", "oval"]);
});
