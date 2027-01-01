import { useFetcher, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { on, usePolling, useToast } from "../components/ui";
import db from "../db.server";
import { metalLabel } from "../lib/metals";
import { formatCount, formatMoney, plural } from "../lib/numbers";
import { ruleIsOn, turnOnRule } from "../services/checkoutRule.server";
import { appContext } from "../services/context.server";
import { currentRates, startUpdate } from "../services/priceUpdate.server";
import { formatDate } from "../services/shop.server";
import { inStock } from "../services/diamonds.server";

export const loader = async ({ request }) => {
  const { shop, gql } = await appContext(request);
  const where = { shop: shop.shop };
  const [rings, liveRings, pricedHere, diamonds, rates, rule] =
    await Promise.all([
      db.ring.count({ where }),
      db.ring.count({
        where: { ...where, ready: true, visible: true, sellable: true },
      }),
      db.ring.count({ where: { ...where, priceMode: "formula" } }),
      db.diamond.count({ where: { ...where, visible: true, ...inStock } }),
      currentRates(shop),
      // A hiccup here must not take down the whole page
      ruleIsOn(gql).catch((error) => {
        console.error("Checkout rule:", error);
        return null;
      }),
    ]);
  return {
    store: shop.shop,
    apiKey: process.env.SHOPIFY_API_KEY || "",
    currency: shop.currency,
    rings,
    liveRings,
    pricedHere,
    diamonds,
    rule,
    rates: Object.entries(rates).map(([key, rate]) => ({
      label: metalLabel(key),
      rate,
    })),
    source: shop.settings.rateSource,
    pricingSaved: Boolean(shop.pricingSavedAt),
    blockSeen: Boolean(shop.blockSeenAt),
    paused: shop.pausedReason,
    lastRun: shop.lastRun && {
      ...shop.lastRun,
      at: formatDate(shop.lastRun.at, shop.timezone),
    },
    nextRun: formatDate(shop.nextRunAt, shop.timezone),
    running: shop.lockedUntil > new Date(),
  };
};

export const action = async ({ request }) => {
  const { shop, gql } = await appContext(request);
  const intent = (await request.formData()).get("intent");
  if (intent === "rule") {
    try {
      await turnOnRule(gql);
    } catch (error) {
      console.error("Checkout rule:", error);
      return { problem: `The checkout rule is still off. ${error.message}` };
    }
    return { toast: "Checkout rule is on" };
  }
  if (intent === "update") {
    if (shop.lockedUntil > new Date())
      return { toast: "An update is already running" };
    startUpdate({ shop: shop.shop, gql, accepted: true });
    return { toast: "Updating prices" };
  }
  return { problem: "Unknown action" };
};

export default function Home() {
  const data = useLoaderData();
  const fetcher = useFetcher();
  useToast(fetcher);
  usePolling(data.running);
  const busy = (intent) =>
    on(fetcher.state !== "idle" && fetcher.formData?.get("intent") === intent);
  const send = (intent) => fetcher.submit({ intent }, { method: "post" });
  const admin = `https://${data.store}/admin`;

  const steps = [
    {
      done: data.pricingSaved,
      title: "Check your diamond pricing",
      text: "Set your markup and tax, then save, even if nothing needs to change.",
      action: <s-button href="/app/pricing">Open pricing</s-button>,
    },
    {
      done: data.liveRings > 0,
      title: data.rings ? "Finish setting up your rings" : "Add your rings",
      text: data.rings
        ? "Your rings are added but shoppers can't see them yet. Open each one and choose which diamonds fit it."
        : "Pick the rings you sell without a centre diamond, then choose which diamonds fit each one.",
      action: (
        <s-button href="/app/rings">
          {data.rings ? "Open rings" : "Add rings"}
        </s-button>
      ),
    },
    {
      done: data.diamonds > 0,
      title: "Add your diamonds",
      text: "Upload a CSV file, or add them one at a time.",
      action: <s-button href="/app/diamonds">Add diamonds</s-button>,
    },
    {
      done: data.blockSeen,
      title: "Put the ring builder on a page",
      text: "In the theme editor, open the page menu and create a page template called Ring builder. Choose Add section, then Apps, then Ring builder, and save. Then give your ring builder page that template.",
      action: (
        <s-stack direction="inline" gap="small-200">
          <s-button href={`${admin}/themes/current/editor`} target="_blank">
            Open theme editor
          </s-button>
          <s-button
            variant="tertiary"
            href={`${admin}/themes/current/editor?context=apps&activateAppId=${data.apiKey}/ring-cart`}
            target="_blank"
          >
            Keep rings together in the cart
          </s-button>
        </s-stack>
      ),
    },
    {
      done: data.rule === true,
      title: "Turn on the checkout rule",
      text:
        data.rule === null
          ? "Its status could not be loaded. Reload the page to check again."
          : "It stops anyone from buying a setting without its diamond, or a diamond that doesn't fit.",
      action: (
        <s-button loading={busy("rule")} onClick={() => send("rule")}>
          Turn on
        </s-button>
      ),
    },
  ];
  const left = steps.filter((step) => !step.done).length;
  const next = steps.find((step) => !step.done);

  return (
    <s-page heading="Ring builder">
      {data.paused ? (
        <s-banner tone="warning" heading="Price updates are waiting for you">
          <s-paragraph>{data.paused}</s-paragraph>
          <s-button slot="secondary-actions" href="/app/pricing">
            Check pricing
          </s-button>
          <s-button slot="secondary-actions" onClick={() => send("update")}>
            Update prices anyway
          </s-button>
        </s-banner>
      ) : null}
      {fetcher.data?.problem ? (
        <s-banner tone="critical" heading="That didn't work">
          {fetcher.data.problem}
        </s-banner>
      ) : null}

      {left ? (
        <s-section heading="Get started">
          <s-stack gap="base">
            <s-paragraph>
              Shoppers choose a ring and a diamond that fits it, and buy both
              together. Finish these steps to open it in your store.
            </s-paragraph>
            <s-text color="subdued">
              {steps.length - left} of {steps.length} steps done
            </s-text>
            {steps.map((step) => (
              <s-box
                key={step.title}
                padding="base"
                border="base"
                borderRadius="base"
              >
                <s-grid gridTemplateColumns="auto 1fr" gap="base">
                  <s-icon
                    type={step.done ? "check-circle-filled" : "circle-dashed"}
                    tone={step.done ? "success" : "neutral"}
                  />
                  <s-stack gap="small-200">
                    <s-heading>{step.title}</s-heading>
                    {step !== next ? null : (
                      <>
                        <s-text color="subdued">{step.text}</s-text>
                        <s-stack direction="inline">{step.action}</s-stack>
                      </>
                    )}
                  </s-stack>
                </s-grid>
              </s-box>
            ))}
          </s-stack>
        </s-section>
      ) : null}

      <s-section heading="In your ring builder now">
        <s-grid gridTemplateColumns="1fr 1fr" gap="base">
          <s-stack gap="small-300">
            <s-text color="subdued">Rings</s-text>
            <s-heading>{formatCount(data.liveRings)}</s-heading>
            {data.rings > data.liveRings ? (
              <s-link href="/app/rings">
                {formatCount(data.rings - data.liveRings)} not showing
              </s-link>
            ) : null}
          </s-stack>
          <s-stack gap="small-300">
            <s-text color="subdued">Diamonds</s-text>
            <s-heading>{formatCount(data.diamonds)}</s-heading>
          </s-stack>
        </s-grid>
      </s-section>

      <s-section heading="Prices">
        <s-stack gap="base">
          {!data.pricedHere ? (
            <s-text color="subdued">
              Your rings use their Shopify prices, so they follow any app that
              updates those. This app prices only your diamonds.
            </s-text>
          ) : data.rates.length ? (
            <s-grid
              gridTemplateColumns="repeat(auto-fit, minmax(130px, 1fr))"
              gap="base"
            >
              {data.rates.map(({ label, rate }) => (
                <s-stack key={label} gap="small-300">
                  <s-text color="subdued">{label}</s-text>
                  <s-text type="strong">
                    {formatMoney(rate, data.currency)} / g
                  </s-text>
                </s-stack>
              ))}
            </s-grid>
          ) : (
            <s-text color="subdued">
              {data.source === "manual"
                ? "Add your rates on the Pricing page."
                : "Rates appear after the first price update."}
            </s-text>
          )}
          <s-divider />
          <s-grid gridTemplateColumns="1fr auto" gap="base" alignItems="center">
            <s-stack gap="small-300">
              <s-text>
                {data.running
                  ? "Updating prices now"
                  : data.lastRun
                    ? `Last update ${data.lastRun.at}: ${plural(data.lastRun.updated, "price")} changed${data.lastRun.failed ? `, ${formatCount(data.lastRun.failed)} failed` : ""}`
                    : "No updates yet"}
              </s-text>
              {data.lastRun?.message && !data.paused ? (
                <s-text tone="critical">{data.lastRun.message}</s-text>
              ) : null}
              <s-text color="subdued">
                {data.nextRun
                  ? `Next update ${data.nextRun}`
                  : "Automatic updates are off"}
              </s-text>
            </s-stack>
            <s-button
              loading={on(data.running || busy("update"))}
              onClick={() => send("update")}
            >
              Update prices
            </s-button>
          </s-grid>
        </s-stack>
      </s-section>
    </s-page>
  );
}

export const headers = (headersArgs) => boundary.headers(headersArgs);
