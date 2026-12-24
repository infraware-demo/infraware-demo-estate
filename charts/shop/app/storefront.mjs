// The shop's storefront: the front door the load generator drives.
// GET / is the home page, with recommendations from the recommendations
// service (Rotelle) when it answers in time and without them when it does
// not. POST /api/cart/:id/items adds an item through the cart service;
// POST /api/checkout/:id reads the cart, asks checkout-api, takes the payment
// from the payments stub and empties the cart. Sample data only.
import { call, env, readJson, send, serve, Counter } from "./http.mjs";

const port = Number(env("PORT", "8080"));
const cartUrl = env("CART_URL", "http://cart:8080");
const checkoutUrl = env("CHECKOUT_URL", "http://checkout-api.payments.svc:80");
const paymentsUrl = env("PAYMENTS_URL", "http://payments-stub:8080");
const recommendationsUrl = env("RECOMMENDATIONS_URL", "http://rotelle.rotelle.svc:8080");
const requests = new Counter("shop_storefront_requests_total", "Storefront responses by route and status code.");

const products = [
  { sku: "ROT-001", name: "Rigatoni, 500 g", cents: 189 },
  { sku: "ROT-002", name: "Rotelle, 500 g", cents: 199 },
  { sku: "ROT-003", name: "Passata, 700 g", cents: 249 },
];

async function home(res) {
  let recommended = false;
  try {
    const r = await call(`${recommendationsUrl}/`, { timeoutMs: 800 });
    recommended = r.status === 200;
  } catch { /* the page renders without them */ }
  const items = products.map((p) => `<li>${p.name} · ${(p.cents / 100).toFixed(2)} EUR</li>`).join("");
  send(res, 200, `<!doctype html><title>Shop</title><h1>Shop</h1><ul>${items}</ul>${recommended ? "<p>Recommended for you</p>" : ""}`);
  return 200;
}

async function addItem(res, id, body) {
  if (!body || !products.some((p) => p.sku === body.sku)) { send(res, 400, { error: "unknown sku" }); return 400; }
  const r = await call(`${cartUrl}/carts/${id}/items`, { method: "POST", body: { sku: body.sku, qty: body.qty || 1 } });
  send(res, r.status, r.body);
  return r.status;
}

async function checkout(res, id) {
  const cart = await call(`${cartUrl}/carts/${id}`);
  if (cart.status !== 200 || !cart.body.items?.length) { send(res, 409, { error: "empty cart" }); return 409; }
  const quote = await call(`${checkoutUrl}/api/checkout`, { timeoutMs: 3000 });
  if (quote.status !== 200) { send(res, 502, { error: `checkout-api answered ${quote.status}` }); return 502; }
  const cents = cart.body.items.reduce((s, i) => s + (products.find((p) => p.sku === i.sku)?.cents || 0) * i.qty, 0);
  const pay = await call(`${paymentsUrl}/authorize`, { method: "POST", body: { cart: id, cents } });
  if (pay.status !== 200) { send(res, 502, { error: `payment ${pay.status}` }); return 502; }
  await call(`${cartUrl}/carts/${id}`, { method: "DELETE" });
  send(res, 200, { order: pay.body.authorization, cents });
  return 200;
}

serve("storefront", port, async (req, res) => {
  const url = new URL(req.url, "http://x");
  let route = "other", code;
  try {
    if (req.method === "GET" && url.pathname === "/healthz") { send(res, 200, { ok: true }); return; }
    if (req.method === "GET" && url.pathname === "/metrics") {
      res.writeHead(200, { "content-type": "text/plain; version=0.0.4" }).end(requests.text()); return;
    }
    let m;
    if (req.method === "GET" && url.pathname === "/") { route = "home"; code = await home(res); }
    else if (req.method === "POST" && (m = url.pathname.match(/^\/api\/cart\/([\w-]{1,64})\/items$/))) {
      route = "add_item"; code = await addItem(res, m[1], await readJson(req));
    } else if (req.method === "POST" && (m = url.pathname.match(/^\/api\/checkout\/([\w-]{1,64})$/))) {
      route = "checkout"; code = await checkout(res, m[1]);
    } else { send(res, 404, { error: "not found" }); code = 404; }
  } catch (e) {
    console.error(`storefront: ${route}: ${e.message}`);
    code = 502;
    if (!res.headersSent) send(res, 502, { error: "upstream unavailable" });
  }
  requests.inc({ route, code: String(code) });
});
