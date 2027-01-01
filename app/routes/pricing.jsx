import { useState } from "react";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { Fields, NumberInput, SaveForm, Select, on } from "../components/ui";
import db from "../db.server";
import { parseSettings } from "../lib/settings";
import { appContext } from "../services/context.server";
import { repriceDiamonds } from "../services/diamonds.server";
import { updateSoon } from "../services/priceUpdate.server";

export const loader = async ({ request }) => {
  const { shop } = await appContext(request);
  return {
    // Gold rates and making charges only matter to rings this app prices
    pricesRings: Boolean(
      await db.ring.findFirst({
        where: { shop: shop.shop, priceMode: "formula" },
        select: { productId: true },
      }),
    ),
    settings: shop.settings,
    currency: shop.currency,
    paused: shop.pausedReason,
  };
};

export const action = async ({ request }) => {
  const { shop, gql } = await appContext(request);
  const { settings, errors } = parseSettings(
    await request.formData(),
    shop.settings,
  );
  if (Object.keys(errors).length)
    return { errors, problem: "Fix the fields marked below, then save again." };
  await db.$transaction([
    db.shop.update({
      where: { shop: shop.shop },
      data: { settings, pausedReason: null, pricingSavedAt: new Date() },
    }),
    repriceDiamonds(shop.shop, settings),
  ]);
  await updateSoon({ shop: shop.shop, gql });
  return { ok: true, toast: "Pricing saved" };
};

export default function Pricing() {
  const { settings, currency, paused, pricesRings } = useLoaderData();
  const [live, setLive] = useState(settings);
  const perGram = `${currency} / g`;
  return (
    <s-page heading="Pricing">
      {paused ? (
        <s-banner tone="warning" heading="Price updates are waiting for you">
          {paused}
        </s-banner>
      ) : null}
      <SaveForm
        onReset={() => setLive(settings)}
        onChange={(form) => {
          const body = new FormData(form);
          setLive({
            rateSource: body.get("rateSource"),
            makingUnit: body.get("makingUnit"),
          });
        }}
      >
        {(errors) => (
          <>
            {pricesRings ? null : (
              <s-section heading="Rings">
                <s-text color="subdued">
                  Your rings use their Shopify prices, so there is nothing to
                  set here. To have this app price a ring from the gold rate,
                  open the ring and change how it is priced.
                </s-text>
              </s-section>
            )}
            {/* Kept in the form while hidden, so saving never loses them */}
            <div hidden={!pricesRings}>
              <s-stack gap="base">
                <s-section heading="Metal rates">
                  <s-stack gap="base">
                    <Select
                      label="Where rates come from"
                      name="rateSource"
                      value={settings.rateSource}
                      error={errors.rateSource}
                    >
                      <s-option value="india">
                        Live Indian market rate, with import duty
                      </s-option>
                      <s-option value="international">
                        Live international rate
                      </s-option>
                      <s-option value="manual">I type my own rates</s-option>
                    </Select>
                    <div hidden={live.rateSource !== "manual"}>
                      <Fields>
                        <NumberInput
                          label="Gold 24K"
                          name="gold24"
                          suffix={perGram}
                          details="Other purities are worked out from this"
                          value={settings.manualRates.gold24}
                          error={errors.gold24}
                        />
                        <NumberInput
                          label="Silver"
                          name="silver"
                          suffix={perGram}
                          value={settings.manualRates.silver}
                          error={errors.silver}
                        />
                        <NumberInput
                          label="Platinum"
                          name="platinum"
                          suffix={perGram}
                          value={settings.manualRates.platinum}
                          error={errors.platinum}
                        />
                      </Fields>
                    </div>
                    <div hidden={live.rateSource === "manual"}>
                      <NumberInput
                        label="Adjust the live rate"
                        name="rateMarkupPct"
                        suffix="%"
                        min={-50}
                        details="Use 0 for the rate as it is"
                        value={settings.rateMarkupPct}
                        error={errors.rateMarkupPct}
                      />
                    </div>
                    <s-switch
                      name="auto"
                      label="Update prices automatically"
                      details="Updates stop and wait for you if a rate moves more than 10% at once."
                      checked={on(settings.auto)}
                    />
                    <Select
                      label="How often"
                      name="intervalMinutes"
                      value={String(settings.intervalMinutes)}
                    >
                      <s-option value="60">Every hour</s-option>
                      <s-option value="120">Every 2 hours</s-option>
                      <s-option value="360">Every 6 hours</s-option>
                      <s-option value="720">Twice a day</s-option>
                      <s-option value="1440">Once a day</s-option>
                    </Select>
                  </s-stack>
                </s-section>

                <s-section heading="Ring settings">
                  <Fields>
                    <Select
                      label="Making charges are"
                      name="makingUnit"
                      value={settings.makingUnit}
                    >
                      <s-option value="percent">
                        A share of the metal value
                      </s-option>
                      <s-option value="gram">An amount for each gram</s-option>
                    </Select>
                    <NumberInput
                      label="Making charge"
                      name="making"
                      suffix={live.makingUnit === "gram" ? perGram : "%"}
                      details="You can change it for each ring"
                      value={settings.making}
                      error={errors.making}
                    />
                    <NumberInput
                      label="Wastage"
                      name="wastagePct"
                      suffix="%"
                      value={settings.wastagePct}
                      error={errors.wastagePct}
                    />
                    <NumberInput
                      label="Markup"
                      name="markupPct"
                      suffix="%"
                      details="On metal, making and side stones"
                      value={settings.markupPct}
                      error={errors.markupPct}
                    />
                  </Fields>
                </s-section>
              </s-stack>
            </div>

            <s-section heading="Diamonds">
              <NumberInput
                label="Markup on your diamond prices"
                name="diamondMarkupPct"
                suffix="%"
                details="Added to the price you enter or import. Use 0 if those are already your selling prices."
                value={settings.diamondMarkupPct}
                error={errors.diamondMarkupPct}
              />
            </s-section>

            <s-section heading="Tax and rounding">
              <s-stack gap="base">
                <s-checkbox
                  name="taxEnabled"
                  label={
                    pricesRings
                      ? "Add tax to ring and diamond prices"
                      : "Add tax to diamond prices"
                  }
                  details="Use this only if Shopify is set to treat your prices as including tax. Otherwise tax is charged twice."
                  checked={on(settings.taxEnabled)}
                />
                <Fields>
                  <NumberInput
                    label="Tax"
                    name="taxPct"
                    suffix="%"
                    value={settings.taxPct}
                    error={errors.taxPct}
                  />
                  <Select
                    label="Round prices to the nearest"
                    name="priceStep"
                    value={String(settings.priceStep)}
                    error={errors.priceStep}
                  >
                    {[0.01, 1, 5, 10, 50, 100].map((step) => (
                      <s-option key={step} value={String(step)}>
                        {step} {currency}
                      </s-option>
                    ))}
                  </Select>
                </Fields>
                <div hidden={!pricesRings}>
                  <s-checkbox
                    name="showBreakdown"
                    label="Show shoppers how a setting is priced"
                    details="Lists metal, making charges and tax on the last step."
                    checked={on(settings.showBreakdown)}
                  />
                </div>
              </s-stack>
            </s-section>
          </>
        )}
      </SaveForm>
    </s-page>
  );
}

export const headers = (headersArgs) => boundary.headers(headersArgs);
