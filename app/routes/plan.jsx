import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import db from "../db.server";
import { formatCount } from "../lib/numbers";
import { PLANS } from "../lib/plans";
import { appContext } from "../services/context.server";
import { billingIsLive, planPageUrl } from "../services/plans.server";

export const loader = async ({ request }) => {
  const { shop, plan } = await appContext(request);
  const where = { shop: shop.shop };
  const [rings, diamonds] = await Promise.all([
    db.ring.count({ where }),
    db.diamond.count({ where }),
  ]);
  return {
    plan,
    rings,
    diamonds,
    link: billingIsLive() ? planPageUrl(shop.shop) : null,
  };
};

export default function Plan() {
  const { plan, rings, diamonds, link } = useLoaderData();
  return (
    <s-page heading="Plan">
      {link ? (
        <s-button
          slot="primary-action"
          variant="primary"
          href={link}
          target="_top"
        >
          Change plan
        </s-button>
      ) : (
        <s-banner tone="info" heading="Test mode">
          Billing is not connected yet, so the largest plan is on for free.
        </s-banner>
      )}
      <s-section heading="What you use">
        <s-stack gap="small-200">
          <s-text>
            {formatCount(rings)} of {formatCount(plan.rings)} rings
          </s-text>
          <s-text>
            {formatCount(diamonds)} of {formatCount(plan.diamonds)} diamonds
          </s-text>
        </s-stack>
      </s-section>
      <s-section heading="Plans">
        <s-stack gap="base">
          <s-text color="subdued">
            Every plan has every feature. They differ only in size.
          </s-text>
          <s-grid
            gridTemplateColumns="repeat(auto-fit, minmax(220px, 1fr))"
            gap="base"
          >
            {Object.values(PLANS).map((each) => (
              <s-box
                key={each.id}
                padding="base"
                border="base"
                borderRadius="base"
              >
                <s-stack gap="small-200">
                  <s-stack
                    direction="inline"
                    gap="small-200"
                    alignItems="center"
                  >
                    <s-heading>{each.label}</s-heading>
                    {each.id === plan.id ? (
                      <s-badge tone="success">Your plan</s-badge>
                    ) : null}
                  </s-stack>
                  <s-text type="strong">USD {each.monthly} a month</s-text>
                  <s-text>{formatCount(each.rings)} rings</s-text>
                  <s-text>{formatCount(each.diamonds)} diamonds</s-text>
                </s-stack>
              </s-box>
            ))}
          </s-grid>
        </s-stack>
      </s-section>
    </s-page>
  );
}

export const headers = (headersArgs) => boundary.headers(headersArgs);
