// The shop's cart service: carts in memory, so one replica holds
// them all. Sample data only.
import { env, readJson, send, serve } from "./http.mjs";

const port = Number(env("PORT", "8080"));
const carts = new Map();
const MAX_CARTS = 10000;

serve("cart", port, async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (req.method === "GET" && url.pathname === "/healthz") return send(res, 200, { ok: true, carts: carts.size });
  let m = url.pathname.match(/^\/carts\/([\w-]{1,64})(\/items)?$/);
  if (!m) return send(res, 404, { error: "not found" });
  const id = m[1];
  if (req.method === "GET" && !m[2]) return send(res, 200, { id, items: carts.get(id) || [] });
  if (req.method === "DELETE" && !m[2]) { carts.delete(id); return send(res, 200, { id, items: [] }); }
  if (req.method === "POST" && m[2]) {
    const body = await readJson(req);
    if (!body || typeof body.sku !== "string" || !Number.isInteger(body.qty) || body.qty < 1) return send(res, 400, { error: "bad item" });
    if (!carts.has(id) && carts.size >= MAX_CARTS) carts.delete(carts.keys().next().value);
    const items = carts.get(id) || [];
    const line = items.find((i) => i.sku === body.sku);
    if (line) line.qty += body.qty; else items.push({ sku: body.sku, qty: body.qty });
    carts.set(id, items);
    return send(res, 200, { id, items });
  }
  return send(res, 405, { error: "method not allowed" });
});
