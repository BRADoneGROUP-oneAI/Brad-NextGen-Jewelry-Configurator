import { isRouteErrorResponse } from "react-router";

// The app's own errors: a page for something that was deleted, or a crash.
// Every other response comes from Shopify's library, which needs it back to
// sign in again or redirect.
export function isAppError(error) {
  if (isRouteErrorResponse(error))
    return error.status === 404 && typeof error.data === "string";
  return error instanceof Error;
}

export function ErrorPage({ error }) {
  const missing = isRouteErrorResponse(error);
  return (
    <s-page heading={missing ? "Not found" : "Something went wrong"}>
      <s-section>
        <s-stack gap="base">
          <s-text>
            {missing
              ? error.data
              : "This page could not be loaded. Your prices and settings are safe. Go back to Home and try again in a minute."}
          </s-text>
          <s-stack direction="inline">
            <s-button href="/app">Go to Home</s-button>
          </s-stack>
        </s-stack>
      </s-section>
    </s-page>
  );
}
