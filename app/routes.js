import { index, route } from "@react-router/dev/routes";

export default [
  route("webhooks/app/uninstalled", "routes/webhooks.uninstalled.js"),
  route("webhooks/app/scopes_update", "routes/webhooks.scopes.js"),
  route("webhooks/products", "routes/webhooks.products.js"),
  route("webhooks/compliance", "routes/webhooks.compliance.js"),
  route("proxy/*", "routes/proxy.js"),
  route("auth/login", "routes/login.jsx"),
  route("auth/*", "routes/auth.jsx"),
  index("routes/index.js"),
  route("app", "routes/app.jsx", { id: "app" }, [
    index("routes/home.jsx"),
    route("rings", "routes/rings.jsx"),
    route("rings/:id", "routes/ring.jsx"),
    route("diamonds", "routes/diamonds.jsx"),
    route("diamonds/import", "routes/diamonds.import.jsx"),
    route("diamonds/template", "routes/diamonds.template.js"),
    route("diamonds/:id", "routes/diamond.jsx"),
    route("pricing", "routes/pricing.jsx"),
    route("plan", "routes/plan.jsx"),
  ]),
];
