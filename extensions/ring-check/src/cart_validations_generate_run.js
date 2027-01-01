import { fits } from "../../../app/lib/gems.js";

const MESSAGES = {
  incomplete:
    "A ring in your cart is missing its setting or its diamond. Remove it and build the ring again.",
  quantity:
    "Each ring needs one diamond. Make the quantities of the setting and its diamond the same.",
  noFit:
    "A diamond in your cart doesn't fit its setting. Remove the ring and build it again.",
};

// Every ring from the builder carries a ring ID on both of its lines. Lines
// without one, such as a wedding band, are none of this rule's business.
export function cartValidationsGenerateRun(input) {
  const rings = new Map();
  for (const line of input.cart.lines) {
    const id = line.ringId?.value;
    if (!id) continue;
    const ring = rings.get(id) ?? { settings: [], stones: [] };
    const product = line.merchandise.product;
    if (product?.stone)
      ring.stones.push({ line, details: product.stone.jsonValue });
    else ring.settings.push({ line, details: product?.setting?.jsonValue });
    rings.set(id, ring);
  }

  const problems = new Set();
  for (const { settings, stones } of rings.values()) {
    if (settings.length !== 1 || stones.length !== 1)
      problems.add("incomplete");
    else if (settings[0].line.quantity !== stones[0].line.quantity)
      problems.add("quantity");
    // A product taken out of the app has no fit details left to compare
    else if (
      settings[0].details &&
      !fits(settings[0].details, stones[0].details)
    )
      problems.add("noFit");
  }
  return {
    operations: [
      {
        validationAdd: {
          errors: [...problems].map((key) => ({
            message: MESSAGES[key],
            target: "$.cart",
          })),
        },
      },
    ],
  };
}
