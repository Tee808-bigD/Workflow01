import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import handler, { MAX_BODY_BYTES, RATE_LIMIT_MAX } from "../netlify/functions/step.mjs";

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.ACCESS_TOKEN;
  delete process.env.ALLOWED_ORIGINS;
});

function makeRequest(body, { ip = "10.0.0.1", headers = {} } = {}) {
  return new Request("http://localhost/api/step", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-nf-client-connection-ip": ip, ...headers },
    body,
  });
}

test("rejects non-POST requests", async () => {
  const res = await handler(new Request("http://localhost/api/step", { method: "GET" }));
  assert.equal(res.status, 405);
});

test("rejects unknown action with 400", async () => {
  const res = await handler(makeRequest(JSON.stringify({ action: "nope" }), { ip: "10.0.0.2" }));
  assert.equal(res.status, 400);
  const data = await res.json();
  assert.match(data.error, /Unknown action/);
});

test("rejects body larger than the size cap with 413", async () => {
  const big = JSON.stringify({ action: "plan", payload: { question: "x".repeat(MAX_BODY_BYTES + 10) } });
  const res = await handler(makeRequest(big, { ip: "10.0.0.3" }));
  assert.equal(res.status, 413);
  const data = await res.json();
  assert.match(data.error, /too large/);
});

test("enforces origin allow list when ALLOWED_ORIGINS is set", async () => {
  process.env.ALLOWED_ORIGINS = "https://good.example";
  const blocked = await handler(
    makeRequest(JSON.stringify({ action: "nope" }), { ip: "10.0.0.4", headers: { Origin: "https://evil.example" } })
  );
  assert.equal(blocked.status, 403);

  const allowed = await handler(
    makeRequest(JSON.stringify({ action: "nope" }), { ip: "10.0.0.5", headers: { Origin: "https://good.example" } })
  );
  assert.equal(allowed.status, 400);
});

test("requires x-access-token when ACCESS_TOKEN is set", async () => {
  process.env.ACCESS_TOKEN = "secret-token";
  const missing = await handler(makeRequest(JSON.stringify({ action: "nope" }), { ip: "10.0.0.6" }));
  assert.equal(missing.status, 401);

  const wrong = await handler(
    makeRequest(JSON.stringify({ action: "nope" }), { ip: "10.0.0.7", headers: { "x-access-token": "wrong" } })
  );
  assert.equal(wrong.status, 401);

  const ok = await handler(
    makeRequest(JSON.stringify({ action: "nope" }), { ip: "10.0.0.8", headers: { "x-access-token": "secret-token" } })
  );
  assert.equal(ok.status, 400);
});

test("rate limits one client after the per-minute cap", async () => {
  const ip = "10.0.0.99";
  for (let i = 0; i < RATE_LIMIT_MAX; i++) {
    const res = await handler(makeRequest(JSON.stringify({ action: "nope" }), { ip }));
    assert.equal(res.status, 400);
  }
  const blocked = await handler(makeRequest(JSON.stringify({ action: "nope" }), { ip }));
  assert.equal(blocked.status, 429);
  assert.ok(blocked.headers.get("Retry-After"));
  const data = await blocked.json();
  assert.match(data.error, /Rate limit exceeded/);
});
