import { parseCsv, toCsv } from "./csv.js";
import { CLARITIES, COLORS, CUTS, ORIGINS, SHAPES } from "./gems.js";
import { roundTo, toNumber } from "./numbers.js";

// Reads diamonds from a CSV file or the diamond form. Both use readDiamond, so
// the rules are the same everywhere.

export const COLUMNS = [
  {
    key: "sku",
    header: "SKU",
    names: ["stock number", "stock no", "stock id", "stock"],
  },
  { key: "origin", header: "Origin", names: ["type", "diamond type"] },
  { key: "shape", header: "Shape", names: [] },
  {
    key: "carat",
    header: "Carat",
    names: ["carats", "weight", "carat weight", "ct"],
  },
  { key: "color", header: "Colour", names: ["color"] },
  { key: "clarity", header: "Clarity", names: [] },
  { key: "cut", header: "Cut", names: ["cut grade"] },
  { key: "price", header: "Price", names: ["total price", "cost", "amount"] },
  {
    key: "perCarat",
    header: "Price per carat",
    names: ["price/ct", "price per ct", "ppc"],
  },
  { key: "quantity", header: "Quantity", names: ["qty"] },
  { key: "lab", header: "Certificate lab", names: ["lab"] },
  {
    key: "certificate",
    header: "Certificate number",
    names: ["certificate", "certificate no", "cert number", "report number"],
  },
  {
    key: "certificateUrl",
    header: "Certificate link",
    names: ["certificate url", "cert url"],
  },
  { key: "image", header: "Image link", names: ["image", "image url"] },
];

export const MAX_ROWS = 50000;

const clean = (text) =>
  String(text ?? "")
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const CUT_ALIASES = {
  ex: "Excellent",
  "3ex": "Excellent",
  id: "Ideal",
  vg: "Very Good",
  g: "Good",
};

function link(value) {
  const text = String(value ?? "").trim();
  if (!text) return { value: "" };
  try {
    const url = new URL(text);
    if (url.protocol === "https:" && text.length <= 2000)
      return { value: url.href };
  } catch {
    // Not a link
  }
  return { error: "must be a link that starts with https://" };
}

// Checks one diamond. Returns { diamond, errors } with errors by field.
export function readDiamond(raw) {
  const errors = {};
  const text = (key, max) =>
    String(raw[key] ?? "")
      .trim()
      .slice(0, max);
  const oneOf = (key, list, label, { required = false, aliases = {} } = {}) => {
    const typed = clean(raw[key]);
    if (!typed) {
      if (required) errors[key] = `Add the ${label}`;
      return "";
    }
    const found =
      list.find((item) => item.toLowerCase() === typed) ?? aliases[typed];
    if (!found)
      errors[key] = `"${text(key, 30)}" is not a ${label} the app knows`;
    return found ?? "";
  };

  const sku = text("sku", 100);
  if (!sku) errors.sku = "Add a SKU";
  const origin = oneOf("origin", ORIGINS, "diamond origin", {
    required: true,
    aliases: {
      "lab grown": "lab",
      labgrown: "lab",
      "lab created": "lab",
      "lab diamond": "lab",
      "lab grown diamond": "lab",
      cvd: "lab",
      hpht: "lab",
      "natural diamond": "natural",
      mined: "natural",
      earth: "natural",
    },
  });
  const shape = oneOf("shape", SHAPES, "shape", {
    required: true,
    aliases: {
      "round brilliant": "round",
      rd: "round",
      "cushion cut": "cushion",
      "emerald cut": "emerald",
      "pear shape": "pear",
      "princess cut": "princess",
    },
  });
  const carat = toNumber(raw.carat);
  if (!(carat > 0 && carat <= 100)) errors.carat = "Add a carat weight above 0";
  const color = oneOf("color", COLORS, "colour", { required: true });
  const clarity = oneOf("clarity", CLARITIES, "clarity", { required: true });
  const cut = oneOf("cut", CUTS, "cut", { aliases: CUT_ALIASES });

  const total = toNumber(raw.price);
  const perCarat = toNumber(raw.perCarat);
  let cost = null;
  if (total !== null) {
    if (total > 0) cost = total;
    else errors.price = "Price must be a number above 0";
  } else if (perCarat !== null) {
    if (perCarat > 0) cost = roundTo(perCarat * (carat || 0), 0.01);
    else errors.perCarat = "Price per carat must be a number above 0";
  } else errors.price = "Add a price";

  const quantity = toNumber(raw.quantity);
  if (
    quantity !== null &&
    !(Number.isInteger(quantity) && quantity >= 0 && quantity <= 100000)
  )
    errors.quantity =
      "Quantity must be a whole number, or blank for made to order";

  const links = {};
  for (const key of ["certificateUrl", "image"]) {
    const { value = "", error } = link(raw[key]);
    links[key] = value;
    if (error) errors[key] = `This ${error}`;
  }
  return {
    errors,
    diamond: {
      sku,
      origin,
      shape,
      carat,
      color,
      clarity,
      cut,
      cost,
      quantity,
      lab: text("lab", 40),
      certificate: text("certificate", 60),
      ...links,
    },
  };
}

// Reads a whole file. Good rows are returned even when others have problems.
export function readSheet(fileText) {
  const rows = parseCsv(fileText).filter((row) =>
    row.some((cell) => cell.trim()),
  );
  if (!rows.length)
    return { diamonds: [], problems: [], fatal: "The file is empty." };
  if (rows.length - 1 > MAX_ROWS)
    return {
      diamonds: [],
      problems: [],
      fatal: `The file has more than ${MAX_ROWS.toLocaleString("en-US")} rows. Split it into smaller files.`,
    };

  const headers = rows[0].map(clean);
  const index = {};
  for (const { key, header, names } of COLUMNS) {
    const at = headers.findIndex(
      (name) =>
        name === clean(header) || name === clean(key) || names.includes(name),
    );
    if (at !== -1) index[key] = at;
  }
  const missing = COLUMNS.filter(
    ({ key }) =>
      ["sku", "origin", "shape", "carat", "color", "clarity"].includes(key) &&
      !(key in index),
  ).map(({ header }) => header);
  if (!("price" in index) && !("perCarat" in index)) missing.push("Price");
  if (missing.length)
    return {
      diamonds: [],
      problems: [],
      fatal: `The file is missing these columns: ${missing.join(", ")}.`,
    };

  const diamonds = new Map();
  const problems = [];
  rows.slice(1).forEach((row, at) => {
    const raw = Object.fromEntries(
      Object.entries(index).map(([key, column]) => [key, row[column]]),
    );
    const { diamond, errors } = readDiamond(raw);
    const messages = Object.values(errors);
    if (diamonds.has(diamond.sku))
      messages.push(`SKU ${diamond.sku} is in the file twice`);
    if (messages.length)
      problems.push({
        line: at + 2,
        sku: diamond.sku,
        message: messages.join(". "),
      });
    else diamonds.set(diamond.sku, diamond);
  });
  return { diamonds: [...diamonds.values()], problems, fatal: null };
}

export const templateCsv = () =>
  toCsv(COLUMNS, [
    {
      sku: "STOCK-001",
      origin: "Natural",
      shape: "Round",
      carat: 1.02,
      color: "F",
      clarity: "VS1",
      cut: "Excellent",
      price: 450000,
      quantity: 1,
      lab: "GIA",
      certificate: "1234567890",
    },
    {
      sku: "ORDER-OVAL-1.5",
      origin: "Lab-grown",
      shape: "Oval",
      carat: 1.5,
      color: "E",
      clarity: "VVS2",
      perCarat: 40000,
    },
  ]);
