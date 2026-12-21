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
        // 1. PLANNER
        emit("agent_status", { agent: "planner", status: "running" });
        emit("trace", { agent: "planner", text: "Decomposing research question into 3 sub-tasks..." });

        const plannerPrompt = [
          {
            role: "system",
            content:
              "You are the Planner agent. Break the user's research question into exactly 3 focused, non-overlapping sub-tasks. Return strict JSON: {\"subtasks\":[\"...\",\"...\",\"...\"]}",
          },
          { role: "user", content: question },
        ];

        const plannerRes = await completeJSON(plannerPrompt, true);
        totalTokens += plannerRes.usage.total_tokens || 0;
        if (plannerRes.reasoning) {
          emit("thinking", { agent: "planner", text: plannerRes.reasoning.slice(0, 1200) });
        }

        let subtasks = [];
        try {
          const parsed = JSON.parse(plannerRes.content.replace(/```json|```/g, "").trim());
          subtasks = parsed.subtasks?.slice(0, 3) || [];
        } catch {
          subtasks = ["Core concepts and definitions", "Recent developments and benchmarks", "Tradeoffs, limitations, and future outlook"];
        }
        while (subtasks.length < 3) subtasks.push(`Research aspect ${subtasks.length + 1}`);

        emit("trace", { agent: "planner", text: `Sub-tasks: ${subtasks.join(" | ")}` });
        emit("agent_status", { agent: "planner", status: "done", subtasks });
        emit("planner_subtasks", { subtasks });

        // 2. RESEARCHERS x3 IN PARALLEL
        subtasks.forEach((_, i) => emit("agent_status", { agent: `researcher_${i + 1}`, status: "running" }));

        const researcherPromises = subtasks.map(async (subtask, i) => {
          emit("trace", { agent: `researcher_${i + 1}`, text: `Investigating: ${subtask}` });
          const rStart = Date.now();
          const res = await completeJSON(
            [
              {
                role: "system",
                content:
                  "You are a Researcher agent. Provide concise, structured findings (bullet points, key facts, caveats, and 2-3 plausible authoritative sources/domains). Do not fabricate exact URLs; cite domains/papers generically if unsure.",
              },
              { role: "user", content: `Main question: ${question}\nSub-task: ${subtask}` },
            ],
            false
          );
          emit("trace", { agent: `researcher_${i + 1}`, text: `Completed in ${Date.now() - rStart}ms` });
          emit("agent_status", { agent: `researcher_${i + 1}`, status: "done", latencyMs: Date.now() - rStart });
          return { index: i + 1, subtask, content: res.content, usage: res.usage, latencyMs: Date.now() - rStart };
        });

        const researchResults = await Promise.all(researcherPromises);
        researchResults.forEach((r) => (totalTokens += r.usage.total_tokens || 0));

        // 3. SYNTHESIZER (STREAMED)
        emit("agent_status", { agent: "synthesizer", status: "running" });
        emit("trace", { agent: "synthesizer", text: "Merging findings and streaming final report..." });

        const synthMessages = [
          {
            role: "system",
            content:
              "You are the Synthesizer agent. Merge the 3 research outputs into a crisp, well-structured Markdown report with: Executive Summary, Key Findings by theme, Tradeoffs/Caveats, and Suggested Next Steps.",
          },
          {
            role: "user",
            content: `Question: ${question}\n\nResearch findings:\n${researchResults
              .map((r) => `### Sub-task ${r.index}: ${r.subtask}\n${r.content}`)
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
              if (chunk.usage?.total_tokens) totalTokens = chunk.usage.total_tokens + (totalTokens - (chunk.usage.total_tokens || 0));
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
        });

        emit("done", { report: synthText });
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