const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const describe = (error) =>
  JSON.stringify(error?.body ?? error?.errors ?? "") +
  String(error?.message ?? "");

// Shopify's library throws a Response, an error holding the HTTP status, or an
// error without any status when the connection itself broke.
const statusOf = (error) =>
  error instanceof Response
    ? error.status
    : (error?.response?.code ?? error?.body?.errors?.networkStatusCode);

const isThrottled = (error) =>
  statusOf(error) === 429 ||
  /throttled|throttling requests/i.test(describe(error));
const isTemporary = (error) =>
  statusOf(error) >= 500 ||
  statusOf(error) === 408 ||
  /ECONNRESET|ETIMEDOUT|EAI_AGAIN|UND_ERR|fetch failed|socket hang up|other side closed|premature close|terminated|no response available|\b50[0234]\b|internal_server_error|currently being modified/i.test(
    describe(error),
  );

// Wraps Shopify's GraphQL client: returns the data directly, slows down before
// hitting the store's API limit, and retries when Shopify asks us to wait.
export function createGql(admin, { wait = sleep } = {}) {
  return async function gql(query, variables = {}) {
    for (let attempt = 1; ; attempt += 1) {
      try {
        const response = await admin.graphql(query, { variables });
        const body = await response.json();
        if (body.errors) {
          throw Object.assign(new Error("Shopify rejected the request"), {
            errors: body.errors,
          });
        }
        const limit = body.extensions?.cost?.throttleStatus;
        const reserve = Math.min(400, (limit?.maximumAvailable ?? 0) * 0.25);
        if (limit && limit.currentlyAvailable < reserve) {
          await wait(
            ((reserve - limit.currentlyAvailable) / limit.restoreRate) * 1000,
          );
        }
        return body.data;
      } catch (error) {
        const throttled = isThrottled(error);
        const temporary = throttled || isTemporary(error);
        // Other Response objects redirect or ask to sign in again.
        if (error instanceof Response && !temporary) throw error;
        if (throttled && attempt < 10)
          await wait(
            Math.max(1000 * attempt, (error.response?.retryAfter ?? 0) * 1000),
          );
        else if (temporary && !throttled && attempt < 6)
          await wait(1500 * attempt);
        else throw temporary ? Object.assign(error, { temporary }) : error;
      }
    }
  };
}
