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

// ─── Retryable fetch ─────────────────────────────────────────
const RETRYABLE_STATUSES = new Set([420, 429, 500, 502, 503, 504]);

async function fetchWithRetry(url, options, { agent = "unknown", emit = null, maxRetries = 4, baseDelay = 2000, maxDelay = 120000 } = {}) {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    let res;
    try {
      res = await fetch(url, options);
    } catch (err) {
      if (attempt === maxRetries) throw err;
      const exp = Math.min(maxDelay, baseDelay * 2 ** attempt);
      const jitter = Math.floor(Math.random() * 1000);
      const delay = exp + jitter;
      const reason = `network error: ${err.message}`;
      if (emit) emit("retry", { agent, attempt: attempt + 1, delayMs: delay, reason, message: `${agent}: ${reason} — retrying in ${Math.round(delay / 1000)}s (attempt ${attempt + 1}/${maxRetries})` });
      await new Promise((r) => setTimeout(r, delay));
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
    const exp = Math.min(maxDelay, baseDelay * 2 ** attempt);
    const jitter = Math.floor(Math.random() * 1000);
    const delay = retryMs ?? exp + jitter;

    const isRateLimit = res.status === 420 || res.status === 429;
    const reason = isRateLimit ? `${res.status} rate limit` : `HTTP ${res.status} server error`;
    if (emit) emit("retry", { agent, attempt: attempt + 1, delayMs: delay, reason, message: `${agent}: ${reason} — retrying in ${Math.round(delay / 1000)}s (attempt ${attempt + 1}/${maxRetries})` });
    await new Promise((r) => setTimeout(r, delay));
  }
}

async function callQwen(messages, { stream = false, thinking = false, temperature = 0.4, max_tokens = 1024, agent = "unknown", emit = null } = {}) {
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
        chat_template_kwargs: { enable_thinking: thinking },
      }),
    }, { agent, emit });
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`NVIDIA API ${res.status}: ${text}`);
  }
  return res;
}

async function completeJSON(messages, { thinking = false, max_tokens = 768, agent = "unknown", emit = null } = {}) {
  const res = await callQwen(messages, { stream: false, thinking, max_tokens, agent, emit });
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

// ─── Web search helpers ──────────────────────────────────────
async function webSearch(query, count = 4) {
  try {
    const url = `https://www.bing.com/search?q=${encodeURIComponent(query)}`;
    const res = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
      },
    });
    if (res.ok) {
      const html = await res.text();
      const blocks = html.match(/<li class="b_algo"[\s\S]*?<\/li>/gi) || [];
      const results = [];
      const seen = new Set();
      for (const b of blocks) {
        if (results.length >= count) break;
        const linkM = b.match(/<h2[^>]*>\s*<a[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/i);
        if (!linkM) continue;
        let href = linkM[1];
        if (href.includes("bing.com/ck/a")) {
          const uM = href.match(/[?&]u=([^&]+)/);
          if (uM) {
            try {
              const b64 = uM[1].startsWith("a1") ? uM[1].slice(2) : uM[1];
              href = Buffer.from(b64, "base64").toString("utf8");
            } catch {}
          }
        }
        const title = linkM[2].replace(/<[^>]+>/g, "").trim();
        const snippetM = b.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
        const snippet = snippetM ? snippetM[1].replace(/<[^>]+>/g, "").trim() : "";
        let domain = "";
        try { domain = new URL(href).hostname.replace(/^www\./, ""); } catch {}
        if (title && href.startsWith("http") && domain && domain !== "bing.com" && !seen.has(href)) {
          seen.add(href);
          results.push({ title, url: href, snippet, domain });
        }
      }
      if (results.length > 0) return results;
    }
  } catch (err) {}

  try {
    const wikiUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=${count}&format=json&origin=*`;
    const res = await fetch(wikiUrl);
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
    return [];
  }
}

async function wikipediaImages(query, count = 3) {
  try {
    const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=3&format=json&origin=*`;
    const searchRes = await fetch(searchUrl);
    if (!searchRes.ok) throw new Error(`Wiki search ${searchRes.status}`);
    const searchData = await searchRes.json();
    const titles = (searchData.query?.search || []).map((s) => s.title);
    const images = [];
    for (const title of titles) {
      if (images.length >= count) break;
      const imgUrl = `https://en.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(title)}&prop=pageimages&format=json&pithumbsize=300&origin=*`;
      const imgRes = await fetch(imgUrl);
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
    return [];
  }
}

