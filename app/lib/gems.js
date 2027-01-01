// Diamond details and the fit rule. Used by the server, the admin and the
// checkout function, so they can never disagree about what fits.

export const SHAPES = [
  "round",
  "oval",
  "princess",
  "cushion",
  "emerald",
  "pear",
  "marquise",
  "radiant",
  "asscher",
  "heart",
];
export const COLORS = ["D", "E", "F", "G", "H", "I", "J", "K", "L", "M"];
export const CLARITIES = [
  "FL",
  "IF",
  "VVS1",
  "VVS2",
  "VS1",
  "VS2",
  "SI1",
  "SI2",
  "I1",
];
export const CUTS = ["Ideal", "Excellent", "Very Good", "Good"];
export const ORIGINS = ["natural", "lab"];
export const ORIGIN_LABELS = { natural: "Natural", lab: "Lab-grown" };

export const capital = (text) =>
  text ? text.charAt(0).toUpperCase() + text.slice(1) : "";

// True when the setting is made for this diamond. Anything unknown is a no:
// a ring that can't be made must never be sold.
export function fits(setting, stone) {
  if (!setting || !stone) return false;
  const { shapes, minCarat, maxCarat } = setting;
  return (
    Array.isArray(shapes) &&
    shapes.includes(stone.shape) &&
    typeof minCarat === "number" &&
    typeof maxCarat === "number" &&
    typeof stone.carat === "number" &&
    stone.carat >= minCarat &&
    stone.carat <= maxCarat
  );
}

// "1.20 ct Round"
export const stoneName = (stone) =>
  `${stone.carat.toFixed(2)} ct ${capital(stone.shape)}`;

// "1.20 ct Round, D, VVS1, Lab-grown"
export const stoneSummary = (stone) =>
  [stoneName(stone), stone.color, stone.clarity, ORIGIN_LABELS[stone.origin]]
    .filter(Boolean)
    .join(", ");
