import { useState } from "react";
import { useFetcher, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import {
  DeleteButton,
  Fields,
  NumberInput,
  RingBadge,
  SaveForm,
  Select,
  on,
  text,
  usePolling,
} from "../components/ui";
import { SHAPES, capital } from "../lib/gems";
import { METAL_CHOICES } from "../lib/metals";
import { formatMoney, plural } from "../lib/numbers";
import db from "../db.server";
import { appContext } from "../services/context.server";
import { currentRates, updateSoon } from "../services/priceUpdate.server";
import {
  copyFit,
  findRing,
  parseRing,
  priceVariant,
  productGid,
  removeRing,
  saveRing,
  syncRing,
  variantGroups,
} from "../services/rings.server";

const load = async (shop, id) => {
  const ring = /^\d+$/.test(id) ? await findRing(shop, productGid(id)) : null;
  if (!ring)
    throw new Response("This ring is not in the app.", { status: 404 });
  return ring;
};

export const loader = async ({ request, params }) => {
  const { shop, gql } = await appContext(request);
  await load(shop.shop, params.id);
  // Always shows what Shopify has now, even if a webhook was missed
  const ring = await syncRing({
    shop: shop.shop,
    gql,
    productId: productGid(params.id),
  });
  if (!ring)
    throw new Response("This product was deleted from your store.", {
      status: 404,
    });
  const rates = await currentRates(shop);
  const byId = new Map(ring.variants.map((row) => [row.variantId, row]));
  return {
    id: params.id,
    currency: shop.currency,
    makingUnit: shop.settings.makingUnit,
    making: shop.settings.making,
    unset: await db.ring.count({
      where: {
        shop: shop.shop,
        shapes: { isEmpty: true },
        productId: { not: ring.productId },
      },
    }),
    waiting: ring.problem?.startsWith("Waiting") ?? false,
    ring: {
      title: ring.title,
      visible: ring.visible,
      sellable: ring.sellable,
      problem: ring.problem,
      shapes: ring.shapes,
      minCarat: ring.minCarat,
      maxCarat: ring.maxCarat,
      priceMode: ring.priceMode,
      baseSize: ring.baseSize,
      gramsPerSize: ring.gramsPerSize,
    },
    groups: variantGroups(ring.variants).map((group) => {
      const result = priceVariant(ring, byId.get(group.ids[0]), {
        rates,
        settings: shop.settings,
      });
      return {
        ...group,
        ids: undefined,
        today: result.ok
          ? { price: result.price, rows: result.rows }
          : { problem: result.problem },
      };
    }),
  };
};

export const action = async ({ request, params }) => {
  const { shop, gql, redirect } = await appContext(request);
  const ring = await load(shop.shop, params.id);
  const form = await request.formData();
  const target = { shop: shop.shop, gql, productId: ring.productId };
  if (form.get("intent") === "remove") {
    await removeRing(target);
    return redirect("/app/rings");
  }
  const { data, groups, errors } = parseRing(form, ring);
  if (Object.keys(errors).length)
    return { errors, problem: "Fix the fields marked below, then save again." };
  await saveRing({ ...target, data, groups });
  const others = form.get("copy")
    ? await copyFit({ shop: shop.shop, gql, from: data })
    : 0;
  if (data.priceMode === "formula") await updateSoon({ shop: shop.shop, gql });
  return {
    ok: true,
    toast: others ? `${plural(others + 1, "ring")} saved` : "Ring saved",
  };
};

export default function Ring() {
  const { id, ring, groups, currency, makingUnit, making, waiting, unset } =
    useLoaderData();
  const remover = useFetcher();
  const [mode, setMode] = useState(ring.priceMode);
  usePolling(waiting);
  const usualMaking =
    makingUnit === "percent"
      ? `${making}%`
      : `${formatMoney(making, currency)} a gram`;

  return (
    <s-page heading={ring.title}>
      <s-link slot="breadcrumb-actions" href="/app/rings">
        Rings
      </s-link>
      <s-button
        slot="secondary-actions"
        href={`shopify://admin/products/${id}`}
        target="_top"
      >
        View product
      </s-button>
      {ring.problem ? (
        <s-banner tone="info" heading="Shoppers can't see this ring yet">
          {ring.problem}.
        </s-banner>
      ) : ring.visible && !ring.sellable ? (
        <s-banner tone="warning" heading="Shoppers can't see this ring">
          The product must be active, published to your online store, and in
          stock.
        </s-banner>
      ) : null}

      <SaveForm
        onReset={() => setMode(ring.priceMode)}
        onChange={(form) => setMode(new FormData(form).get("priceMode"))}
      >
        {(errors) => (
          <>
            <s-section heading="Which diamonds fit this ring?">
              <s-stack gap="base">
                <s-text color="subdued">
                  Shoppers who choose this ring only see diamonds with these
                  shapes and sizes.
                </s-text>
                <s-stack direction="inline" gap="small-200" alignItems="center">
                  <s-switch
                    name="visible"
                    label="Show in the ring builder"
                    checked={on(ring.visible)}
                  />
                  <RingBadge ring={ring} />
                </s-stack>
                <s-stack gap="small-200">
                  <s-text type="strong">Diamond shapes</s-text>
                  <s-grid
                    gridTemplateColumns="repeat(auto-fit, minmax(120px, 1fr))"
                    gap="small-200"
                  >
                    {SHAPES.map((shape) => (
                      <s-checkbox
                        key={shape}
                        name="shapes"
                        value={shape}
                        label={capital(shape)}
                        checked={on(ring.shapes.includes(shape))}
                      />
                    ))}
                  </s-grid>
                  {errors.shapes ? (
                    <s-text tone="critical">{errors.shapes}</s-text>
                  ) : null}
                </s-stack>
                <Fields>
                  <NumberInput
                    label="Smallest diamond that fits"
                    placeholder="0.50"
                    name="minCarat"
                    suffix="ct"
                    step={0.1}
                    value={ring.minCarat}
                    error={errors.minCarat}
                  />
                  <NumberInput
                    label="Largest diamond that fits"
                    placeholder="2.00"
                    name="maxCarat"
                    suffix="ct"
                    step={0.1}
                    value={ring.maxCarat}
                    error={errors.maxCarat}
                  />
                </Fields>
                {unset ? (
                  <s-checkbox
                    name="copy"
                    value="yes"
                    label={`Use the same diamonds for ${unset === 1 ? "the other ring" : `the other ${unset} rings`} not set up yet`}
                  />
                ) : null}
              </s-stack>
            </s-section>

            <s-section heading="Price">
              <s-stack gap="base">
                <Select
                  label="How this ring is priced"
                  name="priceMode"
                  value={ring.priceMode}
                >
                  <s-option value="shopify">Use the price in Shopify</s-option>
                  <s-option value="formula">
                    From the live gold rate, metal weight and making charges
                  </s-option>
                </Select>
                {mode === "shopify" ? (
                  <s-text color="subdued">
                    Your gold rate app, or you, set the price in Shopify. This
                    app never changes it. The price must not include the centre
                    diamond, because shoppers pay for that separately.
                  </s-text>
                ) : (
                  <s-text color="subdued">
                    Saving replaces this product&apos;s prices in Shopify, and
                    they follow the gold rate from then on.
                  </s-text>
                )}
              </s-stack>
            </s-section>

            {mode === "shopify"
              ? null
              : groups.map((group) => (
                  <s-section
                    key={group.index}
                    heading={
                      group.sizes.length > 1
                        ? `${group.label} (sizes ${group.sizes[0]} to ${group.sizes.at(-1)})`
                        : group.label
                    }
                  >
                    <s-stack gap="base">
                      <Fields>
                        <Select
                          label="Metal"
                          name={`metal-${group.index}`}
                          value={text(group.metal)}
                          placeholder="Choose the metal"
                          error={errors[`metal-${group.index}`]}
                        >
                          {METAL_CHOICES.map((choice) => (
                            <s-option key={choice.key} value={choice.key}>
                              {choice.label}
                            </s-option>
                          ))}
                        </Select>
                        <NumberInput
                          label="Metal weight"
                          name={`weight-${group.index}`}
                          suffix="g"
                          step={0.1}
                          value={group.weight}
                          error={errors[`weight-${group.index}`]}
                        />
                        <NumberInput
                          label="Making charge"
                          name={`making-${group.index}`}
                          suffix={
                            makingUnit === "percent" ? "%" : `${currency} / g`
                          }
                          details={`Blank uses your usual ${usualMaking}`}
                          value={group.making}
                          error={errors[`making-${group.index}`]}
                        />
                        <NumberInput
                          label="Side stones"
                          name={`sideStones-${group.index}`}
                          suffix={currency}
                          details="Total value, if it has any"
                          value={group.sideStones}
                          error={errors[`sideStones-${group.index}`]}
                        />
                      </Fields>
                      <Today today={group.today} currency={currency} />
                    </s-stack>
                  </s-section>
                ))}

            {mode !== "shopify" && groups.some((g) => g.sizes.length > 1) ? (
              <s-section heading="Weight by ring size">
                <s-stack gap="base">
                  <s-text color="subdued">
                    Bigger rings use more metal. Leave these blank to price
                    every size the same.
                  </s-text>
                  <Fields>
                    <NumberInput
                      label="The weights above are for size"
                      name="baseSize"
                      step={0.5}
                      value={ring.baseSize}
                      error={errors.baseSize}
                    />
                    <NumberInput
                      label="Extra weight for each size up"
                      name="gramsPerSize"
                      suffix="g"
                      step={0.01}
                      value={ring.gramsPerSize}
                      error={errors.gramsPerSize}
                    />
                  </Fields>
                </s-stack>
              </s-section>
            ) : null}
          </>
        )}
      </SaveForm>

      <s-section heading="Remove from the ring builder">
        <s-stack gap="base">
          <s-text color="subdued">
            The product stays in your store with its current price.
          </s-text>
          <s-stack direction="inline">
            <DeleteButton
              id="remove-ring"
              label="Remove ring"
              heading={`Remove ${ring.title}?`}
              onConfirm={() =>
                remover.submit({ intent: "remove" }, { method: "post" })
              }
            >
              Shoppers won&apos;t see it in the ring builder any more. The
              details you typed here are deleted.
            </DeleteButton>
          </s-stack>
        </s-stack>
      </s-section>
    </s-page>
  );
}

function Today({ today, currency }) {
  if (today.problem)
    return (
      <s-text color="subdued">
        {today.problem} to see today&apos;s price.
      </s-text>
    );
  return (
    <s-box padding="base" background="subdued" borderRadius="base">
      <s-stack gap="small-200">
        {today.rows.map((row) => (
          <s-grid key={row.key} gridTemplateColumns="1fr auto" gap="base">
            <s-text color="subdued">
              {row.label}
              {row.weight ? `, ${row.weight} g` : ""}
            </s-text>
            <s-text>{formatMoney(row.amount, currency)}</s-text>
          </s-grid>
        ))}
        <s-grid gridTemplateColumns="1fr auto" gap="base">
          <s-text type="strong">Price at today&apos;s rate</s-text>
          <s-text type="strong">{formatMoney(today.price, currency)}</s-text>
        </s-grid>
      </s-stack>
    </s-box>
  );
}

export const headers = (headersArgs) => boundary.headers(headersArgs);