async function openverseImages(query, count = 3) {
  try {
    const url = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(query)}&page_size=${count}`;
    const res = await fetch(url, { headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error(`Openverse ${res.status}`);
    const data = await res.json();
    const images = (data.results || []).slice(0, count).map((img) => ({
      url: img.url || img.thumbnail || "",
      description: img.title || img.alt_text || "",
      source: img.foreign_landing_url || img.url || "",
    }));
    return images.filter((img) => img.url);
  } catch (err) {
    return [];
  }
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

function makeStream(runner) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const emit = (event, payload) => {
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`));
      };
      try {
        await runner(emit);
      } catch (err) {
        emit("error", { message: err?.message || String(err) });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, { headers: sseHeaders() });
}

async function streamQwen(messages, opts, emit) {
  const res = await callQwen(messages, { ...opts, stream: true, emit });
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  while (true) {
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
          emit("token", { token });
        }
      } catch {}
    }
  }
  return text;
}

// ─── Action handlers ─────────────────────────────────────────

async function handleBrainstorm(payload, emit) {
  const { question, chunk } = payload || {};
  const type = chunk === "counter" ? "alternative" : "mainstream";
  emit("agent_status", { agent: "planner", status: "running" });
  const messages = [
    {
      role: "system",
      content: `You are a research planner. Generate exactly 3 search queries for ${type} angles about the user's question. Return ONLY valid JSON, no prose: {"angles":[{"type":"${type}","query":"..."}]}. Each query 5-12 words.`,
    },
    { role: "user", content: question },
  ];
  const text = await streamQwen(messages, { thinking: false, max_tokens: 220, temperature: 0.4, agent: "planner", emit }, emit);
  let angles = [];
  try {
    let raw = text.trim().replace(/```json|```/g, "").trim();
    let parsed = null;
    try { parsed = JSON.parse(raw); } catch {}
    if (!parsed) {
      const m = raw.match(/\{[\s\S]*\}/);
      if (m) { try { parsed = JSON.parse(m[0]); } catch {} }
    }
    angles = (parsed?.angles || []).filter((a) => a && typeof a.query === "string");
    angles = angles.map((a) => ({ type: a.type || type, query: a.query }));
  } catch {}
  if (angles.length === 0) {
    angles = [{ type, query: `${question}`.slice(0, 80) }];
  }
  // normalize to 3
  while (angles.length < 3) angles.push({ type, query: `${question}`.slice(0, 60) });
  angles = angles.slice(0, 3);
  emit("angles", { chunk, angles });
  emit("agent_status", { agent: "planner", status: "done" });
  emit("done", {});
}

async function handlePlan(payload, emit) {
  const angles = Array.isArray(payload?.angles) ? payload.angles : [];
  const ms = angles.filter((a) => a.type === "mainstream");
  const al = angles.filter((a) => a.type === "alternative");
  while (ms.length < 3) ms.push({ type: "mainstream", query: "Mainstream consensus" });
  while (al.length < 3) al.push({ type: "alternative", query: "Dissenting views" });

  let subtasks = null;
  try {
    const planPrompt = [
      { role: "system", content: "You are a planner. Combine 6 angles (3 mainstream, 3 alternative) into 3 researcher assignments, each with one mainstream and one alternative. Return ONLY valid JSON: {\"subtasks\":[{\"id\":1,\"type\":\"mixed\",\"query\":\"...\",\"angles\":[{\"type\":\"mainstream\",\"query\":\"...\"},{\"type\":\"alternative\",\"query\":\"...\"}]}]}" },
      { role: "user", content: JSON.stringify(angles) },
    ];
    const res = await completeJSON(planPrompt, { thinking: false, max_tokens: 250, agent: "planner", emit });
    const raw = res.content.replace(/```json|```/g, "").trim();
    let parsed = null;
    try { parsed = JSON.parse(raw); } catch {}
    if (!parsed) {
      const m = raw.match(/\{[\s\S]*\}/);
      if (m) { try { parsed = JSON.parse(m[0]); } catch {} }
    }
    if (Array.isArray(parsed?.subtasks) && parsed.subtasks.length > 0) subtasks = parsed.subtasks;
  } catch {}

  if (!subtasks) {
    subtasks = [0, 1, 2].map((i) => ({
      id: i + 1,
      type: "mixed",
      query: `${ms[i].query} | ${al[i].query}`,
      angles: [ms[i], al[i]],
    }));
  }
  // normalize
  subtasks = subtasks.slice(0, 3).map((s, i) => ({
    id: s.id || i + 1,
    type: s.type || "mixed",
    query: s.query || `${ms[i].query} | ${al[i].query}`,
    angles: Array.isArray(s.angles) && s.angles.length ? s.angles : [ms[i], al[i]],
  }));
  while (subtasks.length < 3) {
    const i = subtasks.length;
    subtasks.push({ id: i + 1, type: "mixed", query: `${ms[i].query} | ${al[i].query}`, angles: [ms[i], al[i]] });
  }

  emit("agent_status", { agent: "planner", status: "running" });
  emit("trace", { agent: "planner", text: `Angles: ${subtasks.map((s) => s.angles.map((a) => `[${a.type}] ${a.query}`).join(" + ")).join(" || ")}` });
  emit("agent_status", { agent: "planner", status: "done", subtasks });
  emit("planner_subtasks", { subtasks });
  emit("done", {});
}

