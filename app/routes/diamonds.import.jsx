import { useEffect, useRef, useState } from "react";
import { useFetcher } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { DownloadButton, on, useToast } from "../components/ui";
import db from "../db.server";
import { readSheet } from "../lib/diamondSheet";
import { formatCount, plural } from "../lib/numbers";
import { appContext } from "../services/context.server";
import { countAfterImport, importDiamonds } from "../services/diamonds.server";
import { updateSoon } from "../services/priceUpdate.server";

const MAX_BYTES = 15 * 1024 * 1024;
const SHOWN_PROBLEMS = 20;

export const loader = async ({ request }) => {
  await appContext(request);
  return null;
};

export const action = async ({ request }) => {
  const { shop, plan, gql } = await appContext(request);
  const form = await request.formData();
  const file = form.get("file");
  if (!file || typeof file === "string" || !file.size)
    return { problem: "Choose a CSV file first." };
  if (file.size > MAX_BYTES)
    return { problem: "The file is larger than 15 MB. Split it up." };

  const { diamonds, problems, fatal } = readSheet(await file.text());
  if (fatal) return { problem: fatal };
  const total = await countAfterImport({
    shop: shop.shop,
    skus: diamonds.map(({ sku }) => sku),
  });
  if (total > plan.diamonds)
    return {
      problem: `This would make ${formatCount(total)} diamonds. Your plan covers ${formatCount(plan.diamonds)}.`,
    };
  const check = {
    good: diamonds.length,
    bad: problems.length,
    problems: problems.slice(0, SHOWN_PROBLEMS),
  };
  if (form.get("intent") !== "import" || !diamonds.length) return { check };

  const replace = form.get("replace") === "yes";
  // Rows with problems would be hidden as if they were missing
  if (replace && problems.length)
    return {
      check,
      problem: "Fix every row before hiding diamonds that are not in the file.",
    };
  const { saved, hidden } = await importDiamonds({
    shop: shop.shop,
    settings: shop.settings,
    diamonds,
    replace,
  });
  const stale = await db.diamond.count({
    where: { shop: shop.shop, outOfDate: true },
  });
  if (stale) await updateSoon({ shop: shop.shop, gql });
  return {
    imported: { saved, hidden },
    toast: `${plural(saved, "diamond")} imported`,
  };
};

export default function ImportDiamonds() {
  const fetcher = useFetcher();
  const zone = useRef(null);
  const replace = useRef(null);
  const [file, setFile] = useState(null);
  const [sentFile, setSentFile] = useState(null);
  const [version, setVersion] = useState(0);
  useToast(fetcher);
  const { data, state } = fetcher;
  const busy = state !== "idle";
  // A result only counts for the file it came from
  const current = file && file === sentFile && !busy ? data : null;
  const check = current?.check;

  useEffect(() => {
    const element = zone.current;
    if (!element) return undefined;
    const choose = () => setFile(element.files?.[0] ?? null);
    element.addEventListener("input", choose);
    element.addEventListener("change", choose);
    return () => {
      element.removeEventListener("input", choose);
      element.removeEventListener("change", choose);
    };
  }, [version]);

  useEffect(() => {
    if (state !== "idle" || !data?.imported) return;
    setFile(null);
    setSentFile(null);
    setVersion((value) => value + 1);
  }, [state, data]);

  const send = (intent) => {
    const body = new FormData();
    body.set("intent", intent);
    body.set("file", file);
    body.set("replace", replace.current?.checked ? "yes" : "no");
    setSentFile(file);
    fetcher.submit(body, { method: "post", encType: "multipart/form-data" });
  };

  return (
    <s-page heading="Import diamonds">
      <s-link slot="breadcrumb-actions" href="/app/diamonds">
        Diamonds
      </s-link>
      {data?.imported && !file ? (
        <s-banner tone="success" heading="Import finished">
          {plural(data.imported.saved, "diamond")} saved.
          {data.imported.hidden
            ? ` ${plural(data.imported.hidden, "diamond")} not in the file hidden.`
            : ""}
        </s-banner>
      ) : null}
      <s-section heading="1. Prepare your file">
        <s-stack gap="base">
          <s-paragraph>
            One row for each diamond. The file needs SKU, Origin, Shape, Carat,
            Colour, Clarity, and either Price or Price per carat. Leave Quantity
            blank for diamonds you order when they sell.
          </s-paragraph>
          <s-stack direction="inline">
            <DownloadButton
              href="/app/diamonds/template"
              fileName="diamonds-template.csv"
            >
              Download template
            </DownloadButton>
          </s-stack>
        </s-stack>
      </s-section>
      <s-section heading="2. Upload it">
        <s-stack gap="base">
          {current?.problem ? (
            <s-banner tone="critical" heading="Not imported">
              {current.problem}
            </s-banner>
          ) : null}
          <s-drop-zone
            key={version}
            ref={zone}
            label="CSV file"
            accept=".csv,text/csv"
            accessibilityLabel="Upload a CSV file"
          />
          {file ? <s-text>{file.name}</s-text> : null}
          <s-checkbox
            ref={replace}
            label="Hide diamonds that are not in this file"
            details="Use this when the file is your full, current list."
          />
          {check ? (
            <s-banner
              tone={check.bad ? "warning" : "success"}
              heading={`${plural(check.good, "diamond")} ready to import${check.bad ? `, ${plural(check.bad, "row")} with problems` : ""}`}
            >
              {check.bad ? (
                <>
                  Rows with problems are left out.
                  <s-unordered-list>
                    {check.problems.map((problem) => (
                      <s-list-item key={problem.line}>
                        Row {problem.line}
                        {problem.sku ? ` (${problem.sku})` : ""}:{" "}
                        {problem.message}
                      </s-list-item>
                    ))}
                  </s-unordered-list>
                  {check.bad > check.problems.length
                    ? `And ${formatCount(check.bad - check.problems.length)} more.`
                    : ""}
                </>
              ) : null}
            </s-banner>
          ) : null}
          <s-stack direction="inline" gap="small-200" justifyContent="end">
            <s-button
              variant={check?.good ? "secondary" : "primary"}
              disabled={on(!file)}
              loading={on(busy)}
              onClick={() => send("check")}
            >
              Check file
            </s-button>
            <s-button
              variant="primary"
              disabled={on(!check?.good)}
              loading={on(busy)}
              onClick={() => send("import")}
            >
              Import
            </s-button>
          </s-stack>
        </s-stack>
      </s-section>
    </s-page>
  );
}

export const headers = (headersArgs) => boundary.headers(headersArgs);
