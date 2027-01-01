import { metalLabel } from "./metals.js";
import { roundTo } from "./numbers.js";

const share = (percent) => (percent ?? 0) / 100;

// A ring's weight at this size. Rings get heavier as they get bigger.
export function weightAtSize(weight, size, { baseSize, gramsPerSize } = {}) {
  if (!(weight > 0)) return null;
  if (size === null || !baseSize || !gramsPerSize) return weight;
  const adjusted = roundTo(weight + (size - baseSize) * gramsPerSize, 0.001);
  return adjusted > 0 ? adjusted : null;
}

// The price of a setting, without its diamond.
// `variant` is { metal, weight, making, sideStones }. A blank making uses the
// store's own. Returns { ok: true, price, rows } or { ok: false, problem }.
// The rows always add up to the price exactly.
export function priceSetting(variant, { rates, settings }) {
  if (!variant.metal) return fail("Choose the metal");
  if (!(variant.weight > 0)) return fail("Add the metal weight");
  const rate = rates?.[variant.metal];
  if (!(rate > 0))
    return fail(`There is no rate for ${metalLabel(variant.metal)}`);

  const metal = rate * variant.weight;
  const wastage = metal * share(settings.wastagePct);
  const makingRate = variant.making ?? settings.making;
  const making =
    settings.makingUnit === "percent"
      ? metal * share(makingRate)
      : makingRate * variant.weight;
  const sideStones = variant.sideStones ?? 0;
  const cost = metal + wastage + making + sideStones;
  const beforeTax = cost * (1 + share(settings.markupPct));
  const taxRate = settings.taxEnabled ? share(settings.taxPct) : 0;
  const price = roundTo(beforeTax * (1 + taxRate), settings.priceStep);
  if (!(price > 0) || !Number.isFinite(price))
    return fail("The price came out as zero. Check the numbers");

  // Rounding and markup belong to the making row, so the rows match the price.
  const unit = Math.min(settings.priceStep, 1);
  const tax = roundTo((price * taxRate) / (1 + taxRate), unit);
  const rows = [
    {
      key: "metal",
      label: metalLabel(variant.metal),
      amount: roundTo(metal, unit),
      weight: variant.weight,
    },
  ];
  if (sideStones > 0)
    rows.push({
      key: "side",
      label: "Side stones",
      amount: roundTo(sideStones, unit),
    });
  const listed = rows.reduce((sum, row) => sum + row.amount, 0);
  const rest = roundTo(price - tax - listed, 0.01);
  if (rest !== 0)
    rows.push({ key: "making", label: "Making charges", amount: rest });
  if (tax !== 0) rows.push({ key: "tax", label: "Tax", amount: tax });
  return { ok: true, price, rows };
}

const fail = (problem) => ({ ok: false, problem });

// What one diamond sells for: cost, then markup, then tax.
export const diamondFactor = (settings) =>
  (1 + share(settings.diamondMarkupPct)) *
  (settings.taxEnabled ? 1 + share(settings.taxPct) : 1);

export const priceDiamond = (cost, settings) =>
  roundTo(cost * diamondFactor(settings), settings.priceStep);
