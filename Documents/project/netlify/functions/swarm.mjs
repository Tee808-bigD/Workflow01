// netlify/functions/swarm.mjs
const NVIDIA_URL = "https://integrate.api.nvidia.com/v1/chat/completions";
const BRAVE_URL = "https://api.search.brave.com/res/v1/web/search";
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

async function braveSearch(query, count = 5) {
  const apiKey = process.env.BRAVE_API_KEY;
  if (!apiKey) {
    // Graceful fallback when no Brave key
    return { results: [], images: [], fallback: true };
  }
  try {
    const url = `${BRAVE_URL}?q=${encodeURIComponent(query)}&count=${count}&safesearch=off`;
    const res = await fetch(url, {
      headers: {
        Accept: "application/json",
        "X-Subscription-Token": apiKey,
      },
    });
    if (!res.ok) throw new Error(`Brave ${res.status}`);
    const data = await res.json();
    const results = (data.web?.results || []).slice(0, count).map((r) => ({
      title: r.title || "",
      url: r.url || "",
      description: r.description || "",
      domain: r.url ? new URL(r.url).hostname.replace(/^www\./, "") : "",
    }));
    const images = (data.images?.results || []).slice(0, 6).map((img) => ({
      url: img.url || img.thumbnail?.src || "",
      description: img.title || img.alt || "",
      source: img.source || "",
    }));
    return { results, images, fallback: false };
  } catch (err) {
    return { results: [], images: [], fallback: true, error: err.message };
  }
}

// Domain reputation scoring (simple heuristic)
function domainReputation(domain) {
  if (!domain) return 30;
  const d = domain.toLowerCase();
  // High trust: academic, government, established reference
  if (d.endsWith(".gov") || d.endsWith(".edu") || d.endsWith(".ac.uk")) return 90;
  if (d.includes("arxiv.org") || d.includes("pubmed") || d.includes("nature.com") || d.includes("sciencedirect")) return 85;
  if (d.includes("wikipedia.org") || d.includes("britannica.com")) return 75;
  if (d.includes("reuters.com") || d.includes("apnews.com") || d.includes("bbc.com")) return 80;
  // Medium trust: known tech/news
  if (d.includes("github.com") || d.includes("stackoverflow.com")) return 70;
  if (d.includes("medium.com") || d.includes("substack.com")) return 55;
  // Low trust: unknown/random
  return 40;
}

