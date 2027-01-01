# Ring Builder

A Shopify app for jewellers who make rings to order. Shoppers pair a ring setting with a diamond that fits it, and both go to the cart together. Setting prices follow the live gold rate.

## How it works

1. **Choose the first piece.** The shopper starts with a setting or a stone. The merchant can fix this or let the shopper decide. Links ending in `?rb_start=setting` or `?rb_start=stone` always win.
2. **Choose the second piece.** Only items that fit are listed, by shape and carat.
3. **Complete the ring.** Setting and diamond are added as two linked cart lines.

| Part                                                | Where                                                      |
| --------------------------------------------------- | ---------------------------------------------------------- |
| Prices: metal + making + side stones + markup + tax | `app/lib/pricing.js`                                       |
| Which diamonds fit which ring                       | `app/lib/gems.js`                                          |
| Storefront search and add to cart                   | `app/services/storefront.server.js`, `app/routes/proxy.js` |
| Price updates (run inside the web server)           | `app/services/priceUpdate.server.js`, `worker.server.js`   |
| Theme blocks                                        | `extensions/ring-builder-blocks`                           |
| Checkout rule: no half rings, no bad fits           | `extensions/ring-check`                                    |

- A diamond becomes a Shopify product only when a shopper first adds it. It is unlisted, so it stays out of search and collections.
- From then on Shopify's stock is the truth. An import never puts a sold diamond back on sale; editing it by hand does.
- Price updates stop and wait for the merchant if a rate moves more than 10%, and skip if rates are over 24 hours old.
- New rings use their Shopify price, which this app never changes, so a gold rate app can keep it up to date. A ring can be switched to live pricing by this app instead; only those rings need METALFLOW_API_KEY.
- No customer or order data is stored.

## Run it

Needs Node 22.20+ and a Postgres database of its own.

```
cp .env.example .env    # fill in DATABASE_URL, DIRECT_URL and METALFLOW_API_KEY
npm install
npm run setup           # creates the tables
npm run dev             # the Shopify CLI supplies the app's secret
```

`npm test` and `npm run lint` need no database or store.

## Before going live

1. Host it (the Dockerfile works on Railway) and set every variable in `.env.example`.
2. Check that the address in `shopify.app.toml` is the hosting address, then run `npm run deploy`.
3. In the Partner Dashboard, create plans with the handles `starter` and `growth`, then set the four billing variables. Until then every store gets the Growth limits for free.
