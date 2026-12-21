import { useState, useRef, useCallback, useEffect } from "react";
import { useSwarmOrchestrator } from "./src/hooks/useSwarmOrchestrator";
import AgentDAGView from "./src/components/AgentDAGView.jsx";
import TracePanel from "./src/components/TracePanel.jsx";
import MetricsPanel from "./src/components/MetricsPanel.jsx";

const API_URL = import.meta.env.VITE_API_URL || "/api/swarm";

const AGENTS = [
  {
    id: "Planner",
    label: "Planner",
    icon: "⬡",
    desc: "Breaks down your question into 3 focused sub-tasks",
    color: "#00d4ff",
  },
  {
    id: "Researcher",
    label: "Researcher",
    icon: "⬡",
    desc: "Searches the web for each sub-task",
    color: "#ff6b35",
  },
  {
    id: "Synthesizer",
    label: "Synthesizer",
    icon: "⬡",
    desc: "Merges all findings into a final answer",
    color: "#a855f7",
  },
];

function StreamingAnswer({ text }) {
  const [displayed, setDisplayed] = useState("");
  const [isStreaming, setIsStreaming] = useState(true);

  useEffect(() => {
    if (!text) return;
    setDisplayed("");
    setIsStreaming(true);
    let index = 0;
    const interval = setInterval(() => {
      if (index < text.length) {
        setDisplayed(text.slice(0, index + 1));
        index++;
      } else {
        setIsStreaming(false);
        clearInterval(interval);
      }
    }, 15);
    return () => clearInterval(interval);
  }, [text]);

  return (
    <div style={{ whiteSpace: "pre-wrap" }}>
      {displayed}
      {isStreaming && (
        <span style={{ opacity: 0.6, animation: "blink 1s infinite" }}>▌</span>
      )}
    </div>
  );
}

