import test from "node:test";
import assert from "node:assert/strict";
import { cartValidationsGenerateRun } from "../extensions/ring-check/src/cart_validations_generate_run.js";

const setting = { shapes: ["oval"], minCarat: 1, maxCarat: 2 };
const line = (id, product, quantity = 1) => ({
  quantity,
  ringId: id && { value: id },
  merchandise: { __typename: "ProductVariant", product },
});
const ring = (details = setting) => ({
  setting: details && { jsonValue: details },
  stone: null,
});
const stone = (carat = 1.5, shape = "oval") => ({
  setting: null,
  stone: { jsonValue: { shape, carat } },
});
const errors = (...lines) =>
  cartValidationsGenerateRun({
    cart: { lines },
  }).operations[0].validationAdd.errors.map(({ message }) => message);

test("complete rings and ordinary products pass", () => {
  assert.deepEqual(
    errors(line("a", ring()), line("a", stone()), line(null, ring())),
    [],
  );
  assert.deepEqual(errors(), []);
  assert.deepEqual(
    errors({
      quantity: 1,
      ringId: null,
      merchandise: { __typename: "CustomProduct" },
    }),
    [],
  );
});
test("half a ring is refused", () => {
  assert.match(errors(line("a", ring()))[0], /missing/);
  assert.match(errors(line("a", stone()))[0], /missing/);
  assert.match(errors(line("a", ring()), line("b", stone()))[0], /missing/);
});
test("quantities must match", () => {
  assert.match(
    errors(line("a", ring(), 2), line("a", stone()))[0],
    /quantities/,
  );
});
test("a diamond that does not fit is refused", () => {
  assert.match(errors(line("a", ring()), line("a", stone(2.5)))[0], /fit/);
  assert.match(
    errors(line("a", ring()), line("a", stone(1.5, "round")))[0],
    /fit/,
  );
});
test("a ring removed from the app can still be bought with its diamond", () => {
  assert.deepEqual(errors(line("a", ring(null)), line("a", stone())), []);
});
