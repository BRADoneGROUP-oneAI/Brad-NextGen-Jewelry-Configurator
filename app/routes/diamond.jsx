import { useFetcher, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import {
  DeleteButton,
  Fields,
  NumberInput,
  SaveForm,
  Select,
  on,
  text,
} from "../components/ui";
import db from "../db.server";
import { readDiamond } from "../lib/diamondSheet";
import {
  CLARITIES,
  COLORS,
  CUTS,
  ORIGINS,
  ORIGIN_LABELS,
  SHAPES,
  capital,
} from "../lib/gems";
import { formatCount, formatMoney } from "../lib/numbers";
import { appContext } from "../services/context.server";
import {
  deleteDiamond,
  findDiamond,
  saveDiamond,
} from "../services/diamonds.server";
import { updateSoon } from "../services/priceUpdate.server";

const load = async (shop, id) => {
  if (id === "new") return null;
  const diamond = await findDiamond(shop, Number(id));
  if (!diamond)
    throw new Response("This diamond is not in the app.", { status: 404 });
  return diamond;
};

export const loader = async ({ request, params }) => {
  const { shop } = await appContext(request);
  const diamond = await load(shop.shop, params.id);
  return {
    diamond,
    currency: shop.currency,
    sells: diamond && formatMoney(diamond.price, shop.currency),
  };
};

export const action = async ({ request, params }) => {
  const { shop, plan, gql, redirect } = await appContext(request);
  const old = await load(shop.shop, params.id);
  const form = await request.formData();
  if (form.get("intent") === "delete") {
    if (old) await deleteDiamond({ shop: shop.shop, gql, id: old.id });
    return redirect("/app/diamonds");
  }
  const { diamond, errors } = readDiamond(Object.fromEntries(form));
  const same =
    diamond.sku &&
    (await db.diamond.findUnique({
      where: { shop_sku: { shop: shop.shop, sku: diamond.sku } },
      select: { id: true },
    }));
  if (same && same.id !== old?.id)
    errors.sku = "Another diamond already has this SKU";
  if (Object.keys(errors).length)
    return { errors, problem: "Fix the fields marked below, then save again." };
  if (
    !old &&
    (await db.diamond.count({ where: { shop: shop.shop } })) >= plan.diamonds
  )
    return {
      problem: `Your plan covers ${formatCount(plan.diamonds)} diamonds. Delete some, or move to a bigger plan.`,
    };
  const saved = await saveDiamond({
    shop: shop.shop,
    settings: shop.settings,
    id: old?.id,
    diamond,
    visible: form.get("visible") !== null,
  });
  if (saved.outOfDate) await updateSoon({ shop: shop.shop, gql });
  return {
    ok: true,
    toast: "Diamond saved",
    goTo: old ? null : `/app/diamonds/${saved.id}`,
  };
};

export default function Diamond() {
  const { diamond, currency, sells } = useLoaderData();
  const remover = useFetcher();
  const value = (key) => text(diamond?.[key]);
  const options = (list, label = (item) => item) =>
    list.map((item) => (
      <s-option key={item} value={item}>
        {label(item)}
      </s-option>
    ));
  return (
    <s-page heading={diamond ? diamond.sku : "Add diamond"}>
      <s-link slot="breadcrumb-actions" href="/app/diamonds">
        Diamonds
      </s-link>
      <SaveForm key={diamond?.id ?? "new"}>
        {(errors) => (
          <>
            <s-section heading="The diamond">
              <s-stack gap="base">
                <s-switch
                  name="visible"
                  label="Show in the ring builder"
                  checked={on(diamond?.visible ?? true)}
                />
                <Fields>
                  <s-text-field
                    label="SKU"
                    name="sku"
                    value={value("sku")}
                    error={errors.sku}
                  />
                  <Select
                    label="Origin"
                    name="origin"
                    value={value("origin") || "natural"}
                    error={errors.origin}
                  >
                    {options(ORIGINS, (item) => ORIGIN_LABELS[item])}
                  </Select>
                  <Select
                    label="Shape"
                    name="shape"
                    value={value("shape") || "round"}
                    error={errors.shape}
                  >
                    {options(SHAPES, capital)}
                  </Select>
                  <NumberInput
                    label="Carat"
                    name="carat"
                    suffix="ct"
                    step={0.01}
                    value={diamond?.carat}
                    error={errors.carat}
                  />
                  <Select
                    label="Colour"
                    name="color"
                    value={value("color")}
                    placeholder="Choose"
                    error={errors.color}
                  >
                    {options(COLORS)}
                  </Select>
                  <Select
                    label="Clarity"
                    name="clarity"
                    value={value("clarity")}
                    placeholder="Choose"
                    error={errors.clarity}
                  >
                    {options(CLARITIES)}
                  </Select>
                  <Select
                    label="Cut"
                    name="cut"
                    value={value("cut")}
                    error={errors.cut}
                  >
                    <s-option value="">Not graded</s-option>
                    {options(CUTS)}
                  </Select>
                </Fields>
              </s-stack>
            </s-section>
            <s-section heading="Price and stock">
              <s-stack gap="base">
                <Fields>
                  <NumberInput
                    label="Your price"
                    name="price"
                    suffix={currency}
                    details="For the whole stone, before your markup and tax"
                    value={diamond?.cost}
                    error={errors.price}
                  />
                  <NumberInput
                    label="Quantity"
                    name="quantity"
                    details="Leave blank if you order it when it sells"
                    value={diamond ? diamond.quantity : 1}
                    error={errors.quantity}
                  />
                </Fields>
                {sells ? <s-text>Shoppers pay {sells}</s-text> : null}
              </s-stack>
            </s-section>
            <s-section heading="Certificate and photo">
              <Fields>
                <s-text-field
                  label="Lab"
                  name="lab"
                  placeholder="GIA, IGI"
                  value={value("lab")}
                />
                <s-text-field
                  label="Certificate number"
                  name="certificate"
                  value={value("certificate")}
                />
                <s-url-field
                  label="Certificate link"
                  name="certificateUrl"
                  value={value("certificateUrl")}
                  error={errors.certificateUrl}
                />
                <s-url-field
                  label="Photo link"
                  name="image"
                  details="Upload the photo under Content > Files in Shopify and paste its link. Otherwise shoppers see a drawing of the shape"
                  value={value("image")}
                  error={errors.image}
                />
              </Fields>
            </s-section>
          </>
        )}
      </SaveForm>
      {diamond ? (
        <s-stack direction="inline">
          <DeleteButton
            id="delete-diamond"
            label="Delete diamond"
            heading={`Delete ${diamond.sku}?`}
            onConfirm={() =>
              remover.submit({ intent: "delete" }, { method: "post" })
            }
          >
            This can&apos;t be undone. If shoppers have bought it, its product
            is archived so past orders keep their details.
          </DeleteButton>
        </s-stack>
      ) : null}
    </s-page>
  );
}

export const headers = (headersArgs) => boundary.headers(headersArgs);
