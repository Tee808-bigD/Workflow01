// netlify/functions/step.mjs
import {
  officeDocFromResearchDocument,
  officeDocFromClaimResult,
  applyOfficeExtras,
  parseOfficeExtras,
} from "../../src/lib/officeSchema.js";
import {
  buildPassageStore,
  verifyGroundedClaims,
  claimGroundingRows,
  formatInferenceBridge,
  applyCounterexampleProbe,
  buildProbeAudit,
} from "../../src/lib/grounding.js";

const NVIDIA_URL = "https://integrate.api.nvidia.com/v1/chat/completions";
// Fast NVIDIA NIM model. Override with NVIDIA_MODEL if you want another one.
// Note: qwen/qwen4-35b-a3b can take 60-80s per call, which exceeds the Netlify
// function time limit and cuts the stream before any result is sent.
const MODEL = process.env.NVIDIA_MODEL || "nvidia/nemotron-3.5-lightning-30b-a3b";

// ─── Search provider env check (presence only, never prints the key) ──
const SEARCH_ENV = {
  TAVILY_API_KEY: Boolean(process.env.TAVILY_API_KEY),
  BRAVE_API_KEY: Boolean(process.env.BRAVE_API_KEY),
};
console.log(
  `[step.mjs] Search provider env: TAVILY_API_KEY=${SEARCH_ENV.TAVILY_API_KEY ? "present" : "missing"}, BRAVE_API_KEY=${SEARCH_ENV.BRAVE_API_KEY ? "present" : "missing"}`
);

// ─── Concurrency Gate (max 2 in flight) ──────────────────────
const MAX_CONCURRENT = 2;
let activeCount = 0;
const waitQueue = [];

function acquireSemaphore() {
  return new Promise((resolve) => {
    if (activeCount < MAX_CONCURRENT) {
      activeCount++;
      resolve();
    } else {
      waitQueue.push(resolve);
    }
  });
}

function releaseSemaphore() {
  if (waitQueue.length > 0) {
    const next = waitQueue.shift();
    next();
  } else {
    activeCount = Math.max(0, activeCount - 1);
  }
}

async function withConcurrency(fn) {
  await acquireSemaphore();
  try {
    return await fn();
  } finally {
    releaseSemaphore();
  }
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(resolve, ms);
    if (signal) {
      const onAbort = () => {
        clearTimeout(timer);
        reject(new DOMException("Aborted", "AbortError"));
      };
      signal.addEventListener("abort", onAbort, { once: true });
    }
  });
}

// ─── Retryable fetch ─────────────────────────────────────────
const RETRYABLE_STATUSES = new Set([420, 429, 500, 502, 503, 504]);

async function fetchWithRetry(url, options, { agent = "unknown", emit = null, signal = null, maxRetries = 2 } = {}) {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");

    let res;
    try {
      res = await fetch(url, { ...options, signal });
    } catch (err) {
      if (signal?.aborted || err?.name === "AbortError") throw err;
      if (attempt === maxRetries) throw err;
      const delay = [400, 900][Math.min(attempt, 1)];
      const jitter = Math.floor(Math.random() * 150);
      const wait = delay + jitter;
      if (emit) emit("retry", { agent, attempt: attempt + 1, delayMs: wait, reason: `network error: ${err.message}`, message: `${agent}: network error — retrying in ${Math.round(wait / 1000)}s (attempt ${attempt + 1}/${maxRetries})` });
      await sleep(wait, signal);
      continue;
    }

    if (res.ok) return res;

    if (!RETRYABLE_STATUSES.has(res.status) || attempt === maxRetries) {
      return res;
    }

    const retryAfter = res.headers.get("retry-after");
    let retryMs = null;
    if (retryAfter) {
      const n = Number(retryAfter);
      if (!isNaN(n)) retryMs = n * 1000;
    }
    const delay = retryMs ?? [400, 900][Math.min(attempt, 1)];
    const jitter = retryMs ? 0 : Math.floor(Math.random() * 150);
    const wait = delay + jitter;

    const isRateLimit = res.status === 420 || res.status === 429;
    const reason = isRateLimit ? `${res.status} rate limit` : `HTTP ${res.status} server error`;
    if (emit) emit("retry", { agent, attempt: attempt + 1, delayMs: wait, reason, message: `${agent}: ${reason} — retrying in ${Math.round(wait / 1000)}s (attempt ${attempt + 1}/${maxRetries})` });
    await sleep(wait, signal);
  }
}

async function callQwen(messages, { stream = false, thinking = false, deepThinking = false, temperature = 0.4, max_tokens = 1024, agent = "unknown", emit = null, signal = null, model = MODEL } = {}) {
  const useThinking = deepThinking ? true : thinking;
  const res = await withConcurrency(async () => {
    return await fetchWithRetry(NVIDIA_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.NVIDIA_API_KEY}`,
        Accept: stream ? "text/event-stream" : "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        messages,
        max_tokens,
        stream,
        ...(stream ? { stream_options: { include_usage: true } } : {}),
        temperature,
        top_p: 1,
        chat_template_kwargs: { enable_thinking: useThinking },
      }),
    }, { agent, emit, signal });
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`NVIDIA API ${res.status}: ${text}`);
  }
  return res;
}

async function completeJSON(messages, { thinking = false, deepThinking = false, max_tokens = 768, agent = "unknown", emit = null, signal = null, model = MODEL } = {}) {
  const res = await callQwen(messages, { stream: false, thinking, deepThinking, max_tokens, agent, emit, signal, model });
  const data = await res.json();
  const msg = data.choices?.[0]?.message || {};
  const content = msg.content || "";
  const reasoning = msg.reasoning_content || msg.reasoning || "";
  let effectiveContent = content;
  if (!effectiveContent.trim() && reasoning.trim()) {
    const m = reasoning.match(/\{[\s\S]*\}/);
    if (m) effectiveContent = m[0];
  }
  return { content: effectiveContent, reasoning, usage: data.usage || {} };
}

function parseJSON(text) {
  let raw = String(text || "").trim().replace(/```json|```/g, "").trim();
  let parsed = null;
  try { parsed = JSON.parse(raw); } catch {}
  if (!parsed) {
    const m = raw.match(/\{[\s\S]*\}/);
    if (m) { try { parsed = JSON.parse(m[0]); } catch {} }
  }
  return parsed;
}

// ─── Web search helpers ──────────────────────────────────────
function stripHtml(s) {
  return String(s || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

const SEARCH_TIMEOUT_MS = 8000;
const DDG_TIMEOUT_MS = 4000;
const WIKI_USER_AGENT = "ResearchSwarm/1.0 (https://reserchswarm.netlify.app; research agent)";

function emitSearchTrace(emit, agent, provider, status, error, resultsCount = 0, imagesCount = 0) {
  if (!emit) return;
  const parts = [`provider=${provider}`, `status=${status ?? "none"}`];
  if (error) parts.push(`error="${String(error).replace(/\s+/g, " ").slice(0, 200)}"`);
  parts.push(`results=${resultsCount}`, `images=${imagesCount}`);
  emit("trace", { agent, text: `Search ${parts.join(" ")}` });
}

async function runSearchProvider(provider, timeoutMs, parentSignal, emit, agent, requestFn) {
  const ctrl = new AbortController();
  const timer = setTimeout(
    () => ctrl.abort(new DOMException(`timeout after ${timeoutMs}ms`, "AbortError")),
    timeoutMs
  );
  const onParentAbort = () => ctrl.abort();
  if (parentSignal) {
    if (parentSignal.aborted) {
      clearTimeout(timer);
      throw new DOMException("Aborted", "AbortError");
    }
    parentSignal.addEventListener("abort", onParentAbort, { once: true });
  }

  let status = "none";
  let error = null;
  let results = [];
  let images = [];
  try {
    const out = await requestFn(ctrl.signal);
    status = out?.status ?? "none";
    error = out?.error || null;
    results = Array.isArray(out?.results) ? out.results : [];
    images = Array.isArray(out?.images) ? out.images : [];
  } catch (err) {
    if (parentSignal?.aborted) throw err;
    error = err?.name === "AbortError" ? `timeout after ${timeoutMs}ms` : (err?.message || String(err));
    status = "ERR";
  } finally {
    clearTimeout(timer);
    if (parentSignal) parentSignal.removeEventListener("abort", onParentAbort);
  }

  emitSearchTrace(emit, agent, provider, status, error, results.length, images.length);
  return { results, images, status, error };
}

async function tavilyRequest(query, count, signal) {
  const apiKey = process.env.TAVILY_API_KEY;
  const res = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      api_key: apiKey,
      query,
      search_depth: "basic",
      max_results: 4,
      include_images: true,
    }),
    signal,
  });
  const status = res.status;
  if (!res.ok) {
    let text = "";
    try { text = (await res.text()).slice(0, 180); } catch {}
    return { status, results: [], images: [], error: `HTTP ${status}: ${text}` };
  }
  const data = await res.json();
  const results = (Array.isArray(data.results) ? data.results : [])
    .slice(0, count)
    .map((r) => {
      let domain = "";
      try { domain = new URL(r.url).hostname.replace(/^www\./, ""); } catch {}
      return { title: r.title || "", url: r.url || "", snippet: r.content || r.snippet || "", domain };
    })
    .filter((r) => r.title && r.url);
  const rawImages = Array.isArray(data.images) ? data.images : [];
  const images = rawImages
    .slice(0, 2)
    .map((img) => {
      if (typeof img === "string") return { url: img, description: query, source: img };
      return {
        url: img?.url || img?.thumbnail || "",
        description: img?.description || query,
        source: img?.source || img?.url || "",
      };
    })
    .filter((i) => i.url);
  return { status, results, images, error: null };
}

async function braveRequest(query, count, signal) {
  const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=4`;
  const res = await fetch(url, {
    headers: {
      Accept: "application/json",
      "X-Subscription-Token": process.env.BRAVE_API_KEY,
    },
    signal,
  });
  const status = res.status;
  if (!res.ok) {
    let text = "";
    try { text = (await res.text()).slice(0, 180); } catch {}
    return { status, results: [], images: [], error: `HTTP ${status}: ${text}` };
  }
  const data = await res.json();
  const webResults = (data.web?.results || []).slice(0, count);
  const results = webResults
    .map((r) => {
      let domain = "";
      try { domain = new URL(r.url).hostname.replace(/^www\./, ""); } catch {}
      return {
        title: stripHtml(r.title || ""),
        url: r.url || "",
        snippet: stripHtml(r.description || ""),
        domain,
      };
    })
    .filter((r) => r.title && r.url);
  const images = [];
  for (const r of webResults) {
    const thumb = r.thumbnail?.src;
    if (thumb && images.length < 2) {
      images.push({ url: thumb, description: stripHtml(r.title || ""), source: r.url || thumb });
    }
  }
  return { status, results, images, error: null };
}

async function wikipediaRequest(query, count, signal) {
  const wikiUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=${count}&format=json&origin=*`;
  const res = await fetch(wikiUrl, { headers: { "User-Agent": WIKI_USER_AGENT, Accept: "application/json" }, signal });
  const status = res.status;
  if (!res.ok) {
    let text = "";
    try { text = (await res.text()).slice(0, 180); } catch {}
    return { status, results: [], images: [], error: `HTTP ${status}: ${text}` };
  }
  const data = await res.json();
  const items = data.query?.search || [];
  const results = items.slice(0, count).map((item) => ({
    title: item.title,
    url: `https://en.wikipedia.org/wiki/${encodeURIComponent(item.title.replace(/ /g, "_"))}`,
    snippet: (item.snippet || "").replace(/<[^>]+>/g, "").trim(),
    domain: "wikipedia.org",
  }));
  return { status, results, images: [], error: null };
}

async function wikipediaImageRequest(query, count, signal) {
  const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=${Math.max(count, 2)}&format=json&origin=*`;
  const searchRes = await fetch(searchUrl, { headers: { "User-Agent": WIKI_USER_AGENT, Accept: "application/json" }, signal });
  const status = searchRes.status;
  if (!searchRes.ok) {
    let text = "";
    try { text = (await searchRes.text()).slice(0, 180); } catch {}
    return { status, results: [], images: [], error: `HTTP ${status}: ${text}` };
  }
  const searchData = await searchRes.json();
  const titles = (searchData.query?.search || []).slice(0, Math.max(count, 2)).map((s) => s.title);
  const pages = await Promise.all(
    titles.map(async (title) => {
      const imgUrl = `https://en.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(title)}&prop=pageimages&format=json&pithumbsize=300&origin=*`;
      const imgRes = await fetch(imgUrl, { headers: { "User-Agent": WIKI_USER_AGENT, Accept: "application/json" }, signal });
      if (!imgRes.ok) return null;
      const imgData = await imgRes.json();
      const page = Object.values(imgData.query?.pages || {})[0];
      if (page?.thumbnail?.source) {
        return {
          url: page.thumbnail.source,
          description: page.title || title,
          source: `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`,
        };
      }
      return null;
    })
  );
  return { status, results: [], images: pages.filter(Boolean).slice(0, count), error: null };
}