// Calculate trust score from search results
function calculateTrustScore(allResults) {
  if (!allResults || allResults.length === 0) return { score: 0, diversity: 0, echoChamber: false, domains: [] };

  const domains = allResults.map((r) => r.domain).filter(Boolean);
  const uniqueDomains = [...new Set(domains)];
  const diversity = uniqueDomains.length / Math.max(domains.length, 1);

  // Average domain reputation
  const avgReputation = uniqueDomains.reduce((sum, d) => sum + domainReputation(d), 0) / Math.max(uniqueDomains.length, 1);

  // Echo chamber detection: if all researchers cite same 3 domains
  const echoChamber = uniqueDomains.length <= 3 && allResults.length > 4;

  // Trust score: weighted combination
  let score = Math.round(avgReputation * 0.6 + diversity * 100 * 0.4);
  if (echoChamber) score = Math.max(0, score - 20); // penalty for echo chamber
  score = Math.min(100, Math.max(0, score));

  return { score, diversity: Math.round(diversity * 100), echoChamber, domains: uniqueDomains };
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
        // 1. BRAINSTORM + PLANNER: Generate 6 angles (3 mainstream, 3 counter-narrative)
        emit("agent_status", { agent: "planner", status: "running" });
        emit("trace", { agent: "planner", text: "Brainstorming 6 research angles (3 mainstream + 3 counter-narrative)..." });

        const plannerPrompt = [
          {
            role: "system",
            content:
              "You are a skeptical research planner. For the user's question, generate 6 research angles: 3 representing the mainstream consensus, and 3 exploring dissenting views, underreported facts, or 'hidden truths' that might be suppressed or underreported. Return strict JSON: {\"angles\":[{\"type\":\"mainstream\",\"query\":\"...\"},{\"type\":\"counter\",\"query\":\"...\"},...]}",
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
            { type: "counter", query: "Dissenting views and alternative perspectives" },
            { type: "counter", query: "Underreported facts and hidden connections" },
            { type: "counter", query: "Critical analysis of mainstream claims" },
          ];
        }
        while (angles.length < 6) {
          angles.push({ type: angles.length < 3 ? "mainstream" : "counter", query: `Research aspect ${angles.length + 1}` });
        }

        const subtasks = angles.map((a, i) => ({
          id: i + 1,
          type: a.type,
          query: a.query,
        }));

        emit("trace", { agent: "planner", text: `Angles: ${subtasks.map((s) => `[${s.type}] ${s.query}`).join(" | ")}` });
        emit("agent_status", { agent: "planner", status: "done", subtasks });
        emit("planner_subtasks", { subtasks });

        // 2. RESEARCHERS x6 IN PARALLEL (with Brave Search)
        subtasks.forEach((_, i) => emit("agent_status", { agent: `researcher_${i + 1}`, status: "running" }));

        const researcherPromises = subtasks.map(async (subtask, i) => {
          emit("trace", { agent: `researcher_${i + 1}`, text: `Searching: ${subtask.query}` });
          const rStart = Date.now();

          // Brave Search for this angle
          const searchData = await braveSearch(subtask.query, 4);
          if (searchData.results.length > 0) {
            emit("search_results", {
              agent: `researcher_${i + 1}`,
              results: searchData.results,
              angleType: subtask.type,
            });
          }
          if (searchData.images.length > 0) {
            emit("image_result", {
              agent: `researcher_${i + 1}`,
              images: searchData.images,
              angleType: subtask.type,
            });
          }

          // LLM analysis of search results
          const searchContext = searchData.results.length > 0
            ? searchData.results.map((r) => `- ${r.title}: ${r.description} (${r.url})`).join("\n")
            : "No search results available (Brave API key may be missing).";

          const res = await completeJSON(
            [
              {
                role: "system",
                content:
                  "You are a Researcher agent. Analyze the search results and provide concise, structured findings (bullet points, key facts, caveats). Cite sources by domain. Note if sources conflict or if there's limited diversity. Do not fabricate URLs.",
              },
              { role: "user", content: `Main question: ${question}\nAngle type: ${subtask.type}\nSub-task: ${subtask.query}\n\nSearch results:\n${searchContext}` },
            ],
            false
          );

          const latencyMs = Date.now() - rStart;
          emit("trace", { agent: `researcher_${i + 1}`, text: `Completed in ${latencyMs}ms (${searchData.results.length} sources)` });
          emit("agent_status", { agent: `researcher_${i + 1}`, status: "done", latencyMs });

          return {
            index: i + 1,
            type: subtask.type,
            subtask: subtask.query,
            content: res.content,
            usage: res.usage,
            latencyMs,
            sources: searchData.results,
            images: searchData.images,
          };
        });

        const researchResults = await Promise.all(researcherPromises);
        researchResults.forEach((r) => (totalTokens += r.usage.total_tokens || 0));

        // 3. VERIFICATION LAYER
        emit("agent_status", { agent: "verifier", status: "running" });
        emit("trace", { agent: "system", text: "Calculating trust score and verifying source diversity..." });

        const allSources = researchResults.flatMap((r) => r.sources || []);
        const trustData = calculateTrustScore(allSources);

        emit("trust_score", {
          score: trustData.score,
          diversity: trustData.diversity,
          echoChamber: trustData.echoChamber,
          domains: trustData.domains,
        });

        // Verification reasoning
        let verificationReasoning = `Trust Score: ${trustData.score}/100. `;
        verificationReasoning += `Source diversity: ${trustData.diversity}%. `;
        if (trustData.echoChamber) {
          verificationReasoning += "⚠️ ECHO CHAMBER WARNING: Multiple researchers cited the same limited set of domains. ";
        }
        verificationReasoning += `Unique domains: ${trustData.domains.join(", ")}.`;
        emit("trace", { agent: "system", text: verificationReasoning });

        emit("agent_status", { agent: "verifier", status: "done" });

        // 4. SYNTHESIZER (STREAMED) with verification badges
        emit("agent_status", { agent: "synthesizer", status: "running" });
        emit("trace", { agent: "synthesizer", text: "Merging findings with verification badges..." });

        const synthMessages = [
          {
            role: "system",
            content:
              "You are the Synthesizer agent. Merge the research outputs into a well-structured Markdown report. For each key claim, add a verification badge: ✅ VERIFIED (multiple independent sources), ⚠️ PARTIAL (limited sources), or ❌ UNVERIFIED (single source or conflicting). Include a 'Source Diversity' note. Format: Executive Summary, Key Findings by theme (with badges), Tradeoffs/Caveats, Suggested Next Steps.",
          },
          {
            role: "user",
            content: `Question: ${question}\n\nTrust Score: ${trustData.score}/100\nSource Diversity: ${trustData.diversity}%\nEcho Chamber Warning: ${trustData.echoChamber}\nUnique Domains: ${trustData.domains.join(", ")}\n\nResearch findings:\n${researchResults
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

        const totalLatencyMs = Date.now() - start;
        emit("metrics", {
          totalLatencyMs,
          totalTokens,
          estimatedCostUsd: Number(((totalTokens / 1_000_000) * 0.6).toFixed(4)),
          perAgentLatencyMs: Object.fromEntries(researchResults.map((r) => [`researcher_${r.index}`, r.latencyMs])),
          trustScore: trustData.score,
          sourceDiversity: trustData.diversity,
          echoChamber: trustData.echoChamber,
        });

        emit("done", { report: synthText, trustScore: trustData.score });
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