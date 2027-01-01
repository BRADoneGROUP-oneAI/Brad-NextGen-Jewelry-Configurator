import db from "../db.server.js";
import { CLARITIES, COLORS, CUTS, fits, ORIGINS, SHAPES } from "../lib/gems.js";
import { toNumber } from "../lib/numbers.js";
import { ensureProduct, findDiamond, inStock } from "./diamonds.server.js";

// Answers the ring builder on the storefront. Everything here is public, so it
// returns only what shoppers may see: never costs, and never hidden items.

const PAGE = 24;

export class ShopperError extends Error {
  constructor(code, status = 409) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

const openRing = { ready: true, visible: true, sellable: true };

const publicRing = (ring) => ({
  handle: ring.handle,
  title: ring.title,
  image: ring.image,
  image2: ring.image2,
  price: ring.minPrice,
  varies: ring.maxPrice > ring.minPrice,
  shapes: ring.shapes,
  minCarat: ring.minCarat,
  maxCarat: ring.maxCarat,
});

// shopify.app.toml declares that the storefront contacts no outside servers, so
// a photo on another site is left out and the shape's drawing shows instead.
const shopifyImage = (url) =>
  url.startsWith("https://cdn.shopify.com/") ? url : "";

const publicStone = (stone) => ({
  id: stone.id,
  origin: stone.origin,
  shape: stone.shape,
  carat: stone.carat,
  color: stone.color,
  clarity: stone.clarity,
  cut: stone.cut,
  lab: stone.lab,
  certificate: stone.certificate,
  certificateUrl: stone.certificateUrl,
  image: shopifyImage(stone.image),
  price: stone.price,
  madeToOrder: stone.quantity === null,
});

const pick = (query, name, allowed) =>
  (query.get(name) ?? "").split(",").filter((value) => allowed.includes(value));
const pageOf = (query) =>
  Math.min(1000, Math.max(1, Math.floor(toNumber(query.get("page")) || 1)));
const limit = (query, name) => {
  const value = toNumber(query.get(name));
  return Number.isFinite(value) ? value : null;
};

// Own names only: the address can say anything, even "constructor"
const sortFrom = (sorts, query) => {
  const name = query.get("sort") ?? "";
  return Object.hasOwn(sorts, name) ? sorts[name] : null;
};

const RING_SORTS = {
  "price-asc": [{ minPrice: "asc" }],
  "price-desc": [{ minPrice: "desc" }],
};

const findOpenRing = (shop, handle) =>
  handle ? db.ring.findFirst({ where: { shop, handle, ...openRing } }) : null;

async function findOpenStone(shop, id) {
  const stone = await findDiamond(shop, Number(id));
  return stone?.visible && (stone.quantity === null || stone.quantity > 0)
    ? stone
    : null;
}

export async function listRings(shop, query) {
  const stone = query.get("stone")
    ? await findOpenStone(shop, query.get("stone"))
    : null;
  const base = {
    shop,
    ...openRing,
    ...(stone
      ? {
          shapes: { has: stone.shape },
          minCarat: { lte: stone.carat },
          maxCarat: { gte: stone.carat },
        }
      : {}),
  };
  const [shape] = pick(query, "shape", SHAPES);
  const where = shape && !stone ? { ...base, shapes: { has: shape } } : base;
  const order = sortFrom(RING_SORTS, query) ?? [{ createdAt: "asc" }];
  const page = pageOf(query);
  const [items, total, all] = await Promise.all([
    db.ring.findMany({
      where,
      orderBy: [...order, { productId: "asc" }],
      skip: (page - 1) * PAGE,
      take: PAGE,
    }),
    db.ring.count({ where }),
    db.ring.findMany({ where: base, select: { shapes: true } }),
  ]);
  const held = new Set(all.flatMap((ring) => ring.shapes));
  return {
    items: items.map(publicRing),
    total,
    more: page * PAGE < total,
    shapes: SHAPES.filter((name) => held.has(name)),
  };
}

const STONE_SORTS = {
  "price-asc": { price: "asc" },
  "price-desc": { price: "desc" },
  "carat-asc": { carat: "asc" },
  "carat-desc": { carat: "desc" },
};

export async function listStones(shop, query) {
  const ring = await findOpenRing(shop, query.get("setting"));
  const base = {
    shop,
    visible: true,
    AND: [
      inStock,
      ...(ring
        ? [
            {
              shape: { in: ring.shapes },
              carat: { gte: ring.minCarat, lte: ring.maxCarat },
            },
          ]
        : []),
    ],
  };
  const any = (values) => (values.length ? { in: values } : undefined);
  const range = (name) => {
    const min = limit(query, `${name}Min`);
    const max = limit(query, `${name}Max`);
    return min === null && max === null
      ? undefined
      : {
          ...(min === null ? {} : { gte: min }),
          ...(max === null ? {} : { lte: max }),
        };
  };
  const where = {
    ...base,
    shape: any(pick(query, "shape", SHAPES)),
    color: any(pick(query, "color", COLORS)),
    clarity: any(pick(query, "clarity", CLARITIES)),
    cut: any(pick(query, "cut", CUTS)),
    origin: any(pick(query, "origin", ORIGINS)),
    carat: range("carat"),
    price: range("price"),
  };
  const page = pageOf(query);
  const groups = (field) => db.diamond.groupBy({ by: [field], where: base });
  const [items, total, ends, ...facets] = await Promise.all([
    db.diamond.findMany({
      where,
      orderBy: [
        sortFrom(STONE_SORTS, query) ?? STONE_SORTS["price-asc"],
        { id: "asc" },
      ],
      skip: (page - 1) * PAGE,
      take: PAGE,
    }),
    db.diamond.count({ where }),
    db.diamond.aggregate({
      where: base,
      _min: { carat: true, price: true },
      _max: { carat: true, price: true },
    }),
    ...["shape", "color", "clarity", "cut", "origin"].map(groups),
  ]);
  const present = (at, field, order) => {
    const found = new Set(facets[at].map((row) => row[field]));
    return order.filter((value) => found.has(value));
  };
  return {
    items: items.map(publicStone),
    total,
    more: page * PAGE < total,
    facets: {
      shape: present(0, "shape", SHAPES),
      color: present(1, "color", COLORS),
      clarity: present(2, "clarity", CLARITIES),
      cut: present(3, "cut", CUTS),
      origin: present(4, "origin", ORIGINS),
      carat: [ends._min.carat, ends._max.carat],
      price: [ends._min.price, ends._max.price],
    },
  };
}

// The setting and diamond named in the page address. Either can be null when
// it was sold or hidden since.
export async function readChoices(shop, query, settings) {
  const [ring, stone] = await Promise.all([
    findOpenRing(shop, query.get("setting")),
    query.get("stone") ? findOpenStone(shop, query.get("stone")) : null,
  ]);
  const breakdowns = {};
  if (ring && settings.showBreakdown && ring.priceMode === "formula") {
    const variants = await db.ringVariant.findMany({
      where: { shop, productId: ring.productId },
      select: { variantId: true, breakdown: true },
    });
    for (const { variantId, breakdown } of variants)
      if (breakdown) breakdowns[variantId.split("/").pop()] = breakdown;
  }
  return {
    setting: ring && { ...publicRing(ring), breakdowns },
    stone: stone && publicStone(stone),
    fits: fits(ring, stone),
  };
}

// Checks the pair again on the server, then makes the diamond buyable.
export async function prepareRing({ shop, gql, body }) {
  const ring = await findOpenRing(
    shop,
    typeof body?.setting === "string" ? body.setting : "",
  );
  if (!ring) throw new ShopperError("setting_gone");
  const variant = await db.ringVariant.findFirst({
    where: {
      shop,
      productId: ring.productId,
      variantId: `gid://shopify/ProductVariant/${String(body.variant ?? "").replace(/\D/g, "")}`,
    },
  });
  if (!variant?.available) throw new ShopperError("setting_gone");
  const stone = await findOpenStone(shop, body.stone);
  if (!stone) throw new ShopperError("stone_gone");
  if (!fits(ring, stone)) throw new ShopperError("no_fit");
  const variantId = await ensureProduct({ shop, gql, diamond: stone });
  return { variant: Number(variantId.split("/").pop()) };
}