async function openverseRequest(query, count, signal) {
  const url = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(query)}&page_size=${count}`;
  const res = await fetch(url, { headers: { Accept: "application/json", "User-Agent": WIKI_USER_AGENT }, signal });
  const status = res.status;
  if (!res.ok) {
    let text = "";
    try { text = (await res.text()).slice(0, 180); } catch {}
    return { status, results: [], images: [], error: `HTTP ${status}: ${text}` };
  }
  const data = await res.json();
  const images = (data.results || [])
    .slice(0, count)
    .map((img) => ({
      url: img.thumbnail || img.url || "",
      description: img.title || img.alt_text || "",
      source: img.foreign_landing_url || img.url || "",
    }))
    .filter((i) => i.url);
  return { status, results: [], images, error: null };
}

async function duckDuckGoRequest(query, count, signal) {
  const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  const res = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    },
    signal,
  });
  const status = res.status;
  if (!res.ok) {
    let text = "";
    try { text = (await res.text()).slice(0, 180); } catch {}
    return { status, results: [], images: [], error: `HTTP ${status}: ${text}` };
  }
  const html = await res.text();
  const links = [...html.matchAll(/<a[^>]*class="result__a"[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi)];
  const snippets = [...html.matchAll(/<a[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/a>/gi)];
  const results = [];
  const seen = new Set();
  for (let i = 0; i < links.length && results.length < count; i++) {
    let href = links[i][1];
    if (href.includes("uddg=")) {
      const uM = href.match(/uddg=([^&]+)/);
      if (uM) {
        try { href = decodeURIComponent(uM[1]); } catch {}
      }
    }
    const title = stripHtml(links[i][2]);
    const snippet = snippets[i] ? stripHtml(snippets[i][1]) : "";
    let domain = "";
    try { domain = new URL(href).hostname.replace(/^www\./, ""); } catch {}
    if (title && href.startsWith("http") && domain && !seen.has(href)) {
      seen.add(href);
      results.push({ title, url: href, snippet, domain });
    }
  }
  const blocked = results.length === 0 && /captcha|anomaly|unusual traffic/i.test(html);
  return {
    status,
    results,
    images: [],
    error: blocked ? "blocked: captcha/anomaly page" : null,
  };
}

function decodeXmlEntities(s) {
  return String(s || "")
    .replace(/<!\[CDATA\[|\]\]>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ");
}

function parseRssItems(xml, count) {
  const items = [];
  const blocks = String(xml || "").match(/<item[\s>][\s\S]*?<\/item>/gi) || [];
  for (const block of blocks) {
    const rawTitle = (block.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || "";
    const rawLink = (block.match(/<link>([\s\S]*?)<\/link>/i) || [])[1] || (block.match(/<guid[^>]*>([\s\S]*?)<\/guid>/i) || [])[1] || "";
    const rawDesc = (block.match(/<description>([\s\S]*?)<\/description>/i) || [])[1] || "";
    const title = stripHtml(decodeXmlEntities(rawTitle));
    let link = decodeXmlEntities(rawLink).trim();
    const snippet = stripHtml(decodeXmlEntities(rawDesc)).slice(0, 500);
    const rawDate = (block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i) || [])[1] || (block.match(/<published>([\s\S]*?)<\/published>/i) || [])[1] || "";
    const publishedAt = normalizePublishedAt(decodeXmlEntities(rawDate));
    let domain = "";
    try { domain = new URL(link).hostname.replace(/^www\./, ""); } catch {}
    // Bing News RSS wraps publisher links in a bing.com redirect. Decode the real URL.
    if (domain === "bing.com" || domain.endsWith(".bing.com")) {
      try {
        const real = new URL(link).searchParams.get("url");
        if (real) {
          link = real;
          domain = new URL(link).hostname.replace(/^www\./, "");
        }
      } catch {}
    }
    // Google News RSS links are redirects; use the <source url> publisher domain.
    if (domain === "news.google.com" || domain === "google.com") {
      const sourceMatch = block.match(/<source[^>]*url=["']([^"']+)["']/i);
      if (sourceMatch) {
        try { domain = new URL(decodeXmlEntities(sourceMatch[1])).hostname.replace(/^www\./, ""); } catch {}
      }
    }
    if (!title || !link.startsWith("http") || !domain) continue;
    if (/(^|\.)bing\.com$/.test(domain) || domain === "news.google.com" || domain === "google.com") continue;
    if (items.some((x) => x.url === link)) continue;
    items.push({ title, url: link, snippet, domain, publishedAt });
    if (items.length >= count) break;
  }
  return items;
}

async function rssRequest(url, count, signal) {
  const res = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      Accept: "application/rss+xml, application/xml, text/xml, */*",
    },
    signal,
  });
  const status = res.status;
  if (!res.ok) {
    let text = "";
    try { text = (await res.text()).slice(0, 180); } catch {}
    return { status, results: [], images: [], error: `HTTP ${status}: ${text}` };
  }
  const xml = await res.text();
  return { status, results: parseRssItems(xml, count), images: [], error: null };
}

function bingNewsRequest(query, count, signal) {
  return rssRequest(`https://www.bing.com/news/search?q=${encodeURIComponent(query)}&format=rss&count=${Math.max(count, 5)}`, count, signal);
}

function googleNewsRequest(query, count, signal) {
  return rssRequest(
    `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-US&gl=US&ceid=US:en`,
    count,
    signal
  );
}

function yahooNewsRequest(query, count, signal) {
  const yQuery = `${query} (site:yahoo.com OR site:aol.com)`;
  return rssRequest(`https://www.bing.com/news/search?q=${encodeURIComponent(yQuery)}&format=rss&count=${Math.max(count, 5)}`, count, signal);
}

function wireNewsRequest(query, count, signal) {
  const wireQuery = `${query} (site:reuters.com OR site:apnews.com OR site:bbc.com OR site:bloomberg.com OR site:ft.com OR site:nytimes.com OR site:theguardian.com)`;
  return rssRequest(`https://www.bing.com/news/search?q=${encodeURIComponent(wireQuery)}&format=rss&count=${Math.max(count, 5)}`, count, signal);
}

function needsAcademicProviders(query) {
  return /(health|disease|medical|medicine|drug|vaccine|clinical|study|studies|research|trial|brain|dementia|cancer|coffee|diet|nutrition|exercise|sleep|virus|gene|protein|cell|therapy|treatment|science|scientist|symptom|risk)/i.test(query);
}

function needsTechProviders(query) {
  return /(software|code|coding|programming|developer|api|ai|llm|machine learning|tech|startup|security|crypto|python|javascript|typescript|react|node|docker|linux|cloud|database|browser|framework)/i.test(query);
}

async function pubmedRequest(query, count, signal) {
  const headers = { "User-Agent": "ResearchSwarm/1.0", Accept: "application/json" };
  const searchRes = await fetch(
    `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&term=${encodeURIComponent(query)}&retmode=json&retmax=${Math.max(count, 3)}`,
    { headers, signal }
  );
  const status = searchRes.status;
  if (!searchRes.ok) return { status, results: [], images: [], error: `HTTP ${status}` };
  const data = await searchRes.json();
  const ids = data?.esearchresult?.idlist || [];
  if (!ids.length) return { status, results: [], images: [], error: null };
  const sumRes = await fetch(
    `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&id=${ids.join(",")}&retmode=json`,
    { headers, signal }
  );
  const sum = sumRes.ok ? await sumRes.json().catch(() => null) : null;
  const results = [];
  for (const id of ids) {
    const rec = sum?.result?.[id];
    const title = stripHtml(String(rec?.title || `PubMed article ${id}`)).replace(/\.$/, "");
    const authors = (rec?.authors || []).slice(0, 3).map((a) => a.name).filter(Boolean).join(", ");
    const snippet = [rec?.fulljournalname || rec?.source, rec?.pubdate, authors].filter(Boolean).join(". ").slice(0, 500);
    results.push({ title, url: `https://pubmed.ncbi.nlm.nih.gov/${id}/`, snippet, domain: "pubmed.ncbi.nlm.nih.gov", publishedAt: normalizePublishedAt(rec?.pubdate) });
    if (results.length >= count) break;
  }
  return { status, results, images: [], error: null };
}

