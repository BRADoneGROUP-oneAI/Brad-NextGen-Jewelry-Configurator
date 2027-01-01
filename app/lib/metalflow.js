// Reads MetalflowAPI (metalflowapi.com) responses and turns them into the rates
// the app saves, in INR per gram.

export const BASE = "INR";

// MetalflowAPI gives the international price. Gold, silver and platinum sold in
// India also carry import duty and a small local premium, both in % here. The premiums
// bring the result level with IBJA's evening rate, from evenings between 21 and
// 30 Dec 2026. IBJA has no palladium rate, so that stays international.
const INDIA = {
  gold: { duty: 15, premium: 0.6 },
  silver: { duty: 15, premium: 2.4 },
  platinum: { duty: 15.4, premium: 8.2 },
};

// Reads a percentage from the hosting settings. A blank or unlikely value uses
// the default, because one typing mistake would change every store's prices.
function readPercent(text, min, max, fallback) {
  const value = Number(text);
  return text?.trim() && value >= min && value <= max ? value : fallback;
}

// The % to add to the international price for each metal.
export function indiaAdditions(env = {}) {
  const total = (metal) => {
    const name = `INDIA_${metal.toUpperCase()}`;
    const { duty, premium } = INDIA[metal];
    return (
      readPercent(env[`${name}_DUTY`], 0, 50, duty) +
      readPercent(env[`${name}_PREMIUM`], -10, 10, premium)
    );
  };
  return {
    gold: total("gold"),
    silver: total("silver"),
    platinum: total("platinum"),
  };
}

const usable = (value) => typeof value === "number" && value > 0;

// `list` is every metal per gram. That request always answers in USD, EUR and
// GBP, whatever currency it is asked for. `gold` maps a currency code to the
// gold price per gram in it, which gives the exchange rate. A currency that is
// not available is null.
//
// Returns null when there is no gold price in USD or INR to work from.
export function readMetalflow({ list, gold }, additions = indiaAdditions()) {
  const rows = Array.isArray(list?.data) ? list.data : [];
  const inDollars = {};
  const goldIn = {};
  for (const { metal, currency, price } of rows) {
    if (!usable(price)) continue;
    if (currency === "USD") inDollars[metal] = price;
    if (metal === "Gold") goldIn[currency] = price;
  }
  for (const [code, body] of Object.entries(gold)) {
    const matches =
      body?.metal === "Gold" && body.currency === code && body.unit === "g";
    if (matches && usable(body.price)) goldIn[code] = body.price;
    else goldIn[code] ??= null;
  }
  if (list?.unit !== "g" || !goldIn.USD || !goldIn[BASE]) return null;

  const rupees = goldIn[BASE] / goldIn.USD;
  const metals = {};
  for (const metal of ["Gold", "Silver", "Platinum", "Palladium"])
    if (inDollars[metal])
      metals[metal.toLowerCase()] = inDollars[metal] * rupees;
  // Stores already have the Indian market rate saved in their settings as
  // "ibja", so its rates keep that name.
  for (const metal of Object.keys(INDIA))
    if (metals[metal])
      metals[`ibja_${metal}`] = metals[metal] * (1 + additions[metal] / 100);

  // How much one unit of each currency is worth in rupees
  const currencies = {};
  for (const [code, price] of Object.entries(goldIn))
    currencies[code] = price ? goldIn[BASE] / price : null;

  // When the market price was taken, not when the request was answered. An
  // unreadable time counts as very old, which stops updates.
  const times = [...rows, gold[BASE]].map((row) =>
    Date.parse(row?.source_timestamp),
  );
  const oldest = Math.min(...times);
  return {
    base: BASE,
    metals,
    currencies,
    ratesAt: new Date(oldest > 0 ? oldest : 0),
  };
}