async function handleResearch(payload, emit) {
  const { question, subtask, angles } = payload || {};
  const sub = subtask || {};
  const subtaskId = sub.id || 1;
  const agentName = `researcher_${subtaskId}`;
  const angs = Array.isArray(angles) && angles.length ? angles : (sub.angles || []);
  const a0 = angs[0] || { type: "mainstream", query: question };
  const a1 = angs[1] || { type: "alternative", query: question };

  const rStart = Date.now();
  emit("agent_status", { agent: agentName, status: "running" });
  emit("search_start", { agent: agentName, query: sub.query || `${a0.query} | ${a1.query}` });

  const searchResults1 = await webSearch(String(a0.query).slice(0, 120), 3);
  const searchResults2 = await webSearch(String(a1.query).slice(0, 120), 3);
  const seenUrls = new Set();
  const searchResults = [];
  for (const r of [...searchResults1, ...searchResults2]) {
    if (!seenUrls.has(r.url)) { seenUrls.add(r.url); searchResults.push(r); }
  }

  const [wikiImgs, openverseImgs] = await Promise.all([
    wikipediaImages(String(a0.query).slice(0, 80), 3),
    openverseImages(String(a0.query).slice(0, 80), 3),
  ]);
  const images = [...wikiImgs, ...openverseImgs].slice(0, 6);

  if (searchResults.length > 0) emit("search_results", { agent: agentName, results: searchResults, angleType: "mixed" });
  if (images.length > 0) emit("image_results", { agent: agentName, images, angleType: "mixed" });

  const searchContext = searchResults.length > 0
    ? searchResults.map((r) => `- ${r.title}: ${r.snippet} (${r.url}) [${r.domain}]`).join("\n")
    : "No search results found.";

  emit("trace", { agent: agentName, text: `Found ${searchResults.length} sources, ${images.length} images` });

  const res = await completeJSON(
    [
      { role: "system", content: "You are a Researcher agent covering BOTH a mainstream and an alternative angle. Analyze the search results and provide concise, structured findings (bullet points, key facts, caveats) for each angle separately. Cite sources by domain. Note if sources conflict or if there's limited diversity. Do not fabricate URLs. Base your findings ONLY on the provided search results." },
      { role: "user", content: `Main question: ${question}\nAngles covered:\n1. [MAINSTREAM] ${a0.query}\n2. [ALTERNATIVE] ${a1.query}\n\nSearch results:\n${searchContext}` },
    ],
    { thinking: false, max_tokens: 450, agent: agentName, emit }
  );

  const latencyMs = Date.now() - rStart;
  emit("trace", { agent: agentName, text: `Completed in ${latencyMs}ms (${searchResults.length} sources)` });
  emit("agent_status", { agent: agentName, status: "done", latencyMs });

  emit("research_result", {
    index: subtaskId,
    type: "mixed",
    subtask: sub.query || `${a0.query} | ${a1.query}`,
    content: res.content,
    usage: res.usage,
    latencyMs,
    sources: searchResults,
    images,
    angles: [a0, a1],
  });
  emit("done", {});
}

