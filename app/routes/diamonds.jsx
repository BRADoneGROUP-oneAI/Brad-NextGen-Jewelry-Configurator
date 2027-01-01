import { useEffect, useRef, useState } from "react";
import { Form, useLoaderData, useNavigation, useSubmit } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { Select, on, useFormChange } from "../components/ui";
import db from "../db.server";
import { ORIGIN_LABELS, stoneName } from "../lib/gems";
import { formatCount, formatMoney } from "../lib/numbers";
import { appContext } from "../services/context.server";
import { inStock } from "../services/diamonds.server";

const PAGE = 50;
const STATES = {
  all: {},
  showing: { visible: true, ...inStock },
  sold: { visible: true, quantity: 0 },
  hidden: { visible: false },
};

export const loader = async ({ request }) => {
  const { shop, plan } = await appContext(request);
  const query = new URL(request.url).searchParams;
  const search = (query.get("search") ?? "").trim().slice(0, 100);
  const state = Object.hasOwn(STATES, query.get("state") ?? "")
    ? query.get("state")
    : "all";
  const page = Math.max(1, Number.parseInt(query.get("page"), 10) || 1);
  const where = {
    shop: shop.shop,
    ...STATES[state],
    ...(search
      ? {
          AND: {
            OR: ["sku", "certificate"].map((field) => ({
              [field]: { contains: search, mode: "insensitive" },
            })),
          },
        }
      : {}),
  };
  const [diamonds, total, used] = await Promise.all([
    db.diamond.findMany({
      where,
      orderBy: { id: "desc" },
      skip: (page - 1) * PAGE,
      take: PAGE,
    }),
    db.diamond.count({ where }),
    db.diamond.count({ where: { shop: shop.shop } }),
  ]);
  return {
    page,
    search,
    state,
    used,
    limit: plan.diamonds,
    more: page * PAGE < total,
    diamonds: diamonds.map((diamond) => ({
      id: diamond.id,
      sku: diamond.sku,
      name: stoneName(diamond),
      grade: [
        diamond.color,
        diamond.clarity,
        ORIGIN_LABELS[diamond.origin],
      ].join(", "),
      quantity: diamond.quantity,
      visible: diamond.visible,
      price: formatMoney(diamond.price, shop.currency),
    })),
  };
};

export default function Diamonds() {
  const { diamonds, page, more, search, state, used, limit } = useLoaderData();
  const submit = useSubmit();
  const formRef = useRef(null);
  const loading = useNavigation().state !== "idle";
  const [startingSearch] = useState(search);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  useFormChange(formRef, (form, event) => {
    clearTimeout(timer.current);
    const find = () => {
      const body = new FormData(form);
      if (body.get("search") !== search || body.get("state") !== state)
        submit(body, { method: "get", replace: true });
    };
    if (event.type === "change") find();
    else timer.current = setTimeout(find, 400);
  });
  const go = (to) => submit({ search, state, page: to }, { method: "get" });

  if (!used)
    return (
      <s-page heading="Diamonds">
        <s-section accessibilityLabel="No diamonds yet">
          <s-stack alignItems="center" gap="base" padding="large">
            <s-heading>Add your diamonds</s-heading>
            <s-text color="subdued">
              Use them for stones you hold, and for stones you order when a ring
              is bought.
            </s-text>
            <s-stack direction="inline" gap="small-200">
              <s-button variant="primary" href="/app/diamonds/import">
                Import a CSV file
              </s-button>
              <s-button href="/app/diamonds/new">Add one diamond</s-button>
            </s-stack>
          </s-stack>
        </s-section>
      </s-page>
    );

  return (
    <s-page heading="Diamonds">
      <s-button
        slot="primary-action"
        variant="primary"
        href="/app/diamonds/import"
      >
        Import
      </s-button>
      <s-button slot="secondary-actions" href="/app/diamonds/new">
        Add diamond
      </s-button>
      <s-section padding="none" accessibilityLabel="Diamonds">
        <s-box padding="base">
          <Form ref={formRef} method="get">
            <s-grid gridTemplateColumns="2fr 1fr" gap="small-200">
              <s-search-field
                label="Search by SKU or certificate"
                labelAccessibilityVisibility="exclusive"
                placeholder="Search by SKU or certificate"
                name="search"
                value={startingSearch}
              />
              <Select
                label="Status"
                labelAccessibilityVisibility="exclusive"
                name="state"
                value={state}
              >
                <s-option value="all">All diamonds</s-option>
                <s-option value="showing">Showing</s-option>
                <s-option value="sold">Sold</s-option>
                <s-option value="hidden">Hidden</s-option>
              </Select>
            </s-grid>
          </Form>
        </s-box>
        {diamonds.length ? (
          <s-table
            paginate
            loading={on(loading)}
            hasNextPage={on(more)}
            hasPreviousPage={on(page > 1)}
            onNextPage={() => go(page + 1)}
            onPreviousPage={() => go(page - 1)}
          >
            <s-table-header-row>
              <s-table-header listSlot="primary">SKU</s-table-header>
              <s-table-header>Diamond</s-table-header>
              <s-table-header>Status</s-table-header>
              <s-table-header>Stock</s-table-header>
              <s-table-header format="numeric">Price</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {diamonds.map((diamond) => (
                <s-table-row
                  key={diamond.id}
                  clickDelegate={`diamond-${diamond.id}`}
                >
                  <s-table-cell>
                    <s-link
                      id={`diamond-${diamond.id}`}
                      href={`/app/diamonds/${diamond.id}`}
                    >
                      {diamond.sku}
                    </s-link>
                  </s-table-cell>
                  <s-table-cell>
                    {diamond.name}, {diamond.grade}
                  </s-table-cell>
                  <s-table-cell>
                    {!diamond.visible ? (
                      <s-badge>Hidden</s-badge>
                    ) : diamond.quantity === 0 ? (
                      <s-badge tone="info">Sold</s-badge>
                    ) : (
                      <s-badge tone="success">Showing</s-badge>
                    )}
                  </s-table-cell>
                  <s-table-cell>
                    {diamond.quantity === null
                      ? "Made to order"
                      : formatCount(diamond.quantity)}
                  </s-table-cell>
                  <s-table-cell>{diamond.price}</s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        ) : (
          <s-stack alignItems="center" padding="large">
            <s-text color="subdued">No diamonds match.</s-text>
          </s-stack>
        )}
        <s-box padding="base">
          <s-text color="subdued">
            {formatCount(used)} of {formatCount(limit)} diamonds on your plan
          </s-text>
        </s-box>
      </s-section>
    </s-page>
  );
}

export const headers = (headersArgs) => boundary.headers(headersArgs);
