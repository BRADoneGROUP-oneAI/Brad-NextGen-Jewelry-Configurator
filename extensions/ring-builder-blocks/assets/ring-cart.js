// Keeps a ring's setting and diamond together in the cart on any theme. Shopify
// already removes the diamond with its setting; this covers the other cases.
// The checkout rule is the real guard, so this only saves the shopper a stop.
(() => {
  if (window.ringBuilderCart) return;
  window.ringBuilderCart = true;
  const root = window.Shopify?.routes?.root || "/";
  let busy = false;
  let again = false;

  async function match() {
    if (busy) {
      again = true;
      return;
    }
    busy = true;
    try {
      const cart = await (await fetch(`${root}cart.js`)).json();
      const rings = new Map();
      for (const item of cart.items) {
        const id = item.properties?._ring_id;
        if (id) rings.set(id, [...(rings.get(id) || []), item]);
      }
      const updates = {};
      for (const lines of rings.values()) {
        const target =
          lines.length < 2 ? 0 : Math.min(...lines.map((line) => line.quantity));
        for (const line of lines)
          if (line.quantity !== target) updates[line.key] = target;
      }
      if (!Object.keys(updates).length) return;
      const response = await fetch(`${root}cart/update.js`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ updates }),
      });
      // Every theme draws its own cart, so a reload is the one refresh that
      // always works.
      if (response.ok) location.reload();
    } catch (error) {
      console.error("[ring-builder]", error);
    } finally {
      busy = false;
      if (again) {
        again = false;
        match();
      }
    }
  }

  // Sees cart changes without touching the theme's own requests.
  try {
    new PerformanceObserver((list) => {
      if (
        list
          .getEntries()
          .some((entry) => /\/cart\/(change|update)(\.js)?(\?|$)/.test(entry.name))
      )
        match();
    }).observe({ type: "resource" });
  } catch {
    // Older browsers: the cart page check below still runs
  }
  if (/\/cart\/?$/.test(location.pathname)) match();
})();
