import test from "node:test";
import assert from "node:assert/strict";
import {
  readDiamond,
  readSheet,
  templateCsv,
} from "../app/lib/diamondSheet.js";
import { fits } from "../app/lib/gems.js";
import { detectMetal, ringSize } from "../app/lib/metals.js";
import { planForHandle } from "../app/lib/plans.js";
import {
  priceDiamond,
  priceSetting,
  weightAtSize,
} from "../app/lib/pricing.js";
import { rateProblem, resolveRates } from "../app/lib/rates.js";
import { defaultSettings, parseSettings } from "../app/lib/settings.js";

const settings = (changes) => ({
  ...defaultSettings("INR"),
  making: 12,
  ...changes,
});
const sum = (rows) =>
  Math.round(rows.reduce((total, row) => total + row.amount, 0) * 100) / 100;

test("a setting costs metal, making and tax", () => {
  const { price, rows } = priceSetting(
    { metal: "gold18", weight: 4, making: null, sideStones: null },
    { rates: { gold18: 10000 }, settings: settings() },
  );
  // 40,000 + 12% = 44,800, + 3% tax = 46,144
  assert.equal(price, 46144);
  assert.equal(sum(rows), price);
});

test("the rows add up to the price for awkward numbers", () => {
  for (let i = 1; i < 400; i += 1) {
    const result = priceSetting(
      {
        metal: "gold14",
        weight: 1 + i * 0.137,
        making: i % 3 ? null : i % 40,
        sideStones: i % 2 ? i * 13.37 : null,
      },
      {
        rates: { gold14: 61.37 + i * 3.11 },
        settings: settings({
          priceStep: [0.01, 1, 5, 10, 100][i % 5],
          markupPct: i % 7,
          wastagePct: i % 4,
          makingUnit: i % 2 ? "gram" : "percent",
        }),
      },
    );
    assert.ok(result.ok);
    assert.equal(sum(result.rows), result.price, `case ${i}`);
  }
});

test("a setting without a metal, weight or rate has no price", () => {
  const context = { rates: { gold18: 1 }, settings: settings() };
  assert.equal(priceSetting({ metal: null, weight: 2 }, context).ok, false);
  assert.equal(
    priceSetting({ metal: "gold18", weight: null }, context).ok,
    false,
  );
  assert.equal(priceSetting({ metal: "silver", weight: 2 }, context).ok, false);
});

test("weight follows ring size", () => {
  const rule = { baseSize: 6, gramsPerSize: 0.1 };
  assert.equal(weightAtSize(4, 8, rule), 4.2);
  assert.equal(weightAtSize(4, 5, rule), 3.9);
  assert.equal(weightAtSize(4, null, rule), 4);
  assert.equal(weightAtSize(4, 8, {}), 4);
});

test("a diamond costs cost, markup and tax", () => {
  assert.equal(
    priceDiamond(100000, settings({ diamondMarkupPct: 20 })),
    123600,
  );
});

test("a stone fits by shape and carat, ends included", () => {
  const ring = { shapes: ["oval"], minCarat: 1, maxCarat: 2 };
  assert.equal(fits(ring, { shape: "oval", carat: 1 }), true);
  assert.equal(fits(ring, { shape: "oval", carat: 2 }), true);
  assert.equal(fits(ring, { shape: "oval", carat: 2.01 }), false);
  assert.equal(fits(ring, { shape: "round", carat: 1.5 }), false);
  assert.equal(fits(null, { shape: "round", carat: 1.5 }), false);
  assert.equal(
    fits(
      { shapes: ["round"], minCarat: null, maxCarat: null },
      { shape: "round", carat: 1 },
    ),
    false,
  );
});

test("metal and size are read from options", () => {
  assert.equal(
    detectMetal({ Metal: "18K Rose Gold", "Ring size": "14" }),
    "gold18",
  );
  assert.equal(detectMetal({ Metal: "Platinum" }), "platinum");
  assert.equal(detectMetal({ Metal: "Rose" }), null);
  assert.equal(ringSize({ "Ring size": "6.5" }), 6.5);
  assert.equal(ringSize({ Metal: "18K" }), null);
});

