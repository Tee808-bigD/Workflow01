import { useState, useRef, useCallback } from "react";

const API_URL = import.meta.env.VITE_API_URL || "/api/step";

function apiHeaders(): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  try {
    const token = localStorage.getItem("rs_access_token");
    if (token) headers["x-access-token"] = token;
  } catch {}
  return headers;
}

async function readError(res: Response, fallback: string) {
  try {
    const data = await res.json();
    if (data?.error) return `${fallback}: ${data.error}`;
    if (data?.message) return `${fallback}: ${data.message}`;
  } catch {}
  return fallback;
}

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

function sleep(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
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

class WindowLimiter {
  private active = 0;
  private lastStart = 0;
  private timestamps: number[] = [];
  constructor(private maxConcurrent = 2, private minGapMs = 500, private maxPerMinute = 25) {}

  async acquire(signal?: AbortSignal) {
    while (true) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const now = Date.now();
      this.timestamps = this.timestamps.filter((t) => now - t < 60000);
      const gapOk = now - this.lastStart >= this.minGapMs;
      if (this.active < this.maxConcurrent && this.timestamps.length < this.maxPerMinute && gapOk) {
        this.active += 1;
        this.lastStart = now;
        this.timestamps.push(now);
        return () => {
          this.active = Math.max(0, this.active - 1);
        };
      }
      await sleep(50, signal);
    }
  }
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
  const [verificationClaims, setVerificationClaims] = useState<any[]>([]);
  const [groundedClaims, setGroundedClaims] = useState<any[]>([]);
  const [passages, setPassages] = useState<any[]>([]);
  const [sourceDiversityScore, setSourceDiversityScore] = useState<number | null>(null);
  const [researchDocument, setResearchDocument] = useState<any>(null);
  const [activeTab, setActiveTab] = useState("trace");
  const [exportFormat, setExportFormat] = useState("md");
  const [deepThinking, setDeepThinking] = useState(false);
  const [mode, setMode] = useState<"research" | "claim">("research");
  const [claimResult, setClaimResult] = useState<any>(null);
  const [officeDoc, setOfficeDoc] = useState<any>(null);
  const [lineage, setLineage] = useState<any>(null);

  const abortRef = useRef<AbortController | null>(null);
  const limiterRef = useRef<WindowLimiter>(new WindowLimiter(2, 500, 25));
  const runStartRef = useRef(0);
  const plannerUsageRef = useRef<any>({});
  const plannerLatencyRef = useRef(0);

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
    setVerificationClaims([]);
    setGroundedClaims([]);
    setPassages([]);
    setSourceDiversityScore(null);
    setResearchDocument(null);
    setActiveTab("trace");
    setTrustDiversity(0);
    setEchoChamber(false);
    setTrustDomains([]);
    setClaimResult(null);
    setOfficeDoc(null);
    setLineage(null);
  }, []);

  const handleCancel = useCallback(() => {
    if (abortRef.current) abortRef.current.abort();
    setIsRunning(false);
    setIsComplete(false);
    setErrorMessage("Run cancelled by user.");
  }, []);

  const forward = useCallback((event: string, payload: any) => {
    const raw = { ...payload, _type: event };
    setEvents((prev) => [...prev, raw]);

    if (event === "brainstorm") setBrainstormAngles(payload.angles || []);
    if (event === "angles") {
      const all = payload.angles || [];
      setBrainstormAngles(all.map((a: any, i: number) => ({ id: i + 1, type: a.type, query: a.query })));
    }
    if (event === "image_results") {
      setImages((prev) => {
        const existing = new Set(prev.map((img: any) => img.url));
        const newImages = (payload.images || []).filter((img: any) => !existing.has(img.url));
        return [...prev, ...newImages];
      });
    }
    if (event === "verification") {
      setVerificationBadges(payload.badges || []);
      setVerificationClaims(payload.claims || []);
      setSourceDiversityScore(payload.sourceDiversityScore);
      setEchoChamber(payload.echoChamber);
      setTrustDomains(payload.domains || []);
      setTrustDiversity(payload.diversity);
      if (payload.score != null) setTrustScore(payload.score);
      if (payload.singleSourceDependency != null || payload.lineage || payload.lineageClusters) {
        setLineage({
          totalSources: payload.totalSources,
          distinctDomains: payload.distinctDomains,
          independentRootSources: payload.independentRootSources,
          dependencyRatio: payload.dependencyRatio,
          singleSourceEcho: payload.singleSourceEcho ?? payload.singleSourceDependency,
          singleSourceDependency: payload.singleSourceDependency ?? payload.singleSourceEcho,
          dependencyWarning: payload.dependencyWarning,
          editorGuidance: payload.editorGuidance,
          lineageClusters: payload.lineageClusters || [],
        });
      }
    }
    if (event === "grounding") {
      setGroundedClaims(payload.claims || []);
      setPassages(payload.passages || []);
    }
    if (event === "document") {
      setResearchDocument(payload);
      if (Array.isArray(payload?.groundedClaims)) setGroundedClaims(payload.groundedClaims);
      if (Array.isArray(payload?.passages)) setPassages(payload.passages);
    }
    if (event === "claim_result") setClaimResult(payload);
    if (event === "office_doc") setOfficeDoc(payload);
    if (event === "agent_status") {
      setAgentStates((prev: any) => ({
        ...prev,
        [payload.agent]: { status: payload.status, subtasks: payload.subtasks, latencyMs: payload.latencyMs },
      }));
    }
    if (event === "thinking") setThinkingText(payload.text || "");
    if (event === "token") {
      setEvents((prev) => [...prev, { ...payload, text: payload.token, _type: "token" }]);
      if (payload.agent === "synthesizer") setSynthesisText((prev) => prev + (payload.token || ""));
    }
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
      if (payload?.final === false) return;
      setIsRunning(false);
      setIsComplete(true);
      setSynthComplete(true);
      setRunPartial(payload.partial || false);
      if (payload.trustScore != null) setTrustScore(payload.trustScore);
    }
  }, []);

  const handleRun = useCallback(async () => {
    if (!question.trim() || isRunning) return;

    resetState();
    setIsRunning(true);

    abortRef.current = new AbortController();
    const signal = abortRef.current.signal;
    const limiter = limiterRef.current;
    runStartRef.current = Date.now();
    plannerUsageRef.current = {};
    plannerLatencyRef.current = 0;

    try {
      // Claim Check (Newsroom) mode: one fast targeted request.
      if (mode === "claim") {
        const res = await fetch(API_URL, {
          method: "POST",
          headers: apiHeaders(),
          body: JSON.stringify({ action: "claim_check", payload: { claim: question.trim() } }),
          signal,
        });
        if (!res.ok) throw new Error(await readError(res, `Claim check failed (${res.status})`));
        await readSSE(res, (event, payload) => {
          forward(event, payload);
        }, signal);
        setIsRunning(false);
        return;
      }

      // Step 1: combined plan
      const planRes = await fetch(API_URL, {
        method: "POST",
        headers: apiHeaders(),
                  body: JSON.stringify({ action: "plan", payload: { question: question.trim(), deepThinking } }),
        signal,
      });
      if (!planRes.ok) throw new Error(await readError(planRes, `Plan failed (${planRes.status})`));
      let subtasks: any[] = [];
      await readSSE(planRes, (event, payload) => {
        forward(event, payload);
        if (event === "planner_subtasks") {
          subtasks = payload.subtasks || [];
          plannerUsageRef.current = payload.usage || {};
          plannerLatencyRef.current = payload.latencyMs || 0;
        }
      }, signal);

      if (!subtasks || subtasks.length === 0) {
        subtasks = [0, 1, 2].map((i) => ({ id: i + 1, type: "mixed", query: `research ${i + 1}`, angles: [{ type: "mainstream", query: question.trim() }, { type: "counter", query: question.trim() }] }));
      }

      // Step 2: research staggered through limiter
      const researchResults: any[] = new Array(subtasks.length);
      const runOne = async (subtask: any, index: number) => {
        await sleep(index * 500, signal);
        const release = await limiter.acquire(signal);
        try {
          const res = await fetch(API_URL, {
            method: "POST",
            headers: apiHeaders(),
            body: JSON.stringify({ action: "research", payload: { question: question.trim(), subtask, angles: subtask.angles, deepThinking } }),
            signal,
          });
          if (!res.ok) throw new Error(await readError(res, `Research failed (${res.status})`));
          let result: any = null;
          await readSSE(res, (event, payload) => {
            forward(event, payload);
            if (event === "research_result") result = payload;
          }, signal);
          if (result) researchResults[index] = result;
        } finally {
          release();
        }
      };

      await Promise.all(subtasks.map((subtask: any, i: number) => runOne(subtask, i)));

      const validResults = researchResults.filter(Boolean);

      if (validResults.length === 0) {
        throw new Error("All researchers failed. No valid research results to synthesize.");
      }

      // Step 3: synthesize
      const synthRes = await fetch(API_URL, {
        method: "POST",
        headers: apiHeaders(),
        body: JSON.stringify({
          action: "synthesize",
          payload: {
            question: question.trim(),
            research: validResults,
            partial: validResults.length < subtasks.length,
            deepThinking,
            start: runStartRef.current,
            plannerUsage: plannerUsageRef.current,
            plannerLatencyMs: plannerLatencyRef.current,
          },
        }),
        signal,
      });
      if (!synthRes.ok) throw new Error(await readError(synthRes, `Synthesize failed (${synthRes.status})`));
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
  }, [question, isRunning, resetState, forward, deepThinking, mode]);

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
    verificationClaims, setVerificationClaims,
    groundedClaims, setGroundedClaims,
    passages, setPassages,
    sourceDiversityScore, setSourceDiversityScore,
    researchDocument, setResearchDocument,
    activeTab, setActiveTab,
    exportFormat, setExportFormat,
    deepThinking, setDeepThinking,
    mode, setMode,
    claimResult, setClaimResult,
    officeDoc, setOfficeDoc,
    lineage, setLineage,
    abortRef,
    handleRun,
    handleCancel,
  };
}