async function handleSynthesize(payload, emit) {
  const { question, research, partial } = payload || {};
  const researchResults = Array.isArray(research) ? research : [];
  const isPartial = partial || researchResults.length < 3;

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

  const synthText = await streamQwen(synthMessages, { thinking: false, max_tokens: 900, temperature: 0.4, agent: "synthesizer", emit }, emit);

  emit("agent_status", { agent: "synthesizer", status: "done" });
  emit("trace", { agent: "system", text: "Generating structured research document..." });

  const docPrompt = [
    { role: "system", content: "You are a document structurer. Convert the research findings into a structured JSON object. Return ONLY valid JSON with this exact shape: {\"summary\":\"...\",\"findings\":[{\"heading\":\"...\",\"body\":\"...\",\"verification\":\"VERIFIED|PARTIAL|UNVERIFIED\",\"sourceUrls\":[\"...\"]}],\"recommendations\":[{\"title\":\"...\",\"rationale\":\"...\",\"priority\":\"HIGH|MEDIUM|LOW\",\"nextSteps\":[\"...\"]}]}. No extra text, only JSON." },
    { role: "user", content: `Question: ${question}\n\nTrust Score: ${verificationData.score}/100\nSource Diversity: ${verificationData.diversity}%\nEcho Chamber: ${verificationData.echoChamber}\nDomains: ${verificationData.domains.join(", ")}\nBadges: ${verificationData.badges.map((b) => `${b.status}: ${b.claim}`).join("; ")}\n\nResearch findings:\n${researchResults.map((r) => `### [${r.type.toUpperCase()}] Sub-task ${r.index}: ${r.subtask}\n${r.content}\nSources: ${(r.sources || []).map((s) => s.domain).join(", ")}`).join("\n\n")}` },
  ];

  let docData = { summary: "", findings: [], recommendations: [] };
  let totalTokens = 0;
  try {
    const docRes = await completeJSON(docPrompt, { thinking: false, max_tokens: 768, agent: "synthesizer", emit });
    totalTokens += docRes.usage.total_tokens || 0;
    const parsed = JSON.parse(docRes.content.replace(/```json|```/g, "").trim());
    docData = {
      summary: parsed.summary || "",
      findings: (parsed.findings || []).map((f) => ({ heading: f.heading || "", body: f.body || "", verification: ["VERIFIED", "PARTIAL", "UNVERIFIED"].includes(f.verification) ? f.verification : "PARTIAL", sourceUrls: Array.isArray(f.sourceUrls) ? f.sourceUrls : [] })),
      recommendations: (parsed.recommendations || []).map((r) => ({ title: r.title || "", rationale: r.rationale || "", priority: ["HIGH", "MEDIUM", "LOW"].includes(r.priority) ? r.priority : "MEDIUM", nextSteps: Array.isArray(r.nextSteps) ? r.nextSteps : [] })),
    };
  } catch (e) {
    docData = {
      summary: synthText.slice(0, 500),
      findings: researchResults.map((r, i) => ({ heading: `Research ${i + 1}: ${r.subtask}`, body: r.content, verification: verificationData.badges.some((b) => b.status === "VERIFIED") ? "VERIFIED" : "PARTIAL", sourceUrls: (r.sources || []).map((s) => s.url) })),
      recommendations: [],
    };
  }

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

  const totalLatencyMs = Date.now() - (payload?.start || Date.now());
  const researchDocument = {
    id: `run-${Date.now()}`,
    question,
    generatedAt: new Date().toISOString(),
    model: MODEL,
    summary: docData.summary,
    findings: docData.findings,
    images: researchImages,
    sources: researchSources,
    recommendations: docData.recommendations,
    metrics: { totalLatencyMs, totalTokens, sourceDiversityScore: verificationData.sourceDiversityScore, partial: isPartial },
  };

  emit("document", researchDocument);
  emit("metrics", {
    totalLatencyMs,
    totalTokens,
    estimatedCostUsd: Number(((totalTokens / 1_000_000) * 0.6).toFixed(4)),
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

  if (action === "brainstorm") {
    return makeStream((emit) => handleBrainstorm(payload, emit));
  }
  if (action === "plan") {
    return makeStream((emit) => handlePlan(payload, emit));
  }
  if (action === "research") {
    return makeStream((emit) => handleResearch(payload, emit));
  }
  if (action === "synthesize") {
    return makeStream((emit) => handleSynthesize(payload, emit));
  }
  return new Response(JSON.stringify({ error: "Unknown action" }), { status: 400 });
};