function FindingsPanel({ events }) {
  const researchEvents = events.filter(
    (e) => e.agent === "Researcher" && e.status === "done" && e.data
  );
  const synthEvent = events.find(
    (e) => e.agent === "Synthesizer" && e.status === "done" && e.data
  );
  const planEvent = events.find(
    (e) => e.agent === "Planner" && e.status === "done" && e.data
  );

  if (!planEvent && !researchEvents.length && !synthEvent) return null;

  return (
    <div style={{ marginTop: 40, display: "flex", flexDirection: "column", gap: 16 }}>
      {planEvent?.data?.subtasks && (
        <div
          style={{
            background: "#0d0d18",
            border: "1px solid #1a1a2e",
            borderRadius: 12,
            padding: "16px 20px",
          }}
        >
          <div
            style={{
              fontFamily: "'Space Mono', monospace",
              fontSize: 11,
              color: "#00d4ff",
              letterSpacing: "0.1em",
              marginBottom: 12,
            }}
          >
            PLAN — RESEARCH ANGLES
          </div>
          {planEvent.data.subtasks.map((t) => (
            <div
              key={t.id}
              style={{
                display: "flex",
                gap: 10,
                marginBottom: 8,
                alignItems: "flex-start",
              }}
            >
              <span
                style={{
                  fontFamily: "'Space Mono', monospace",
                  fontSize: 10,
                  color: "#00d4ff88",
                  minWidth: 16,
                  paddingTop: 2,
                }}
              >
                {t.id}.
              </span>
              <span
                style={{
                  fontFamily: "'Space Mono', monospace",
                  fontSize: 11,
                  color: "#888",
                  lineHeight: 1.6,
                }}
              >
                {t.query}
              </span>
            </div>
          ))}
        </div>
      )}

      {researchEvents.map((e, i) => (
        <div
          key={i}
          style={{
            background: "#0d0d18",
            border: "1px solid #1a1a2e",
            borderLeft: "3px solid #ff6b35",
            borderRadius: 12,
            padding: "16px 20px",
            animation: "fade-up 0.4s ease",
          }}
        >
          <div
            style={{
              fontFamily: "'Space Mono', monospace",
              fontSize: 11,
              color: "#ff6b35",
              letterSpacing: "0.1em",
              marginBottom: 8,
            }}
          >
            RESEARCH {i + 1} — {e.data.query}
          </div>
          <div
            style={{
              fontFamily: "'Space Mono', monospace",
              fontSize: 11,
              color: "#777",
              lineHeight: 1.7,
            }}
          >
            {e.data.summary}
          </div>
        </div>
      ))}

      {synthEvent?.data && (
        <div
          style={{
            background: "#0d0d18",
            border: "1px solid #a855f744",
            borderRadius: 12,
            padding: "20px 24px",
            animation: "fade-up 0.5s ease",
          }}
          className="final-answer-panel"
        >
          <div
            style={{
              fontFamily: "'Space Mono', monospace",
              fontSize: 11,
              color: "#a855f7",
              letterSpacing: "0.1em",
              marginBottom: 16,
            }}
          >
            ✦ FINAL ANSWER
          </div>
          <div
            style={{
              fontFamily: "Georgia, serif",
              fontSize: 14,
              color: "#ccc",
              lineHeight: 1.8,
            }}
          >
            <StreamingAnswer text={synthEvent.data.answer} />
          </div>
          {synthEvent.data.key_takeaways?.length > 0 && (
            <div style={{ marginTop: 20 }}>
              <div
                style={{
                  fontFamily: "'Space Mono', monospace",
                  fontSize: 10,
                  color: "#a855f7",
                  letterSpacing: "0.1em",
                  marginBottom: 10,
                }}
              >
                KEY TAKEAWAYS
              </div>
              {synthEvent.data.key_takeaways.map((t, i) => (
                <div
                  key={i}
                  style={{
                    display: "flex",
                    gap: 10,
                    marginBottom: 6,
                    alignItems: "flex-start",
                  }}
                >
                  <span style={{ color: "#a855f7", fontSize: 12 }}>→</span>
                  <span
                    style={{
                      fontFamily: "'Space Mono', monospace",
                      fontSize: 11,
                      color: "#888",
                      lineHeight: 1.6,
                    }}
                  >
                    {t}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function App() {
  const [question, setQuestion] = useState("");
  const [events, setEvents] = useState([]);
  const [agentStates, setAgentStates] = useState({});
  const [isRunning, setIsRunning] = useState(false);
  const [isComplete, setIsComplete] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [metrics, setMetrics] = useState(null);
  const [isPaused, setIsPaused] = useState(false);
  const [editedSubtasks, setEditedSubtasks] = useState([]);
  const [synthesisText, setSynthesisText] = useState("");
  const [thinkingText, setThinkingText] = useState("");
  const [synthComplete, setSynthComplete] = useState(false);

  const [sources, setSources] = useState([]);
  const [images, setImages] = useState([]);
  const [trustScore, setTrustScore] = useState(null);
  const [trustDiversity, setTrustDiversity] = useState(0);
  const [echoChamber, setEchoChamber] = useState(false);
  const [trustDomains, setTrustDomains] = useState([]);
  const [brainstormAngles, setBrainstormAngles] = useState([]);
  const [reasoningCollapsed, setReasoningCollapsed] = useState(true);
  const [verificationBadges, setVerificationBadges] = useState([]);
  const [sourceDiversityScore, setSourceDiversityScore] = useState(null);
  const [researchDocument, setResearchDocument] = useState(null);
  const [activeTab, setActiveTab] = useState("trace");
  const [exportFormat, setExportFormat] = useState("md");

  const abortRef = useRef(null);

  useEffect(() => {
    return () => {
      if (abortRef.current) {
        abortRef.current.abort();
      }
    };
  }, []);

  const handleRun = useCallback(async () => {
    if (!question.trim() || isRunning) return;

    setEvents([]);
    setAgentStates({});
    setIsComplete(false);
    setIsRunning(true);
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

    try {
      abortRef.current = new AbortController();
      const res = await fetch(API_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: question.trim() }),
        signal: abortRef.current.signal,
      });

      if (!res.ok) {
        const statusText = res.statusText || "Error";
        let userMessage = "Failed to connect to the swarm backend.";
        if (res.status === 401) {
          userMessage = "Unauthorized: Invalid NVIDIA API key. Check your .env file.";
        } else if (res.status === 404) {
          userMessage = "Not found: The API endpoint was not found. Check netlify.toml redirect.";
        } else if (res.status === 403) {
          userMessage = "Forbidden: Access denied to the NVIDIA API.";
        } else if (res.status === 500) {
          userMessage = "Internal server error. Please try again.";
        } else {
          userMessage = "Request failed (" + res.status + ": " + statusText + ").";
        }
        throw new Error(userMessage);
      }

      if (!res.body) throw new Error("No response body");

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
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

          let payload;
          try {
            payload = JSON.parse(dataLine);
          } catch {
            continue;
          }

          const rawEvent = { ...payload, _type: event };
          setEvents((prev) => [...prev, rawEvent]);

          // Brainstorm event: display research angles as chips
          if (event === "brainstorm") {
            setBrainstormAngles(payload.angles || []);
          }

          // Image results event
          if (event === "image_results") {
            setImages((prev) => {
              const existing = new Set(prev.map((img) => img.url));
              const newImages = (payload.images || []).filter((img) => !existing.has(img.url));
              return [...prev, ...newImages];
            });
          }

          // Verification event
          if (event === "verification") {
            setVerificationBadges(payload.badges || []);
            setSourceDiversityScore(payload.sourceDiversityScore);
            setEchoChamber(payload.echoChamber);
            setTrustDomains(payload.domains || []);
            setTrustDiversity(payload.diversity);
          }

          if (event === "document") {
            setResearchDocument(payload);
          }

          if (event === "agent_status") {
            setAgentStates((prev) => ({
              ...prev,
              [payload.agent]: {
                status: payload.status,
                subtasks: payload.subtasks,
                latencyMs: payload.latencyMs,
              },
            }));
          }

          if (event === "thinking") {
            setThinkingText(payload.text || "");
          }

          if (event === "synthesis_token") {
            setSynthesisText((prev) => prev + (payload.token || ""));
          }

          if (event === "search_results") {
            setSources((prev) => {
              const existing = new Set(prev.map((s) => s.url));
              const newSources = (payload.results || []).filter((s) => !existing.has(s.url));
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
          }

          if (event === "error") {
            setErrorMessage(payload.message || "An error occurred");
            setIsRunning(false);
            setIsComplete(false);
            return;
          }

          if (event === "done") {
            setIsRunning(false);
            setIsComplete(true);
            setSynthComplete(true);
          }
        }
      }
        } catch (err) {
      if (err.name === "AbortError") {
        setErrorMessage("Run cancelled by user.");
      } else {
        setErrorMessage(
          err.message || "Failed to connect to the swarm backend."
        );
      }
      setIsRunning(false);
      setIsComplete(false);
    }
  }, [question, isRunning]);

  const handleContinue = useCallback(() => {}, []);

  useEffect(() => {
    if (synthComplete) {
      const panel = document.querySelector(".final-answer-panel");
      if (panel) {
        setTimeout(() => {
          panel.scrollIntoView({ behavior: "smooth", block: "center" });
        }, 100);
      }
    }
  }, [synthComplete]);

  useEffect(() => {
    if (trustScore !== null) {
      const panel = document.querySelector(".evidence-panel");
      if (panel) {
        setTimeout(() => {
          panel.scrollIntoView({ behavior: "smooth", block: "start" });
        }, 200);
      }
    }
  }, [trustScore]);


  return (
    <>
      <style>{`
        @import url("https://fonts.googleapis.com/css2?family=Space+Mono:wght@400;700&display=swap");

        * {
          box-sizing: border-box;
          margin: 0;
          padding: 0;
        }

        body {
          background: #05050d;
          color: #ccc;
          min-height: 100vh;
          font-family: "Space Mono", monospace;
        }

        @keyframes pulse-ring {
          0% { transform: scale(1); opacity: 0.8; }
          100% { transform: scale(1.5); opacity: 0; }
        }

        @keyframes dot-flow {
          0%, 100% { opacity: 0.2; transform: scale(0.8); }
          50% { opacity: 1; transform: scale(1.2); }
        }

        @keyframes fade-up {
          from { opacity: 0; transform: translateY(12px); }
          to { opacity: 1; transform: translateY(0); }
        }

        @keyframes blink {
          0%, 100% { opacity: 1; }
          50% { opacity: 0; }
        }

        textarea:focus { outline: none; }
        textarea::placeholder { color: #333; }

        @media print {
          body * { visibility: hidden; }
          #printable-research-doc, #printable-research-doc * { visibility: visible; }
          #printable-research-doc { position: absolute; inset: 0; background: white; color: black; padding: 24px; }
          .no-print { display: none !important; }
          a[href]::after { content: " (" attr(href) ")"; font-size: 11px; color: #555; }
          .finding { break-inside: avoid; page-break-inside: avoid; }
          img { max-width: 100%; height: auto; page-break-inside: avoid; }
        }
      `}</style>

      <div
        style={{
          minHeight: "100vh",
          background: "radial-gradient(ellipse at 20% 20%, #0a0a1f 0%, #05050d 60%)",
          padding: "40px 24px 80px",
          maxWidth: 920,
          margin: "0 auto",
        }}
      >
        {/* Header */}
        <div style={{ marginBottom: 48 }}>
          <div
            style={{
              fontFamily: "'Space Mono', monospace",
              fontSize: 10,
              color: "#333",
              letterSpacing: "0.2em",
              marginBottom: 12,
            }}
          >
            VERIFIABLE RESEARCH PIPELINE · AGENT SWARMS · THEME 05
          </div>
          <h1
            style={{
              fontFamily: "'Space Mono', monospace",
              fontSize: 28,
              fontWeight: 700,
              color: "#eee",
              lineHeight: 1.2,
              marginBottom: 8,
            }}
          >
            Research<span style={{ color: "#00d4ff" }}>Swarm</span>
          </h1>
          <p
            style={{
              fontFamily: "'Space Mono', monospace",
              fontSize: 11,
              color: "#444",
              lineHeight: 1.6,
            }}
          >
            6-angle brainstorm · Web search · Verification · Synthesis
          </p>
        </div>

        {/* Input */}
        <div
          style={{
            background: "#0a0a15",
            border: "1px solid #1e1e30",
            borderRadius: 12,
            padding: 20,
            marginBottom: 40,
          }}
        >
          {/* Example query chips */}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16 }}>
            {[
              "Compare the latest LLM architectures",
              "Analyze RAG impact on hallucination rates",
              "Summarize recent agent orchestration papers",
            ].map((q) => (
              <button
                key={q}
                onClick={() => setQuestion(q)}
                style={{
                  background: "#0a0a15",
                  border: "1px solid #1e1e30",
                  borderRadius: 6,
                  padding: "6px 12px",
                  fontFamily: "'Space Mono', monospace",
                  fontSize: 9,
                  color: "#555",
                  cursor: "pointer",
                  transition: "all 0.2s",
                  letterSpacing: "0.04em",
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.borderColor = "#00d4ff";
                  e.currentTarget.style.color = "#00d4ff";
                  e.currentTarget.style.background = "#00d4ff11";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.borderColor = "#1e1e30";
                  e.currentTarget.style.color = "#555";
                  e.currentTarget.style.background = "#0a0a15";
                }}
              >
                {q}
              </button>
            ))}
          </div>

                        <textarea
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="Ask a research question..."
                rows={3}
                aria-label="Research question input"
            style={{
              width: "100%",
              background: "transparent",
              border: "none",
              fontFamily: "'Space Mono', monospace",
              fontSize: 13,
              color: "#ccc",
              resize: "none",
              lineHeight: 1.7,
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && e.metaKey) handleRun();
            }}
          />

                        <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginTop: 12,
                }}
              >
                <span
                  style={{
                    fontFamily: "'Space Mono', monospace",
                    fontSize: 9,
                    color: "#555",
                    letterSpacing: "0.04em",
                  }}
                >
                  Ask one research question for best results.
                </span>
                <div style={{ display: "flex", gap: 8 }}>
                  {isRunning && (
                    <button
                      onClick={() => {
                        if (abortRef.current) {
                          abortRef.current.abort();
                        }
                        setIsRunning(false);
                        setIsComplete(false);
                        setErrorMessage("Run cancelled by user.");
                      }}
                      style={{
                        background: "#1a0d12",
                        color: "#ff6b8b",
                        border: "1px solid #5c1f2f",
                        borderRadius: 8,
                        padding: "10px 20px",
                        fontFamily: "'Space Mono', monospace",
                        fontSize: 11,
                        fontWeight: 700,
                        letterSpacing: "0.08em",
                        cursor: "pointer",
                        transition: "all 0.2s",
                      }}
                    >
                      CANCEL RUN
                    </button>
                  )}
                  <button
                    onClick={handleRun}
                    disabled={isRunning || !question.trim()}
                    style={{
                      background: isRunning ? "#111" : "#00d4ff",
                      color: isRunning ? "#444" : "#000",
                      border: "none",
                      borderRadius: 8,
                      padding: "10px 24px",
                      fontFamily: "'Space Mono', monospace",
                      fontSize: 11,
                      fontWeight: 700,
                      letterSpacing: "0.08em",
                      cursor: isRunning ? "not-allowed" : "pointer",
                      transition: "all 0.2s",
                    }}
                  >
                    {isRunning ? "RUNNING..." : "LAUNCH SWARM ⬡"}
                  </button>
                </div>
              </div>
        </div>

        {/* Live DAG - always visible */}
        {/* Live DAG */}
        <AgentDAGView events={events} />

        {/* Research Angles panel */}
        {brainstormAngles.length > 0 && (
          <div
            style={{
              marginTop: 24,
              background: "#0d0d18",
              border: "1px solid #1e1e30",
              borderRadius: 12,
              padding: "16px 20px",
              animation: "fade-up 0.4s ease",
            }}
          >
            <div
              style={{
                fontFamily: "'Space Mono', monospace",
                fontSize: 11,
                color: "#00d4ff",
                letterSpacing: "0.1em",
                marginBottom: 12,
              }}
            >
              RESEARCH ANGLES ({brainstormAngles.length})
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              {brainstormAngles.map((angle, i) => (
                <div
                  key={i}
                  style={{
                    background: "#0a0a15",
                    border: "1px solid #1e1e30",
                    borderRadius: 6,
                    padding: "6px 12px",
                    fontFamily: "'Space Mono', monospace",
                    fontSize: 9,
                    color: angle.type === "counter" ? "#ff6b35" : "#00d4ff",
                    cursor: "pointer",
                    transition: "all 0.2s",
                    letterSpacing: "0.04em",
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = "#00d4ff11";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = "#0a0a15";
                  }}
                  onClick={() => {
                    setQuestion((q) => `${q} ${angle.query}`.trim());
                  }}
                >
                  [{angle.type}] {angle.query}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Thinking block (collapsible) */}
        {thinkingText && (
          <div
            style={{
              marginTop: 24,
              background: "#0d0d18",
              border: "1px solid #1e1e30",
              borderRadius: 12,
              padding: "16px 20px",
              animation: "fade-up 0.4s ease",
            }}
          >
            <div
              style={{
                fontFamily: "'Space Mono', monospace",
                fontSize: 11,
                color: "#00d4ff",
                letterSpacing: "0.1em",
                marginBottom: 12,
                cursor: "pointer",
              }}
              onClick={() => setReasoningCollapsed((c) => !c)}
            >
              PLANNER REASONING {reasoningCollapsed ? "▶" : "▼"}
            </div>
            {!reasoningCollapsed && (
              <div
                style={{
                  fontFamily: "'Space Mono', monospace",
                  fontSize: 10,
                  color: "#888",
                  lineHeight: 1.7,
                  whiteSpace: "pre-wrap",
                  maxHeight: 200,
                  overflow: "auto",
                }}
              >
                {thinkingText}
              </div>
            )}
          </div>
        )}

        {/* Synthesized report (streaming) */}
        {synthesisText && (
          <div
            style={{
              marginTop: 24,
              background: "#0d0d18",
              border: "1px solid #a855f744",
              borderRadius: 12,
              padding: "20px 24px",
              animation: "fade-up 0.5s ease",
            }}
          >
            <div
              style={{
                fontFamily: "'Space Mono', monospace",
                fontSize: 11,
                color: "#a855f7",
                letterSpacing: "0.1em",
                marginBottom: 16,
              }}
            >
              FINAL ANSWER
            </div>
            <div
              style={{
                fontFamily: "Georgia, serif",
                fontSize: 14,
                color: "#ccc",
                lineHeight: 1.8,
                whiteSpace: "pre-wrap",
              }}
            >
              {synthesisText}
            </div>
          </div>
        )}



        {errorMessage && (
          <div
            style={{
              marginTop: 24,
              background: "#1a0d12",
              border: "1px solid #5c1f2f",
              borderRadius: 12,
              padding: "16px 18px",
            }}
          >
            <div
              style={{
                fontFamily: "'Space Mono', monospace",
                fontSize: 11,
                color: "#ff6b8b",
                letterSpacing: "0.1em",
                marginBottom: 8,
              }}
            >
              RUN ERROR
            </div>
            <div
              style={{
                fontFamily: "'Space Mono', monospace",
                fontSize: 11,
                color: "#d2a8b3",
                lineHeight: 1.7,
                whiteSpace: "pre-wrap",
              }}
            >
              {errorMessage}
            </div>
          </div>
        )}

        {!errorMessage && isComplete && events.length > 0 && (
          <div
            style={{
              marginTop: 24,
              fontFamily: "'Space Mono', monospace",
              fontSize: 10,
              color: "#3b8",
              letterSpacing: "0.08em",
            }}
          >
            RUN COMPLETE
          </div>
        )}

        {/* Findings */}
        <FindingsPanel events={events} />

        {/* Trust Meter - shows when trust score arrives */}
        {trustScore !== null && (
          <div
            style={{
              marginTop: 24,
              background: "#0d0d18",
              border: "1px solid #1e1e30",
              borderRadius: 12,
              padding: "20px 24px",
              fontFamily: "'Space Mono', monospace",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: 12,
              }}
            >
              <span
                style={{
                  fontWeight: 700,
                  color: "#00d4ff",
                  fontSize: 12,
                  letterSpacing: "0.04em",
                }}
              >
                TRUST METER
              </span>
              <span
                style={{
                  fontSize: 14,
                  fontWeight: 700,
                  color:
                    trustScore >= 70
                      ? "#10b981"
                      : trustScore >= 40
                        ? "#f59e0b"
                        : "#ef4444",
                }}
              >
                {trustScore}/100
              </span>
            </div>

            <div
              style={{
                width: "100%",
                height: 8,
                background: "#1a1a2e",
                borderRadius: 4,
                overflow: "hidden",
                marginBottom: 12,
              }}
            >
              <div
                style={{
                  height: "100%",
                  width: trustScore + "%",
                  background:
                    trustScore >= 70
                      ? "linear-gradient(90deg, #10b981, #34d399)"
                      : trustScore >= 40
                        ? "linear-gradient(90deg, #f59e0b, #fbbf24)"
                        : "linear-gradient(90deg, #ef4444, #f87171)",
                  borderRadius: 4,
                  transition: "width 0.8s ease",
                }}
              />
            </div>

            <div
              style={{
                display: "flex",
                gap: 16,
                fontSize: 10,
                color: "#888",
                flexWrap: "wrap",
              }}
            >
              <span>Source diversity: {trustDiversity}%</span>
              <span>Domains: {trustDomains.length}</span>
              {echoChamber && (
                <span style={{ color: "#f59e0b" }}>
                  Echo chamber warning
                </span>
              )}
            </div>

            {echoChamber && (
              <div
                style={{
                  marginTop: 12,
                  padding: "10px 14px",
                  background: "#1a1208",
                  border: "1px solid #5c3f1f",
                  borderRadius: 8,
                  fontSize: 10,
                  color: "#d2a855",
                  lineHeight: 1.6,
                }}
              >
                Multiple researchers cited the same limited set of domains. Claims may reflect a single narrative rather than diverse sources.
              </div>
            )}
          </div>
        )}

        {/* Evidence & Sources panel */}
        {(sources.length > 0 || images.length > 0) && (
          <div
            style={{
              marginTop: 24,
              background: "#0d0d18",
              border: "1px solid #1e1e30",
              borderRadius: 12,
              padding: "20px 24px",
              fontFamily: "'Space Mono', monospace",
            }}
            className="evidence-panel"
          >
            <div
              style={{
                fontFamily: "'Space Mono', monospace",
                fontSize: 11,
                color: "#00d4ff",
                letterSpacing: "0.1em",
                marginBottom: 16,
              }}
            >
              EVIDENCE AND SOURCES
            </div>

            {/* Verification badges */}
            {verificationBadges.length > 0 && (
              <div style={{ marginBottom: 16 }}>
                <div
                  style={{
                    fontSize: 10,
                    color: "#555",
                    marginBottom: 8,
                    letterSpacing: "0.06em",
                  }}
                >
                  VERIFICATION BADGES ({verificationBadges.length})
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {verificationBadges.map((badge, i) => (
                    <div
                      key={i}
                      style={{
                        padding: "4px 8px",
                        borderRadius: 4,
                        fontSize: 9,
                        display: "inline-block",
                        ...(badge.status === "VERIFIED"
                          ? { background: "#10b98120", color: "#10b981" }
                          : badge.status === "PARTIAL"
                            ? { background: "#f59e0b20", color: "#f59e0b" }
                            : { background: "#ef444420", color: "#ef4444" }),
                      }}
                    >
                      {badge.status}: {badge.claim}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Source diversity meter */}
            {sourceDiversityScore !== null && (
              <div style={{ marginBottom: 16 }}>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: 6,
                  }}
                >
                  <span style={{ fontSize: 10, color: "#555", letterSpacing: "0.06em" }}>
                    SOURCE DIVERSITY
                  </span>
                  <span
                    style={{
                      fontSize: 10,
                      fontWeight: 700,
                      color:
                        sourceDiversityScore >= 70
                          ? "#10b981"
                          : sourceDiversityScore >= 40
                            ? "#f59e0b"
                            : "#ef4444",
                    }}
                  >
                    {sourceDiversityScore}%
                  </span>
                </div>
                <div
                  style={{
                    width: "100%",
                    height: 6,
                    background: "#1a1a2e",
                    borderRadius: 3,
                    overflow: "hidden",
                  }}
                >
                  <div
                    style={{
                      height: "100%",
                      width: sourceDiversityScore + "%",
                      background:
                        sourceDiversityScore >= 70
                          ? "linear-gradient(90deg, #10b981, #34d399)"
                          : sourceDiversityScore >= 40
                            ? "linear-gradient(90deg, #f59e0b, #fbbf24)"
                            : "linear-gradient(90deg, #ef4444, #f87171)",
                      borderRadius: 3,
                      transition: "width 0.8s ease",
                    }}
                  />
                </div>
                {echoChamber && (
                  <div
                    style={{
                      marginTop: 8,
                      padding: "8px 12px",
                      background: "#1a1208",
                      border: "1px solid #5c3f1f",
                      borderRadius: 6,
                      fontSize: 9,
                      color: "#d2a855",
                      lineHeight: 1.6,
                    }}
                  >
                    ⚠️ LOW DIVERSITY / ECHO CHAMBER — domains repeat across sources
                  </div>
                )}
              </div>
            )}

            {sources.length > 0 && (
              <div style={{ marginBottom: 20 }}>
                <div
                  style={{
                    fontSize: 10,
                    color: "#555",
                    marginBottom: 8,
                    letterSpacing: "0.06em",
                  }}
                >
                  SOURCES ({sources.length})
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {sources.map((src, i) => (
                    <a
                      key={i}
                      href={src.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 10,
                        padding: "8px 12px",
                        background: "#0a0a15",
                        border: "1px solid #1e1e30",
                        borderRadius: 6,
                        textDecoration: "none",
                        color: "#ccc",
                        fontSize: 10,
                        transition: "all 0.2s",
                      }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.borderColor = "#00d4ff";
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.borderColor = "#1e1e30";
                      }}
                    >
                      <img
                        src={"https://www.google.com/s2/favicons?domain=" + src.domain + "&sz=16"}
                        alt=""
                        width={16}
                        height={16}
                        style={{ borderRadius: 2, flexShrink: 0 }}
                        loading="lazy"
                      />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div
                          style={{
                            fontSize: 10,
                            color: "#00d4ff",
                            whiteSpace: "nowrap",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                          }}
                        >
                          {src.title}
                        </div>
                        <div
                          style={{
                            fontSize: 8,
                            color: "#555",
                            whiteSpace: "nowrap",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                          }}
                        >
                          {src.domain}
                        </div>
                      </div>
                    </a>
                  ))}
                </div>
              </div>
            )}

            {images.length > 0 && (
              <div>
                <div
                  style={{
                    fontSize: 10,
                    color: "#555",
                    marginBottom: 8,
                    letterSpacing: "0.06em",
                  }}
                >
                  IMAGES ({images.length})
                </div>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fill, minmax(140px, 1fr))",
                    gap: 10,
                  }}
                >
                  {images.map((img, i) => (
                    <div
                      key={i}
                      style={{
                        background: "#0a0a15",
                        border: "1px solid #1e1e30",
                        borderRadius: 8,
                        overflow: "hidden",
                      }}
                    >
                      <img
                        src={img.url}
                        alt={img.description || "Research image"}
                        style={{
                          width: "100%",
                          height: 100,
                          objectFit: "cover",
                          display: "block",
                        }}
                        loading="lazy"
                        onError={(e) => {
                          e.target.style.display = "none";
                        }}
                      />
                      {img.description && (
                        <div
                          style={{
                            padding: "6px 8px",
                            fontSize: 8,
                            color: "#888",
                            lineHeight: 1.4,
                          }}
                        >
                          {img.description.slice(0, 80)}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Verification badges note in synthesis */}
        {synthesisText && (
          <div
            style={{
              marginTop: 12,
              fontFamily: "'Space Mono', monospace",
              fontSize: 9,
              color: "#555",
              textAlign: "center",
              lineHeight: 1.6,
            }}
          >
            Verification badges: ✅ VERIFIED · ⚠️ PARTIAL · ❌ UNVERIFIED
          </div>
        )}

        {/* Export Toolbar */}
        {isComplete && researchDocument && (
          <div
            style={{
              marginTop: 24,
              background: "#0d0d18",
              border: "1px solid #1e1e30",
              borderRadius: 12,
              padding: "16px 20px",
              fontFamily: "'Space Mono', monospace",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 12,
                marginBottom: 12,
              }}
            >
              <span
                style={{
                  fontSize: 11,
                  color: "#00d4ff",
                  letterSpacing: "0.1em",
                  fontWeight: 700,
                }}
              >
                EXPORT RESEARCH REPORT
              </span>
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <select
                  value={exportFormat}
                  onChange={(e) => setExportFormat(e.target.value)}
                  style={{
                    background: "#0a0a15",
                    color: "#ccc",
                    border: "1px solid #1e1e30",
                    borderRadius: 6,
                    padding: "8px 12px",
                    fontFamily: "'Space Mono', monospace",
                    fontSize: 10,
                    cursor: "pointer",
                  }}
                >
                  <option value="md">Markdown (.md)</option>
                  <option value="txt">Plain Text (.txt)</option>
                  <option value="json">JSON (.json)</option>
                  <option value="xml">XML (.xml)</option>
                  <option value="html">HTML (.html)</option>
                  <option value="csv">CSV (.csv)</option>
                </select>
                <button
                  onClick={async () => {
                    const { downloadDocument } = await import("./src/lib/exporters.js");
                    downloadDocument(researchDocument, exportFormat);
                  }}
                  style={{
                    background: "#00d4ff",
                    color: "#000",
                    border: "none",
                    borderRadius: 6,
                    padding: "8px 16px",
                    fontFamily: "'Space Mono', monospace",
                    fontSize: 10,
                    fontWeight: 700,
                    cursor: "pointer",
                    letterSpacing: "0.06em",
                  }}
                >
                  DOWNLOAD
                </button>
                <button
                  onClick={() => {
                    const el = document.getElementById("printable-research-doc");
                    if (el) {
                      el.style.display = "block";
                      window.print();
                      setTimeout(() => (el.style.display = "none"), 500);
                    }
                  }}
                  style={{
                    background: "#a855f7",
                    color: "#fff",
                    border: "none",
                    borderRadius: 6,
                    padding: "8px 16px",
                    fontFamily: "'Space Mono', monospace",
                    fontSize: 10,
                    fontWeight: 700,
                    cursor: "pointer",
                    letterSpacing: "0.06em",
                  }}
                >
                  PRINT / PDF
                </button>
              </div>
            </div>

            {/* Tab selector */}
            <div style={{ display: "flex", gap: 4, marginBottom: 12 }}>
              {[
                { id: "trace", label: "TRACE" },
                { id: "reasoning", label: "REASONING" },
                { id: "sources", label: "SOURCES & IMAGES" },
                { id: "document", label: "DOCUMENT PREVIEW" },
              ].map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  style={{
                    background: activeTab === tab.id ? "#00d4ff22" : "transparent",
                    color: activeTab === tab.id ? "#00d4ff" : "#555",
                    border: activeTab === tab.id ? "1px solid #00d4ff44" : "1px solid #1e1e30",
                    borderRadius: 6,
                    padding: "6px 12px",
                    fontFamily: "'Space Mono', monospace",
                    fontSize: 9,
                    fontWeight: 700,
                    cursor: "pointer",
                    letterSpacing: "0.06em",
                  }}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Document Preview (hidden until printed) */}
            <div
              id="printable-research-doc"
              style={{
                display: activeTab === "document" ? "block" : "none",
                background: "#fff",
                color: "#000",
                padding: 24,
                borderRadius: 8,
                fontFamily: "Georgia, serif",
                fontSize: 13,
                lineHeight: 1.7,
              }}
            >
              <h1 style={{ fontFamily: "'Space Mono', monospace", fontSize: 20, color: "#000", borderBottom: "2px solid #00d4ff", paddingBottom: 8 }}>
                Research Report
              </h1>
              <div style={{ fontSize: 11, color: "#555", marginBottom: 20, fontFamily: "'Space Mono', monospace" }}>
                <strong>Question:</strong> {researchDocument.question}<br />
                <strong>Generated:</strong> {researchDocument.generatedAt}<br />
                <strong>Model:</strong> {researchDocument.model}<br />
                <strong>Source Diversity Score:</strong> {researchDocument.metrics.sourceDiversityScore}/100<br />
                <strong>Total Latency:</strong> {researchDocument.metrics.totalLatencyMs}ms | <strong>Total Tokens:</strong> {researchDocument.metrics.totalTokens}
              </div>

              {researchDocument.summary && (
                <>
                  <h2 style={{ fontFamily: "'Space Mono', monospace", fontSize: 14, color: "#000", marginTop: 16, borderBottom: "1px solid #ccc", paddingBottom: 4 }}>Executive Summary</h2>
                  <p style={{ whiteSpace: "pre-wrap" }}>{researchDocument.summary}</p>
                </>
              )}

              {researchDocument.findings && researchDocument.findings.length > 0 && (
                <>
                  <h2 style={{ fontFamily: "'Space Mono', monospace", fontSize: 14, color: "#000", marginTop: 16, borderBottom: "1px solid #ccc", paddingBottom: 4 }}>Key Findings</h2>
                  {researchDocument.findings.map((f, i) => (
                    <div key={i} style={{ marginBottom: 16, padding: "12px 16px", background: "#f8f9fa", borderRadius: 6, borderLeft: "3px solid #00d4ff" }}>
                      <h3 style={{ fontFamily: "'Space Mono', monospace", fontSize: 12, color: "#000", marginBottom: 6 }}>
                        {f.heading} {f.verification === "VERIFIED" ? "✅" : f.verification === "PARTIAL" ? "⚠️" : "❌"} {f.verification}
                      </h3>
                      <p style={{ whiteSpace: "pre-wrap", fontSize: 12 }}>{f.body}</p>
                      {f.sourceUrls && f.sourceUrls.length > 0 && (
                        <div style={{ fontSize: 10, color: "#555", marginTop: 6 }}>
                          <strong>Sources:</strong> {f.sourceUrls.map((u, j) => (
                            <span key={j}>
                              <a href={u} target="_blank" rel="noopener noreferrer" style={{ color: "#00d4ff" }}>{u}</a>{j < f.sourceUrls.length - 1 ? ", " : ""}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </>
              )}

              {researchDocument.images && researchDocument.images.length > 0 && (
                <>
                  <h2 style={{ fontFamily: "'Space Mono', monospace", fontSize: 14, color: "#000", marginTop: 16, borderBottom: "1px solid #ccc", paddingBottom: 4 }}>Factual Images</h2>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", gap: 12, marginBottom: 16 }}>
                    {researchDocument.images.map((img, i) => (
                      <div key={i} style={{ background: "#f8f9fa", borderRadius: 6, overflow: "hidden" }}>
                        <img src={img.url} alt={img.alt} style={{ width: "100%", height: 150, objectFit: "cover" }} loading="lazy" />
                        <div style={{ padding: "6px 8px", fontSize: 9, color: "#555" }}>
                          {img.caption} — <a href={img.sourceUrl} target="_blank" rel="noopener noreferrer" style={{ color: "#00d4ff" }}>{img.domain}</a>
                          {img.license && ` — ${img.license}`}
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {researchDocument.sources && researchDocument.sources.length > 0 && (
                <>
                  <h2 style={{ fontFamily: "'Space Mono', monospace", fontSize: 14, color: "#000", marginTop: 16, borderBottom: "1px solid #ccc", paddingBottom: 4 }}>Sources</h2>
                  {researchDocument.sources.map((s, i) => (
                    <div key={i} style={{ marginBottom: 8, padding: "8px 12px", background: "#f8f9fa", borderRadius: 4, fontSize: 11 }}>
                      <a href={s.url} target="_blank" rel="noopener noreferrer" style={{ color: "#00d4ff", fontWeight: 700 }}>{s.title}</a>
                      <span style={{ color: "#555", marginLeft: 8, fontSize: 9 }}>{s.domain} — {s.verification === "VERIFIED" ? "✅ VERIFIED" : s.verification === "PARTIAL" ? "⚠️ PARTIAL" : "❌ UNVERIFIED"}</span>
                      <p style={{ fontSize: 10, color: "#666", marginTop: 4, whiteSpace: "pre-wrap" }}>{s.snippet.slice(0, 200)}</p>
                    </div>
                  ))}
                </>
              )}

              {researchDocument.recommendations && researchDocument.recommendations.length > 0 && (
                <>
                  <h2 style={{ fontFamily: "'Space Mono', monospace", fontSize: 14, color: "#000", marginTop: 16, borderBottom: "1px solid #ccc", paddingBottom: 4 }}>Recommendations</h2>
                  {researchDocument.recommendations.map((r, i) => (
                    <div key={i} style={{ marginBottom: 12, padding: "12px 16px", background: "#f8f9fa", borderRadius: 6, borderLeft: "3px solid #a855f7" }}>
                      <h4 style={{ fontFamily: "'Space Mono', monospace", fontSize: 12, color: "#000", marginBottom: 4 }}>
                        {r.title} <span style={{ fontSize: 9, color: "#ff6b35" }}>[{r.priority}]</span>
                      </h4>
                      <p style={{ fontSize: 11, whiteSpace: "pre-wrap" }}>{r.rationale}</p>
                      {r.nextSteps && r.nextSteps.length > 0 && (
                        <ul style={{ fontSize: 10, marginTop: 6, paddingLeft: 16 }}>
                          {r.nextSteps.map((ns, j) => (
                            <li key={j} style={{ marginBottom: 2 }}>{ns}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                </>
              )}
            </div>
          </div>
        )}

                {/* Trace panel */}
        <TracePanel
          events={events}
          isOpen={!!events.length}
        />

        {/* Metrics panel - only show when metrics have data */}
        {metrics && (
          <div
            style={{
              position: 'fixed',
              bottom: 24,
              right: 24,
              background: '#0a0a15',
              border: '1px solid #1e1e30',
              borderRadius: 12,
              padding: '20px',
              fontFamily: "'Space Mono', monospace",
              zIndex: 999,
              minWidth: 300,
            }}
          >
            <MetricsPanel metrics={metrics} />
          </div>
        )}

      </div>
    </>
  );
}