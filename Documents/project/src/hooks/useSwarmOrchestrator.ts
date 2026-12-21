import { useState, useRef, useCallback } from "react";

const API_URL = import.meta.env.VITE_API_URL || "/api/step";

async function readSSE(res: Response, onEvent: (event: string, payload: any) => void, signal?: AbortSignal) {
  if (!res.body) throw new Error("No response body");
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split("\n\n");
    buffer = parts.pop() || "";
    for (const part of parts) {
      let event = "message";
      let dataLine = "";
      for (const line of part.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        if (line.startsWith("data:")) dataLine += line.slice(5).trim();
      }
      if (!dataLine) continue;
      if (dataLine === "[DONE]") continue;
      let payload: any;
      try {
        payload = JSON.parse(dataLine);
      } catch {
        continue;
      }
      onEvent(event, payload);
    }
  }
}

async function runPool(tasks: (() => Promise<any>)[], limit: number) {
  const results: any[] = new Array(tasks.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, tasks.length) }, async () => {
    while (i < tasks.length) {
      const idx = i++;
      results[idx] = await tasks[idx]();
    }
  });
  await Promise.all(workers);
  return results;
}

export function useSwarmOrchestrator() {
  const [question, setQuestion] = useState("");
  const [events, setEvents] = useState<any[]>([]);
  const [agentStates, setAgentStates] = useState<any>({});
  const [isRunning, setIsRunning] = useState(false);
  const [isComplete, setIsComplete] = useState(false);
  const [runPartial, setRunPartial] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [metrics, setMetrics] = useState<any>(null);
  const [isPaused, setIsPaused] = useState(false);
  const [editedSubtasks, setEditedSubtasks] = useState<any[]>([]);
  const [synthesisText, setSynthesisText] = useState("");
  const [thinkingText, setThinkingText] = useState("");
  const [synthComplete, setSynthComplete] = useState(false);

  const [sources, setSources] = useState<any[]>([]);
  const [images, setImages] = useState<any[]>([]);
  const [trustScore, setTrustScore] = useState<number | null>(null);
  const [trustDiversity, setTrustDiversity] = useState(0);
  const [echoChamber, setEchoChamber] = useState(false);
  const [trustDomains, setTrustDomains] = useState<any[]>([]);
  const [brainstormAngles, setBrainstormAngles] = useState<any[]>([]);
  const [reasoningCollapsed, setReasoningCollapsed] = useState(true);
  const [verificationBadges, setVerificationBadges] = useState<any[]>([]);
  const [sourceDiversityScore, setSourceDiversityScore] = useState<number | null>(null);
  const [researchDocument, setResearchDocument] = useState<any>(null);
  const [activeTab, setActiveTab] = useState("trace");
  const [exportFormat, setExportFormat] = useState("md");

  const abortRef = useRef<AbortController | null>(null);

  const resetState = useCallback(() => {
    setEvents([]);
    setAgentStates({});
    setIsComplete(false);
    setRunPartial(false);
    setErrorMessage("");
    setMetrics(null);
    setIsPaused(false);
    setEditedSubtasks([]);
    setSynthesisText("");
    setThinkingText("");
    setSynthComplete(false);
    setSources([]);
    setImages([]);
    setTrustScore(null);
    setBrainstormAngles([]);
    setReasoningCollapsed(true);
    setVerificationBadges([]);
    setSourceDiversityScore(null);
    setResearchDocument(null);
    setActiveTab("trace");
    setTrustDiversity(0);
    setEchoChamber(false);
    setTrustDomains([]);
  }, []);

  const handleCancel = useCallback(() => {
    if (abortRef.current) abortRef.current.abort();
    setIsRunning(false);
    setIsComplete(false);
    setErrorMessage("Run cancelled by user.");
  }, []);

  const handleRun = useCallback(async () => {
    if (!question.trim() || isRunning) return;

    resetState();
    setIsRunning(true);

    abortRef.current = new AbortController();
    const signal = abortRef.current.signal;

    const forward = (event: string, payload: any) => {
      const raw = { ...payload, _type: event };
      setEvents((prev) => [...prev, raw]);

      if (event === "brainstorm") setBrainstormAngles(payload.angles || []);
      if (event === "image_results") {
        setImages((prev) => {
          const existing = new Set(prev.map((img: any) => img.url));
          const newImages = (payload.images || []).filter((img: any) => !existing.has(img.url));
          return [...prev, ...newImages];
        });
      }
      if (event === "verification") {
        setVerificationBadges(payload.badges || []);
        setSourceDiversityScore(payload.sourceDiversityScore);
        setEchoChamber(payload.echoChamber);
        setTrustDomains(payload.domains || []);
        setTrustDiversity(payload.diversity);
      }
      if (event === "document") setResearchDocument(payload);
      if (event === "agent_status") {
        setAgentStates((prev: any) => ({
          ...prev,
          [payload.agent]: { status: payload.status, subtasks: payload.subtasks, latencyMs: payload.latencyMs },
        }));
      }
      if (event === "thinking") setThinkingText(payload.text || "");
      if (event === "synthesis_token") setSynthesisText((prev) => prev + (payload.token || ""));
      if (event === "search_results") {
        setSources((prev) => {
          const existing = new Set(prev.map((s: any) => s.url));
          const newSources = (payload.results || []).filter((s: any) => !existing.has(s.url));
          return [...prev, ...newSources];
        });
      }
      if (event === "metrics") {
        setMetrics({
          totalLatencyMs: payload.totalLatencyMs,
          totalTokens: payload.totalTokens,
          estimatedCostUsd: payload.estimatedCostUsd,
          perAgentLatencyMs: payload.perAgentLatencyMs,
        });
        if (payload.trustScore != null) setTrustScore(payload.trustScore);
      }
      if (event === "error") {
        setErrorMessage(payload.message || "An error occurred");
      }
      if (event === "done") {
        setIsRunning(false);
        setIsComplete(true);
        setSynthComplete(true);
        setRunPartial(payload.partial || false);
        if (payload.trustScore != null) setTrustScore(payload.trustScore);
      }
    };

    try {
      // Step 1: brainstorm two chunks in parallel
      const brainstormResults: { mainstream: any[]; counter: any[] } = { mainstream: [], counter: [] };
      const runBrainstorm = async (chunk: string) => {
        const res = await fetch(API_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "brainstorm", payload: { question: question.trim(), chunk } }),
          signal,
        });
        if (!res.ok) throw new Error(`Brainstorm failed (${res.status})`);
        await readSSE(res, (event, payload) => {
          if (event === "angles") {
            const key = chunk === "mainstream" ? "mainstream" : "counter";
            brainstormResults[key] = payload.angles || [];
            const all = [...brainstormResults.mainstream, ...brainstormResults.counter];
            setBrainstormAngles(all.map((a: any, i: number) => ({ id: i + 1, type: a.type, query: a.query })));
            setEvents((prev) => [...prev, { agent: "planner", text: `Brainstorm ${key === "mainstream" ? 1 : 2}/2 complete`, _type: "trace" }]);
          }
          if (event === "retry") forward("retry", payload);
          if (event === "error") throw new Error(payload.message);
          if (event === "token") { /* streamed tokens; trace not required */ }
        }, signal);
      };
      await Promise.all([runBrainstorm("mainstream"), runBrainstorm("counter")]);

      const allAngles = [...brainstormResults.mainstream, ...brainstormResults.counter];
      // pad to 6
      const ms = allAngles.filter((a: any) => a.type === "mainstream");
      const al = allAngles.filter((a: any) => a.type === "alternative");
      while (ms.length < 3) ms.push({ type: "mainstream", query: `${question.trim().slice(0, 60)} mainstream` });
      while (al.length < 3) al.push({ type: "alternative", query: `${question.trim().slice(0, 60)} counter narrative` });
      const normalizedAngles = [...ms.slice(0, 3), ...al.slice(0, 3)];
      setBrainstormAngles(normalizedAngles.map((a: any, i: number) => ({ id: i + 1, type: a.type, query: a.query })));
      // synthetic brainstorm event for existing UI
      setEvents((prev) => [...prev, { angles: normalizedAngles.map((a: any, i: number) => ({ id: i + 1, type: a.type, query: a.query })), _type: "brainstorm" }]);

      // Step 2: plan
      const planRes = await fetch(API_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "plan", payload: { angles: normalizedAngles } }),
        signal,
      });
      if (!planRes.ok) throw new Error(`Plan failed (${planRes.status})`);
      let subtasks: any[] = [];
      await readSSE(planRes, (event, payload) => {
        forward(event, payload);
        if (event === "planner_subtasks") subtasks = payload.subtasks || [];
      }, signal);

      if (!subtasks || subtasks.length === 0) {
        const msA = normalizedAngles.filter((a: any) => a.type === "mainstream");
        const alA = normalizedAngles.filter((a: any) => a.type === "alternative");
        subtasks = [0, 1, 2].map((i) => ({ id: i + 1, type: "mixed", query: `${msA[i].query} | ${alA[i].query}`, angles: [msA[i], alA[i]] }));
      }

      // Step 3: research with concurrency 2
      const researchResults: any[] = [];
      const tasks = subtasks.map((subtask: any, i: number) => async () => {
        const res = await fetch(API_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "research", payload: { question: question.trim(), subtask, angles: subtask.angles } }),
          signal,
        });
        if (!res.ok) throw new Error(`Research failed (${res.status})`);
        let result: any = null;
        await readSSE(res, (event, payload) => {
          forward(event, payload);
          if (event === "research_result") result = payload;
        }, signal);
        if (result) researchResults.push(result);
        return result;
      });
      await runPool(tasks, 2);

      // Step 4: synthesize
      const synthRes = await fetch(API_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "synthesize", payload: { question: question.trim(), research: researchResults, partial: researchResults.length < subtasks.length } }),
        signal,
      });
      if (!synthRes.ok) throw new Error(`Synthesize failed (${synthRes.status})`);
      await readSSE(synthRes, (event, payload) => {
        forward(event, payload);
      }, signal);
    } catch (err: any) {
      if (err?.name === "AbortError") {
        setErrorMessage("Run cancelled by user.");
      } else {
        setErrorMessage(err?.message || "Failed to connect to the swarm backend.");
      }
      setIsRunning(false);
      setIsComplete(false);
    } finally {
      setIsRunning(false);
    }
  }, [question, isRunning, resetState]);

  return {
    question, setQuestion,
    events, setEvents,
    agentStates, setAgentStates,
    isRunning, setIsRunning,
    isComplete, setIsComplete,
    runPartial, setRunPartial,
    errorMessage, setErrorMessage,
    metrics, setMetrics,
    isPaused, setIsPaused,
    editedSubtasks, setEditedSubtasks,
    synthesisText, setSynthesisText,
    thinkingText, setThinkingText,
    synthComplete, setSynthComplete,
    sources, setSources,
    images, setImages,
    trustScore, setTrustScore,
    trustDiversity, setTrustDiversity,
    echoChamber, setEchoChamber,
    trustDomains, setTrustDomains,
    brainstormAngles, setBrainstormAngles,
    reasoningCollapsed, setReasoningCollapsed,
    verificationBadges, setVerificationBadges,
    sourceDiversityScore, setSourceDiversityScore,
    researchDocument, setResearchDocument,
    activeTab, setActiveTab,
    exportFormat, setExportFormat,
    abortRef,
    handleRun,
    handleCancel,
  };
}
