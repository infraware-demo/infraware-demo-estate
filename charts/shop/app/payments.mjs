// The payments stub: stands in for a card processor. Authorises
// every amount after a short, realistic wait. Sample data only: no card data.
import { randomUUID } from "node:crypto";
import { env, readJson, send, serve } from "./http.mjs";

const port = Number(env("PORT", "8080"));
const latencyMs = Number(env("LATENCY_MS", "60"));

serve("payments-stub", port, async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (req.method === "GET" && url.pathname === "/healthz") return send(res, 200, { ok: true });
  if (req.method !== "POST" || url.pathname !== "/authorize") return send(res, 404, { error: "not found" });
  const body = await readJson(req);
  if (!body || !Number.isInteger(body.cents) || body.cents < 0) return send(res, 400, { error: "bad amount" });
  await new Promise((r) => setTimeout(r, latencyMs));
  send(res, 200, { authorization: randomUUID(), cents: body.cents, status: "authorized" });
});
