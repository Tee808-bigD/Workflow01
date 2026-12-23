// netlify/functions/step.mjs
const NVIDIA_URL = "https://integrate.api.nvidia.com/v1/chat/completions";
const MODEL = "qwen/qwen4-35b-a3b";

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

async function fetchWithRetry(url, options, { agent = "unknown", emit = null, signal = null, maxRetries = 3, baseDelay = 1500 } = {}) {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");

    let res;
    try {
      res = await fetch(url, { ...options, signal });
    } catch (err) {
      if (signal?.aborted || err?.name === "AbortError") throw err;
      if (attempt === maxRetries) throw err;
      const delay = [1500, 3000, 6000][Math.min(attempt, 2)];
      const jitter = Math.floor(Math.random() * 500);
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
    const delay = retryMs ?? [1500, 3000, 6000][Math.min(attempt, 2)];
    const jitter = retryMs ? 0 : Math.floor(Math.random() * 500);
    const wait = delay + jitter;

    const isRateLimit = res.status === 420 || res.status === 429;
    const reason = isRateLimit ? `${res.status} rate limit` : `HTTP ${res.status} server error`;
    if (emit) emit("retry", { agent, attempt: attempt + 1, delayMs: wait, reason, message: `${agent}: ${reason} — retrying in ${Math.round(wait / 1000)}s (attempt ${attempt + 1}/${maxRetries})` });
    await sleep(wait, signal);
  }
}

async function callQwen(messages, { stream = false, thinking = false, deepThinking = false, temperature = 0.4, max_tokens = 1024, agent = "unknown", emit = null, signal = null } = {}) {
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
        model: MODEL,
        messages,
        max_tokens,
        stream,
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

async function completeJSON(messages, { thinking = false, deepThinking = false, max_tokens = 768, agent = "unknown", emit = null, signal = null } = {}) {
  const res = await callQwen(messages, { stream: false, thinking, deepThinking, max_tokens, agent, emit, signal });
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

async function duckDuckGoSearch(query, count = 4, signal = null) {
  try {
    const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
    const res = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
      signal,
    });
    if (!res.ok) return [];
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
    return results;
  } catch (err) {
    if (signal?.aborted) throw err;
    return [];
  }
}

async function wikipediaSearch(query, count = 4, signal = null) {
  try {
    const wikiUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=${count}&format=json&origin=*`;
    const res = await fetch(wikiUrl, { signal });
    if (!res.ok) throw new Error(`Wiki ${res.status}`);
    const data = await res.json();
    const items = data.query?.search || [];
    const results = [];
    for (const item of items.slice(0, count)) {
      const title = item.title;
      const snippet = (item.snippet || "").replace(/<[^>]+>/g, "").trim();
      const url = `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`;
      results.push({ title, url, snippet, domain: "wikipedia.org" });
    }
    return results;
  } catch (err) {
    if (signal?.aborted) throw err;
    return [];
  }
}

async function fetchSources(query, signal = null) {
  const [ddg, wiki] = await Promise.allSettled([
    duckDuckGoSearch(String(query).slice(0, 120), 4, signal),
    wikipediaSearch(String(query).slice(0, 120), 4, signal),
  ]);
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  const results = [];
  const seen = new Set();
  for (const r of [...(ddg.value || []), ...(wiki.value || [])]) {
    if (!seen.has(r.url)) { seen.add(r.url); results.push(r); }
  }
  return results.slice(0, 4);
}

async function wikipediaImages(query, count = 3, signal = null) {
  try {
    const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=3&format=json&origin=*`;
    const searchRes = await fetch(searchUrl, { signal });
    if (!searchRes.ok) throw new Error(`Wiki search ${searchRes.status}`);
    const searchData = await searchRes.json();
    const titles = (searchData.query?.search || []).map((s) => s.title);
    const images = [];
    for (const title of titles) {
      if (images.length >= count) break;
      const imgUrl = `https://en.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(title)}&prop=pageimages&format=json&pithumbsize=300&origin=*`;
      const imgRes = await fetch(imgUrl, { signal });
      if (!imgRes.ok) continue;
      const imgData = await imgRes.json();
      const pages = imgData.query?.pages || {};
      for (const page of Object.values(pages)) {
        if (page.thumbnail?.source && images.length < count) {
          images.push({ url: page.thumbnail.source, description: page.title || title, source: `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}` });
        }
      }
    }
    return images;
  } catch (err) {
    if (signal?.aborted) throw err;
    return [];
  }
}

