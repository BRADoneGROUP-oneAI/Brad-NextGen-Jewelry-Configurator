# Ring builder: design

Approved direction (1 Jan 2027): a public Shopify app for jewellers who make rings to order. It keeps the steps of the Tieva theme builder and both ways in: start with a setting, or start with a stone.

## Why
Tieva's builder only works in one theme, with 250 items at most. Existing ring builder apps sell supplier feeds; none of the listings checked price the setting from the live gold rate. This app does: metal + making + side stones + diamond + tax.

## Goals
- The same three steps: setting, diamond, complete ring, in either order, with every choice kept in the page address.
- Works on any Online Store 2.0 theme through a theme app block. No theme code is edited.
- The price shown is the price Shopify charges. Prices live on real Shopify variants; nothing is overridden at checkout.
- Thousands of diamonds, searched on the server.

## Not in this version
Supplier feeds (Nivoda and others), 3D, engraving, earrings and pendants, Excel files (CSV only). The diamond table has what a feed needs, so feeds can be added later.

## Must never happen
- A ring sold at a wrong or stale price without the merchant being told.
- A certified, one-of-one diamond sold twice.
- A ring leaving checkout with a missing or unsuitable diamond.

## Approaches
1. **Real variants plus on-demand diamond products (picked).** Correct tax, discounts, refunds and reports on every plan. Costs a write to Shopify when a diamond is first added to a cart.
2. Cart Transform price override. Changing a line's price is limited to some Shopify plans, so it can't serve a public app.
3. One product per diamond up front (the theme version). Floods the catalogue and is slow to sync.

## How it works
- **Settings** are the merchant's own products, chosen in the app, with the shapes and carats each one holds. Each variant has a metal, purity and weight. The app writes its price, or leaves it alone when the merchant prices rings elsewhere (for example with BRAD NEXTGEN Live Gold Rates).
- **Diamonds** live in the app's database, from a CSV or typed in. A blank quantity means made to order (a price sheet row); a number is real stock.
- **Add to cart** creates an unlisted product for that diamond, then adds the setting with the diamond nested under it. Shopify inventory stops a second sale. A `products/update` webhook marks the diamond sold.
- **Checkout rule** (Shopify Function): every ring needs one setting and one fitting diamond in equal numbers.
- **Rates** come from MetalflowAPI, shared by all stores, or are typed by the merchant. Automatic updates stop when a rate is over 24 hours old or has moved more than 10%.

## Permissions
`write_products` (prices, diamond products), `write_inventory` and `read_locations` (diamond stock), `write_publications` (show the diamond in the online store), `write_validations` (checkout rule), `write_app_proxy` (diamond search on the storefront). No customer or order data.

## Plans
Shopify App Pricing: Starter USD 49 (50 settings, 2,000 diamonds), Growth USD 99 (500 settings, 50,000 diamonds). Limits are our call and live in `app/lib/plans.js`.
