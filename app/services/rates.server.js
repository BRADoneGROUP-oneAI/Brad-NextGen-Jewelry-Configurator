import "../env.server.js";
import db from "../db.server.js";
import { BASE, indiaAdditions, readMetalflow } from "../lib/metalflow.js";

const ENDPOINT = "https://metalflowapi.com/api/v1/latest";
// The request for every metal already answers in these
const INCLUDED = ["USD", "EUR", "GBP"];

// Never ask for rates more often than this, whatever a store requests. Every
// store shares the same saved response, so cost does not grow with stores.
const MIN_MINUTES = Number(process.env.METALFLOW_MIN_MINUTES) || 25;

let pending = null;

export class RateError extends Error {}

export function latestSnapshot() {
  return db.rateSnapshot.findFirst({ orderBy: { fetchedAt: "desc" } });
}

// Whether a saved response was fetched with this currency included.
export const coversCurrency = (snapshot, currency) =>
  !currency || Boolean(snapshot && currency in snapshot.currencies);

// Returns a saved response when it is recent enough, otherwise fetches one.
// Pass `currency` so a store in a new currency does not wait for the next one.
export async function getSnapshot({ maxAgeMinutes = 60, currency } = {}) {
  const saved = await latestSnapshot();
  const maxAge = Math.max(maxAgeMinutes, MIN_MINUTES) * 60 * 1000;
  if (
    saved &&
    Date.now() - saved.fetchedAt.getTime() < maxAge &&
    coversCurrency(saved, currency)
  )
    return saved;
  pending ??= fetchSnapshot().finally(() => {
    pending = null;
  });
  return pending;
}

async function request(key, params) {
  const url = new URL(ENDPOINT);
  url.search = new URLSearchParams({ ...params, unit: "g" });

  let body, status;
  try {
    const response = await fetch(url, {
      headers: { "x-api-key": key },
      signal: AbortSignal.timeout(20000),
    });
    status = response.status;
    body = await response.json();
  } catch {
    throw new RateError("Could not reach MetalflowAPI for live rates.");
  }
  if (status === 401)
    throw new RateError("MetalflowAPI did not accept the app's key.");
  if (status === 429)
    throw new RateError("The MetalflowAPI request limit has been used up.");
  if (status !== 200)
    throw new RateError(`MetalflowAPI did not return rates (code ${status}).`);
  return body;
}

async function fetchSnapshot() {
  const key = process.env.METALFLOW_API_KEY;
  if (!key) {
    throw new RateError(
      "The MetalflowAPI key is missing. Add METALFLOW_API_KEY to the app's settings.",
    );
  }

  const shops = await db.shop.findMany({
    where: { uninstalledAt: null },
    distinct: ["currency"],
    select: { currency: true },
  });
  const others = shops
    .map((shop) => shop.currency)
    .filter((code) => code !== BASE && !INCLUDED.includes(code));

  const goldIn = (currency) => request(key, { metal: "Gold", currency });
  const [list, rupees, ...rest] = await Promise.all([
    request(key, {}),
    goldIn(BASE),
    // A currency the plan does not include must not stop the other stores
    ...others.map((code) =>
      goldIn(code).catch((error) => {
        console.error(`Rates in ${code}: ${error.message}`);
        return null;
      }),
    ),
  ]);
  const data = readMetalflow(
    {
      list,
      gold: {
        [BASE]: rupees,
        ...Object.fromEntries(others.map((code, i) => [code, rest[i]])),
      },
    },
    indiaAdditions(process.env),
  );
  if (!data) throw new RateError("MetalflowAPI did not return usable rates.");

  const snapshot = await db.rateSnapshot.create({ data });
  await db.rateSnapshot.deleteMany({
    where: { fetchedAt: { lt: new Date(Date.now() - 30 * 86400 * 1000) } },
  });
  return snapshot;
}
