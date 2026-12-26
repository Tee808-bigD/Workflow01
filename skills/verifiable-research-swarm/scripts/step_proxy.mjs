// Thin Node proxy for /api/step. Use when the UI and step handler run on different origins,
// or as a starting point for a single-service deployment.
//
// Usage:
//   UPSTREAM_STEP_URL="https://your-backend.example/api/step" PORT=8787 node step_proxy.mjs

import { createServer } from "node:http";

const PORT = Number(process.env.PORT) || 8787;
const UPSTREAM = process.env.UPSTREAM_STEP_URL || "";
const MAX_BODY_BYTES = 32 * 1024;

function cors(req) {
  const allowed = (process.env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const origin = req.headers.origin;
  const allow = allowed.length === 0 ? "*" : origin && allowed.includes(origin) ? origin : null;
  const headers = {
    "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, x-access-token",
  };
  if (allow) {
    headers["Access-Control-Allow-Origin"] = allow;
    if (allow !== "*") headers["Vary"] = "Origin";
  }
  return headers;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(Object.assign(new Error("Body too large"), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

const server = createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, cors(req));
    res.end();
    return;
  }
  if (req.url === "/health" && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ status: "ok", upstreamConfigured: Boolean(UPSTREAM) }));
    return;
  }
  if (req.url !== "/api/step" || req.method !== "POST") {
    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Use POST /api/step" }));
    return;
  }
  if (!UPSTREAM) {
    res.writeHead(503, { "Content-Type": "application/json", ...cors(req) });
    res.end(JSON.stringify({ error: "UPSTREAM_STEP_URL is not set" }));
    return;
  }
  try {
    const body = await readBody(req);
    const upstream = await fetch(UPSTREAM, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream, application/json",
        ...(req.headers["x-access-token"] ? { "x-access-token": String(req.headers["x-access-token"]) } : {}),
      },
      body,
    });
    const headers = { ...cors(req), "Content-Type": upstream.headers.get("content-type") || "application/json", "Cache-Control": "no-store" };
    if (upstream.headers.get("retry-after")) headers["Retry-After"] = upstream.headers.get("retry-after");
    res.writeHead(upstream.status, headers);
    if (!upstream.body) {
      res.end();
      return;
    }
    for await (const chunk of upstream.body) res.write(chunk);
    res.end();
  } catch (err) {
    const status = err?.statusCode || 502;
    res.writeHead(status, { "Content-Type": "application/json", ...cors(req) });
    res.end(JSON.stringify({ error: err?.message || "Proxy error" }));
  }
});

server.listen(PORT, "0.0.0.0", () => console.log(`step proxy listening on :${PORT}`));
