// Metals, gold purities and the rate keys used across the app.

export const KARATS = [24, 22, 18, 14, 10, 9];

export const PURITY_PERCENT = {
  24: 100,
  22: 91.667,
  18: 75,
  14: 58.334,
  10: 41.667,
  9: 37.5,
};

export const METALS = ["gold", "silver", "platinum"];

// Every choice in the metal dropdown, such as { key: "gold18", label: "18K gold" }
export const METAL_CHOICES = [
  ...KARATS.map((karat) => ({ key: `gold${karat}`, label: `${karat}K gold` })),
  { key: "silver", label: "Silver" },
  { key: "platinum", label: "Platinum" },
];

export const isMetalKey = (key) =>
  METAL_CHOICES.some((choice) => choice.key === key);

export const metalLabel = (key) =>
  METAL_CHOICES.find((choice) => choice.key === key)?.label ?? key;

// Reads the metal from a variant's options, such as "18K Yellow Gold" or
// "PT950". Returns null when it is not clear, so the merchant chooses.
export function detectMetal(options) {
  const text = Object.entries(options)
    .filter(([name]) => !/size/i.test(name))
    .map(([, value]) => value)
    .join(" ")
    .toLowerCase();
  if (/platinum|\bpt ?9\d\d\b/.test(text)) return "platinum";
  const karat = Number(
    /\b(\d{1,2})\s*(?:k|kt|ct|karat|carat)\b/.exec(text)?.[1],
  );
  if (KARATS.includes(karat)) return `gold${karat}`;
  if (/silver|\b925\b/.test(text)) return "silver";
  return null;
}

// The ring size as a number, or null for letters and rings without sizes.
export function ringSize(options) {
  const entry = Object.entries(options).find(([name]) => /size/i.test(name));
  const match = /^\D*(\d+(?:\.\d+)?)\s*(1\/2|½)?\D*$/.exec(entry?.[1] ?? "");
  return match ? Number(match[1]) + (match[2] ? 0.5 : 0) : null;
}
