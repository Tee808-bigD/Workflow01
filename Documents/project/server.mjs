// server.mjs - production server for Render (and local testing).
// Serves the built Vite frontend from dist/ and the API at /api/step.
// Uses the same handler as the Netlify function: netlify/functions/step.mjs.
import { createServer } from "node:http";
import { createReadStream, readFileSync } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Load .env for local runs. On Render, environment variables come from the dashboard.
try {
  const env = readFileSync(path.join(__dirname, ".env"), "utf8");
  for (const line of env.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!match) continue;
    const [, key, rawValue] = match;
    const value = rawValue.replace(/^(['"])(.*)\1$/, "$2");
    if (!process.env[key]) process.env[key] = value;
  }
} catch {}

const stepHandler = (await import("./netlify/functions/step.mjs")).default;
const DIST_DIR = path.join(__dirname, "dist");
const PORT = Number(process.env.PORT) || 8888;
const HOST = process.env.HOST || "0.0.0.0";
const MAX_BODY_BYTES = 512 * 1024;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
};

function corsHeaders(req) {
  const allowed = (process.env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const origin = req.headers.origin;

  let allowOrigin = "*";
  if (allowed.length > 0) {
    allowOrigin = origin && allowed.includes(origin) ? origin : null;
  }

  const headers = {
    "Access-Control-Allow-Methods": "POST, GET, HEAD, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, x-access-token",
    "Access-Control-Max-Age": "86400",
  };
  if (allowOrigin) {
    headers["Access-Control-Allow-Origin"] = allowOrigin;
    if (allowOrigin !== "*") headers["Vary"] = "Origin";
  }
  return headers;
}

function sendJson(req, res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    ...corsHeaders(req),
  });
  res.end(req.method === "HEAD" ? undefined : body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        const err = new Error("Request body too large");
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

async function handleApiStep(req, res) {
  if (req.method === "OPTIONS") {
    res.writeHead(204, corsHeaders(req));
    res.end();
    return;
  }
  if (req.method !== "POST") {
    sendJson(req, res, 405, { error: "Method not allowed. Use POST /api/step." });
    return;
  }

  let body;
  try {
    body = await readBody(req);
  } catch (err) {
    const status = err.statusCode || 400;
    sendJson(req, res, status, { error: err.message || String(err) });
    return;
  }

  const controller = new AbortController();
  res.on("close", () => {
    if (!res.writableEnded) controller.abort();
  });

  const forwardedFor =
    String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() ||
    req.socket.remoteAddress ||
    "unknown";

  const headers = { "Content-Type": req.headers["content-type"] || "application/json" };
  if (req.headers["x-access-token"]) headers["x-access-token"] = String(req.headers["x-access-token"]);
  if (req.headers.origin) headers.origin = String(req.headers.origin);
  headers["x-forwarded-for"] = forwardedFor;

  const request = new Request("http://internal/api/step", {
    method: "POST",
    headers,
    body,
    signal: controller.signal,
  });

  try {
    const response = await stepHandler(request);
    const outHeaders = Object.fromEntries(response.headers.entries());
    Object.assign(outHeaders, corsHeaders(req));
    // Streaming responses must not be cached or buffered by proxies.
    if ((outHeaders["content-type"] || "").includes("text/event-stream")) {
      outHeaders["Cache-Control"] = "no-cache, no-transform";
      outHeaders["X-Accel-Buffering"] = "no";
    }
    res.writeHead(response.status, outHeaders);
    res.flushHeaders?.();
    res.socket?.setNoDelay?.(true);

    if (response.body) {
      const reader = response.body.getReader();
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (!res.write(Buffer.from(value))) {
            await new Promise((resolve) => res.once("drain", resolve));
          }
        }
      } catch {
        // Client disconnected or the handler stream aborted.
      } finally {
        try {
          await reader.cancel();
        } catch {}
      }
    }
    res.end();
  } catch (err) {
    if (!res.headersSent) {
      sendJson(req, res, 500, { error: err?.message || String(err) });
    } else {
      try { res.end(); } catch {}
    }
  }
}

async function serveStatic(req, res, pathname) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8", Allow: "GET, HEAD" });
    res.end("Method not allowed");
    return;
  }

  let relPath;
  try {
    relPath = decodeURIComponent(pathname).replace(/^\/+/, "");
  } catch {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Bad request");
    return;
  }
  if (relPath === "") relPath = "index.html";

  const resolved = path.resolve(DIST_DIR, relPath);
  const insideDist = resolved === DIST_DIR || resolved.startsWith(DIST_DIR + path.sep);
  if (!insideDist) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Forbidden");
    return;
  }

  let filePath = resolved;
  let fileStat = null;
  try {
    fileStat = await stat(filePath);
    if (fileStat.isDirectory()) {
      filePath = path.join(filePath, "index.html");
      fileStat = await stat(filePath);
    }
  } catch {
    fileStat = null;
  }

  // SPA fallback: non-file routes go to index.html.
  if (!fileStat) {
    filePath = path.join(DIST_DIR, "index.html");
    try {
      fileStat = await stat(filePath);
    } catch {
      res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Frontend is not built. Run `npm run build` first.");
      return;
    }
  }

  if (!fileStat.isFile()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const isHashedAsset = filePath.includes(`${path.sep}assets${path.sep}`);
  res.writeHead(200, {
    "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
    "Content-Length": fileStat.size,
    "Cache-Control": isHashedAsset ? "public, max-age=31536000, immutable" : "no-cache",
    ...corsHeaders(req),
  });
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  createReadStream(filePath)
    .on("error", () => {
      try { res.destroy(); } catch {}
    })
    .pipe(res);
}

const server = createServer(async (req, res) => {
  let pathname = "/";
  let method = req.method || "GET";
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    pathname = url.pathname;
  } catch {
    res.writeHead(400, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Bad request URL" }));
    return;
  }

  try {
    if (pathname === "/api/step" || pathname === "/.netlify/functions/step") {
      await handleApiStep(req, res);
      return;
    }
    if (method === "OPTIONS") {
      res.writeHead(204, corsHeaders(req));
      res.end();
      return;
    }
    if (pathname === "/health" || pathname === "/api/health") {
      sendJson(req, res, 200, {
        status: "ok",
        nvidiaConfigured: Boolean(process.env.NVIDIA_API_KEY),
        model: process.env.NVIDIA_MODEL || "nvidia/nemotron-3.5-lightning-30b-a3b",
        time: new Date().toISOString(),
      });
      return;
    }
    if (pathname.startsWith("/api/") || pathname.startsWith("/.netlify/")) {
      sendJson(req, res, 404, { error: "Not found" });
      return;
    }
    await serveStatic(req, res, pathname);
  } catch (err) {
    console.error("[server] Request failed:", err);
    if (!res.headersSent) {
      sendJson(req, res, 500, { error: "Internal server error" });
    } else {
      try { res.end(); } catch {}
    }
  }
});

server.keepAliveTimeout = 65 * 1000;
server.headersTimeout = 70 * 1000;
server.requestTimeout = 0;

server.listen(PORT, HOST, () => {
  console.log(`ResearchSwarm server ready on http://${HOST}:${PORT}`);
  console.log(`[server] NVIDIA_API_KEY=${process.env.NVIDIA_API_KEY ? "present" : "missing"}`);
  console.log(`[server] Static frontend dir: ${DIST_DIR}`);
});
