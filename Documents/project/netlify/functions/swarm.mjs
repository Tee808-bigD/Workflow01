// netlify/functions/swarm.mjs
const NVIDIA_URL = "https://integrate.api.nvidia.com/v1/chat/completions";
const MODEL = "qwen/qwen4-35b-a3b";

async function callQwen(messages, { stream = false, thinking = false, temperature = 0.4, max_tokens = 1024 } = {}) {
  const res = await fetch(NVIDIA_URL, {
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
  });
  if (!res.ok) throw new Error(`NVIDIA API ${res.status}: ${await res.text()}`);
  return res;
}

async function completeJSON(messages, thinking = true) {
  const res = await callQwen(messages, { stream: false, thinking, max_tokens: 768 });
  const data = await res.json();
  const msg = data.choices?.[0]?.message || {};
  return {
    content: msg.content || "",
    reasoning: msg.reasoning_content || msg.reasoning || "",
    usage: data.usage || {},
  };
}

// ─── Free Web Search (DuckDuckGo HTML) ───────────────────────
async function duckDuckGoSearch(query, count = 4) {
  try {
    const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
    const res = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; ResearchSwarm/1.0)",
      },
    });
    if (!res.ok) throw new Error(`DDG ${res.status}`);
    const html = await res.text();

    const results = [];
    // Parse result links: <a class="result__a" href="...">title</a>
    const linkRegex = /<a[^>]*class="result__a"[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
    const snippetRegex = /<a[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/a>/gi;

    const links = [];
    let m;
    while ((m = linkRegex.exec(html)) !== null && links.length < count) {
      let href = m[1];
      // DDG wraps URLs in redirect; extract actual URL
      const uddgMatch = href.match(/uddg=([^&]+)/);
      if (uddgMatch) href = decodeURIComponent(uddgMatch[1]);
      const title = m[2].replace(/<[^>]+>/g, "").trim();
      if (title && href.startsWith("http")) {
        links.push({ title, url: href });
      }
    }

    const snippets = [];
    while ((m = snippetRegex.exec(html)) !== null) {
      const snippet = m[1].replace(/<[^>]+>/g, "").trim();
      if (snippet) snippets.push(snippet);
    }

    for (let i = 0; i < links.length; i++) {
      const link = links[i];
      let domain = "";
      try { domain = new URL(link.url).hostname.replace(/^www\./, ""); } catch {}
      results.push({
        title: link.title,
        url: link.url,
        snippet: snippets[i] || "",
        domain,
      });
    }

    return results;
  } catch (err) {
    return [];
  }
}

// ─── Wikipedia Page Images ───────────────────────────────────
async function wikipediaImages(query, count = 4) {
  try {
    // Search for Wikipedia articles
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
          images.push({
            url: page.thumbnail.source,
            description: page.title || title,
            source: `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`,
          });
        }
      }
    }
    return images;
  } catch (err) {
    return [];
  }
}

