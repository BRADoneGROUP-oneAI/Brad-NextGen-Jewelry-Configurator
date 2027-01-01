// A pretend Shopify store that answers the app's queries from memory.
export function createFakeStore({ currency = "INR", products = [] } = {}) {
  const store = {
    currency,
    products: new Map(),
    calls: [],
    refuse: new Map(),
    before: {},
  };
  let nextId = 900;
  const variant = (row) => ({
    id: row.id.startsWith?.("gid")
      ? row.id
      : `gid://shopify/ProductVariant/${row.id}`,
    title: row.title ?? "Default Title",
    price: Number(row.price).toFixed(2),
    availableForSale: row.available ?? true,
    selectedOptions: Object.entries(
      row.options ?? { Title: "Default Title" },
    ).map(([name, value]) => ({ name, value })),
  });
  for (const product of products)
    store.products.set(`gid://shopify/Product/${product.id}`, {
      id: `gid://shopify/Product/${product.id}`,
      title: product.title,
      handle:
        product.handle ?? product.title.toLowerCase().replaceAll(" ", "-"),
      status: "ACTIVE",
      onlineStoreUrl: "https://test.myshopify.com/x",
      metafields: {},
      variants: product.variants.map(variant),
    });

  const LOCATIONS = { nodes: [{ id: "gid://shopify/Location/1" }] };
  const answers = {
    ShopInfo: () => ({
      shop: {
        id: "gid://shopify/Shop/1",
        name: "Test",
        currencyCode: store.currency,
        ianaTimezone: "Asia/Kolkata",
      },
    }),
    SettingProduct: ({ id, after }) => {
      const product = store.products.get(id);
      if (!product) return { product: null };
      // Pages of two, to prove that paging works
      const start = Number(after ?? 0);
      return {
        product: {
          ...product,
          media: { nodes: [] },
          variants: {
            nodes: product.variants.slice(start, start + 2),
            pageInfo: {
              hasNextPage: start + 2 < product.variants.length,
              endCursor: String(start + 2),
            },
          },
        },
      };
    },
    SaveFit: ({ metafields }) => {
      for (const { ownerId, key, value } of metafields)
        store.products.get(ownerId).metafields[key] = JSON.parse(value);
      return { metafieldsSet: { userErrors: [] } };
    },
    RemoveFit: ({ metafields }) => {
      for (const { ownerId, key } of metafields)
        delete store.products.get(ownerId).metafields[key];
      return { metafieldsDelete: { userErrors: [] } };
    },
    UpdateSettingPrices: ({ productId, variants }) => {
      const userErrors = [];
      variants.forEach(({ id, price }, index) => {
        if (store.refuse.has(id))
          userErrors.push({
            field: ["variants", String(index), "price"],
            message: store.refuse.get(id),
            code: "INVALID",
          });
        else
          store.products
            .get(productId)
            .variants.find((row) => row.id === id).price = price;
      });
      return { productVariantsBulkUpdate: { userErrors } };
    },
    StonePlaces: () => ({
      publications: {
        nodes: [
          {
            id: "gid://shopify/Publication/1",
            catalog: { apps: { nodes: [{ handle: "pos" }] } },
          },
          {
            id: "gid://shopify/Publication/2",
            catalog: { apps: { nodes: [{ handle: "online_store" }] } },
          },
        ],
      },
      locations: LOCATIONS,
    }),
    SaveStoneProduct: ({ input, identifier }) => {
      let product = [...store.products.values()].find(
        (each) => each.handle === identifier.handle,
      );
      if (!product) {
        product = {
          id: `gid://shopify/Product/${(nextId += 1)}`,
          variantId: `gid://shopify/ProductVariant/${nextId}`,
        };
        store.products.set(product.id, product);
      }
      const [row] = input.variants;
      Object.assign(product, {
        title: input.title,
        handle: input.handle,
        status: input.status,
        published: null,
        price: row.price,
        tracked: row.inventoryItem.tracked,
        quantity: row.inventoryQuantities?.[0].quantity ?? 0,
        metafields: Object.fromEntries(
          input.metafields.map(({ key, value }) => [key, JSON.parse(value)]),
        ),
      });
      return {
        productSet: {
          product: {
            id: product.id,
            variants: { nodes: [{ id: product.variantId }] },
          },
          userErrors: [],
        },
      };
    },
    PublishStone: ({ id, input }) => {
      store.products.get(id).published = input[0].publicationId;
      return { publishablePublish: { userErrors: [] } };
    },
    StoneState: ({ id }) => {
      const product = store.products.get(id);
      return {
        product: product && {
          id,
          status: product.status,
          variants: {
            nodes: [
              {
                id: product.variantId,
                price: product.price,
                inventoryQuantity: product.quantity,
                inventoryItem: {
                  id: "gid://shopify/InventoryItem/1",
                  tracked: product.tracked,
                },
              },
            ],
          },
        },
        locations: LOCATIONS,
      };
    },
    UpdateStone: ({ productId, variants }) => {
      Object.assign(store.products.get(productId), {
        price: variants[0].price,
        tracked: variants[0].inventoryItem.tracked,
      });
      return { productVariantsBulkUpdate: { userErrors: [] } };
    },
    SetStoneStatus: ({ product }) => {
      store.products.get(product.id).status = product.status;
      return { productUpdate: { userErrors: [] } };
    },
    SetStoneStock: ({ input }) => {
      const [{ quantity, changeFromQuantity }] = input.quantities;
      const product = [...store.products.values()].find(
        (each) => each.variantId && each.quantity === changeFromQuantity,
      );
      if (!product)
        return {
          inventorySetQuantities: {
            userErrors: [{ message: "The quantity changed" }],
          },
        };
      product.quantity = quantity;
      return { inventorySetQuantities: { userErrors: [] } };
    },
    RingChecks: () => ({
      validations: { nodes: store.rule ? [store.rule] : [] },
      currentAppInstallation: { app: { id: "app" } },
    }),
    AddRingCheck: ({ validation }) => {
      store.rule = {
        id: "rule",
        enabled: validation.enable,
        shopifyFunction: { app: { id: "app" } },
      };
      return { validationCreate: { userErrors: [] } };
    },
    EnableRingCheck: ({ validation }) => {
      store.rule.enabled = validation.enable;
      return { validationUpdate: { userErrors: [] } };
    },
  };

  store.gql = async (query, variables = {}) => {
    const name = /(?:query|mutation)\s+(\w+)/.exec(query)[1];
    store.calls.push(name);
    await store.before[name]?.();
    if (!answers[name]) throw new Error(`The fake store does not know ${name}`);
    return structuredClone(answers[name](variables));
  };
  store.count = (name) => store.calls.filter((call) => call === name).length;
  store.prices = (id) =>
    store.products
      .get(`gid://shopify/Product/${id}`)
      .variants.map((row) => Number(row.price));
  return store;
}
