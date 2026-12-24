// The shop's load generator and synthetic checks. Every
// JOURNEY_INTERVAL_MS it walks one shopper through the shop: the home page,
// an item into a cart, checkout. Every PROBE_INTERVAL_MS it sends GET / to
// each service in PROBES (name=url,...) with PROBE_TIMEOUT_MS, as a blackbox
// probe would. /metrics on METRICS_PORT:
//   shop_loadgen_requests_total{step, code}      journey steps by status code
//   shop_probe_requests_total{target, code}      probes by status code, or
//                                                "timeout" or "error" (no answer)
//   shop_probe_duration_seconds{target}          answered probes only
// Sample data only.
import { randomUUID } from "node:crypto";
import { call, env, serve, Counter, Histogram } from "./http.mjs";

const storefront = env("STOREFRONT_URL", "http://storefront:8080");
const journeyMs = Number(env("JOURNEY_INTERVAL_MS", "2000"));
const probeMs = Number(env("PROBE_INTERVAL_MS", "1000"));
const probeTimeoutMs = Number(env("PROBE_TIMEOUT_MS", "5000"));
const maxInFlight = Number(env("MAX_IN_FLIGHT", "32"));
const probes = env("PROBES", "").split(",").filter(Boolean).map((p) => p.split("="));
const steps = new Counter("shop_loadgen_requests_total", "Journey steps by step and status code.");
const probeCount = new Counter("shop_probe_requests_total", "Synthetic GET / by target and status code, or timeout or error.");
const probeTime = new Histogram("shop_probe_duration_seconds", "Synthetic GET / time to answer, answered probes only.",
  [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5]);
let inFlight = 0;

async function step(name, url, opts) {
  try {
    const r = await call(url, { timeoutMs: 5000, ...opts });
    steps.inc({ step: name, code: String(r.status) });
    return r.status;
  } catch (e) {
    steps.inc({ step: name, code: e.outcome });
    return 0;
  }
}

async function journey() {
  const cart = randomUUID();
  if ((await step("home", `${storefront}/`)) !== 200) return;
  if ((await step("add_item", `${storefront}/api/cart/${cart}/items`, { method: "POST", body: { sku: "ROT-002", qty: 2 } })) !== 200) return;
  await step("checkout", `${storefront}/api/checkout/${cart}`, { method: "POST" });
}

async function probe(target, url) {
  const t0 = process.hrtime.bigint();
  try {
    const r = await call(url, { timeoutMs: probeTimeoutMs });
    probeCount.inc({ target, code: String(r.status) });
    probeTime.observe({ target }, Number(process.hrtime.bigint() - t0) / 1e9);
  } catch (e) {
    probeCount.inc({ target, code: e.outcome });
  }
}

function bounded(fn) {
  if (inFlight >= maxInFlight) return;
  inFlight += 1;
  fn().finally(() => { inFlight -= 1; });
}

setInterval(() => bounded(journey), journeyMs);
setInterval(() => { for (const [t, u] of probes) bounded(() => probe(t, u)); }, probeMs);

serve("loadgen", Number(env("METRICS_PORT", "9100")), (req, res) => {
  if (req.url === "/metrics") {
    res.writeHead(200, { "content-type": "text/plain; version=0.0.4" }).end(steps.text() + probeCount.text() + probeTime.text());
  } else if (req.url === "/healthz") {
    res.writeHead(200).end("ok\n");
  } else {
    res.writeHead(404).end();
  }
});
console.log(`loadgen: a journey every ${journeyMs} ms on ${storefront}; probes every ${probeMs} ms: ${probes.map((p) => p[0]).join(", ") || "none"}`);