async function openverseImages(query, count = 3, signal = null) {
  try {
    const url = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(query)}&page_size=${count}`;
    const res = await fetch(url, { headers: { Accept: "application/json" }, signal });
    if (!res.ok) throw new Error(`Openverse ${res.status}`);
    const data = await res.json();
    const images = (data.results || []).slice(0, count).map((img) => ({
      url: img.url || img.thumbnail || "",
      description: img.title || img.alt_text || "",
      source: img.foreign_landing_url || img.url || "",
    }));
    return images.filter((img) => img.url);
  } catch (err) {
    if (signal?.aborted) throw err;
    return [];
  }
}

async function fetchImages(query, signal = null) {
  const [wikiImgs, openverseImgs] = await Promise.allSettled([
    wikipediaImages(String(query).slice(0, 80), 3, signal),
    openverseImages(String(query).slice(0, 80), 3, signal),
  ]);
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  return [...(wikiImgs.value || []), ...(openverseImgs.value || [])].slice(0, 4);
}

function domainReputation(domain) {
  if (!domain) return 30;
  const d = domain.toLowerCase();
  if (d.endsWith(".gov") || d.endsWith(".edu") || d.endsWith(".ac.uk")) return 90;
  if (d.includes("arxiv.org") || d.includes("pubmed") || d.includes("nature.com") || d.includes("sciencedirect")) return 85;
  if (d.includes("wikipedia.org") || d.includes("britannica.com")) return 75;
  if (d.includes("reuters.com") || d.includes("apnews.com") || d.includes("bbc.com")) return 80;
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
        const delta = chunk.choices?.[0]?.delta || {};
        const token = delta.content || "";
        if (token) {
          text += token;
          emit("token", { agent: opts.agent || "unknown", token });
        }
      } catch {}
    }
  }
  return text;
}

// ─── Action handlers ─────────────────────────────────────────

async function handlePlan(payload, emit, signal) {
  const question = String(payload?.question || "").trim();
  const deepThinking = !!payload?.deepThinking;
  emit("agent_status", { agent: "planner", status: "running" });

  const messages = [
    {
      role: "system",
      content: `You are a research planner. Return ONLY valid JSON with this exact shape: {"angles":[{"type":"mainstream","query":"..."},{"type":"counter","query":"..."}],"assignments":[{"id":1,"angles":[{"type":"mainstream","query":"..."},{"type":"alternative","query":"..."}]}]}. Rules: exactly 3 mainstream and 3 counter-narrative angles (6 total). Exactly 3 assignments. Each assignment covers one mainstream angle and one counter angle. Queries 5-12 words. No markdown, no prose.`,
    },
    { role: "user", content: question },
  ];

  const text = await streamQwen(messages, { thinking: false, deepThinking, max_tokens: 300, temperature: 0.4, agent: "planner", emit, signal }, emit, signal);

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
  emit("agent_status", { agent: "planner", status: "done", subtasks: assignments });
  emit("planner_subtasks", { subtasks: assignments });
  emit("done", {});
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

  // Web fetches first, no LLM.
  const [src0, src1, images] = await Promise.all([
    fetchSources(a0.query, signal),
    fetchSources(a1.query, signal),
    fetchImages(a0.query, signal),
  ]);

  const seenUrls = new Set();
  const searchResults = [];
  for (const r of [...src0, ...src1]) {
    if (!seenUrls.has(r.url)) { seenUrls.add(r.url); searchResults.push(r); }
    if (searchResults.length >= 3) break;
  }
  const compactImages = (images || []).slice(0, 4);

  if (searchResults.length > 0) emit("search_results", { agent: agentName, results: searchResults, angleType: "mixed" });
  if (compactImages.length > 0) emit("image_results", { agent: agentName, images: compactImages, angleType: "mixed" });

  const searchContext = searchResults.length > 0
    ? searchResults.map((r, i) => `[${i + 1}] ${r.title}: ${String(r.snippet || "").slice(0, 400)} (${r.url}) [${r.domain}]`).join("\n")
    : "No search results found.";

  emit("trace", { agent: agentName, text: `Found ${searchResults.length} sources, ${compactImages.length} images` });

  let res = "";
  let researcherFailed = false;
  try {
    res = await streamQwen(
      [
        { role: "system", content: "You are a Researcher agent covering one mainstream and one counter angle. Analyze the compact search results and provide concise structured findings (bullet points, key facts, caveats) for each angle. Cite sources by domain. Note conflicts or low diversity. Do not fabricate URLs. Base findings ONLY on provided results." },
        { role: "user", content: `Main question: ${question}\nAngles:\n1. [MAINSTREAM] ${a0.query}\n2. [COUNTER] ${a1.query}\n\nSearch results (max 3, 400 chars each):\n${searchContext}` },
      ],
      { thinking: false, deepThinking, max_tokens: 350, temperature: 0.4, agent: agentName, emit, signal },
      emit,
      signal
    );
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
  emit("trace", { agent: agentName, text: `Completed in ${latencyMs}ms (${searchResults.length} sources)` });
  emit("agent_status", { agent: agentName, status: researcherFailed ? "error" : "done", latencyMs });

  emit("research_result", {
    index: subtaskId,
    type: "mixed",
    subtask: sub.query || `${a0.query} | ${a1.query}`,
    content: res,
    usage: {},
    latencyMs,
    sources: searchResults,
    images: compactImages,
    angles: [a0, a1],
  });
  emit("done", {});
}

async function handleSynthesize(payload, emit, signal) {
  const question = String(payload?.question || "").trim();
  const deepThinking = !!payload?.deepThinking;
  const researchResults = Array.isArray(payload?.research) ? payload.research : [];
  const isPartial = payload?.partial || researchResults.length < 3;

  emit("agent_status", { agent: "synthesizer", status: "running" });
  emit("trace", { agent: "synthesizer", text: "Merging findings with verification badges..." });

  const allSources = researchResults.flatMap((r) => r.sources || []);
  const verificationData = computeVerification(allSources, isPartial);

  emit("verification", {
    score: verificationData.score,
    diversity: verificationData.diversity,
    echoChamber: verificationData.echoChamber,
    domains: verificationData.domains,
    badges: verificationData.badges,
    sourceDiversityScore: verificationData.sourceDiversityScore,
  });

  emit("trace", { agent: "system", text: `Trust Score: ${verificationData.score}/100. Diversity: ${verificationData.diversity}%. Echo chamber: ${verificationData.echoChamber}. Domains: ${verificationData.domains.join(", ")}` });
  emit("agent_status", { agent: "verifier", status: "running" });
  emit("agent_status", { agent: "verifier", status: "done" });

  const partialNote = isPartial ? "\n\nNOTE: This is a PARTIAL run — some researchers failed. Base the report only on available findings and mark overall confidence as PARTIAL where appropriate." : "";
  const synthMessages = [
    {
      role: "system",
      content: "You are the Synthesizer agent. Merge the research outputs into a well-structured Markdown report. For each key claim, add a verification badge: ✅ VERIFIED (supported by 2+ distinct domains), ⚠️ PARTIAL (1 source or conflicting), or ❌ UNVERIFIED (model-only/no URL). Include a 'Source Diversity' note. Format: Executive Summary, Key Findings by theme (with badges), Tradeoffs/Caveats, Suggested Next Steps." + (isPartial ? " Mark the report as PARTIAL where data is missing." : ""),
    },
    {
      role: "user",
      content: `Question: ${question}${partialNote}\n\nTrust Score: ${verificationData.score}/100\nSource Diversity: ${verificationData.diversity}%\nEcho Chamber: ${verificationData.echoChamber}\nDomains: ${verificationData.domains.join(", ")}\nBadges: ${verificationData.badges.map((b) => `${b.status}: ${b.claim}`).join("; ")}\n\nResearch findings:\n${researchResults.map((r) => `### [${r.type.toUpperCase()}] Sub-task ${r.index}: ${r.subtask}\n${r.content}\nSources: ${(r.sources || []).map((s) => s.domain).join(", ")}`).join("\n\n")}`,
    },
  ];

  const synthText = await streamQwen(synthMessages, { thinking: false, deepThinking, max_tokens: 1000, temperature: 0.4, agent: "synthesizer", emit, signal }, emit, signal);

  emit("agent_status", { agent: "synthesizer", status: "done" });
  emit("trace", { agent: "system", text: "Generating structured research document..." });

  const researchSources = allSources.map((s) => ({
    title: s.title, url: s.url, domain: s.domain, snippet: s.snippet,
    verification: (verificationData.domains || []).length >= 2 ? "VERIFIED" : "PARTIAL",
    usedBy: researchResults.filter((r) => (r.sources || []).some((rs) => rs.url === s.url)).map((r) => `researcher_${r.index}`),
  }));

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
    summary: synthText.slice(0, 800),
    findings: researchResults.map((r, i) => ({
      heading: `Research ${i + 1}: ${r.subtask}`,
      body: r.content,
      verification: verificationData.badges.some((b) => b.status === "VERIFIED") ? "VERIFIED" : "PARTIAL",
      sourceUrls: (r.sources || []).map((s) => s.url),
    })),
    images: researchImages,
    sources: researchSources,
    recommendations: [],
    metrics: { totalLatencyMs: 0, totalTokens: 0, sourceDiversityScore: verificationData.sourceDiversityScore, partial: isPartial },
  };

  emit("document", researchDocument);
  emit("metrics", {
    totalLatencyMs: Date.now() - (payload?.start || Date.now()),
    totalTokens: 0,
    estimatedCostUsd: 0,
    perAgentLatencyMs: Object.fromEntries(researchResults.map((r) => [`researcher_${r.index}`, r.latencyMs])),
    trustScore: verificationData.score,
    sourceDiversity: verificationData.diversity,
    echoChamber: verificationData.echoChamber,
    partial: isPartial,
  });

  emit("done", { report: synthText, trustScore: verificationData.score, partial: isPartial });
}

export default async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });

  let body;
  try { body = await req.json(); } catch { body = {}; }
  const { action, payload } = body || {};
  if (!action) return new Response(JSON.stringify({ error: "Missing action" }), { status: 400 });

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
  return new Response(JSON.stringify({ error: "Unknown action" }), { status: 400 });
};
