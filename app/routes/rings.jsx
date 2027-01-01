import { useEffect } from "react";
import { useFetcher, useLoaderData, useNavigate } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { RingBadge, on, useToast } from "../components/ui";
import db from "../db.server";
import { capital } from "../lib/gems";
import { formatCount, formatMoney, plural } from "../lib/numbers";
import { appContext } from "../services/context.server";
import { addRings, numericId } from "../services/rings.server";

const PAGE = 50;
const MAX_AT_ONCE = 50;

export const loader = async ({ request }) => {
  const { shop, plan } = await appContext(request);
  const query = new URL(request.url).searchParams;
  const page = Math.max(1, Number.parseInt(query.get("page"), 10) || 1);
  const where = { shop: shop.shop };
  const [rings, total] = await Promise.all([
    db.ring.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { productId: "asc" }],
      skip: (page - 1) * PAGE,
      take: PAGE,
    }),
    db.ring.count({ where }),
  ]);
  return {
    page,
    total,
    limit: plan.rings,
    more: page * PAGE < total,
    rings: rings.map((ring) => ({
      id: numericId(ring.productId),
      title: ring.title,
      image: ring.image,
      visible: ring.visible,
      sellable: ring.sellable,
      problem: ring.problem,
      fits: ring.shapes.length
        ? `${ring.shapes.map(capital).join(", ")}, ${ring.minCarat}–${ring.maxCarat} ct`
        : "",
      price: `${ring.maxPrice > ring.minPrice ? "From " : ""}${formatMoney(ring.minPrice, shop.currency)}`,
    })),
  };
};

export const action = async ({ request }) => {
  const { shop, plan, gql } = await appContext(request);
  const form = await request.formData();
  const productIds = form
    .getAll("productId")
    .map(String)
    .filter((id) => /^gid:\/\/shopify\/Product\/\d+$/.test(id))
    .slice(0, MAX_AT_ONCE);
  const { added, refused, only } = await addRings({
    shop: shop.shop,
    gql,
    plan,
    productIds,
  });
  return {
    toast: added ? `${plural(added, "ring")} added` : "No new rings added",
    problem: refused
      ? `Your plan covers ${formatCount(plan.rings)} rings, so ${formatCount(refused)} could not be added.`
      : null,
    goTo: only ? `/app/rings/${numericId(only)}` : null,
  };
};

export default function Rings() {
  const { rings, page, more, total, limit } = useLoaderData();
  const shopify = useAppBridge();
  const navigate = useNavigate();
  const fetcher = useFetcher();
  useToast(fetcher);
  const goTo = fetcher.data?.goTo;
  useEffect(() => {
    if (goTo) navigate(goTo);
  }, [goTo, navigate]);
  const go = (to) => navigate(`/app/rings?page=${to}`);

  const choose = async () => {
    const picked = await shopify.resourcePicker({
      type: "product",
      action: "add",
      multiple: MAX_AT_ONCE,
      filter: { variants: false },
    });
    if (!picked?.length) return;
    const body = new FormData();
    for (const product of picked) body.append("productId", product.id);
    fetcher.submit(body, { method: "post" });
  };
  const add = (
    <s-button
      slot={rings.length ? "primary-action" : undefined}
      variant="primary"
      loading={on(fetcher.state !== "idle")}
      onClick={choose}
    >
      Add rings
    </s-button>
  );

  return (
    <s-page heading="Rings">
      {rings.length ? add : null}
      {fetcher.data?.problem ? (
        <s-banner tone="warning" heading="Plan limit reached">
          <s-paragraph>{fetcher.data.problem}</s-paragraph>
          <s-button slot="secondary-actions" href="/app/plan">
            See plans
          </s-button>
        </s-banner>
      ) : null}
      {rings.some((ring) => ring.problem) ? (
        <s-banner tone="info" heading="Some rings need one more step">
          Open a ring and choose which diamonds fit it. You can copy the same
          choice to your other rings.
        </s-banner>
      ) : null}
      {rings.length ? (
        <s-section padding="none" accessibilityLabel="Rings">
          <s-table
            paginate
            hasNextPage={on(more)}
            hasPreviousPage={on(page > 1)}
            onNextPage={() => go(page + 1)}
            onPreviousPage={() => go(page - 1)}
          >
            <s-table-header-row>
              <s-table-header listSlot="primary">Ring</s-table-header>
              <s-table-header>Status</s-table-header>
              <s-table-header>Diamonds that fit</s-table-header>
              <s-table-header format="numeric">Price</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {rings.map((ring) => (
                <s-table-row key={ring.id} clickDelegate={`ring-${ring.id}`}>
                  <s-table-cell>
                    <s-stack
                      direction="inline"
                      gap="small-200"
                      alignItems="center"
                    >
                      <s-thumbnail
                        src={ring.image ?? undefined}
                        alt=""
                        size="small-200"
                      />
                      <s-link
                        id={`ring-${ring.id}`}
                        href={`/app/rings/${ring.id}`}
                      >
                        {ring.title}
                      </s-link>
                    </s-stack>
                  </s-table-cell>
                  <s-table-cell>
                    <RingBadge ring={ring} />
                  </s-table-cell>
                  <s-table-cell>{ring.fits}</s-table-cell>
                  <s-table-cell>{ring.price}</s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
          <s-box padding="base">
            <s-text color="subdued">
              {formatCount(total)} of {formatCount(limit)} rings on your plan
            </s-text>
          </s-box>
        </s-section>
      ) : (
        <s-section accessibilityLabel="No rings yet">
          <s-stack alignItems="center" gap="base" padding="large">
            <s-heading>Add your first ring setting</s-heading>
            <s-text color="subdued">
              Choose products you sell without a centre diamond. Shoppers pick
              the diamond in the ring builder.
            </s-text>
            {add}
          </s-stack>
        </s-section>
      )}
    </s-page>
  );
}

export const headers = (headersArgs) => boundary.headers(headersArgs);
