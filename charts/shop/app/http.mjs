// Shared by the shop's services: a JSON client with a timeout, a
// request counter in the Prometheus text format, and a graceful stop.
// Sample data only. Plain Node, no dependencies.
import http from "node:http";

export function env(name, fallback) {
  const v = process.env[name];
  return v === undefined || v === "" ? fallback : v;
}

// call(url, {method, body, timeoutMs}) -> {status, body} or throws
// Error with .outcome "timeout" or "error".
export async function call(url, { method = "GET", body, timeoutMs = 2000 } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method,
      signal: ctl.signal,
      headers: body === undefined ? {} : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let parsed = text;
    try { parsed = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, body: parsed };
  } catch (e) {
    const err = new Error(`${method} ${url}: ${ctl.signal.aborted ? "timed out" : e.cause?.code || e.message}`);
    err.outcome = ctl.signal.aborted ? "timeout" : "error";
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export function readJson(req) {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (c) => { data += c; if (data.length > 65536) req.destroy(); });
    req.on("end", () => { try { resolve(data ? JSON.parse(data) : {}); } catch { resolve(null); } });
    req.on("error", () => resolve(null));
  });
}

export function send(res, status, body) {
  const json = typeof body === "string" ? body : JSON.stringify(body);
  res.writeHead(status, { "content-type": typeof body === "string" ? "text/html; charset=utf-8" : "application/json" });
  res.end(json);
}

// A counter family keyed by label sets, printed in the text format.
export class Counter {
  constructor(name, help) { this.name = name; this.help = help; this.values = new Map(); }
  inc(labels, by = 1) {
    const key = JSON.stringify(labels);
    this.values.set(key, (this.values.get(key) || 0) + by);
  }
  text() {
    let out = `# HELP ${this.name} ${this.help}\n# TYPE ${this.name} counter\n`;
    for (const [k, v] of this.values) out += `${this.name}${fmt(JSON.parse(k))} ${v}\n`;
    return out;
  }
}

// A histogram family keyed by label sets.
export class Histogram {
  constructor(name, help, buckets) { this.name = name; this.help = help; this.buckets = buckets; this.values = new Map(); }
  observe(labels, v) {
    const key = JSON.stringify(labels);
    let h = this.values.get(key);
    if (!h) { h = { counts: this.buckets.map(() => 0), sum: 0, count: 0 }; this.values.set(key, h); }
    this.buckets.forEach((b, i) => { if (v <= b) h.counts[i] += 1; });
    h.sum += v; h.count += 1;
  }
  text() {
    let out = `# HELP ${this.name} ${this.help}\n# TYPE ${this.name} histogram\n`;
    for (const [k, h] of this.values) {
      const l = JSON.parse(k);
      this.buckets.forEach((b, i) => { out += `${this.name}_bucket${fmt({ ...l, le: String(b) })} ${h.counts[i]}\n`; });
      out += `${this.name}_bucket${fmt({ ...l, le: "+Inf" })} ${h.count}\n`;
      out += `${this.name}_sum${fmt(l)} ${h.sum}\n${this.name}_count${fmt(l)} ${h.count}\n`;
    }
    return out;
  }
}

function fmt(labels) {
  const parts = Object.entries(labels).map(([k, v]) => `${k}="${String(v).replace(/["\\\n]/g, "_")}"`);
  return parts.length ? `{${parts.join(",")}}` : "";
}

export function serve(name, port, handler) {
  const server = http.createServer((req, res) => {
    Promise.resolve(handler(req, res)).catch((e) => {
      console.error(`${name}: ${req.method} ${req.url}: ${e.message}`);
      if (!res.headersSent) send(res, 500, { error: "internal" });
    });
  });
  server.keepAliveTimeout = 5000;
  server.listen(port, "0.0.0.0", () => console.log(`${name}: listening on ${port}`));
  for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => server.close(() => process.exit(0)));
  return server;
}