async function arxivRequest(query, count, signal) {
  const res = await fetch(
    `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(query)}&start=0&max_results=${Math.max(count, 3)}`,
    { headers: { "User-Agent": "ResearchSwarm/1.0", Accept: "application/atom+xml, application/xml, text/xml" }, signal }
  );
  const status = res.status;
  if (!res.ok) return { status, results: [], images: [], error: `HTTP ${status}` };
  const xml = await res.text();
  const entries = xml.match(/<entry>[\s\S]*?<\/entry>/gi) || [];
  const results = [];
  for (const entry of entries) {
    const title = stripHtml(decodeXmlEntities((entry.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || "").replace(/\s+/g, " ")).trim();
    const id = decodeXmlEntities((entry.match(/<id>([\s\S]*?)<\/id>/i) || [])[1] || "").trim();
    const summary = stripHtml(decodeXmlEntities((entry.match(/<summary>([\s\S]*?)<\/summary>/i) || [])[1] || "").replace(/\s+/g, " ")).slice(0, 500);
    const rawDate = (entry.match(/<published>([\s\S]*?)<\/published>/i) || [])[1] || "";
    if (!title || !id.startsWith("http")) continue;
    results.push({ title, url: id.replace(/^http:\/\//, "https://"), snippet: summary, domain: "arxiv.org", publishedAt: normalizePublishedAt(rawDate) });
    if (results.length >= count) break;
  }
  return { status, results, images: [], error: null };
}

async function hackerNewsRequest(query, count, signal) {
  const res = await fetch(
    `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(query)}&hitsPerPage=${Math.max(count, 3)}`,
    { headers: { "User-Agent": "ResearchSwarm/1.0", Accept: "application/json" }, signal }
  );
  const status = res.status;
  if (!res.ok) return { status, results: [], images: [], error: `HTTP ${status}` };
  const data = await res.json();
  const results = [];
  for (const hit of data?.hits || []) {
    const link = hit.url || `https://news.ycombinator.com/item?id=${hit.objectID}`;
    let domain = "news.ycombinator.com";
    try { if (hit.url) domain = new URL(hit.url).hostname.replace(/^www\./, ""); } catch {}
    const title = stripHtml(String(hit.title || hit.story_title || "")).slice(0, 200);
    const snippet = stripHtml(String(hit.story_text || hit.comment_text || "")).replace(/\s+/g, " ").slice(0, 400) ||
      (hit.points ? `${hit.points} points on Hacker News` : "");
    if (!title) continue;
    results.push({ title, url: link, snippet, domain, publishedAt: normalizePublishedAt(hit.created_at) });
    if (results.length >= count) break;
  }
  return { status, results, images: [], error: null };
}

const SEARCH_CACHE_TTL_MS = 15 * 60 * 1000;
const SEARCH_CACHE_MAX = 200;
const searchCache = new Map();

async function searchWeb(query, { signal = null, emit = null, agent = "unknown", maxLinks = 3, maxImages = 2 } = {}) {
  const q = String(query || "").slice(0, 120);
  const cacheKey = `${q.toLowerCase()}|${maxLinks}|${maxImages}`;
  const cached = searchCache.get(cacheKey);
  if (cached && Date.now() - cached.time < SEARCH_CACHE_TTL_MS) {
    if (emit) emit("trace", { agent, text: `Search cache hit: "${q.slice(0, 60)}" (${cached.sources.length} sources, ${cached.images.length} images)` });
    return { sources: cached.sources.map((s) => ({ ...s })), images: cached.images.map((i) => ({ ...i })) };
  }
  const sources = [];
  const images = [];
  const seenUrls = new Set();
  const seenImgs = new Set();

  const addSources = (list) => {
    for (const r of list || []) {
      if (!r || !r.url || seenUrls.has(r.url)) continue;
      if (sources.length >= maxLinks) break;
      seenUrls.add(r.url);
      sources.push(enrichSource(r));
    }
  };
  const addImages = (list) => {
    for (const img of list || []) {
      if (!img || !img.url || seenImgs.has(img.url)) continue;
      if (images.length >= maxImages) break;
      seenImgs.add(img.url);
      images.push(img);
    }
  };

  // 1. Primary keyed provider: Tavily, else Brave.
  if (process.env.TAVILY_API_KEY) {
    const out = await runSearchProvider("tavily", SEARCH_TIMEOUT_MS, signal, emit, agent, (sig) => tavilyRequest(q, 4, sig));
    addSources(out.results);
    addImages(out.images);
  } else if (process.env.BRAVE_API_KEY) {
    const out = await runSearchProvider("brave", SEARCH_TIMEOUT_MS, signal, emit, agent, (sig) => braveRequest(q, 4, sig));
    addSources(out.results);
    addImages(out.images);
  }

  // 2. Keyless news + web providers (parallel) to get many independent domains:
  //    Bing News RSS, Google News RSS, wire/outlet search, Yahoo/AOL search, DuckDuckGo HTML.
  if (sources.length < maxLinks) {
    const calls = [
      { name: "bing-news", promise: runSearchProvider("bing-news", SEARCH_TIMEOUT_MS, signal, emit, agent, (sig) => bingNewsRequest(q, 6, sig)) },
      { name: "google-news", promise: runSearchProvider("google-news", SEARCH_TIMEOUT_MS, signal, emit, agent, (sig) => googleNewsRequest(q, 6, sig)) },
      { name: "wire-news", promise: runSearchProvider("wire-news", SEARCH_TIMEOUT_MS, signal, emit, agent, (sig) => wireNewsRequest(q, 6, sig)) },
      { name: "yahoo-news", promise: runSearchProvider("yahoo-news", SEARCH_TIMEOUT_MS, signal, emit, agent, (sig) => yahooNewsRequest(q, 6, sig)) },
      { name: "duckduckgo", promise: runSearchProvider("duckduckgo", DDG_TIMEOUT_MS, signal, emit, agent, (sig) => duckDuckGoRequest(q, 4, sig)) },
    ];
    if (needsAcademicProviders(q)) {
      calls.push({ name: "pubmed", promise: runSearchProvider("pubmed", SEARCH_TIMEOUT_MS, signal, emit, agent, (sig) => pubmedRequest(q, 4, sig)) });
      calls.push({ name: "arxiv", promise: runSearchProvider("arxiv", SEARCH_TIMEOUT_MS, signal, emit, agent, (sig) => arxivRequest(q, 4, sig)) });
    }
    if (needsTechProviders(q)) {
      calls.push({ name: "hackernews", promise: runSearchProvider("hackernews", SEARCH_TIMEOUT_MS, signal, emit, agent, (sig) => hackerNewsRequest(q, 4, sig)) });
    }
    const outs = await Promise.all(calls.map(async (c) => ({ name: c.name, ...(await c.promise) })));
    const primary = outs.filter((o) => o.name === "pubmed" || o.name === "arxiv");
    const secondary = outs.filter((o) => o.name !== "pubmed" && o.name !== "arxiv");
    // Primary studies get priority, but at most 2 per provider so news stays in the mix.
    for (const out of primary) addSources((out.results || []).slice(0, 2));
    for (const out of secondary) addSources(out.results);
    for (const out of primary) addSources((out.results || []).slice(2));
  }

  // 3. Wikipedia as a supplemental fallback, not the default source.
  if (sources.length < maxLinks) {
    const out = await runSearchProvider("wikipedia", SEARCH_TIMEOUT_MS, signal, emit, agent, (sig) => wikipediaRequest(q, 4, sig));
    addSources(out.results);
  }
  if (images.length < maxImages) {
    const out = await runSearchProvider("wikipedia-images", SEARCH_TIMEOUT_MS, signal, emit, agent, (sig) => wikipediaImageRequest(q, maxImages, sig));
    addImages(out.images);
  }
  if (images.length < maxImages) {
    const out = await runSearchProvider("openverse", SEARCH_TIMEOUT_MS, signal, emit, agent, (sig) => openverseRequest(q, maxImages, sig));
    addImages(out.images);
  }

  if (sources.length === 0 && images.length === 0) {
    if (emit) emit("trace", { agent, text: "Search blocked/unconfigured: all providers empty" });
  }

  const result = { sources: sources.slice(0, maxLinks), images: images.slice(0, maxImages) };
  if (result.sources.length || result.images.length) {
    searchCache.set(cacheKey, {
      time: Date.now(),
      sources: result.sources.map((s) => ({ ...s })),
      images: result.images.map((i) => ({ ...i })),
    });
    if (searchCache.size > SEARCH_CACHE_MAX) {
      searchCache.delete(searchCache.keys().next().value);
    }
  }
  return result;
}

function domainReputation(domain) {
  if (!domain) return 30;
  const d = domain.toLowerCase();
  if (d.endsWith(".gov") || d.endsWith(".edu") || d.endsWith(".ac.uk")) return 90;
  if (d.includes("arxiv.org") || d.includes("pubmed") || d.includes("nature.com") || d.includes("sciencedirect")) return 85;
  if (d.includes("wikipedia.org") || d.includes("britannica.com")) return 75;
  if (
    d.includes("reuters.com") || d.includes("apnews.com") || d.includes("bbc.") ||
    d.includes("bloomberg.com") || d.includes("ft.com") || d.includes("economist.com") ||
    d.includes("cnn.com") || d.includes("nytimes.com") || d.includes("theguardian.com") ||
    d.includes("washingtonpost.com") || d.includes("npr.org") || d.includes("aljazeera.com") || d.includes("afp.com")
  ) return 80;
  if (d.includes("yahoo.com") || d.includes("aol.com") || d.includes("msn.com") || d.includes("newsweek.com") || d.includes("time.com")) return 65;
  if (d.includes("github.com") || d.includes("stackoverflow.com")) return 70;
  if (d.includes("medium.com") || d.includes("substack.com")) return 55;
  return 40;
}

function computeVerification(allSources, partial = false) {
  const domains = allSources.map((s) => s.domain).filter(Boolean);
  const uniqueDomains = [...new Set(domains)];
  const diversity = uniqueDomains.length / Math.max(domains.length, 1);
  const avgReputation = uniqueDomains.reduce((sum, d) => sum + domainReputation(d), 0) / Math.max(uniqueDomains.length, 1);
  const echoChamber = uniqueDomains.length <= 3 && allSources.length > 4;
  let score = Math.round(avgReputation * 0.6 + diversity * 100 * 0.4);
  if (echoChamber) score = Math.max(0, score - 20);
  score = Math.min(100, Math.max(0, score));
  const badges = [];
  if (allSources.length === 0) {
    badges.push({ claim: "No sources found", status: "UNVERIFIED", detail: "Model-only, no URL" });
  } else {
    const multiDomain = uniqueDomains.length >= 2;
    if (multiDomain) badges.push({ claim: "Cross-source agreement", status: "VERIFIED", detail: `Supported by ${uniqueDomains.length} distinct domains` });
    else badges.push({ claim: "Single source", status: "PARTIAL", detail: "Only 1 distinct domain found" });
    if (echoChamber) badges.push({ claim: "Echo chamber risk", status: "PARTIAL", detail: "Multiple researchers cited same limited domains" });
    const hasConflict = allSources.some((s) => {
      const text = (s.snippet || "").toLowerCase();
      return text.includes("however") || text.includes("contrary") || text.includes("disputed") || text.includes("debate");
    });
    if (hasConflict) badges.push({ claim: "Conflicting sources detected", status: "PARTIAL", detail: "Some sources present opposing views" });
  }
  if (partial) badges.push({ claim: "Partial completion", status: "PARTIAL", detail: "One or more researchers failed; report based on available results" });
  return { score, diversity: Math.round(diversity * 100), echoChamber, domains: uniqueDomains, badges, sourceDiversityScore: Math.round(diversity * 100) };
}

// ─── Claim-level verification ────────────────────────────────
const STOPWORDS = new Set(["the", "and", "for", "are", "but", "not", "you", "all", "can", "has", "had", "was", "were", "with", "this", "that", "from", "they", "have", "will", "would", "there", "their", "been", "more", "when", "which", "what", "also", "than", "then", "into", "over", "such", "some", "only", "very", "just", "about", "after", "before", "between", "because", "these", "those", "using", "used", "use", "based", "claim", "claims", "source", "sources", "according", "however", "shows", "show", "according"]);
const SUPPORT_THRESHOLD = 0.25;

function keywords(text) {
  return [...new Set(
    String(text || "")
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 4 && !STOPWORDS.has(w))
  )];
}

function splitClaims(content) {
  return String(content || "")
    .split(/\n+/)
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").replace(/\*\*|__|`/g, "").trim())
    .filter((l) => l.length >= 20);
}

function claimSupportScore(claim, source) {
  const words = keywords(claim);
  if (words.length === 0) return 0;
  const hay = `${source?.title || ""} ${source?.snippet || ""}`.toLowerCase();
  const hits = words.filter((w) => hay.includes(w)).length;
  return hits / words.length;
}

function citedSources(claim, sources) {
  const text = String(claim || "").toLowerCase();
  const cited = [];
  for (const s of sources || []) {
    const domain = String(s.domain || "").toLowerCase().replace(/^www\./, "");
    if (!domain) continue;
    if (text.includes(domain) || (s.url && text.includes(String(s.url).toLowerCase()))) {
      cited.push(s);
    }
  }
  return cited;
}

function verifyClaims(researchResults) {
  const claims = [];
  const byResult = [];
  for (const r of researchResults || []) {
    const sources = r.sources || [];
    const lines = splitClaims(r.content);
    let verified = 0;
    let partial = 0;
    for (const line of lines) {
      const cited = citedSources(line, sources);
      let status;
      let detail;
      let supporting = [];
      if (cited.length === 0) {
        status = "UNVERIFIED";
        detail = "No cited source in this claim";
      } else {
        supporting = cited
          .map((s) => ({ domain: s.domain, url: s.url, score: claimSupportScore(line, s) }))
          .filter((s) => s.score >= SUPPORT_THRESHOLD);
        const domains = [...new Set(supporting.map((s) => s.domain))];
        if (domains.length >= 2) {
          status = "VERIFIED";
          detail = `Supported by ${domains.length} cited domains`;
        } else if (domains.length === 1) {
          status = "PARTIAL";
          detail = `Supported by ${domains[0]} only`;
        } else {
          status = "UNVERIFIED";
          detail = `Cited source (${cited.map((s) => s.domain).join(", ")}) does not support this claim`;
        }
      }
      if (status === "VERIFIED") verified++;
      if (status === "PARTIAL") partial++;
      claims.push({ claim: line.slice(0, 160), status, detail, supporting, resultIndex: r.index });
    }
    let resultStatus = "UNVERIFIED";
    if (claims.filter((c) => c.resultIndex === r.index).length > 0) {
      if (verified > 0 && partial === 0 && verified === lines.length) resultStatus = "VERIFIED";
      else if (verified > 0 || partial > 0) resultStatus = "PARTIAL";
    }
    byResult.push({ index: r.index, status: resultStatus });
  }
  return { claims, byResult };
}

function sourceVerifications(claims, allSources) {
  const statusByUrl = new Map();
  for (const c of claims || []) {
    for (const s of c.supporting || []) {
      const prev = statusByUrl.get(s.url) || "UNVERIFIED";
      if (c.status === "VERIFIED") statusByUrl.set(s.url, "VERIFIED");
      else if (prev !== "VERIFIED") statusByUrl.set(s.url, "PARTIAL");
    }
  }
  return (allSources || []).map((s) => ({
    title: s.title,
    url: s.url,
    domain: s.domain,
    snippet: s.snippet,
    verification: statusByUrl.get(s.url) || "UNVERIFIED",
  }));
}

// ─── Recommendations ─────────────────────────────────────────
function buildRecommendations({ question, researchResults, verificationData, claimVerification, isPartial }) {
  const recs = [];
  const claims = claimVerification?.claims || [];
  const unverified = claims.filter((c) => c.status === "UNVERIFIED");
  const partial = claims.filter((c) => c.status === "PARTIAL");

  if (isPartial) {
    recs.push({
      title: "Re-run the missing research angles",
      priority: "HIGH",
      rationale: "Some researchers did not return results, so the report is partial.",
      nextSteps: [
        "Run the question again to fill the missing sub-tasks.",
        "Check the Agent Trace for provider errors before retrying.",
      ],
    });
  }
  if (unverified.length > 0) {
    recs.push({
      title: `Verify ${unverified.length} unsupported claim(s)`,
      priority: "HIGH",
      rationale: "These claims had no cited source, or the cited source does not support them.",
      nextSteps: unverified.slice(0, 3).map((c) => `Find a primary source for: ${c.claim.slice(0, 90)}`),
    });
  }
  if (verificationData.echoChamber || verificationData.diversity < 50) {
    recs.push({
      title: "Increase source diversity",
      priority: "MEDIUM",
      rationale: `Source diversity is ${verificationData.diversity}% across ${verificationData.domains.length} domain(s)${verificationData.echoChamber ? ", and sources repeat the same few domains" : ""}.`,
      nextSteps: [
        "Add TAVILY_API_KEY or BRAVE_API_KEY so search returns more domains.",
        "Look for primary sources such as .gov, .edu or peer-reviewed papers.",
      ],
    });
  }
  if (partial.length > 0) {
    recs.push({
      title: "Cross-check partially supported claims",
      priority: "MEDIUM",
      rationale: `${partial.length} claim(s) rest on only one cited domain.`,
      nextSteps: partial.slice(0, 3).map((c) => `Find a second source for: ${c.claim.slice(0, 90)}`),
    });
  }
  recs.push({
    title: "Run a focused follow-up",
    priority: "LOW",
    rationale: "A narrower question gives each researcher more specific search results.",
    nextSteps: [
      "Ask about one specific part of the original question.",
      `Follow up on: ${String(question || "").slice(0, 120)}`,
    ],
  });
  return recs.slice(0, 5);
}

function sseHeaders() {
  return {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  };
}

function makeStream(runner, signal = null) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const emit = (event, payload) => {
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`));
        } catch {}
      };
      try {
        await runner(emit, signal);
      } catch (err) {
        if (!signal?.aborted) emit("error", { message: err?.message || String(err) });
      } finally {
        try { controller.close(); } catch {}
      }
    },
    cancel() {
      // client aborted
    },
  });
  return new Response(stream, { headers: sseHeaders() });
}

async function streamQwen(messages, opts, emit, signal = null) {
  const res = await callQwen(messages, { ...opts, stream: true, emit, signal });
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  let usage = null;
  while (true) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) continue;
      const dataStr = trimmed.replace(/^data:\s*/, "");
      if (dataStr === "[DONE]") continue;
      try {
        const chunk = JSON.parse(dataStr);
        if (chunk.usage)
 usage = chunk.usage;
        const delta = chunk.choices?.[0]?.delta || {};
        const token = delta.content || "";
        if (token) {
          text += token;
          emit("token", { agent: opts.agent || "unknown", token });
        }
      } catch {}
    }
  }
  return { text, usage: usage || {} };
}

// ─── Action handlers ─────────────────────────────────────────

async function handlePlan(payload, emit, signal) {
  const question = String(payload?.question || "").trim();
  const deepThinking = !!payload?.deepThinking;
  const pStart = Date.now();
  emit("agent_status", { agent: "planner", status: "running" });

  const messages = [
    {
      role: "system",
      content: `You are a research planner. Return ONLY valid JSON with this exact shape: {"angles":[{"type":"mainstream","query":"..."},{"type":"counter","query":"..."}],"assignments":[{"id":1,"angles":[{"type":"mainstream","query":"..."},{"type":"alternative","query":"..."}]}]}. Rules: exactly 3 mainstream and 3 counter-narrative angles (6 total). Exactly 3 assignments. Each assignment covers one mainstream angle and one counter angle. Queries 5-12 words. No markdown, no prose.`,
    },
    { role: "user", content: question },
  ];

  if (deepThinking) emit("trace", { agent: "planner", text: "High-quality doc mode ON: deeper planning, extra sources, senior-level report and Office pack." });
  const { text, usage } = await streamQwen(messages, { thinking: false, deepThinking, max_tokens: deepThinking ? 900 : 600, temperature: 0.4, agent: "planner", emit, signal }, emit, signal);
  const plannerLatencyMs = Date.now() - pStart;

  const parsed = parseJSON(text) || {};
  let angles = Array.isArray(parsed.angles) ? parsed.angles : [];
  angles = angles
    .filter((a) => a && typeof a.query === "string")
    .map((a) => ({ type: a.type === "mainstream" ? "mainstream" : "counter", query: a.query }));

  const ms = angles.filter((a) => a.type === "mainstream");
  const cn = angles.filter((a) => a.type === "counter");
  while (ms.length < 3) ms.push({ type: "mainstream", query: `${question} mainstream perspective ${ms.length + 1}`.slice(0, 80) });
  while (cn.length < 3) cn.push({ type: "counter", query: `${question} counter narrative ${cn.length + 1}`.slice(0, 80) });
  const normalizedAngles = [...ms.slice(0, 3), ...cn.slice(0, 3)];

  let assignments = Array.isArray(parsed.assignments) ? parsed.assignments : (Array.isArray(parsed.subtasks) ? parsed.subtasks : null);
  if (!Array.isArray(assignments) || assignments.length === 0) {
    assignments = [0, 1, 2].map((i) => ({
      id: i + 1,
      type: "mixed",
      query: `${ms[i].query} | ${cn[i].query}`,
      angles: [ms[i], cn[i]],
    }));
  }
  assignments = assignments.slice(0, 3).map((s, i) => ({
    id: s.id || i + 1,
    type: s.type || "mixed",
    query: s.query || `${ms[i].query} | ${cn[i].query}`,
    angles: Array.isArray(s.angles) && s.angles.length ? s.angles.map((a) => ({
      type: a.type === "mainstream" ? "mainstream" : "counter",
      query: a.query || (a.type === "mainstream" ? ms[i].query : cn[i].query),
    })) : [ms[i], cn[i]],
  }));
  while (assignments.length < 3) {
    const i = assignments.length;
    assignments.push({ id: i + 1, type: "mixed", query: `${ms[i].query} | ${cn[i].query}`, angles: [ms[i], cn[i]] });
  }

  emit("angles", { chunk: "combined", angles: normalizedAngles });
  emit("trace", { agent: "planner", text: `Angles: ${assignments.map((s) => s.angles.map((a) => `[${a.type}] ${a.query}`).join(" + ")).join(" || ")}` });
  emit("agent_status", { agent: "planner", status: "done", subtasks: assignments, usage, latencyMs: plannerLatencyMs });
  emit("planner_subtasks", { subtasks: assignments, usage, latencyMs: plannerLatencyMs });
  emit("done", { final: false });
}

async function handleResearch(payload, emit, signal) {
  const question = String(payload?.question || "").trim();
  const deepThinking = !!payload?.deepThinking;
  const sub = payload?.subtask || {};
  const subtaskId = sub.id || 1;
  const agentName = `researcher_${subtaskId}`;
  const angs = Array.isArray(payload?.angles) && payload.angles.length ? payload.angles : (sub.angles || []);
  const a0 = angs[0] || { type: "mainstream", query: question };
  const a1 = angs[1] || { type: "counter", query: question };

  const rStart = Date.now();
  emit("agent_status", { agent: agentName, status: "running" });
  emit("search_start", { agent: agentName, query: sub.query || `${a0.query} | ${a1.query}` });

  const highQuality = deepThinking;
  const maxLinksPerQuery = highQuality ? 4 : 3;
  const maxResearchSources = highQuality ? 5 : 3;
  const snippetLimit = highQuality ? 700 : 400;

  // Web fetches first, no LLM. Run both angle searches in parallel.
  const [res0, res1] = await Promise.all([
    searchWeb(a0.query, { signal, emit, agent: agentName, maxLinks: maxLinksPerQuery, maxImages: 2 }),
    searchWeb(a1.query, { signal, emit, agent: agentName, maxLinks: maxLinksPerQuery, maxImages: 2 }),
  ]);
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");

  const seenUrls = new Set();
  const searchResults = [];
  for (const r of [...res0.sources, ...res1.sources]) {
    if (!seenUrls.has(r.url)) { seenUrls.add(r.url); searchResults.push(r); }
    if (searchResults.length >= maxResearchSources) break;
  }
  const seenImgs = new Set();
  const compactImages = [];
  for (const img of [...res0.images, ...res1.images]) {
    if (!img.url || seenImgs.has(img.url)) continue;
    seenImgs.add(img.url);
    compactImages.push(img);
    if (compactImages.length >= 2) break;
  }

  if (searchResults.length > 0) emit("search_results", { agent: agentName, results: searchResults, angleType: "mixed" });
  if (compactImages.length > 0) emit("image_results", { agent: agentName, images: compactImages, angleType: "mixed" });

  const searchContext = searchResults.length > 0
    ? searchResults.map((r, i) => `[${i + 1}] ${r.title}: ${String(r.snippet || "").slice(0, snippetLimit)} (${r.url}) [${r.domain}]`).join("\n")
    : "No search results found.";

  emit("trace", { agent: agentName, text: `Found ${searchResults.length} sources, ${compactImages.length} images` });

  let res = "";
  let usage = {};
  let researcherFailed = false;
  try {
    const out = await streamQwen(
      [
        {
          role: "system",
          content: highQuality
            ? "You are a senior Researcher agent covering one mainstream and one counter angle. Analyze every provided search result and write detailed structured notes for a decision-grade report. Include concrete facts, numbers, dates, names, mechanisms, and caveats for each angle. Cite sources by domain and URL. Note conflicts, evidence quality, and source-independence limits. Do not fabricate facts or URLs. Base findings ONLY on provided results."
            : "You are a Researcher agent covering one mainstream and one counter angle. Analyze the compact search results and provide concise structured findings (bullet points, key facts, caveats) for each angle. Cite sources by domain. Note conflicts or low diversity. Do not fabricate URLs. Base findings ONLY on provided results.",
        },
        { role: "user", content: `Main question: ${question}\nAngles:\n1. [MAINSTREAM] ${a0.query}\n2. [COUNTER] ${a1.query}\n\nSearch results (max ${maxResearchSources}, ${snippetLimit} chars each):\n${searchContext}` },
      ],
      { thinking: false, deepThinking, max_tokens: highQuality ? 900 : 450, temperature: 0.4, agent: agentName, emit, signal },
      emit,
      signal
    );
    res = out.text;
    usage = out.usage || {};
  } catch (err) {
    if (err?.name === "AbortError") throw err;
    researcherFailed = true;
    if (searchResults.length > 0) {
      res = searchResults
        .map((r, i) => `- ${r.title} (${r.domain}): ${String(r.snippet || "").slice(0, 200)}`)
        .join("\n");
    } else {
      res = "No search results were available and the language model failed. This researcher produced no findings.";
    }
    emit("trace", { agent: agentName, text: `Model failed (${err?.message || err}); using fallback summary` });
  }

  const latencyMs = Date.now() - rStart;
  emit("trace", { agent: agentName, text: `Completed in ${latencyMs}ms (${searchResults.length} sources, ${usage?.total_tokens || 0} tokens)` });
  emit("agent_status", { agent: agentName, status: researcherFailed ? "error" : "done", latencyMs });

  emit("research_result", {
    index: subtaskId,
    type: "mixed",
    subtask: sub.query || `${a0.query} | ${a1.query}`,
    content: res,
    usage,
    latencyMs,
    sources: searchResults,
    images: compactImages,
    angles: [a0, a1],
  });
  emit("done", { final: false });
}

// ─── Document Architect: one small structured call for the Office package extras ──
const DOC_ARCH_SYSTEM = `You are a consulting document architect. Using ONLY the research findings provided, return ONLY valid JSON (no markdown, no prose) with this exact shape:
{"bottomLine":"two sentences, bottom line up front","keyTakeaways":["short takeaway"],"matrix":[{"initiativeOrClaim":"...","effort":"LOW|MED|HIGH","impact":"LOW|MED|HIGH","confidence":0,"owner":"...","priority":"P1|P2|P3","nextStep":"..."}],"riskRegister":[{"risk":"...","likelihood":"LOW|MED|HIGH","severity":"LOW|MED|HIGH","mitigation":"..."}],"recommendations":[{"title":"...","rationale":"...","priority":"HIGH|MEDIUM|LOW","nextSteps":["..."]}]}
Rules: use BLUF and MECE thinking. Do not invent facts, numbers, or URLs. Every item must come from the provided findings. Max 5 matrix rows, 5 risks, 4 recommendations, 4 takeaways. Keep each text field short.`;

const DOC_ARCH_SYSTEM_HQ = `You are a senior partner-level consulting document architect writing for an executive and board audience. Using ONLY the research findings provided, return ONLY valid JSON (no markdown, no prose) with this exact shape:
{"bottomLine":"3-4 sentences, bottom line up front with the strongest verified evidence and the key caveat","keyTakeaways":["specific, evidence-backed takeaway with numbers or names when present"],"matrix":[{"initiativeOrClaim":"...","effort":"LOW|MED|HIGH","impact":"LOW|MED|HIGH","confidence":0,"owner":"...","priority":"P1|P2|P3","nextStep":"..."}],"riskRegister":[{"risk":"...","likelihood":"LOW|MED|HIGH","severity":"LOW|MED|HIGH","mitigation":"..."}],"recommendations":[{"title":"...","rationale":"...","priority":"HIGH|MEDIUM|LOW","nextSteps":["..."]}]}
Rules: use BLUF and MECE thinking. Do not invent facts, numbers, or URLs. Every item must come from the provided findings. Make every takeaway, risk, and recommendation specific, decision-useful, and tied to the evidence. Include the strongest counter-evidence and source limitations. Max 6 matrix rows, 6 risks, 5 recommendations, 6 takeaways.`;

async function buildOfficeExtras({ question, researchResults, verificationData, claimVerification, isPartial, deepThinking, emit, signal }) {
  const startedAt = Date.now();
  const highQuality = !!deepThinking;
  const statusByIndex = new Map((claimVerification?.byResult || []).map((v) => [v.index, v.status]));
  const digestLimit = highQuality ? 1800 : 700;
  const digest = researchResults
    .map(
      (r, i) =>
        `Finding ${i + 1} [${statusByIndex.get(r.index) || "UNVERIFIED"}] ${r.subtask}\n${String(r.content || "").slice(0, digestLimit)}\nSources: ${(r.sources || []).map((s) => `${s.domain} (${s.url})`).join(", ") || "none"}`
    )
    .join("\n\n");
  const messages = [
    { role: "system", content: highQuality ? DOC_ARCH_SYSTEM_HQ : DOC_ARCH_SYSTEM },
    {
      role: "user",
      content: `Question: ${question}\nTrust Score: ${verificationData.score}/100\nSource Diversity: ${verificationData.sourceDiversityScore}/100 (${verificationData.domains.join(", ")})\nEcho chamber: ${verificationData.echoChamber}\n${isPartial ? "PARTIAL RUN: some researchers failed, so data is incomplete.\n" : ""}\nFindings:\n${digest}`,
    },
  ];
  const archMaxTokens = highQuality ? 2200 : 1200;
  const opts = { thinking: false, deepThinking: highQuality, max_tokens: archMaxTokens, agent: "document_architect", emit, signal };
  try {
    emit("trace", { agent: "system", text: highQuality ? "Document Architect: building the senior-level Office package..." : "Document Architect: building the executive Office package..." });
    const out = await completeJSON(messages, opts);
    let usage = out.usage || {};
    let extras = parseOfficeExtras(parseJSON(out.content));
    if (!extras) {
      emit("trace", { agent: "system", text: "Document Architect JSON failed validation; running one repair call." });
      const repair = await completeJSON(
        [
          ...messages,
          { role: "assistant", content: String(out.content || "").slice(0, 4000) },
          { role: "user", content: "Fix the JSON to match the schema exactly. Do not add new facts. Return ONLY the JSON object." },
        ],
        { ...opts, max_tokens: archMaxTokens }
      );
      extras = parseOfficeExtras(parseJSON(repair.content));
      usage = repair.usage || usage;
    }
    return { extras, usage, latencyMs: Date.now() - startedAt, ok: !!extras };
  } catch (err) {
    if (err?.name === "AbortError") throw err;
    emit("trace", { agent: "system", text: `Document Architect failed (${err?.message || err}); using deterministic Office fallback.` });
    return { extras: null, usage: {}, latencyMs: Date.now() - startedAt, ok: false };
  }
}

// ─── Deterministic claim-to-passage grounding ─────────────────
const GROUNDING_SYSTEM = `You are the Synthesizer grounding pass. Read the research findings and the numbered passages. Return ONLY valid JSON (no markdown, no prose) with this exact shape:
{"claims":[{"claimId":"C1","claimText":"...","supportType":"DIRECT"|"INFERENCE"|"UNSUPPORTED","passages":[{"passageId":"P1","exactQuote":"..."}],"inferenceBridge":{"premiseIds":["P1","P2"],"bridgeAssumption":"the unstated rule the bridge relies on","assumptionGrounded":false,"conclusion":"..."},"confidence":0.0}]}
Rules:
- Write each key claim from the findings (max 8 claims).
- DIRECT requires at least 1 passage. exactQuote must be copied VERBATIM from that passage text (minimum 5 words).
- INFERENCE requires at least 2 premise passages (distinct passageIds), each with a verbatim exactQuote, plus an inferenceBridge object with premiseIds, bridgeAssumption, assumptionGrounded (true only if a cited passage states that rule), and conclusion.
- Do not upgrade scope or modality: keep 'some/may/associated/in animals' as written; never turn it into 'all/will/causes/permanently/in humans'.
- UNSUPPORTED means no passage supports the claim; passages must be [].
- Only use passageIds from the provided list. Never invent passageIds or quotes.
- confidence is a number from 0 to 1.`;

async function extractGroundedClaims({ question, researchResults, passages, lineage, emit, signal }) {
  const startedAt = Date.now();
  if (!passages.length) return { claims: [], usage: {}, latencyMs: 0, ok: false };
  const passageList = passages
    .map((p) => `[${p.passageId}] (${p.domain}) ${String(p.text).slice(0, 600)}`)
    .join("\n");
  const findingsDigest = researchResults
    .map((r, i) => `Finding ${i + 1}: ${r.subtask || ""}\n${String(r.content || "").slice(0, 900)}`)
    .join("\n\n");
  const messages = [
    { role: "system", content: GROUNDING_SYSTEM },
    {
      role: "user",
      content: `Question: ${question}\n\nPassages (passageId + text):\n${passageList}\n\nResearch findings:\n${findingsDigest}`,
    },
  ];
  try {
    const out = await completeJSON(messages, {
      thinking: false,
      deepThinking: false,
      max_tokens: 1400,
      temperature: 0.2,
      agent: "synthesizer_claims",
      emit,
      signal,
    });
    const parsed = parseJSON(out.content);
    const rawClaims = Array.isArray(parsed?.claims) ? parsed.claims : Array.isArray(parsed) ? parsed : [];
    const { claims, summary } = verifyGroundedClaims({ claims: rawClaims.slice(0, 8), passages, lineage });
    if (emit) {
      emit("trace", {
        agent: "synthesizer",
        text: `Claim grounding pass: ${claims.length} claim(s) checked (${claims.filter((c) => c.supportType === "DIRECT").length} direct, ${claims.filter((c) => c.supportType === "INFERENCE").length} inference, ${claims.filter((c) => c.supportType === "UNSUPPORTED").length} unsupported).`,
      });
    }
    return { claims, summary, usage: out.usage || {}, latencyMs: Date.now() - startedAt, ok: claims.length > 0 };
  } catch (err) {
    if (err?.name === "AbortError") throw err;
    if (emit) emit("trace", { agent: "synthesizer", text: `Claim grounding pass failed (${err?.message || err}); no grounded claims extracted.` });
    return { claims: [], summary: null, usage: {}, latencyMs: Date.now() - startedAt, ok: false };
  }
}

// Counterexample verification prompt: plausible world where premises + bridge hold but claim is false.
// Always runs twice in isolated calls. Each run sees only the claim, bridge, and passages (no synthesis prose).
const PROBE_MODEL_A = MODEL;
const PROBE_MODEL_B = process.env.NVIDIA_PROBE_MODEL || MODEL;

const PROBE_SYSTEM_PROMPT =
  'You are a strict logic auditor. You see only one claim, its inferenceBridge, and its cited passages. Ignore any report framing or synthesis prose. For each inference claim, decide whether a plausible world exists where the cited passages and the inferenceBridge hold but the claimText is false. Look for hidden empirical premises, non-sequiturs, correlation treated as causation, scope/modality upgrades (some->all, may->will, animals->humans, short-term->permanent), and quantifier upgrades. Before returning foundCounterexample: false, explicitly check: sampling frame, who was excluded, self-selection/opt-in, non-response, population vs sample mismatch, and whether the claim uses universal/regional/global wording not supported by the sample. Return ONLY valid JSON with this forced schema for every claim: {"results":[{"claimId":"C1","foundCounterexample":true|false,"counterexampleCategory":"sampling"|"confounding"|"measurement"|"temporal"|"scope"|"definitional"|"none","counterexampleWorld":"the plausible counterexample world, or empty string if none","whyPremisesHold":"why the cited passages and bridge stay true in that world","whyConclusionFails":"why the claim is false in that world; must be a substantive explanation, never empty or n/a when foundCounterexample is false"}]}. If foundCounterexample is false, you must still explain why the conclusion follows, not just that no counterexample exists.';

const PROBE_CATEGORIES = new Set([
  "sampling",
  "confounding",
  "measurement",
  "temporal",
  "scope",
  "definitional",
  "none",
]);

function normalizeProbeResultRun(r, model) {
  if (!r || typeof r !== "object") return null;
  if (
    typeof r.found !== "boolean" &&
    typeof r.foundCounterexample !== "boolean" &&
    typeof r.counterexampleFound !== "boolean"
  ) {
    return null;
  }
  const found = r.foundCounterexample === true || r.found === true || r.counterexampleFound === true;
  const rawCategory = String(r.counterexampleCategory || "").trim().toLowerCase();
  const category = PROBE_CATEGORIES.has(rawCategory) ? rawCategory : !found ? "none" : "";
  return {
    model,
    foundCounterexample: found,
    counterexampleCategory: category,
    counterexampleWorld: String(r.counterexampleWorld ?? r.description ?? r.explanation ?? "").trim(),
    whyConclusionFails: String(r.whyConclusionFails ?? "").trim(),
  };
}

async function runCounterexampleProbeOnce(payloadClaims, model, emit, signal) {
  // Fresh message array per run: isolated from synthesis output and from the other run.
  const messages = [
    { role: "system", content: PROBE_SYSTEM_PROMPT },
    { role: "user", content: `Claims to audit:\n${JSON.stringify(payloadClaims)}` },
  ];
  const out = await completeJSON(messages, {
    thinking: false,
    deepThinking: false,
    max_tokens: 700,
    temperature: 0.1,
    agent: "synthesizer_claims",
    emit,
    signal,
    model,
  });
  const parsed = parseJSON(out.content);
  const results = Array.isArray(parsed?.results) ? parsed.results : [];
  return { results, usage: out.usage || {} };
}

async function checkInferenceCounterexamples({ claims, passages, emit, signal }) {
  const inferenceClaims = (claims || []).filter(
    (c) => c && (c.supportType === "INFERENCE" || c.requestedSupportType === "INFERENCE") && Array.isArray(c.passages) && c.passages.length
  );
  if (!inferenceClaims.length) return { usage: {}, checked: 0 };
  const passageMap = new Map((passages || []).map((p) => [p.passageId, p]));
  const payloadClaims = inferenceClaims.slice(0, 5).map((c) => ({
    claimId: c.claimId,
    claimText: c.claimText,
    supportType: c.supportType,
    inferenceBridge: formatInferenceBridge(c.inferenceBridge),
    passages: (c.passages || []).map((p) => ({
      passageId: p.passageId,
      exactQuote: p.exactQuote,
      matched: p.matched,
      url: p.sourceUrl || p.url || "",
      passageText: String(passageMap.get(p.passageId)?.text || p.passageText || "").slice(0, 500),
    })),
  }));
  const agreementScope = PROBE_MODEL_A !== PROBE_MODEL_B ? "cross-model" : "same-model";
  try {
    const [runA, runB] = await Promise.all([
      runCounterexampleProbeOnce(payloadClaims, PROBE_MODEL_A, emit, signal),
      runCounterexampleProbeOnce(payloadClaims, PROBE_MODEL_B, emit, signal),
    ]);
    let checked = 0;
    for (const target of inferenceClaims) {
      const runs = [];
      const matchA = runA.results.find((r) => r?.claimId === target.claimId);
      const matchB = runB.results.find((r) => r?.claimId === target.claimId);
      const runAResult = normalizeProbeResultRun(matchA, PROBE_MODEL_A);
      const runBResult = normalizeProbeResultRun(matchB, PROBE_MODEL_B);
      if (runAResult) runs.push(runAResult);
      if (runBResult) runs.push(runBResult);
      if (!runs.length) continue;
      const audit = buildProbeAudit(runs, { agreementScope });
      applyCounterexampleProbe(target, audit);
      checked++;
    }
    if (emit) {
      emit("trace", {
        agent: "synthesizer",
        text: `Counterexample probe: ${checked} inference claim(s) audited with 2 isolated runs (${agreementScope}).`,
      });
    }
    const usage = {};
    for (const key of new Set([...Object.keys(runA.usage || {}), ...Object.keys(runB.usage || {})])) {
      usage[key] = (Number(runA.usage?.[key]) || 0) + (Number(runB.usage?.[key]) || 0);
    }
    return { usage, checked };
  } catch (err) {
    if (err?.name === "AbortError") throw err;
    if (emit) emit("trace", { agent: "synthesizer", text: `Counterexample check skipped (${err?.message || err}).` });
    return { usage: {}, checked: 0 };
  }
}

function summarizeGrounding(claims) {
  const reasonBreakdown = {};
  (claims || []).forEach((c) => {
    (c.downgradeReasons || []).forEach((code) => {
      reasonBreakdown[code] = (reasonBreakdown[code] || 0) + 1;
    });
  });
  return {
    total: (claims || []).length,
    direct: (claims || []).filter((c) => c.supportType === "DIRECT").length,
    inference: (claims || []).filter((c) => c.supportType === "INFERENCE").length,
    unsupported: (claims || []).filter((c) => c.supportType === "UNSUPPORTED").length,
    flagged: (claims || []).filter((c) => c.flagged).length,
    verified: (claims || []).filter((c) => c.verification === "VERIFIED").length,
    partial: (claims || []).filter((c) => c.verification === "PARTIAL").length,
    unverified: (claims || []).filter((c) => c.verification === "UNVERIFIED").length,
    downgraded: (claims || []).filter((c) => (c.downgradeReasons || []).length > 0).length,
    reasonBreakdown,
  };
}

async function handleSynthesize(payload, emit, signal) {
  const question = String(payload?.question || "").trim();
  const deepThinking = !!payload?.deepThinking;
  const researchResults = Array.isArray(payload?.research) ? payload.research : [];
  const isPartial = payload?.partial || researchResults.length < 3;

  emit("agent_status", { agent: "synthesizer", status: "running" });
  emit("trace", { agent: "synthesizer", text: "Merging findings with verification badges..." });

  const synStart = Date.now();
  const allSources = researchResults.flatMap((r) => r.sources || []);
  const verificationData = computeVerification(allSources, isPartial);
  const claimVerification = verifyClaims(researchResults);

  // Passage store: persist every fetched snippet/chunk with deterministic IDs.
  const passages = buildPassageStore(allSources);
  const compactPassages = passages
    .map((p) => `[${p.passageId}] (${p.domain}) ${String(p.text).slice(0, 400)}`)
    .join("\n");

  // Source independence / provenance lineage: many articles can repeat one origin.
  const supportByUrl = new Map();
  for (const c of claimVerification.claims) {
    for (const s of c.supporting || []) if (s.url) supportByUrl.set(s.url, true);
  }
  const lineage = analyzeSourceLineage(allSources, { supportByUrl });
  const lineageMetrics = {
    totalSources: lineage.totalSources,
    distinctDomains: lineage.distinctDomains,
    independentRootSources: lineage.independentRootSources,
    dependencyRatio: lineage.dependencyRatio,
    singleSourceEcho: lineage.singleSourceEcho,
    singleSourceDependency: lineage.singleSourceDependency,
    dependencyWarning: lineage.dependencyWarning,
    editorGuidance: lineage.editorGuidance,
  };
  const lineageClusters = lineage.lineageClusters;
  if (lineage.singleSourceDependency) {
    // Never mark a claim VERIFIED when every source repeats one origin.
    for (const c of claimVerification.claims) {
      if (c.status === "VERIFIED") {
        c.status = "PARTIAL";
        c.detail = `${c.detail} — single-source dependency (sources repeat one origin)`;
      }
    }
    for (const b of claimVerification.byResult) {
      if (b.status === "VERIFIED") b.status = "PARTIAL";
    }
    for (const b of verificationData.badges) {
      if (b.status === "VERIFIED") {
        b.status = "PARTIAL";
        b.detail = `${b.detail} — single-source dependency (sources repeat one origin)`;
      }
    }
  }
  verificationData.lineage = lineageMetrics;

  const claimCounts = { VERIFIED: 0, PARTIAL: 0, UNVERIFIED: 0 };
  for (const c of claimVerification.claims) claimCounts[c.status] = (claimCounts[c.status] || 0) + 1;
  const claimBadges = claimVerification.claims.slice(0, 12).map((c) => ({
    claim: c.claim.slice(0, 90),
    status: c.status,
    detail: c.detail,
  }));
  const allBadges = [...verificationData.badges, ...claimBadges];

  emit("verification", {
    score: verificationData.score,
    diversity: verificationData.diversity,
    echoChamber: verificationData.echoChamber,
    domains: verificationData.domains,
    badges: allBadges,
    claims: claimVerification.claims,
    sourceDiversityScore: verificationData.sourceDiversityScore,
    ...lineageMetrics,
    lineageClusters,
    lineage: lineageMetrics,
  });

  emit("trace", { agent: "system", text: `Trust Score: ${verificationData.score}/100. Diversity: ${verificationData.diversity}%. Echo chamber: ${verificationData.echoChamber}. Domains: ${verificationData.domains.join(", ")}` });
  emit("trace", { agent: "system", text: `Claim check: ${claimCounts.VERIFIED} verified, ${claimCounts.PARTIAL} partial, ${claimCounts.UNVERIFIED} unverified (of ${claimVerification.claims.length} claims)` });
  emit("trace", { agent: "system", text: `Source independence: ${lineage.independentRootSources} independent root source(s), ${lineage.totalSources} total source(s), ${lineage.distinctDomains} distinct domain(s), dependency ratio ${lineage.dependencyRatio}.` });
  if (lineage.singleSourceDependency) {
    emit("trace", { agent: "system", text: `${lineage.dependencyWarning}${lineage.editorGuidance ? ` | ${lineage.editorGuidance}` : ""}` });
  }
  emit("agent_status", { agent: "verifier", status: "running" });
  emit("agent_status", { agent: "verifier", status: "done" });

  const partialNote = isPartial ? "\n\nNOTE: This is a PARTIAL run — some researchers failed. Base the report only on available findings and mark overall confidence as PARTIAL where appropriate." : "";
  const claimSchemaRule =
    " Every key claim must be grounded in the provided passage list. Claims use this strict schema: { claimId, claimText, supportType: \"DIRECT\"|\"INFERENCE\"|\"UNSUPPORTED\", passages: [{ passageId, exactQuote }], inferenceBridge?, confidence }. DIRECT needs >=1 verbatim passage quote. INFERENCE needs >=2 premise passages plus an explicit inferenceBridge. Claims without a matching passage must be marked UNSUPPORTED.";
  const synthSystemPrompt = deepThinking
    ? "You are a senior research director writing a decision-grade report for an executive audience. Merge ALL research outputs into a rigorous, complete Markdown report. Preserve concrete facts, numbers, dates, names, mechanisms, and source domains from the findings; do not drop material evidence. Use this structure: 1) Executive Summary (bottom line up front), 2) Key Findings by theme, each with a verification badge (✅ VERIFIED = 2+ independent domains support it, ⚠️ PARTIAL = 1 source supports it, sources conflict, or single-source dependency, ❌ UNVERIFIED = no cited support), 3) Evidence & Source Independence (total sources, distinct domains, independent root sources, dependency ratio; call out single-source dependency if present), 4) Tradeoffs & Risks, 5) Methodology & Limitations, 6) Open Questions, 7) Suggested Next Steps. Use clear headings, short paragraphs, and tables where useful. Never mark a claim VERIFIED if the cited source does not support it or if independent root sources <= 1. Include a 'Source Diversity' note." + claimSchemaRule + (isPartial ? " Mark the report as PARTIAL where data is missing." : "")
    : "You are the Synthesizer agent. Merge the research outputs into a well-structured Markdown report. For each key claim, add a verification badge: ✅ VERIFIED (2+ cited domains support the claim), ⚠️ PARTIAL (1 cited source supports it or sources conflict), or ❌ UNVERIFIED (no cited source, or the cited source does not support it). Never mark a claim VERIFIED if the cited source does not support it. Include a 'Source Diversity' note. Format: Executive Summary, Key Findings by theme (with badges), Tradeoffs/Caveats, Suggested Next Steps." + claimSchemaRule + (isPartial ? " Mark the report as PARTIAL where data is missing." : "");
  const synthMessages = [
    {
      role: "system",
      content: synthSystemPrompt,
    },
    {
      role: "user",
      content: `Question: ${question}${partialNote}\n\nTrust Score: ${verificationData.score}/100\nSource Diversity: ${verificationData.diversity}%\nEcho Chamber: ${verificationData.echoChamber}\nIndependent Root Sources: ${lineage.independentRootSources} of ${lineage.totalSources} source(s) across ${lineage.distinctDomains} domain(s)\n${lineage.singleSourceDependency ? `SINGLE-SOURCE DEPENDENCY: ${lineage.dependencyWarning}. ${lineage.editorGuidance} Do NOT mark the overall report VERIFIED.` : ""}\nDomains: ${verificationData.domains.join(", ")}\nBadges: ${allBadges.map((b) => `${b.status}: ${b.claim}`).join("; ")}\nClaim check: ${claimCounts.VERIFIED} verified, ${claimCounts.PARTIAL} partial, ${claimCounts.UNVERIFIED} unverified\n\nPassages (passageId + text; cite these exact passageIds):\n${compactPassages || "No passages available."}\n\nResearch findings:\n${researchResults.map((r) => `### [${r.type.toUpperCase()}] Sub-task ${r.index}: ${r.subtask}\n${r.content}\nSources: ${(r.sources || []).map((s) => s.domain).join(", ")}`).join("\n\n")}`,
    },
  ];

  // Document Architect runs in parallel with the main synthesis so netlify time limits are safe.
  const docArchPromise = buildOfficeExtras({
    question,
    researchResults,
    verificationData,
    claimVerification,
    isPartial,
    deepThinking,
    emit,
    signal,
  }).catch((err) => {
    if (err?.name === "AbortError") throw err;
    return { extras: null, usage: {}, latencyMs: 0, ok: false };
  });

  const groundingPromise = extractGroundedClaims({
    question,
    researchResults,
    passages,
    lineage,
    emit,
    signal,
  }).catch((err) => {
    if (err?.name === "AbortError") throw err;
    return { claims: [], usage: {}, latencyMs: 0, ok: false };
  });

  const synthOut = await streamQwen(synthMessages, { thinking: false, deepThinking, max_tokens: deepThinking ? 2200 : 750, temperature: deepThinking ? 0.3 : 0.4, agent: "synthesizer", emit, signal }, emit, signal);
  const synthText = synthOut.text;
  const synthUsage = synthOut.usage || {};
  const synthLatencyMs = Date.now() - synStart;
  const docArch = await docArchPromise;
  const grounding = await groundingPromise;
  const groundedClaims = grounding.claims || [];
  const counterexample = await checkInferenceCounterexamples({ claims: groundedClaims, passages, emit, signal });
  const groundingSummary = summarizeGrounding(groundedClaims);
  emit("grounding", { claims: groundedClaims, passages, summary: groundingSummary });

  emit("agent_status", { agent: "synthesizer", status: "done", latencyMs: synthLatencyMs });
  emit("trace", { agent: "system", text: "Generating structured research document..." });

  const verificationByUrl = new Map(sourceVerifications(claimVerification.claims, allSources).map((s) => [s.url, s.verification]));
  const researchSources = allSources.map((s) => {
    const enriched = enrichSource(s);
    return {
      title: enriched.title, url: enriched.url, domain: enriched.domain, snippet: enriched.snippet,
      rootDomain: enriched.rootDomain, canonicalUrl: enriched.canonicalUrl, publishedAt: enriched.publishedAt,
      citedUrls: enriched.citedUrls, outboundLinks: enriched.outboundLinks, quotedStrings: enriched.quotedStrings,
      verification: verificationByUrl.get(s.url) || "UNVERIFIED",
      usedBy: researchResults.filter((r) => (r.sources || []).some((rs) => rs.url === s.url)).map((r) => `researcher_${r.index}`),
    };
  });
  const statusByResult = new Map(claimVerification.byResult.map((v) => [v.index, v.status]));

  const countTokens = (u) => Number(u?.total_tokens || 0) || (Number(u?.prompt_tokens || 0) + Number(u?.completion_tokens || 0));
  const plannerUsage = payload?.plannerUsage || {};
  const researcherTokens = researchResults.reduce((sum, r) => sum + countTokens(r.usage), 0);
  const docArchTokens = countTokens(docArch.usage);
  const groundingTokens = countTokens(grounding.usage) + countTokens(counterexample.usage);
  const totalTokens = countTokens(plannerUsage) + researcherTokens + countTokens(synthUsage) + docArchTokens + groundingTokens;
  const totalLatencyMs = Date.now() - (Number(payload?.start) || synStart);
  const plannerLatencyMs = Number(payload?.plannerLatencyMs || 0);
  const perAgentLatencyMs = {
    planner: plannerLatencyMs,
    ...Object.fromEntries(researchResults.map((r) => [`researcher_${r.index}`, r.latencyMs || 0])),
    synthesizer: synthLatencyMs,
    document_architect: docArch.latencyMs || 0,
    claim_grounding: grounding.latencyMs || 0,
  };
  const recommendations = buildRecommendations({ question, researchResults, verificationData, claimVerification, isPartial });

  const allImages = researchResults.flatMap((r) => r.images || []);
  const researchImages = allImages.map((img) => {
    let domain = "";
    try { domain = new URL(img.source || img.url).hostname.replace(/^www\./, ""); } catch {}
    return { url: img.url, thumbnailUrl: img.url, caption: img.description || "", alt: img.description || "Research image", sourceUrl: img.source || img.url, domain, license: undefined };
  });

  const researchDocument = {
    id: `run-${Date.now()}`,
    question,
    generatedAt: new Date().toISOString(),
    model: MODEL,
    summary: synthText.slice(0, deepThinking ? 5000 : 800),
    findings: researchResults.map((r, i) => {
      const urls = new Set((r.sources || []).map((s) => s.url));
      const findingClaims = groundedClaims.filter((c) => (c.passages || []).some((p) => p.matched && urls.has(p.sourceUrl)));
      return {
        heading: `Research ${i + 1}: ${r.subtask}`,
        body: r.content,
        verification: statusByResult.get(r.index) || "UNVERIFIED",
        sourceUrls: (r.sources || []).map((s) => s.url),
        claims: findingClaims,
      };
    }),
    images: researchImages,
    sources: researchSources,
    passages,
    groundedClaims,
    groundingRows: claimGroundingRows(groundedClaims),
    groundingSummary,
    recommendations,
    lineageClusters,
    dependencyWarning: lineage.dependencyWarning,
    editorGuidance: lineage.editorGuidance,
    metrics: {
      totalLatencyMs,
      totalTokens,
      sourceDiversityScore: verificationData.sourceDiversityScore,
      partial: isPartial,
      highQuality: deepThinking,
      ...lineageMetrics,
    },
  };

  emit("document", researchDocument);

  // ─── OfficeDocumentPackage for Excel / Word / PowerPoint exports ──
  const officeBase = officeDocFromResearchDocument(researchDocument, {
    trustScore: verificationData.score,
    sourceDiversityScore: verificationData.sourceDiversityScore,
    perAgentLatencyMs,
    domains: verificationData.domains,
  });
  officeBase.executiveSummary.verdict = capVerdictForLineage(officeBase.executiveSummary.verdict, lineage);
  officeBase.lineage = { ...lineageMetrics };
  officeBase.lineageClusters = lineageClusters;
  officeBase.grounding = claimGroundingRows(groundedClaims);
  const officeDoc = applyOfficeExtras(officeBase, docArch.extras);
  officeDoc.executiveSummary.verdict = capVerdictForLineage(officeDoc.executiveSummary.verdict, lineage);
  officeDoc.lineage = { ...lineageMetrics };
  officeDoc.lineageClusters = lineageClusters;
  officeDoc.meta.model = MODEL;
  officeDoc.metrics = { ...(officeDoc.metrics || {}), totalLatencyMs, totalTokens, perAgentLatencyMs, domains: verificationData.domains, model: MODEL, highQuality: deepThinking, ...lineageMetrics };
  emit("trace", { agent: "system", text: `Office package ready: ${officeDoc.findings.length} findings, ${officeDoc.sources.length} sources, ${officeDoc.matrix.length} matrix rows, ${officeDoc.riskRegister.length} risks (${docArch.ok ? "model extras" : "deterministic fallback"}).` });
  emit("office_doc", officeDoc);

  emit("metrics", {
    totalLatencyMs,
    totalTokens,
    tokensByAgent: {
      planner: countTokens(plannerUsage),
      researchers: researcherTokens,
      synthesizer: countTokens(synthUsage),
      document_architect: docArchTokens,
      claim_grounding: groundingTokens,
    },
    estimatedCostUsd: 0,
    perAgentLatencyMs,
    trustScore: verificationData.score,
    sourceDiversity: verificationData.diversity,
    echoChamber: verificationData.echoChamber,
    partial: isPartial,
    highQuality: deepThinking,
  });

  emit("done", { final: true, report: synthText, trustScore: verificationData.score, partial: isPartial });
}

// ─── Claim Check (Newsroom) mode ─────────────────────────────
const SECOND_LEVEL_SUFFIXES = new Set([
  "co.uk", "org.uk", "ac.uk", "gov.uk", "me.uk", "com.au", "net.au", "org.au", "edu.au", "gov.au",
  "co.nz", "org.nz", "ac.nz", "co.jp", "ne.jp", "or.jp", "ac.jp", "com.cn", "net.cn", "org.cn",
  "gov.cn", "co.in", "net.in", "org.in", "ac.in", "gov.in", "com.br", "co.za", "com.sg", "co.kr",
  "com.mx", "com.tr", "co.il",
]);

function rootDomain(input) {
  let host = String(input || "").trim().toLowerCase();
  if (!host) return "";
  if (host.includes("://")) {
    try { host = new URL(host).hostname; } catch {}
  } else if (host.includes("/")) {
    host = host.split("/")[0];
  }
  host = host.replace(/^www\./, "").replace(/:\d+$/, "").replace(/\.$/, "");
  if (!host || /^\d+\.\d+\.\d+\.\d+$/.test(host)) return host;
  const parts = host.split(".");
  if (parts.length <= 2) return host;
  const lastTwo = parts.slice(-2).join(".");
  if (SECOND_LEVEL_SUFFIXES.has(lastTwo) && parts.length >= 3) return parts.slice(-3).join(".");
  return lastTwo;
}

// ─── Source independence / provenance lineage ───────────────
// Multiple articles across different domains can repeat one original claim.
// Group sources by original origin: same canonical/cited URL or root domain,
// 6+ word quote/n-gram overlap or >35% snippet Jaccard + same entity/claim,
// same primary document title, or same primary attribution.
const LINEAGE_INDEPENDENT_CATEGORIES = new Set(["official", "peer_reviewed", "independent_reporting"]);
const LINEAGE_STOPWORDS = new Set([
  "the", "and", "for", "that", "this", "with", "from", "are", "was", "were", "have", "has", "had",
  "not", "but", "you", "your", "they", "their", "will", "would", "can", "could", "should", "about",
  "into", "more", "than", "then", "when", "what", "which", "who", "how", "why", "all", "any",
  "its", "it's", "also", "been", "being", "after", "before", "over", "under", "between", "while",
  "said", "says", "according", "report", "reports", "reported", "study", "studies", "researchers",
  "people", "one", "two", "three", "new", "may", "might", "very", "just", "like", "some", "many",
]);

function canonicalUrl(input) {
  const raw = String(input || "").trim();
  if (!raw) return "";
  try {
    const u = new URL(raw);
    u.hash = "";
    u.hostname = u.hostname.toLowerCase().replace(/^www\./, "");
    const drop = new Set(["ref", "oc", "cid", "mkt", "fbclid", "gclid", "dclid", "igshid", "mc_cid", "mc_eid", "source"]);
    for (const k of [...u.searchParams.keys()]) {
      const lk = k.toLowerCase();
      if (drop.has(lk) || lk.startsWith("utm_")) u.searchParams.delete(k);
    }
    u.pathname = (u.pathname || "/").replace(/\/+$/, "") || "/";
    const qs = u.searchParams.toString();
    return `${u.protocol}//${u.hostname}${u.port ? `:${u.port}` : ""}${u.pathname}${qs ? `?${qs}` : ""}`;
  } catch {
    return raw.toLowerCase();
  }
}

function normalizePublishedAt(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const t = Date.parse(raw);
  if (!Number.isNaN(t)) return new Date(t).toISOString();
  return raw.slice(0, 40);
}

function extractUrlsFromText(text) {
  const matches = String(text || "").match(/https?:\/\/[^\s"'<>)\]]+/gi) || [];
  return matches.map((u) => u.replace(/[.,;:!?]+$/, ""));
}

function extractQuotedStrings(text) {
  const matches = String(text || "").match(/["“]([^"”]{12,240})["”]/g) || [];
  return matches.map((q) => q.replace(/["“”]/g, "").trim()).filter(Boolean);
}

function enrichSource(source) {
  const url = String(source?.url || "").trim();
  const dom = rootDomain(source?.domain || url);
  const title = String(source?.title || "").trim();
  const snippet = String(source?.snippet || "");
  const canonical = canonicalUrl(url) || url;
  const cited = new Set();
  for (const u of [...(source?.citedUrls || []), ...(source?.outboundLinks || [])]) {
    const c = canonicalUrl(u);
    if (c && c !== canonical) cited.add(c);
  }
  for (const u of extractUrlsFromText(`${title} ${snippet}`)) {
    const c = canonicalUrl(u);
    if (c && c !== canonical) cited.add(c);
  }
  const quoted = [...new Set([
    ...(Array.isArray(source?.quotedStrings) ? source.quotedStrings.map((q) => String(q).trim()).filter(Boolean) : []),
    ...extractQuotedStrings(`${title} ${snippet}`),
  ])];
  const publishedAt = normalizePublishedAt(
    source?.publishedAt || source?.published_date || source?.pubDate || source?.published || source?.date
  );
  return {
    ...source,
    url,
    canonicalUrl: canonical,
    domain: dom || source?.domain || "",
    rootDomain: dom,
    title,
    snippet,
    publishedAt,
    citedUrls: [...cited],
    outboundLinks: [...cited],
    quotedStrings: quoted,
  };
}

function lineageKeywords(source) {
  return new Set(keywords(`${source?.title || ""} ${source?.snippet || ""}`));
}

function jaccardSimilarity(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

function quotedPhrases(text, explicit) {
  const list = [...extractQuotedStrings(text), ...(Array.isArray(explicit) ? explicit : [])];
  return new Set(list.map((q) => String(q).toLowerCase().replace(/\s+/g, " ").trim()).filter(Boolean));
}

function lineageWordTokens(text) {
  return String(text || "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length > 1);
}

function lineageContentSet(text) {
  return new Set(lineageWordTokens(text).filter((w) => w.length > 2 && !LINEAGE_STOPWORDS.has(w)));
}

function hasSharedWordRun(aTokens, bTokens, size = 6) {
  if (aTokens.length < size || bTokens.length < size) return false;
  const grams = new Set();
  for (let i = 0; i <= aTokens.length - size; i++) grams.add(aTokens.slice(i, i + size).join(" "));
  for (let i = 0; i <= bTokens.length - size; i++) {
    if (grams.has(bTokens.slice(i, i + size).join(" "))) return true;
  }
  return false;
}

const ENTITY_STOP = new Set([
  "The", "A", "An", "This", "That", "These", "Those", "In", "On", "At", "For", "And", "But", "However",
  "New", "Study", "Research", "Report", "According", "Source", "Sources", "It", "Its", "They", "We", "You",
  "How", "Why", "What", "When", "Where", "Who", "Can", "Could", "Should", "Would", "Will", "Is", "Are",
  "Was", "Were", "One", "Two", "Three", "More", "Most", "Some", "Many", "Also", "After", "Before", "Yet",
  "People", "Experts", "Scientists", "Doctors", "Health", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday",
  "Saturday", "Sunday", "January", "February", "March", "April", "May", "June", "July", "August", "September",
  "October", "November", "December", "Published", "Updated", "Breaking", "Watch", "Read", "Video", "Photo",
]);

function lineageEntities(text) {
  const ents = new Set();
  const cleaned = String(text || "").replace(/[“”"']/g, " ");
  const matches = cleaned.match(/\b(?:[A-Z][a-zA-Z0-9&.-]+)(?:\s+(?:[A-Z][a-zA-Z0-9&.-]+|of|for|and|the|de|van|von)){0,5}/g) || [];
  for (const raw of matches) {
    const tokens = raw.trim().replace(/\s+/g, " ").split(" ").filter(Boolean);
    while (tokens.length && ENTITY_STOP.has(tokens[0])) tokens.shift();
    if (!tokens.length) continue;
    if (tokens.length === 1 && (tokens[0].length < 4 || /^[A-Z]$/.test(tokens[0]))) continue;
    ents.add(tokens.join(" ").toLowerCase());
  }
  return ents;
}

function primaryDocumentKeys(source) {
  const text = `${source?.title || ""} ${source?.snippet || ""}`;
  const keys = new Set();
  for (const k of source?.primaryDocuments || source?.documentTitles || []) {
    const nk = String(k || "").toLowerCase().replace(/\s+/g, " ").trim();
    if (nk.length >= 8) keys.add(nk);
  }
  for (const q of quotedPhrases(text, source?.quotedStrings)) {
    if (q.length >= 12 && /\b(report|study|survey|review|talk|paper|release|analysis|index|plan|act|bill)\b/.test(q)) keys.add(q);
  }
  const patterns = [
    /\b((?:19|20)\d{2}\s+[^.,;\n]{2,45}?\s+(?:report|study|survey|review|white paper|analysis|index))\b/gi,
    /\b([A-Z][\w&.'-]+(?:\s+(?:[A-Z][\w&.'-]+|of|for|and|the)){0,5}\s+(?:Report|Study|Survey|Review|White Paper|Press Release|Annual Report|TED Talk))\b/g,
  ];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(text))) {
      const k = m[1].toLowerCase().replace(/\s+/g, " ").trim();
      if (k.length >= 12) keys.add(k);
    }
  }
  return keys;
}

function primaryAttribution(text) {
  const t = String(text || "");
  const m = t.match(/(?:according to|reported by|cited by|via|source:)\s+([A-Z][\w&.\- ]{2,40})/i);
  return m ? m[1].trim().toLowerCase().replace(/\s+/g, " ") : "";
}

function setsIntersect(a, b) {
  for (const x of a) if (b.has(x)) return true;
  return false;
}

function intersectionCount(a, b) {
  let c = 0;
  for (const x of a) if (b.has(x)) c++;
  return c;
}

function capVerdictForLineage(verdict, lineage) {
  if (!lineage || !(lineage.singleSourceEcho || lineage.singleSourceDependency)) return verdict;
  if (lineage.independentRootSources <= 0) return "UNVERIFIED";
  if (verdict === "VERIFIED") return "PARTIAL";
  return verdict;
}

export function analyzeSourceLineage(allSources, opts = {}) {
  const sources = (allSources || []).filter((s) => s && s.url).map(enrichSource);
  const n = sources.length;
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (x) => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  const kw = sources.map(lineageKeywords);
  const meta = sources.map((s) => {
    const text = `${s.title || ""} ${s.snippet || ""}`;
    const dom = rootDomain(s.rootDomain || s.domain || s.url);
    const canon = s.canonicalUrl || canonicalUrl(s.url) || s.url;
    const citedCanon = new Set((s.citedUrls || []).map(canonicalUrl).filter((c) => c && c !== canon));
    const citedRoots = new Set((s.citedUrls || []).map((u) => rootDomain(u)).filter((r) => r && r !== dom));
    return {
      s,
      dom,
      canon,
      citedCanon,
      citedRoots,
      tokens: lineageWordTokens(text),
      content: lineageContentSet(text),
      quotes: quotedPhrases(text, s.quotedStrings),
      entities: lineageEntities(text),
      docKeys: primaryDocumentKeys(s),
      attrib: primaryAttribution(text),
      publishedAt: normalizePublishedAt(s.publishedAt),
      cat: sourceCategory(dom),
      rep: domainReputation(dom),
    };
  });

  const simThreshold = Number(opts.similarityThreshold ?? 0.35);
  for (let i = 0; i < n; i++) {
    const a = meta[i];
    for (let j = i + 1; j < n; j++) {
      const b = meta[j];
      let linked = false;
      // Rule 1: same canonical/original URL, same root domain, or a cited URL/domain
      // that matches the other source.
      if (a.canon === b.canon) linked = true;
      if (!linked && a.dom && a.dom === b.dom) linked = true;
      if (!linked && (a.citedCanon.has(b.canon) || b.citedCanon.has(a.canon))) linked = true;
      if (!linked && (a.citedRoots.has(b.dom) || b.citedRoots.has(a.dom))) linked = true;
      // Rule 3: same named primary document / report / talk / press release title.
      if (!linked && a.docKeys.size && b.docKeys.size && setsIntersect(a.docKeys, b.docKeys)) linked = true;
      // Same primary attribution ("according to X") links when it is a named origin.
      if (!linked && a.attrib && a.attrib === b.attrib) linked = true;
      if (!linked) {
        // Rule 2: quote/n-gram overlap (6+ consecutive words or >35% snippet Jaccard)
        // plus same named entity/claim.
        const entityOrClaim = setsIntersect(a.entities, b.entities) || intersectionCount(a.content, b.content) >= 2;
        const ngram = hasSharedWordRun(a.tokens, b.tokens, 6);
        const jac = jaccardSimilarity(a.content, b.content);
        const kwJac = jaccardSimilarity(kw[i], kw[j]);
        if (entityOrClaim && (ngram || jac > simThreshold || kwJac >= 0.42)) linked = true;
        if (!linked && a.quotes.size && setsIntersect(a.quotes, b.quotes)) linked = true;
      }
      if (linked) union(i, j);
    }
  }

  // Optional LLM tie-breaker: opts.llmLinks holds URL pairs the model judged to be
  // the same origin. Deterministic rules above always run first.
  for (const pair of opts.llmLinks || []) {
    if (!Array.isArray(pair) || pair.length < 2) continue;
    const ia = meta.findIndex((m) => m.canon === canonicalUrl(pair[0]) || m.s.url === pair[0]);
    const ib = meta.findIndex((m) => m.canon === canonicalUrl(pair[1]) || m.s.url === pair[1]);
    if (ia >= 0 && ib >= 0 && ia !== ib) union(ia, ib);
  }

  const groups = new Map();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(i);
  }

  const supportByUrl = opts.supportByUrl instanceof Map ? opts.supportByUrl : null;
  const categoryRank = { official: 4, peer_reviewed: 3, independent_reporting: 2, other: 1 };
  const rankCmp = (a, b) =>
    (categoryRank[b.cat] - categoryRank[a.cat]) || (b.rep - a.rep) || String(a.s.url || "").localeCompare(String(b.s.url || ""));

  const clusters = [...groups.values()]
    .map((idxs) => {
      const members = idxs.map((i) => meta[i]);
      const dated = members.filter((m) => m.publishedAt && !Number.isNaN(Date.parse(m.publishedAt)));
      let root;
      let rootBasis;
      if (dated.length) {
        // Rule 4a: timestamps exist -> earliest source is rootOrigin; later rewrites are derivatives.
        const minTime = Math.min(...dated.map((m) => Date.parse(m.publishedAt)));
        const earliest = dated.filter((m) => Date.parse(m.publishedAt) === minTime).sort(rankCmp);
        root = earliest[0];
        rootBasis = "earliest_timestamp";
      } else {
        // Rule 4b: no timestamps -> prefer the cited primary URL/domain; else highest-trust source.
        const citedByOthers = members.filter((m) =>
          members.some((o) => o !== m && (o.citedCanon.has(m.canon) || (m.dom && o.citedRoots.has(m.dom))))
        );
        const pool = citedByOthers.length ? citedByOthers : [...members];
        pool.sort(rankCmp);
        root = pool[0];
        rootBasis = citedByOthers.length ? "cited_primary_url" : "trust_rank";
      }
      const derivatives = members.filter((m) => m !== root).sort(rankCmp);
      const supported = supportByUrl
        ? members.some((m) => supportByUrl.get(m.s.url) === true)
        : null;
      const primaryEvidence = root.cat === "official" || root.cat === "peer_reviewed";
      const dates = members.map((m) => m.publishedAt).filter((d) => d && !Number.isNaN(Date.parse(d))).map((d) => new Date(d).toISOString()).sort();
      return {
        rootClaimOrSource: String(root.s.title || root.s.url || "").slice(0, 200),
        rootUrl: root.s.url || "",
        rootDomain: root.dom || "",
        rootTitle: String(root.s.title || root.s.url || "").slice(0, 200),
        rootPublishedAt: root.publishedAt || "",
        rootOrigin: true,
        rootRole: "root",
        rootBasis,
        rootHasPrimaryEvidence: primaryEvidence,
        hasPrimaryEvidence: primaryEvidence,
        earliestPublishedAt: dates[0] || "",
        latestPublishedAt: dates[dates.length - 1] || "",
        clusterSize: members.length,
        sources: derivatives.map((m) => ({
          title: String(m.s.title || m.s.url || "").slice(0, 200),
          url: m.s.url || "",
          domain: m.dom || "",
          rootDomain: m.dom || "",
          canonicalUrl: m.canon,
          publishedAt: m.publishedAt || "",
          role: "derivative",
          rootOrigin: false,
        })),
        independent: LINEAGE_INDEPENDENT_CATEGORIES.has(root.cat),
        supported,
        _members: members,
        _root: root,
      };
    })
    .sort((a, b) => (b._members.length - a._members.length) || String(a.rootUrl).localeCompare(String(b.rootUrl)));

  const totalSources = n;
  const distinctDomains = new Set(meta.map((m) => m.dom).filter(Boolean)).size;
  const independentRootSources = clusters.filter((c) => c.independent).length;
  const dependencyRatio = totalSources > 0
    ? Math.max(0, Math.min(1, 1 - independentRootSources / Math.max(1, totalSources)))
    : 0;
  const singleSourceEcho = totalSources > 0 && independentRootSources <= 1;
  const singleSourceDependency = singleSourceEcho;
  const mainCluster = clusters[0];
  const repeatCount = mainCluster ? mainCluster._members.length : totalSources;
  const rootLabel = mainCluster
    ? `${mainCluster.rootTitle || mainCluster.rootUrl} — ${mainCluster.rootDomain || "unknown"}`
    : "unknown";

  let dependencyWarning = "";
  let editorGuidance = "";
  if (singleSourceEcho) {
    dependencyWarning = `Single-Source Echo: ${totalSources} sources across ${distinctDomains} domains trace to 1 origin (root: ${rootLabel})`;
    const rootHasPrimary = Boolean(mainCluster?.rootHasPrimaryEvidence);
    editorGuidance = rootHasPrimary
      ? `HOLD — ${totalSources} source(s) across ${distinctDomains} domain(s) trace to ${rootLabel}. Seek an independent second source before publishing. Verdict is capped at PARTIAL.`
      : `HOLD — ${totalSources} source(s) across ${distinctDomains} domain(s) trace to ${rootLabel}, which has no primary evidence. Seek a primary document or independent second source. Verdict is capped at UNVERIFIED.`;
  }

  return {
    totalSources,
    distinctDomains,
    independentRootSources,
    dependencyRatio,
    singleSourceEcho,
    singleSourceDependency,
    dependencyWarning,
    editorGuidance,
    lineageClusters: clusters.map(({ _members, _root, supported, ...pub }) => pub),
    clusters,
  };
}

const PEER_REVIEWED_HINTS = ["arxiv.org", "pubmed", "ncbi.nlm.nih.gov", "nature.com", "science.org", "sciencedirect", "springer", "wiley", "cell.com", "plos.org", "biorxiv", "jstor", "doi.org", "thelancet", "bmj.com", "nejm.org", "frontiersin.org", "mdpi.com", "tandfonline", "sagepub", "ieee.org", "acm.org"];
const INDEPENDENT_REPORTING_HINTS = ["reuters.com", "apnews.com", "bbc.", "nytimes.com", "theguardian.com", "washingtonpost.com", "wsj.com", "ft.com", "economist.com", "npr.org", "pbs.org", "cbc.ca", "abc.net.au", "aljazeera.com", "bloomberg.com", "cnn.com", "nbcnews.com", "cbsnews.com", "politico.com", "axios.com", "propublica.org", "snopes.com", "politifact.com", "fullfact.org", "factcheck.org", "afp.com", "usatoday.com", "latimes.com", "thehill.com", "newsweek.com", "time.com", "forbes.com", "dw.com", "france24.com"];

function sourceCategory(domain) {
  const d = String(domain || "").toLowerCase();
  if (!d) return "other";
  if (d.endsWith(".gov") || d.endsWith(".mil") || d.endsWith(".edu") || d.endsWith(".ac.uk") || d.includes(".gov.") || d.includes(".edu.") || d.includes(".mil.") || d.endsWith("europa.eu") || d.endsWith("un.org") || d.endsWith("who.int")) return "official";
  if (PEER_REVIEWED_HINTS.some((h) => d.includes(h))) return "peer_reviewed";
  if (INDEPENDENT_REPORTING_HINTS.some((h) => d.includes(h))) return "independent_reporting";
  return "other";
}

const CLAIM_CATEGORY_HINTS = [
  { key: "independent_reporting", hint: "Add independent reporting (e.g. Reuters, AP, BBC)" },
  { key: "official", hint: "Add an official primary source (e.g. .gov, .edu, or the issuing organisation)" },
  { key: "peer_reviewed", hint: "Add a peer-reviewed source (e.g. PubMed, Nature, arXiv)" },
];

// Deduplicate by root domain, then score diversity from the unique root domains.
function computeClaimDiversity(allSources) {
  const list = (allSources || []).filter((s) => s && s.url);
  const groups = new Map();
  for (const s of list) {
    const root = rootDomain(s.domain || s.url);
    if (!root) continue;
    if (!groups.has(root)) groups.set(root, { domain: root, count: 0, urls: [] });
    const g = groups.get(root);
    g.count += 1;
    g.urls.push(s.url);
  }
  const breakdown = [...groups.values()]
    .sort((a, b) => b.count - a.count || a.domain.localeCompare(b.domain))
    .map((g) => ({ domain: g.domain, count: g.count }));
  const uniqueRootDomains = breakdown.length;
  const total = list.length;
  const largestShare = total > 0 ? breakdown[0].count / total : 0;
  let score = 0;
  if (uniqueRootDomains > 0) {
    score = Math.round(100 * (1 - largestShare) * Math.min(1, uniqueRootDomains / 3));
    score = Math.max(0, Math.min(100, score));
  }
  const singleDomainCluster = uniqueRootDomains === 1;
  const categories = [...new Set(breakdown.map((b) => sourceCategory(b.domain)))];
  const missingSources = [];
  if (total === 0) {
    missingSources.push("Add independent reporting, official primary source, peer-reviewed source");
  } else {
    for (const c of CLAIM_CATEGORY_HINTS) if (!categories.includes(c.key)) missingSources.push(c.hint);
    if (singleDomainCluster) missingSources.push(`Add another independent root domain (all sources are from ${breakdown[0].domain})`);
    else if (missingSources.length === 0 && score < 35) missingSources.push("Add more independent root domains to raise the diversity score");
  }
  return {
    score,
    uniqueRootDomains,
    totalSources: total,
    breakdown,
    domainsFound: breakdown.map((b) => b.domain),
    singleDomainCluster,
    categories,
    missingSources,
  };
}

const CLAIM_GUIDANCE = {
  VERIFIED: "READY",
  PARTIAL: "HOLD — NEEDS SECOND SOURCE",
  UNVERIFIED: "DO NOT PUBLISH (UNSUPPORTED)",
};

function normalizeVerdict(v) {
  const s = String(v || "").toUpperCase();
  if (s.includes("VERIFIED") && !s.includes("UNVERIFIED")) return "VERIFIED";
  if (s.includes("PARTIAL")) return "PARTIAL";
  return "UNVERIFIED";
}

async function handleClaimCheck(payload, emit, signal) {
  const claim = String(payload?.claim || payload?.question || "").trim().slice(0, 2000);
  if (!claim) throw new Error("Missing claim text");
  const startedAt = Date.now();
  const shortClaim = claim.replace(/\s+/g, " ").slice(0, 110);

  emit("trace", { agent: "claim_verifier", text: `Claim Check mode: verifying claim (${claim.length} chars)` });

  // Max 2 researchers: one searches the claim itself, one searches fact-check / official angles.
  const queries = [
    { agent: "researcher_1", query: shortClaim },
    { agent: "researcher_2", query: `${shortClaim} fact check official source` },
  ];
  for (const q of queries) {
    emit("agent_status", { agent: q.agent, status: "running" });
    emit("search_start", { agent: q.agent, query: q.query });
  }

  const searchOut = await Promise.all(
    queries.map((q) => searchWeb(q.query, { signal, emit, agent: q.agent, maxLinks: 5, maxImages: 2 }))
  );
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");

  const seenUrls = new Set();
  const sources = [];
  for (const out of searchOut) {
    for (const s of out.sources || []) {
      if (!s.url || seenUrls.has(s.url)) continue;
      seenUrls.add(s.url);
      sources.push(s);
      if (sources.length >= 8) break;
    }
    if (sources.length >= 8) break;
  }
  const seenImgs = new Set();
  const images = [];
  for (const out of searchOut) {
    for (const img of out.images || []) {
      if (!img.url || seenImgs.has(img.url)) continue;
      seenImgs.add(img.url);
      images.push(img);
      if (images.length >= 4) break;
    }
    if (images.length >= 4) break;
  }

  queries.forEach((q) => emit("agent_status", { agent: q.agent, status: "done" }));
  emit("trace", { agent: "claim_verifier", text: `Found ${sources.length} sources, ${images.length} images` });
  if (sources.length > 0) emit("search_results", { agent: "claim_verifier", results: sources, angleType: "claim" });
  if (images.length > 0) emit("image_results", { agent: "claim_verifier", images, angleType: "claim" });

  // Diversity check (dedupes by root domain).
  emit("agent_status", { agent: "diversity_check", status: "running" });
  const diversity = computeClaimDiversity(sources);
  emit("trace", {
    agent: "diversity_check",
    text: `Root domains: ${diversity.domainsFound.join(", ") || "none"} | Diversity: ${diversity.score}/100${diversity.singleDomainCluster ? " | Single-domain cluster" : ""}`,
  });
  emit("agent_status", { agent: "diversity_check", status: "done" });

  // One short claim-verifier call (no deep thinking, capped output).
  emit("agent_status", { agent: "claim_verifier", status: "running" });
  const context = sources.length > 0
    ? sources.map((s, i) => `[${i + 1}] ${s.title} (${rootDomain(s.domain || s.url)}) ${s.url}\n${String(s.snippet || "").slice(0, 450)}`).join("\n")
    : "No search results were found.";
  const messages = [
    {
      role: "system",
      content: `You are a newsroom claim verifier. Decide whether the claim is supported by the provided search sources. Return ONLY valid JSON with this shape: {"verdict":"VERIFIED"|"PARTIAL"|"UNVERIFIED","summary":"one or two sentences","evidence":[{"url":"...","stance":"supports"|"contradicts"|"neutral","explanation":"short reason"}],"missingSources":["short hint"]}. Rules: use only the provided URLs. VERIFIED needs support from at least 2 independent root domains. PARTIAL means support from only 1 root domain, mixed evidence, or a single-domain cluster. UNVERIFIED means no source supports the claim, sources contradict it, or no sources exist. Keep each explanation under 30 words. No markdown, no prose outside the JSON.`,
    },
    {
      role: "user",
      content: `Claim: ${claim}\n\nRoot domains: ${diversity.domainsFound.join(", ") || "none"}\n\nSearch sources (${sources.length}):\n${context}`,
    },
  ];

  let llm = null;
  let usage = {};
  const llmStarted = Date.now();
  try {
    const out = await streamQwen(
      messages,
      { thinking: false, deepThinking: false, max_tokens: 600, temperature: 0.2, agent: "claim_verifier", emit, signal },
      emit,
      signal
    );
    llm = parseJSON(out.text);
    usage = out.usage || {};
  } catch (err) {
    if (err?.name === "AbortError") throw err;
    emit("trace", { agent: "claim_verifier", text: `Model failed (${err?.message || err}); using keyword fallback` });
  }
  const verifierLatencyMs = Date.now() - llmStarted;

  // Deterministic keyword support per source (also used as fallback).
  const claimWords = keywords(claim);
  const keywordSupport = (source) => {
    if (claimWords.length === 0) return 0;
    const hay = `${source?.title || ""} ${source?.snippet || ""}`.toLowerCase();
    return claimWords.filter((w) => hay.includes(w)).length / claimWords.length;
  };

  const llmEvidence = new Map();
  if (llm && Array.isArray(llm.evidence)) {
    for (const e of llm.evidence) {
      if (e && e.url) llmEvidence.set(String(e.url), e);
    }
  }

  const evidence = sources.map((s) => {
    const score = keywordSupport(s);
    const heuristicStance = score >= SUPPORT_THRESHOLD ? "supports" : "neutral";
    const ai = llmEvidence.get(s.url);
    let stance = heuristicStance;
    let explanation = heuristicStance === "supports"
      ? `Snippet matches ${Math.round(score * 100)}% of the key claim terms.`
      : "Snippet does not clearly support the claim.";
    if (ai) {
      const rawStance = String(ai.stance || "").toLowerCase();
      if (rawStance === "supports" || rawStance === "contradicts" || rawStance === "neutral") stance = rawStance;
      if (typeof ai.explanation === "string" && ai.explanation.trim()) explanation = ai.explanation.trim().slice(0, 240);
    }
    const enriched = enrichSource(s);
    return {
      title: enriched.title || enriched.url,
      url: enriched.url,
      domain: enriched.domain || rootDomain(enriched.url),
      rootDomain: enriched.rootDomain || rootDomain(enriched.domain || enriched.url),
      snippet: String(enriched.snippet || "").slice(0, 320),
      canonicalUrl: enriched.canonicalUrl,
      publishedAt: enriched.publishedAt,
      citedUrls: enriched.citedUrls,
      outboundLinks: enriched.outboundLinks,
      quotedStrings: enriched.quotedStrings,
      stance,
      explanation,
    };
  });

  // Source independence / provenance lineage.
  const supportByUrl = new Map();
  for (const e of evidence) supportByUrl.set(e.url, e.stance === "supports");
  const lineage = analyzeSourceLineage(sources, { supportByUrl });

  // Verdict: LLM first, keyword fallback when no usable JSON.
  let verdict;
  let summary;
  if (llm && (llm.verdict || llm.summary)) {
    verdict = normalizeVerdict(llm.verdict || llm.summary);
    summary = typeof llm.summary === "string" && llm.summary.trim()
      ? llm.summary.trim().slice(0, 600)
      : `Verifier verdict: ${verdict}.`;
  } else {
    const supportingRoots = new Set(evidence.filter((e) => e.stance === "supports").map((e) => e.rootDomain));
    verdict = supportingRoots.size >= 2 ? "VERIFIED" : supportingRoots.size === 1 ? "PARTIAL" : "UNVERIFIED";
    summary = sources.length === 0
      ? "No search sources were found for this claim."
      : `${evidence.filter((e) => e.stance === "supports").length} of ${sources.length} source(s) match the claim on key terms across ${supportingRoots.size} root domain(s).`;
  }

  // Domain diversity guard: a single root domain can never be VERIFIED.
  let guardWarning = "";
  if (diversity.singleDomainCluster) {
    guardWarning = "Single-domain cluster — not independently verified.";
    if (verdict === "VERIFIED") verdict = "PARTIAL";
  }
  if (verdict === "VERIFIED") {
    const supportRoots = new Set(evidence.filter((e) => e.stance === "supports").map((e) => e.rootDomain));
    if (supportRoots.size < 2) verdict = supportRoots.size === 1 ? "PARTIAL" : "UNVERIFIED";
  }
  if (sources.length === 0) verdict = "UNVERIFIED";

  // Source independence guard: one origin cluster can never be VERIFIED.
  if (lineage.singleSourceDependency) {
    verdict = capVerdictForLineage(verdict, lineage);
    const depMsg = lineage.editorGuidance || lineage.dependencyWarning;
    if (depMsg && !String(guardWarning).includes(depMsg)) {
      guardWarning = guardWarning ? `${guardWarning} ${depMsg}` : depMsg;
    }
  }

  const publishGuidance = CLAIM_GUIDANCE[verdict];
  let guidanceReason;
  if (verdict === "VERIFIED") guidanceReason = "Claim is supported by at least two independent root domains.";
  else if (verdict === "PARTIAL") guidanceReason = guardWarning || "Only one independent root domain supports the claim, or the evidence is mixed.";
  else guidanceReason = sources.length === 0 ? "No sources were found to support the claim." : "No source supports the claim, or sources contradict it.";

  const missingSources = [...diversity.missingSources];
  if (llm && Array.isArray(llm.missingSources)) {
    for (const h of llm.missingSources) {
      if (typeof h !== "string" || !h.trim()) continue;
      const hint = h.trim().slice(0, 140);
      if (!missingSources.includes(hint) && missingSources.length < 6) missingSources.push(hint);
    }
  }

  // Attach images to evidence cards (match by source URL/domain first, then fill remaining).
  const usedImg = new Set();
  const evidenceWithImages = evidence.map((e, idx) => {
    let image = images.find((img) => !usedImg.has(img.url) && (img.source === e.url || String(img.source || "").includes(e.rootDomain)));
    if (!image && idx < 2) image = images.find((img) => !usedImg.has(img.url));
    if (image) usedImg.add(image.url);
    return { ...e, image: image || null };
  });

  const totalLatencyMs = Date.now() - startedAt;
  const totalTokens = Number(usage?.total_tokens || 0) || (Number(usage?.prompt_tokens || 0) + Number(usage?.completion_tokens || 0));

  const result = {
    id: `claim-${Date.now()}`,
    mode: "claim",
    claim,
    question: claim,
    generatedAt: new Date().toISOString(),
    model: MODEL,
    verdict,
    publishGuidance,
    guidanceReason,
    summary,
    guardWarning,
    diversity: {
      score: diversity.score,
      uniqueRootDomains: diversity.uniqueRootDomains,
      totalSources: diversity.totalSources,
      breakdown: diversity.breakdown,
      domainsFound: diversity.domainsFound,
      singleDomainCluster: diversity.singleDomainCluster,
      categories: diversity.categories,
      distinctDomains: lineage.distinctDomains,
      independentRootSources: lineage.independentRootSources,
      dependencyRatio: lineage.dependencyRatio,
      singleSourceEcho: lineage.singleSourceEcho,
      singleSourceDependency: lineage.singleSourceDependency,
    },
    lineageClusters: lineage.lineageClusters,
    totalSources: lineage.totalSources,
    distinctDomains: lineage.distinctDomains,
    independentRootSources: lineage.independentRootSources,
    dependencyRatio: lineage.dependencyRatio,
    singleSourceEcho: lineage.singleSourceEcho,
    singleSourceDependency: lineage.singleSourceDependency,
    dependencyWarning: lineage.dependencyWarning,
    editorGuidance: lineage.editorGuidance,
    missingSources,
    evidence: evidenceWithImages,
    images,
    metrics: {
      totalLatencyMs,
      totalTokens,
      verifierLatencyMs,
      sourceDiversityScore: diversity.score,
      sources: sources.length,
      images: images.length,
    },
  };

  emit("office_doc", officeDocFromClaimResult(result));
  emit("claim_result", result);
  emit("metrics", {
    totalLatencyMs,
    totalTokens,
    tokensByAgent: { claim_verifier: totalTokens },
    estimatedCostUsd: 0,
    perAgentLatencyMs: { claim_verifier: verifierLatencyMs },
    trustScore: diversity.score,
    sourceDiversity: diversity.score,
    echoChamber: diversity.singleDomainCluster,
    partial: verdict !== "VERIFIED",
  });
  emit("trace", {
    agent: "claim_verifier",
    text: `Verdict: ${verdict}. Publish guidance: ${publishGuidance}. Diversity: ${diversity.score}/100 across ${diversity.uniqueRootDomains} root domain(s). Source independence: ${lineage.independentRootSources} independent root source(s), dependency ratio ${lineage.dependencyRatio}.${guardWarning ? ` ${guardWarning}` : ""}`,
  });
  if (lineage.singleSourceDependency) {
    emit("trace", { agent: "claim_verifier", text: lineage.dependencyWarning + (lineage.editorGuidance ? ` | ${lineage.editorGuidance}` : "") });
  }
  emit("agent_status", { agent: "claim_verifier", status: "done", latencyMs: verifierLatencyMs });
  emit("done", { final: true, verdict, publishGuidance, trustScore: diversity.score, partial: verdict !== "VERIFIED" });
}

// ─── Request protection ──────────────────────────────────────
const MAX_BODY_BYTES = 512 * 1024;
const RATE_LIMIT_MAX = 20;
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const rateBuckets = new Map();

function jsonResponse(data, status, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...extraHeaders },
  });
}

function getClientIp(req) {
  const h = req.headers;
  const direct = h.get("x-nf-client-connection-ip");
  if (direct) return direct;
  const forwarded = (h.get("x-forwarded-for") || "").split(",")[0].trim();
  return forwarded || "unknown";
}

function checkRateLimit(key) {
  const now = Date.now();
  const stamps = (rateBuckets.get(key) || []).filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
  if (stamps.length >= RATE_LIMIT_MAX) {
    rateBuckets.set(key, stamps);
    const retryAfterSec = Math.max(1, Math.ceil((RATE_LIMIT_WINDOW_MS - (now - stamps[0])) / 1000));
    return { ok: false, retryAfterSec };
  }
  stamps.push(now);
  rateBuckets.set(key, stamps);
  if (rateBuckets.size > 1000) {
    for (const [k, v] of rateBuckets) {
      if (v.every((t) => now - t > RATE_LIMIT_WINDOW_MS)) rateBuckets.delete(k);
    }
  }
  return { ok: true };
}

function checkOrigin(req) {
  const allowed = (process.env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (allowed.length === 0) return true;
  const origin = req.headers.get("origin");
  if (!origin) return true; // non-browser callers must use ACCESS_TOKEN if it is set
  return allowed.includes(origin);
}

function checkAccessToken(req) {
  const expected = process.env.ACCESS_TOKEN;
  if (!expected) return true;
  return (req.headers.get("x-access-token") || "") === expected;
}

export default async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });

  const limit = checkRateLimit(getClientIp(req));
  if (!limit.ok) {
    return jsonResponse(
      { error: `Rate limit exceeded (${RATE_LIMIT_MAX} requests per minute). Try again in ${limit.retryAfterSec}s.`, retryAfterSec: limit.retryAfterSec },
      429,
      { "Retry-After": String(limit.retryAfterSec) }
    );
  }
  if (!checkOrigin(req)) return jsonResponse({ error: "Origin not allowed" }, 403);
  if (!checkAccessToken(req)) return jsonResponse({ error: "Unauthorized: missing or wrong x-access-token" }, 401);

  const raw = await req.text();
  if (raw.length > MAX_BODY_BYTES) {
    return jsonResponse({ error: `Request body too large (max ${MAX_BODY_BYTES} bytes)` }, 413);
  }
  let body;
  try { body = JSON.parse(raw || "{}"); } catch { body = {}; }
  const { action, payload } = body || {};
  if (!action) return jsonResponse({ error: "Missing action" }, 400);

  const signal = req.signal || null;
  const p = payload && typeof payload === "object" ? payload : {};
  if (typeof body.deepThinking === "boolean") p.deepThinking = body.deepThinking;

  if (action === "plan") {
    return makeStream((emit, sig) => handlePlan(p, emit, sig), signal);
  }
  if (action === "research") {
    return makeStream((emit, sig) => handleResearch(p, emit, sig), signal);
  }
  if (action === "synthesize") {
    return makeStream((emit, sig) => handleSynthesize(p, emit, sig), signal);
  }
  if (action === "claim_check") {
    return makeStream((emit, sig) => handleClaimCheck(p, emit, sig), signal);
  }
  return jsonResponse({ error: "Unknown action" }, 400);
};

export {
  searchWeb,
  computeVerification,
  computeClaimDiversity,
  rootDomain,
  sourceCategory,
  capVerdictForLineage,
  CLAIM_GUIDANCE,
  verifyClaims,
  buildPassageStore,
  verifyGroundedClaims,
  claimGroundingRows,
  buildRecommendations,
  claimSupportScore,
  splitClaims,
  keywords,
  domainReputation,
  MAX_BODY_BYTES,
  RATE_LIMIT_MAX,
};
