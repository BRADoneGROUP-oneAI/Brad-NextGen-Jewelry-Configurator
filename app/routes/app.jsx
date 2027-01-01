import { useEffect } from "react";
import {
  Outlet,
  useLoaderData,
  useNavigation,
  useRouteError,
  useRouteLoaderData,
} from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { useAppBridge } from "@shopify/app-bridge-react";
import { AppProvider } from "@shopify/shopify-app-react-router/react";
import { ErrorPage, isAppError } from "../components/error-page";
import { appContext } from "../services/context.server";

export const loader = async ({ request }) => {
  await appContext(request);
  return { apiKey: process.env.SHOPIFY_API_KEY || "" };
};

// Shopify's own loading bar, so a click always shows that something happened.
function LoadingBar() {
  const shopify = useAppBridge();
  const busy = useNavigation().state !== "idle";
  useEffect(() => {
    shopify.loading(busy);
  }, [busy, shopify]);
  return null;
}

function AppNav() {
  return (
    <s-app-nav>
      <s-link href="/app" rel="home">
        Home
      </s-link>
      <s-link href="/app/rings">Rings</s-link>
      <s-link href="/app/diamonds">Diamonds</s-link>
      <s-link href="/app/pricing">Pricing</s-link>
      <s-link href="/app/plan">Plan</s-link>
    </s-app-nav>
  );
}

export default function App() {
  const { apiKey } = useLoaderData();
  return (
    <AppProvider apiKey={apiKey}>
      <LoadingBar />
      <AppNav />
      <Outlet />
    </AppProvider>
  );
}

// Shopify's library needs its own thrown responses back to sign in again.
export function ErrorBoundary() {
  const error = useRouteError();
  // Missing when this layout's own loader failed, for example while signing in
  const app = useRouteLoaderData("app");
  if (app && isAppError(error))
    return (
      <AppProvider apiKey={app.apiKey}>
        <AppNav />
        <ErrorPage error={error} />
      </AppProvider>
    );
  return boundary.error(error);
}

export const headers = (headersArgs) => boundary.headers(headersArgs);
