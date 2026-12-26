import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import handler from "../netlify/functions/step.mjs";

const realFetch = globalThis.fetch;
let activeController = null;
let activeTimer = null;

function sseResponse(content, usage) {
  const enc = new TextEncoder();
  const chunks = [
    `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`,
    `data: ${JSON.stringify({ choices: [], usage })}\n\n`,
    "data: [DONE]\n\n",
  ];
  const stream = new ReadableStream({
    start(controller) {
      for (const c of chunks) controller.enqueue(enc.encode(c));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

function installMock() {
  globalThis.fetch = async (url, opts = {}) => {
    if (opts?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const u = String(url);
    if (u.startsWith("https://integrate.api.nvidia.com/")) {
      return sseResponse(
        "- Global temperatures are rising because of greenhouse gas emissions (wikipedia.org)",
        { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 }
      );
    }
    if (u.startsWith("https://en.wikipedia.org/")) {
      if (u.includes("list=search")) {
        return jsonResponse({
          query: {
            search: [
              {
                title: "Climate change",
                snippet: "Global temperatures are rising because of greenhouse gas emissions.",
              },
            ],
          },
        });
      }
      return jsonResponse({
        query: { pages: { 1: { title: "Climate change", thumbnail: { source: "https://upload.example/x.jpg" } } } },
      });
    }
    if (u.startsWith("https://api.openverse.org/")) {
      return jsonResponse({ results: [] });
    }
    if (u.startsWith("https://html.duckduckgo.com/")) {
      return new Response("<html>empty</html>", { status: 200 });
    }
    throw new Error(`Unexpected fetch ${u}`);
  };
}

async function readEvents(res) {
  const text = await res.text();
  const events = [];
  for (const part of text.split("\n\n")) {
    if (!part.trim()) continue;
    let event = "message";
    let data = "";
    for (const line of part.split("\n")) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      if (line.startsWith("data:")) data += line.slice(5).trim();
    }
    if (data) events.push({ event, payload: JSON.parse(data) });
  }
  return events;
}

async function callStep(action, payload, signal) {
  const req = new Request("http://localhost/api/step", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-nf-client-connection-ip": "10.9.9.9" },
    body: JSON.stringify({ action, payload }),
    signal,
  });
  const res = await handler(req);
  assert.equal(res.status, 200);
  return readEvents(res);
}

afterEach(() => {
  if (activeTimer) {
    clearTimeout(activeTimer);
    activeTimer = null;
  }
  if (activeController && !activeController.aborted) activeController.abort();
  activeController = null;
  globalThis.fetch = realFetch;
  delete process.env.TAVILY_API_KEY;
  delete process.env.BRAVE_API_KEY;
});

test("full plan → research → synthesize flow reports real tokens, latency and recommendations", { timeout: 15000 }, async () => {
  installMock();
  const controller = new AbortController();
  activeController = controller;
  activeTimer = setTimeout(
    () => controller.abort(new DOMException("run-flow test timed out", "TimeoutError")),
    12000
  );

  try {
  const planEvents = await callStep("plan", { question: "Is the climate warming?" }, controller.signal);
  const plannerSubtasksEvent = planEvents.find((e) => e.event === "planner_subtasks");
  assert.ok(plannerSubtasksEvent);
  assert.equal(plannerSubtasksEvent.payload.subtasks.length, 3);
  assert.equal(plannerSubtasksEvent.payload.usage.total_tokens, 120);
  const planDone = planEvents.find((e) => e.event === "done");
  assert.equal(planDone.payload.final, false);

  const subtask = plannerSubtasksEvent.payload.subtasks[0];
  const researchEvents = await callStep("research", {
    question: "Is the climate warming?",
    subtask,
    angles: subtask.angles,
  }, controller.signal);
  const researchResult = researchEvents.find((e) => e.event === "research_result");
  assert.ok(researchResult);
  assert.ok(researchResult.payload.sources.length >= 1);
  assert.equal(researchResult.payload.usage.total_tokens, 120);
  const researchDone = researchEvents.find((e) => e.event === "done");
  assert.equal(researchDone.payload.final, false);

  const start = Date.now() - 2000;
  const synthEvents = await callStep("synthesize", {
    question: "Is the climate warming?",
    research: [researchResult.payload],
    partial: true,
    start,
    plannerUsage: { prompt_tokens: 80, completion_tokens: 40, total_tokens: 120 },
    plannerLatencyMs: 500,
  }, controller.signal);

  const verification = synthEvents.find((e) => e.event === "verification");
  assert.ok(verification);
  assert.ok(Array.isArray(verification.payload.claims));
  assert.equal(verification.payload.claims.length, 1);
  assert.equal(verification.payload.claims[0].status, "PARTIAL");

  const documentEvent = synthEvents.find((e) => e.event === "document");
  assert.ok(documentEvent);
  assert.equal(documentEvent.payload.recommendations.length >= 1, true);
  assert.equal(documentEvent.payload.findings[0].verification, "PARTIAL");
  assert.equal(documentEvent.payload.metrics.totalTokens, 360);
  assert.ok(documentEvent.payload.metrics.totalLatencyMs >= 1900);

  const metricsEvent = synthEvents.find((e) => e.event === "metrics");
  assert.ok(metricsEvent);
  assert.equal(metricsEvent.payload.totalTokens, 360);
  assert.equal(metricsEvent.payload.tokensByAgent.planner, 120);
  assert.equal(metricsEvent.payload.tokensByAgent.researchers, 120);
  assert.equal(metricsEvent.payload.tokensByAgent.synthesizer, 120);
  assert.ok(metricsEvent.payload.totalLatencyMs >= 1900);
  assert.equal(metricsEvent.payload.perAgentLatencyMs.planner, 500);
  assert.ok(metricsEvent.payload.perAgentLatencyMs.researcher_1 >= 0);
  assert.ok(metricsEvent.payload.perAgentLatencyMs.synthesizer >= 0);

  const finalDone = synthEvents.find((e) => e.event === "done");
  assert.equal(finalDone.payload.final, true);
  } finally {
    if (activeTimer) {
      clearTimeout(activeTimer);
      activeTimer = null;
    }
    if (!controller.aborted) controller.abort();
    activeController = null;
  }
});
