// Shopify's library sends people here when it can't tell which store they came
// from. Shopify doesn't allow asking for a store address, so this only explains.
export default function Login() {
  return (
    <main style={{ fontFamily: "Inter, sans-serif", padding: "4rem 1.5rem" }}>
      <h1>Open this app from Shopify</h1>
      <p>In your Shopify admin, go to Apps and choose the ring builder.</p>
    </main>
  );
}
