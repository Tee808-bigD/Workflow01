import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { searchWeb } from "../netlify/functions/step.mjs";

const realFetch = globalThis.fetch;

function mockFetch(handler) {
  globalThis.fetch = async (url, opts = {}) => handler(String(url), opts);
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.TAVILY_API_KEY;
  delete process.env.BRAVE_API_KEY;
});

test("searchWeb uses Tavily when TAVILY_API_KEY is set and caps at 3 links + 2 images", async () => {
  process.env.TAVILY_API_KEY = "test-tavily-key";
  let capturedBody = null;
  let calls = 0;
  mockFetch((url, opts) => {
    calls++;
    assert.ok(url.startsWith("https://api.tavily.com/search"));
    capturedBody = JSON.parse(opts.body);
    return jsonResponse({
      results: [1, 2, 3, 4, 5].map((i) => ({
        title: `Result ${i}`,
        url: `https://example${i}.com/page`,
        content: `Snippet ${i}`,
      })),
      images: ["https://img.example/1.jpg", "https://img.example/2.jpg", "https://img.example/3.jpg"],
    });
  });
  const traces = [];
  const out = await searchWeb("test query", {
    emit: (event, payload) => traces.push({ event, payload }),
    agent: "researcher_1",
  });
  assert.equal(calls, 1);
  assert.equal(capturedBody.max_results, 4);
  assert.equal(capturedBody.include_images, true);
  assert.equal(out.sources.length, 3);
  assert.equal(out.images.length, 2);
  assert.ok(traces.some((t) => t.payload.text.includes("provider=tavily status=200 results=4 images=2")));
});

test("searchWeb uses Brave when only BRAVE_API_KEY is set", async () => {
  process.env.BRAVE_API_KEY = "test-brave-key";
  let headerToken = null;
  mockFetch((url, opts) => {
    assert.ok(url.startsWith("https://api.search.brave.com/res/v1/web/search"));
    headerToken = opts.headers["X-Subscription-Token"];
    return jsonResponse({
      web: {
        results: [
          { title: "Brave A", url: "https://a.example/page", description: "Desc A", thumbnail: { src: "https://img.example/a.jpg" } },
          { title: "Brave B", url: "https://b.example/page", description: "Desc B" },
        ],
      },
    });
  });
  const traces = [];
  const out = await searchWeb("brave query", {
    emit: (event, payload) => traces.push({ event, payload }),
    agent: "researcher_2",
  });
  assert.equal(headerToken, "test-brave-key");
  assert.equal(out.sources.length, 2);
  assert.equal(out.images.length, 1);
  assert.ok(traces.some((t) => t.payload.text.includes("provider=brave status=200")));
});

test("searchWeb falls back to Wikipedia + Openverse with no keys", async () => {
  mockFetch((url) => {
    if (url.startsWith("https://en.wikipedia.org/")) {
      if (url.includes("srlimit=4")) {
        return jsonResponse({
          query: {
            search: [
              { title: "Article One", snippet: "Snippet about one", timestamp: "" },
              { title: "Article Two", snippet: "Snippet about two", timestamp: "" },
            ],
          },
        });
      }
      if (url.includes("list=search")) {
        return jsonResponse({ query: { search: [{ title: "Image Article", snippet: "" }] } });
      }
      return jsonResponse({
        query: { pages: { 1: { title: "Image Article", thumbnail: { source: "https://upload.example/img.jpg" } } } },
      });
    }
    if (url.startsWith("https://api.openverse.org/")) {
      return jsonResponse({ results: [{ thumbnail: "https://openverse.example/img.png", title: "Open", foreign_landing_url: "https://open.example/x" }] });
    }
    throw new Error(`Unexpected URL ${url}`);
  });
  const traces = [];
  const out = await searchWeb("wiki query", {
    emit: (event, payload) => traces.push(payload.text),
    agent: "researcher_3",
  });
  assert.equal(out.sources.length, 2);
  assert.ok(out.sources.every((s) => s.domain === "wikipedia.org"));
  assert.ok(out.images.length >= 1);
  assert.ok(traces.some((t) => t.includes("provider=wikipedia status=200")));
  assert.ok(traces.some((t) => t.includes("provider=openverse status=200")));
});

test("searchWeb uses DuckDuckGo HTML only as the last resort", async () => {
  mockFetch((url) => {
    if (url.startsWith("https://en.wikipedia.org/")) {
      return jsonResponse({ query: { search: [] } });
    }
    if (url.startsWith("https://api.openverse.org/")) {
      return jsonResponse({ results: [] });
    }
    if (url.startsWith("https://html.duckduckgo.com/")) {
      return new Response(
        '<a class="result__a" href="https://ddg.example/one">DDG One</a>' +
          '<a class="result__snippet">Snippet one</a>' +
          '<a class="result__a" href="https://ddg.example/two">DDG Two</a>',
        { status: 200, headers: { "Content-Type": "text/html" } }
      );
    }
    throw new Error(`Unexpected URL ${url}`);
  });
  const traces = [];
  const out = await searchWeb("ddg query", {
    emit: (event, payload) => traces.push(payload.text),
    agent: "researcher_1",
  });
  assert.equal(out.sources.length, 2);
  assert.equal(out.sources[0].domain, "ddg.example");
  assert.ok(traces.some((t) => t.includes("provider=duckduckgo status=200")));
});

test("searchWeb emits an explicit trace when all providers return nothing", async () => {
  mockFetch((url) => {
    if (url.startsWith("https://html.duckduckgo.com/")) {
      return new Response("<html><body>No results</body></html>", { status: 200 });
    }
    if (url.startsWith("https://api.tavily.com/")) {
      return jsonResponse({ error: "blocked" }, 403);
    }
    return jsonResponse({ query: { search: [] }, results: [] });
  });
  process.env.TAVILY_API_KEY = "test-key";
  const traces = [];
  const out = await searchWeb("empty query", {
    emit: (event, payload) => traces.push(payload.text),
    agent: "researcher_1",
  });
  assert.equal(out.sources.length, 0);
  assert.equal(out.images.length, 0);
  assert.ok(traces.some((t) => t.includes("provider=tavily status=403")));
  assert.ok(traces.some((t) => t === "Search blocked/unconfigured: all providers empty"));
});
