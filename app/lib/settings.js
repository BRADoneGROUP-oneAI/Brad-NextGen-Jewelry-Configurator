import { toNumber } from "./numbers.js";

// What a merchant can change on the Pricing page.

const NO_CENTS = new Set([
  "INR",
  "JPY",
  "KRW",
  "VND",
  "CLP",
  "ISK",
  "HUF",
  "TWD",
]);

export const RATE_SOURCES = ["india", "international", "manual"];
export const INTERVALS = [60, 120, 360, 720, 1440];

export function defaultSettings(currency) {
  return {
    rateSource: currency === "INR" ? "india" : "international",
    manualRates: { gold24: null, silver: null, platinum: null },
    rateMarkupPct: 0,
    auto: true,
    intervalMinutes: 120,
    makingUnit: "percent",
    making: 0,
    wastagePct: 0,
    markupPct: 0,
    diamondMarkupPct: 0,
    taxEnabled: currency === "INR",
    taxPct: currency === "INR" ? 3 : 0,
    priceStep: NO_CENTS.has(currency) ? 1 : 0.01,
    showBreakdown: false,
  };
}

export const withDefaults = (saved, currency) => {
  const base = defaultSettings(currency);
  return {
    ...base,
    ...saved,
    manualRates: { ...base.manualRates, ...saved?.manualRates },
  };
};

const PERCENTS = {
  rateMarkupPct: [-50, 200, "Rate adjustment"],
  wastagePct: [0, 100, "Wastage"],
  markupPct: [0, 1000, "Ring markup"],
  diamondMarkupPct: [0, 1000, "Diamond markup"],
  taxPct: [0, 50, "Tax"],
};

// Reads the Pricing form. Returns { settings, errors }.
export function parseSettings(form, current) {
  const errors = {};
  const settings = { ...current, manualRates: { ...current.manualRates } };

  const source = String(form.get("rateSource") ?? "");
  if (RATE_SOURCES.includes(source)) settings.rateSource = source;
  else errors.rateSource = "Choose where rates come from";

  for (const key of ["gold24", "silver", "platinum"]) {
    const value = toNumber(form.get(key));
    if (value !== null && !(value > 0)) errors[key] = "Enter a number above 0";
    else settings.manualRates[key] = value;
  }
  if (source === "manual" && !settings.manualRates.gold24 && !errors.gold24)
    errors.gold24 = "Enter today's rate";

  for (const [key, [min, max, label]] of Object.entries(PERCENTS)) {
    const value = toNumber(form.get(key)) ?? 0;
    if (!(value >= min && value <= max))
      errors[key] = `${label} must be from ${min} to ${max}`;
    else settings[key] = value;
  }
  const unit = String(form.get("makingUnit") ?? "");
  settings.makingUnit = unit === "gram" ? "gram" : "percent";
  const making = toNumber(form.get("making")) ?? 0;
  if (!(making >= 0) || (settings.makingUnit === "percent" && making > 500))
    errors.making = "Enter a valid making charge";
  else settings.making = making;

  const step = toNumber(form.get("priceStep"));
  if ([0.01, 1, 5, 10, 50, 100].includes(step)) settings.priceStep = step;
  else errors.priceStep = "Choose how to round prices";
  const interval = toNumber(form.get("intervalMinutes"));
  if (INTERVALS.includes(interval)) settings.intervalMinutes = interval;

  settings.auto = form.get("auto") !== null;
  settings.taxEnabled = form.get("taxEnabled") !== null;
  settings.showBreakdown = form.get("showBreakdown") !== null;
  return { settings, errors };
}
