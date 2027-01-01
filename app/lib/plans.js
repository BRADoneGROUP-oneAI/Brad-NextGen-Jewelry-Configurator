// Plans sold through Shopify App Pricing. Each key must match the plan's handle
// in the Partner Dashboard. Plans differ only in size, so every feature works
// on both.
export const PLANS = {
  starter: {
    id: "starter",
    label: "Starter",
    monthly: 49,
    rings: 50,
    diamonds: 2000,
  },
  growth: {
    id: "growth",
    label: "Growth",
    monthly: 99,
    rings: 500,
    diamonds: 50000,
  },
};

export const planForHandle = (handle) => {
  const key = String(handle ?? "").toLowerCase();
  return Object.hasOwn(PLANS, key) ? PLANS[key] : null;
};
