import { KARATS, PURITY_PERCENT, METALS } from "./metals.js";
import { roundDecimals } from "./numbers.js";

export const MAX_MOVE_PERCENT = 10;
export const MAX_RATE_AGE_HOURS = 24;

const usable = (value) => typeof value === "number" && value > 0;

// The rate per gram in the store's currency, or null. Never falls back to the
// other source: Indian and international rates differ by about 15%.
function marketRate(snapshot, metal, source, currency) {
  const value =
    snapshot?.metals?.[source === "india" ? `ibja_${metal}` : metal];
  if (!usable(value)) return null;
  if (currency === snapshot.base) return value;
  const perUnit = snapshot.currencies?.[currency];
  return usable(perUnit) ? value / perUnit : null;
}

// Every rate the store uses, such as { gold24, gold22, gold18, silver }.
export function resolveRates({ snapshot, settings, currency }) {
  const rates = {};
  for (const metal of METALS) {
    const key = metal === "gold" ? "gold24" : metal;
    const rate =
      settings.rateSource === "manual"
        ? settings.manualRates[key]
        : marketRate(snapshot, metal, settings.rateSource, currency);
    if (!usable(rate)) continue;
    const adjust =
      settings.rateSource === "manual" ? 1 : 1 + settings.rateMarkupPct / 100;
    rates[key] = roundDecimals(rate * adjust, 2);
  }
  if (rates.gold24)
    for (const karat of KARATS)
      rates[`gold${karat}`] = roundDecimals(
        (rates.gold24 * PURITY_PERCENT[karat]) / 100,
        2,
      );
  return rates;
}

// Why an update must stop, or null when it is safe. `review` means a person
// has to confirm; otherwise the next run tries again by itself.
// `used` is the set of rate keys the store's rings need.
export function rateProblem({
  snapshot,
  rates,
  previous,
  used,
  settings,
  accepted = false,
  now = Date.now(),
}) {
  const missing = [...used].filter((key) => !usable(rates[key]));
  if (missing.length)
    return {
      review: false,
      message:
        "Some metal rates are missing, so prices were left as they are. Add your own rates on the Pricing page, or try again later.",
    };
  if (settings.rateSource === "manual") return null;
  const age = now - new Date(snapshot?.ratesAt ?? 0).getTime();
  if (used.size && !(age <= MAX_RATE_AGE_HOURS * 3600000))
    return {
      review: false,
      message: `The live rates are more than ${MAX_RATE_AGE_HOURS} hours old, so prices were left as they are.`,
    };
  if (accepted) return null;
  for (const key of used) {
    if (!usable(previous?.[key])) continue;
    const move = ((rates[key] - previous[key]) / previous[key]) * 100;
    if (Math.abs(move) > MAX_MOVE_PERCENT)
      return {
        review: true,
        message: `A metal rate moved ${move > 0 ? "up" : "down"} ${Math.abs(move).toFixed(1)}% since the last update, which is unusual. Check the rates, then update prices yourself.`,
      };
  }
  return null;
}
