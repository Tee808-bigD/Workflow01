import { useState, useRef, useCallback, useEffect } from "react";
import AgentDAGView from "./src/components/AgentDAGView.jsx";
import TracePanel from "./src/components/TracePanel.jsx";
import MetricsPanel from "./src/components/MetricsPanel.jsx";

const WS_URL = import.meta.env.VITE_WS_URL || "ws://localhost:8000/ws/research";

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
            PLAN — 3 SUB-TASKS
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
  const wsRef = useRef(null);

  useEffect(() => {
    return () => {
      if (wsRef.current && wsRef.current.readyState <= WebSocket.OPEN) {
        wsRef.current.close();
      }
    };
  }, []);

  const handleRun = useCallback(() => {
    if (!question.trim() || isRunning) return;

    setEvents([]);
    setAgentStates({});
    setIsComplete(false);
    setIsRunning(true);
    setErrorMessage("");
    setMetrics(null);
    setIsPaused(false);
    setEditedSubtasks([]);

    const ws = new WebSocket(WS_URL);
    wsRef.current = ws;

    ws.onopen = () => {
      ws.send(JSON.stringify({ question: question.trim() }));
    };

        ws.onmessage = (msg) => {
      const event = JSON.parse(msg.data);
      setEvents((prev) => [...prev, event]);

      if (event.agent !== "system") {
        setAgentStates((prev) => ({
          ...prev,
          [event.agent]: {
            status: event.status,
            message: event.message,
            subtaskId: event.subtask_id,
          },
        }));
      }

      if (event.agent === "system" && event.status === "metrics") {
        setMetrics(event.data || null);
      }

      if (event.agent === "system" && event.status === "pause") {
        setIsPaused(true);
        setEditedSubtasks(event.data?.subtasks || []);
        setIsRunning(false);
      }

      if (event.agent === "system" && event.status === "error") {
        setErrorMessage(event.message || "The backend reported an error.");
        setIsRunning(false);
        setIsComplete(false);
        return;
      }

      if (event.status === "complete") {
        setIsRunning(false);
        setIsComplete(true);
      }
    };

    ws.onerror = () => {
      setErrorMessage(
        "Could not connect to the backend WebSocket. Make sure the FastAPI server is running on ws://localhost:8000/ws/research."
      );
      setIsRunning(false);
      setIsComplete(false);
    };

    ws.onclose = (event) => {
      if (!isComplete && !errorMessage && event.code !== 1000) {
        setErrorMessage("The connection closed before the research run finished.");
      }
      setIsRunning(false);
    };
  }, [question, isRunning, isComplete, errorMessage]);

  const handleContinue = useCallback(() => {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    setIsPaused(false);
    setIsRunning(true);
    wsRef.current.send(
      JSON.stringify({ action: "continue", subtasks: editedSubtasks })
    );
  }, [editedSubtasks]);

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
            MICROSOFT BUILD AI · AGENT SWARMS · THEME 05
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
            3-agent orchestration · Planner → Researcher × 3 → Synthesizer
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
              justifyContent: "flex-end",
              marginTop: 12,
            }}
          >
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

        {/* Live DAG - always visible */}

        {/* HITL Panel - Edit Sub-tasks */}
        {isPaused && (
          <div
            style={{
              marginTop: 24,
              background: "#0a0a15",
              border: "1px solid #00d4ff44",
              borderRadius: 12,
              padding: "20px 24px",
              animation: "fade-up 0.4s ease",
            }}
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
              ✋ HUMAN-IN-THE-LOOP — REVIEW SUB-TASKS
            </div>
            <div
              style={{
                fontFamily: "'Space Mono', monospace",
                fontSize: 10,
                color: "#666",
                marginBottom: 16,
                lineHeight: 1.6,
              }}
            >
              Edit the sub-tasks before launching the Researchers. Click Continue when ready.
            </div>
            {editedSubtasks.map((subtask, i) => (
              <div
                key={subtask.id || i}
                style={{
                  display: "flex",
                  gap: 12,
                  marginBottom: 12,
                  alignItems: "flex-start",
                }}
              >
                <span
                  style={{
                    fontFamily: "'Space Mono', monospace",
                    fontSize: 10,
                    color: "#00d4ff",
                    minWidth: 20,
                    paddingTop: 10,
                  }}
                >
                  {subtask.id}.
                </span>
                <textarea
                  value={subtask.query}
                  onChange={(e) => {
                    const updated = [...editedSubtasks];
                    updated[i] = { ...updated[i], query: e.target.value };
                    setEditedSubtasks(updated);
                  }}
                  rows={2}
                  style={{
                    flex: 1,
                    background: "#05050d",
                    border: "1px solid #1e1e30",
                    borderRadius: 8,
                    padding: "8px 12px",
                    fontFamily: "'Space Mono', monospace",
                    fontSize: 11,
                    color: "#ccc",
                    resize: "vertical",
                    lineHeight: 1.6,
                  }}
                />
              </div>
            ))}
            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                marginTop: 16,
              }}
            >
              <button
                onClick={handleContinue}
                style={{
                  background: "#00d4ff",
                  color: "#000",
                  border: "none",
                  borderRadius: 8,
                  padding: "10px 24px",
                  fontFamily: "'Space Mono', monospace",
                  fontSize: 11,
                  fontWeight: 700,
                  letterSpacing: "0.08em",
                  cursor: "pointer",
                  transition: "all 0.2s",
                }}
              >
                CONTINUE →
              </button>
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

        {/* Live DAG in bottom area */}
        <AgentDAGView events={events} />
      </div>
    </>
  );
}