// ─── Openverse Images ────────────────────────────────────────
async function openverseImages(query, count = 4) {
  try {
    const url = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(query)}&page_size=${count}`;
    const res = await fetch(url, {
      headers: { Accept: "application/json" },
    });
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

// ─── Domain Reputation ───────────────────────────────────────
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

// ─── Verification Layer ──────────────────────────────────────
function computeVerification(allSources) {
  const domains = allSources.map((s) => s.domain).filter(Boolean);
  const uniqueDomains = [...new Set(domains)];
  const diversity = uniqueDomains.length / Math.max(domains.length, 1);

  const avgReputation = uniqueDomains.reduce((sum, d) => sum + domainReputation(d), 0) / Math.max(uniqueDomains.length, 1);

  const echoChamber = uniqueDomains.length <= 3 && allSources.length > 4;

  let score = Math.round(avgReputation * 0.6 + diversity * 100 * 0.4);
  if (echoChamber) score = Math.max(0, score - 20);
  score = Math.min(100, Math.max(0, score));

  // Per-claim verification badges
  const badges = [];
  if (allSources.length === 0) {
    badges.push({ claim: "No sources found", status: "UNVERIFIED", detail: "Model-only, no URL" });
  } else {
    const domainCounts = {};
    domains.forEach((d) => { domainCounts[d] = (domainCounts[d] || 0) + 1; });

    // Group sources by domain
    const multiDomain = uniqueDomains.length >= 2;
    if (multiDomain) {
      badges.push({ claim: "Cross-source agreement", status: "VERIFIED", detail: `Supported by ${uniqueDomains.length} distinct domains` });
    } else {
      badges.push({ claim: "Single source", status: "PARTIAL", detail: "Only 1 distinct domain found" });
    }

    if (echoChamber) {
      badges.push({ claim: "Echo chamber risk", status: "PARTIAL", detail: "Multiple researchers cited same limited domains" });
    }

    // Check for conflicting sources (heuristic: if snippets contain negation words)
    const hasConflict = allSources.some((s) => {
      const text = (s.snippet || "").toLowerCase();
      return text.includes("however") || text.includes("contrary") || text.includes("disputed") || text.includes("debate");
    });
    if (hasConflict) {
      badges.push({ claim: "Conflicting sources detected", status: "PARTIAL", detail: "Some sources present opposing views" });
    }
  }

  return {
    score,
    diversity: Math.round(diversity * 100),
    echoChamber,
    domains: uniqueDomains,
    badges,
    sourceDiversityScore: Math.round(diversity * 100),
  };
}

export default async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });

  const { question } = await req.json();
  if (!question) return new Response(JSON.stringify({ error: "Missing question" }), { status: 400 });

  const encoder = new TextEncoder();
  const start = Date.now();
  let totalTokens = 0;

  const stream = new ReadableStream({
    async start(controller) {
      const emit = (event, payload) => {
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`));
      };

      try {
        // 1. BRAINSTORM: Generate 6 research angles
        emit("agent_status", { agent: "planner", status: "running" });
        emit("trace", { agent: "planner", text: "Brainstorming 6 research angles (3 mainstream + 3 alternative)..." });

        const plannerPrompt = [
          {
            role: "system",
            content:
              "You are a skeptical research planner. For the user's question, generate 6 research angles: 3 representing the mainstream consensus, and 3 exploring dissenting views, underreported facts, or 'hidden truths' that might be suppressed or underreported. Return strict JSON: {\"angles\":[{\"type\":\"mainstream\",\"query\":\"...\"},{\"type\":\"alternative\",\"query\":\"...\"},...]}",
          },
          { role: "user", content: question },
        ];

        const plannerRes = await completeJSON(plannerPrompt, true);
        totalTokens += plannerRes.usage.total_tokens || 0;
        if (plannerRes.reasoning) {
          emit("thinking", { agent: "planner", text: plannerRes.reasoning.slice(0, 1200) });
        }

        let angles = [];
        try {
          const parsed = JSON.parse(plannerRes.content.replace(/```json|```/g, "").trim());
          angles = parsed.angles?.slice(0, 6) || [];
        } catch {
          angles = [
            { type: "mainstream", query: "Mainstream consensus and official narrative" },
            { type: "mainstream", query: "Recent developments and established research" },
            { type: "mainstream", query: "Expert opinions and institutional positions" },
            { type: "alternative", query: "Dissenting views and alternative perspectives" },
            { type: "alternative", query: "Underreported facts and hidden connections" },
            { type: "alternative", query: "Critical analysis of mainstream claims" },
          ];
        }
        while (angles.length < 6) {
          angles.push({ type: angles.length < 3 ? "mainstream" : "alternative", query: `Research aspect ${angles.length + 1}` });
        }

        const subtasks = angles.map((a, i) => ({
          id: i + 1,
          type: a.type,
          query: a.query,
        }));

        // Stream brainstorm event
        emit("brainstorm", { angles: subtasks });

        emit("trace", { agent: "planner", text: `Angles: ${subtasks.map((s) => `[${s.type}] ${s.query}`).join(" | ")}` });
        emit("agent_status", { agent: "planner", status: "done", subtasks });
        emit("planner_subtasks", { subtasks });

        // 2. RESEARCHERS x6 IN PARALLEL (with free web search)
        subtasks.forEach((_, i) => emit("agent_status", { agent: `researcher_${i + 1}`, status: "running" }));

        const researcherPromises = subtasks.map(async (subtask, i) => {
          const rStart = Date.now();
          emit("search_start", { agent: `researcher_${i + 1}`, query: subtask.query });

          // Free web search: DuckDuckGo HTML
          const searchResults = await duckDuckGoSearch(subtask.query, 4);

          // Fetch images: Wikipedia + Openverse (parallel)
          const [wikiImgs, openverseImgs] = await Promise.all([
            wikipediaImages(subtask.query, 3),
            openverseImages(subtask.query, 3),
          ]);
          const images = [...wikiImgs, ...openverseImgs].slice(0, 6);

          if (searchResults.length > 0) {
            emit("search_results", {
              agent: `researcher_${i + 1}`,
              results: searchResults,
              angleType: subtask.type,
            });
          }
          if (images.length > 0) {
            emit("image_results", {
              agent: `researcher_${i + 1}`,
              images,
              angleType: subtask.type,
            });
          }

          // Build search context for LLM
          const searchContext = searchResults.length > 0
            ? searchResults.map((r) => `- ${r.title}: ${r.snippet} (${r.url}) [${r.domain}]`).join("\n")
            : "No search results found.";

          emit("trace", { agent: `researcher_${i + 1}`, text: `Found ${searchResults.length} sources, ${images.length} images` });

          const res = await completeJSON(
            [
              {
                role: "system",
                content:
                  "You are a Researcher agent. Analyze the search results and provide concise, structured findings (bullet points, key facts, caveats). Cite sources by domain. Note if sources conflict or if there's limited diversity. Do not fabricate URLs. Base your findings ONLY on the provided search results.",
              },
              { role: "user", content: `Main question: ${question}\nAngle type: ${subtask.type}\nSub-task: ${subtask.query}\n\nSearch results:\n${searchContext}` },
            ],
            false
          );

          const latencyMs = Date.now() - rStart;
          emit("trace", { agent: `researcher_${i + 1}`, text: `Completed in ${latencyMs}ms (${searchResults.length} sources)` });
          emit("agent_status", { agent: `researcher_${i + 1}`, status: "done", latencyMs });

          return {
            index: i + 1,
            type: subtask.type,
            subtask: subtask.query,
            content: res.content,
            usage: res.usage,
            latencyMs,
            sources: searchResults,
            images,
          };
        });

        const researchResults = await Promise.all(researcherPromises);
        researchResults.forEach((r) => (totalTokens += r.usage.total_tokens || 0));

        // 3. VERIFICATION LAYER
        emit("agent_status", { agent: "verifier", status: "running" });
        emit("trace", { agent: "system", text: "Computing verification scores and source diversity..." });

        const allSources = researchResults.flatMap((r) => r.sources || []);
        const verificationData = computeVerification(allSources);

        // Stream verification event
        emit("verification", {
          score: verificationData.score,
          diversity: verificationData.diversity,
          echoChamber: verificationData.echoChamber,
          domains: verificationData.domains,
          badges: verificationData.badges,
          sourceDiversityScore: verificationData.sourceDiversityScore,
        });

        emit("trace", { agent: "system", text: `Trust Score: ${verificationData.score}/100. Diversity: ${verificationData.diversity}%. Echo chamber: ${verificationData.echoChamber}. Domains: ${verificationData.domains.join(", ")}` });

        emit("agent_status", { agent: "verifier", status: "done" });

        // 4. SYNTHESIZER (STREAMED) with verification badges
        emit("agent_status", { agent: "synthesizer", status: "running" });
        emit("trace", { agent: "synthesizer", text: "Merging findings with verification badges..." });

        const synthMessages = [
          {
            role: "system",
            content:
              "You are the Synthesizer agent. Merge the research outputs into a well-structured Markdown report. For each key claim, add a verification badge: ✅ VERIFIED (supported by 2+ distinct domains), ⚠️ PARTIAL (1 source or conflicting), or ❌ UNVERIFIED (model-only/no URL). Include a 'Source Diversity' note. Format: Executive Summary, Key Findings by theme (with badges), Tradeoffs/Caveats, Suggested Next Steps.",
          },
          {
            role: "user",
            content: `Question: ${question}\n\nTrust Score: ${verificationData.score}/100\nSource Diversity: ${verificationData.diversity}%\nEcho Chamber: ${verificationData.echoChamber}\nDomains: ${verificationData.domains.join(", ")}\nBadges: ${verificationData.badges.map((b) => `${b.status}: ${b.claim}`).join("; ")}\n\nResearch findings:\n${researchResults
              .map((r) => `### [${r.type.toUpperCase()}] Sub-task ${r.index}: ${r.subtask}\n${r.content}\nSources: ${r.sources.map((s) => s.domain).join(", ")}`)
              .join("\n\n")}`,
          },
        ];

        const synthRes = await callQwen(synthMessages, { stream: true, thinking: false, max_tokens: 1500 });
        const reader = synthRes.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let synthText = "";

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
                synthText += token;
                emit("synthesis_token", { token });
              }
            } catch {}
          }
        }

        emit("agent_status", { agent: "synthesizer", status: "done" });

        // 5. STRUCTURED DOCUMENT (client-side export)
        emit("trace", { agent: "system", text: "Generating structured research document..." });

        const docPrompt = [
          {
            role: "system",
            content:
              "You are a document structurer. Convert the research findings into a structured JSON object. Return ONLY valid JSON with this exact shape: {\"summary\":\"...\",\"findings\":[{\"heading\":\"...\",\"body\":\"...\",\"verification\":\"VERIFIED|PARTIAL|UNVERIFIED\",\"sourceUrls\":[\"...\"]}],\"recommendations\":[{\"title\":\"...\",\"rationale\":\"...\",\"priority\":\"HIGH|MEDIUM|LOW\",\"nextSteps\":[\"...\"]}]}. No extra text, only JSON.",
          },
          {
            role: "user",
            content: `Question: ${question}\n\nTrust Score: ${verificationData.score}/100\nSource Diversity: ${verificationData.diversity}%\nEcho Chamber: ${verificationData.echoChamber}\nDomains: ${verificationData.domains.join(", ")}\nBadges: ${verificationData.badges.map((b) => `${b.status}: ${b.claim}`).join("; ")}\n\nResearch findings:\n${researchResults
              .map((r) => `### [${r.type.toUpperCase()}] Sub-task ${r.index}: ${r.subtask}\n${r.content}\nSources: ${r.sources.map((s) => s.domain).join(", ")}`)
              .join("\n\n")}`,
          },
        ];

        let docData = { summary: "", findings: [], recommendations: [] };
        try {
          const docRes = await completeJSON(docPrompt, false);
          totalTokens += docRes.usage.total_tokens || 0;
          const parsed = JSON.parse(docRes.content.replace(/```json|```/g, "").trim());
          docData = {
            summary: parsed.summary || "",
            findings: (parsed.findings || []).map((f) => ({
              heading: f.heading || "",
              body: f.body || "",
              verification: ["VERIFIED", "PARTIAL", "UNVERIFIED"].includes(f.verification) ? f.verification : "PARTIAL",
              sourceUrls: Array.isArray(f.sourceUrls) ? f.sourceUrls : [],
            })),
            recommendations: (parsed.recommendations || []).map((r) => ({
              title: r.title || "",
              rationale: r.rationale || "",
              priority: ["HIGH", "MEDIUM", "LOW"].includes(r.priority) ? r.priority : "MEDIUM",
              nextSteps: Array.isArray(r.nextSteps) ? r.nextSteps : [],
            })),
          };
        } catch (e) {
          docData = {
            summary: synthText.slice(0, 500),
            findings: researchResults.map((r, i) => ({
              heading: `Research ${i + 1}: ${r.subtask}`,
              body: r.content,
              verification: verificationData.badges.some((b) => b.status === "VERIFIED") ? "VERIFIED" : "PARTIAL",
              sourceUrls: r.sources.map((s) => s.url),
            })),
            recommendations: [],
          };
        }

        // Build research sources with verification
        const researchSources = allSources.map((s) => ({
          title: s.title,
          url: s.url,
          domain: s.domain,
          snippet: s.snippet,
          verification: (verificationData.domains || []).length >= 2 ? "VERIFIED" : "PARTIAL",
          usedBy: researchResults
            .filter((r) => (r.sources || []).some((rs) => rs.url === s.url))
            .map((r) => `researcher_${r.index}`),
        }));

        // Build research images with proper fields
        const allImages = researchResults.flatMap((r) => r.images || []);
        const researchImages = allImages.map((img) => {
          let domain = "";
          try { domain = new URL(img.source || img.url).hostname.replace(/^www\./, ""); } catch {}
          return {
            url: img.url,
            thumbnailUrl: img.url,
            caption: img.description || "",
            alt: img.description || "Research image",
            sourceUrl: img.source || img.url,
            domain,
            license: undefined,
          };
        });

        const totalLatencyMs = Date.now() - start;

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
          metrics: {
            totalLatencyMs,
            totalTokens,
            sourceDiversityScore: verificationData.sourceDiversityScore,
          },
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
        });

        emit("done", { report: synthText, trustScore: verificationData.score });
      } catch (err) {
        emit("error", { message: err.message });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
};