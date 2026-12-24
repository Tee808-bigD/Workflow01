import React from "react";
import AgentDAGView from "./AgentDAGView.jsx";
import TracePanel from "./TracePanel.jsx";

const MONO = "'Space Mono', monospace";

const TABS = [
  { id: "dag", label: "AGENT DAG" },
  { id: "trace", label: "AGENT TRACE" },
  { id: "reasoning", label: "PLANNER REASONING" },
];

export default function ProcessPanel({
  events,
  open,
  onToggle,
  tab,
  onTabChange,
  isRunning,
  thinkingText,
  reasoningCollapsed,
  onToggleReasoning,
  brainstormAngles,
  onAddAngle,
}) {
  return (
    <section
      id="inspect-process"
      className="panel process-card"
      aria-label="Inspect process"
      style={{
        marginTop: 16,
        background: "#0d0d18",
        border: "1px solid #1e1e30",
        borderRadius: 12,
        padding: open ? "18px 20px" : "14px 20px",
        fontFamily: MONO,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          flexWrap: "wrap",
        }}
      >
        <div>
          <div
            style={{
              fontSize: 9,
              color: "#64748b",
              letterSpacing: "0.14em",
              marginBottom: 4,
            }}
          >
            SECONDARY
          </div>
          <div
            style={{
              fontSize: 13,
              fontWeight: 700,
              color: "#cbd5e1",
              letterSpacing: "0.06em",
            }}
          >
            INSPECT PROCESS
          </div>
        </div>
        <button
          onClick={onToggle}
          aria-expanded={open}
          aria-controls="inspect-process-body"
          style={{
            fontFamily: MONO,
            fontSize: 9,
            fontWeight: 700,
            letterSpacing: "0.06em",
            color: open ? "#94a3b8" : "#00d4ff",
            background: open ? "transparent" : "rgba(0,212,255,0.1)",
            border: open
              ? "1px solid rgba(148,163,184,0.3)"
              : "1px solid rgba(0,212,255,0.4)",
            borderRadius: 6,
            padding: "6px 12px",
            cursor: "pointer",
          }}
        >
          {open
            ? "Hide process"
            : isRunning
              ? "Inspect live process"
              : "Inspect process"}
        </button>
      </div>

      {open && (
        <div id="inspect-process-body" style={{ marginTop: 14 }}>
          {/* Tab bar */}
          <div
            role="tablist"
            aria-label="Process views"
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 4,
              marginBottom: 12,
            }}
          >
            {TABS.map((t) => {
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  role="tab"
                  aria-selected={active}
                  onClick={() => onTabChange(t.id)}
                  style={{
                    background: active ? "rgba(0,212,255,0.13)" : "transparent",
                    color: active ? "#00d4ff" : "#64748b",
                    border: active
                      ? "1px solid rgba(0,212,255,0.45)"
                      : "1px solid rgba(56,189,248,0.14)",
                    borderRadius: 6,
                    padding: "6px 12px",
                    fontFamily: MONO,
                    fontSize: 9,
                    fontWeight: 700,
                    cursor: "pointer",
                    letterSpacing: "0.06em",
                  }}
                >
                  {t.label}
                </button>
              );
            })}
          </div>

          {tab === "dag" && (
            <div role="tabpanel" aria-label="Agent DAG">
              <AgentDAGView events={events} />
            </div>
          )}

          {tab === "trace" && (
            <div role="tabpanel" aria-label="Agent trace">
              <TracePanel events={events} fullWidth />
            </div>
          )}

          {tab === "reasoning" && (
            <div role="tabpanel" aria-label="Planner reasoning">
              {brainstormAngles?.length > 0 && (
                <div style={{ marginBottom: 14 }}>
                  <div
                    style={{
                      fontSize: 9,
                      color: "#64748b",
                      letterSpacing: "0.08em",
                      marginBottom: 8,
                    }}
                  >
                    RESEARCH ANGLES ({brainstormAngles.length}) — click to add to your question
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                    {brainstormAngles.map((angle, i) => (
                      <button
                        key={i}
                        onClick={() => onAddAngle(angle)}
                        style={{
                          background: "rgba(10,16,28,0.7)",
                          border: "1px solid rgba(56,189,248,0.18)",
                          borderRadius: 6,
                          padding: "6px 10px",
                          fontFamily: MONO,
                          fontSize: 9,
                          color: angle.type === "counter" ? "#ff6b35" : "#00d4ff",
                          cursor: "pointer",
                          letterSpacing: "0.04em",
                          textAlign: "left",
                          maxWidth: "100%",
                          wordBreak: "break-word",
                        }}
                      >
                        [{angle.type}] {angle.query}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <button
                onClick={onToggleReasoning}
                aria-expanded={!reasoningCollapsed}
                style={{
                  background: "transparent",
                  border: "none",
                  padding: 0,
                  fontFamily: MONO,
                  fontSize: 10,
                  letterSpacing: "0.1em",
                  color: "#00d4ff",
                  cursor: "pointer",
                }}
              >
                PLANNER REASONING {reasoningCollapsed ? "▶" : "▼"}
              </button>

              {!reasoningCollapsed && (
                <div
                  style={{
                    marginTop: 10,
                    padding: "10px 12px",
                    borderRadius: 8,
                    border: "1px solid rgba(56,189,248,0.14)",
                    background: "rgba(6,11,22,0.55)",
                    fontFamily: MONO,
                    fontSize: 10,
                    color: "#94a3b8",
                    lineHeight: 1.7,
                    whiteSpace: "pre-wrap",
                    maxHeight: 220,
                    overflow: "auto",
                  }}
                >
                  {thinkingText || "No planner reasoning captured for this run."}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