test("rates: sources never mix, and other purities follow 24K", () => {
  const snapshot = {
    base: "INR",
    ratesAt: new Date(),
    metals: { gold: 10000, ibja_gold: 12000 },
    currencies: { INR: 1, USD: 100 },
  };
  const rate = (rateSource, currency) =>
    resolveRates({ snapshot, settings: settings({ rateSource }), currency })
      .gold24;
  assert.equal(rate("india", "INR"), 12000);
  assert.equal(rate("international", "INR"), 10000);
  assert.equal(rate("international", "USD"), 100);
  assert.equal(rate("international", "EUR"), undefined);
});

test("rates: old, missing and jumpy rates stop an update", () => {
  const base = {
    rates: { gold18: 110 },
    previous: { gold18: 100 },
    used: new Set(["gold18"]),
    settings: settings(),
  };
  const fresh = { ratesAt: new Date() };
  assert.equal(rateProblem({ ...base, snapshot: fresh }), null);
  assert.equal(
    rateProblem({ ...base, rates: { gold18: 111 }, snapshot: fresh }).review,
    true,
  );
  assert.equal(
    rateProblem({
      ...base,
      rates: { gold18: 111 },
      snapshot: fresh,
      accepted: true,
    }),
    null,
  );
  assert.equal(
    rateProblem({ ...base, rates: {}, snapshot: fresh, accepted: true }).review,
    false,
  );
  const old = { ratesAt: new Date(Date.now() - 25 * 3600000) };
  assert.equal(
    rateProblem({ ...base, snapshot: old, accepted: true }).review,
    false,
  );
});

test("the template imports without problems", () => {
  const { diamonds, problems, fatal } = readSheet(templateCsv());
  assert.equal(fatal, null);
  assert.deepEqual(problems, []);
  assert.equal(diamonds.length, 2);
  assert.equal(diamonds[1].cost, 60000);
  assert.equal(diamonds[1].quantity, null);
  assert.equal(diamonds[1].origin, "lab");
});

test("a sheet reports bad rows by line and keeps good ones", () => {
  const { diamonds, problems } = readSheet(
    'Stock No,Type,Shape,Weight,Color,Clarity,Total Price\nA,Lab Grown,RD,1.0,F,VS1,"1,000"\nB,Natural,Blob,1,F,VS1,5\nA,Natural,Oval,1,F,VS1,5\n',
  );
  assert.deepEqual(
    diamonds.map(({ sku, cost }) => [sku, cost]),
    [["A", 1000]],
  );
  assert.deepEqual(
    problems.map(({ line }) => line),
    [3, 4],
  );
  assert.match(readSheet("SKU,Shape\nA,Round").fatal, /missing these columns/);
  assert.match(readSheet("").fatal, /empty/);
});

test("only https links are kept", () => {
  assert.ok(
    readDiamond({ certificateUrl: "javascript:alert(1)" }).errors
      .certificateUrl,
  );
  assert.ok(readDiamond({ image: "http://x.com/a.jpg" }).errors.image);
});

test("pricing form: limits, blanks and switches", () => {
  const form = new FormData();
  for (const [key, value] of Object.entries({
    rateSource: "manual",
    gold24: "",
    taxPct: "90",
    making: "10",
    makingUnit: "gram",
    priceStep: "10",
    intervalMinutes: "60",
  }))
    form.set(key, value);
  const { settings: saved, errors } = parseSettings(form, settings());
  assert.deepEqual(Object.keys(errors).sort(), ["gold24", "taxPct"]);
  assert.equal(saved.auto, false);
  assert.equal(saved.making, 10);
});

test("plans are found by handle only", () => {
  assert.equal(planForHandle("Growth").id, "growth");
  assert.equal(planForHandle("constructor"), null);
});
