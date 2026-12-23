// dev-api.mjs - local dev server for Netlify function step.mjs
// Serves POST /api/step on port 8888 so Vite proxy can reach it.
import { createServer } from "http";
import { readFileSync } from "fs";

// Load .env
try {
  const env = readFileSync(".env", "utf8");
  for (const line of env.split("\n")) {
    const [k, ...v] = line.trim().split("=");
    if (k && v.length && !process.env[k]) process.env[k] = v.join("=");
  }
} catch {}

const stepMod = await import("./netlify/functions/step.mjs");
const stepHandler = stepMod.default;

const PORT = 8888;

const server = createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    });
    res.end();
    return;
  }

  if (req.url === "/api/step" && req.method === "POST") {
    let body = "";
    for await (const chunk of req) body += chunk;

    const controller = new AbortController();
    res.on("close", () => controller.abort());

    const headers = { "Content-Type": "application/json" };
    if (req.headers["x-access-token"]) headers["x-access-token"] = String(req.headers["x-access-token"]);
    if (req.headers["origin"]) headers["origin"] = String(req.headers["origin"]);
    const request = new Request("http://localhost:8888/api/step", {
      method: "POST",
      headers,
      body,
      signal: controller.signal,
    });

    try {
      const response = await stepHandler(request);
      res.writeHead(response.status, Object.fromEntries(response.headers.entries()));
      if (response.body) {
        const reader = response.body.getReader();
        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            res.write(Buffer.from(value));
          }
        } catch {
          // client aborted
        }
      }
      res.end();
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: err?.message || String(err) }));
    }
    return;
  }

  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: "Not found" }));
});

server.listen(PORT, () => {
  console.log(`Local API server ready on http://localhost:${PORT} (POST /api/step)`);
});
