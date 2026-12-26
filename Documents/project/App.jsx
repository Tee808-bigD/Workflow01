import { useState } from "react";
import { useSwarmOrchestrator } from "./src/hooks/useSwarmOrchestrator";
import ProcessPanel from "./src/components/ProcessPanel.jsx";
import FindingsPanel from "./src/components/FindingsPanel.jsx";
import ClaimCheckPanel from "./src/components/ClaimCheckPanel.jsx";
import MetricsPanel from "./src/components/MetricsPanel.jsx";
import { SnowyMountainBackground, getSwarmMotion, setSwarmMotion } from "./src/components/SnowyMountainBackground.tsx";

export default function App() {
  const orch = useSwarmOrchestrator();
  const {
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
    groundedClaims,
    passages,
    sourceDiversityScore, setSourceDiversityScore,
    researchDocument, setResearchDocument,
    mode, setMode,
    deepThinking, setDeepThinking,
    claimResult, setClaimResult,
    officeDoc, setOfficeDoc,
    lineage,
    abortRef,
    handleRun,
    handleCancel,
  } = orch;

  const [processOpen, setProcessOpen] = useState(false);
  const [processTab, setProcessTab] = useState("dag");
  const [motionOn, setMotionOn] = useState(() => getSwarmMotion());

  const handleToggleMotion = () => {
    const next = !motionOn;
    setSwarmMotion(next);
    setMotionOn(next);
  };

  const scrollToProcess = () => {
    setTimeout(() => {
      const el = document.getElementById("inspect-process");
      if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 60);
  };

  const handleToggleProcess = () => {
    const next = !processOpen;
    setProcessOpen(next);
    if (next) scrollToProcess();
  };

  const handleViewProcess = (tab) => {
    if (tab) setProcessTab(tab);
    setProcessOpen(true);
    scrollToProcess();
  };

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
          background: #040810;
          color: #e2e8f0;
          min-height: 100vh;
          font-family: "Space Mono", monospace;
        }

        /* Dark translucent glass cards over the arctic background */
        .panel,
        .input-card,
        .dag-card,
        .trace-card,
        .evidence-panel,
        .evidence-card {
          background: rgba(8, 13, 23, 0.78) !important;
          backdrop-filter: blur(10px);
          -webkit-backdrop-filter: blur(10px);
          border: 1px solid rgba(56, 189, 248, 0.16) !important;
          box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
        }

        .evidence-source.is-highlighted {
          border-color: #00d4ff !important;
          background: rgba(0, 212, 255, 0.1) !important;
          box-shadow: 0 0 0 1px rgba(0, 212, 255, 0.35);
        }

        .passage-text {
          font-size: 9px;
          line-height: 1.6;
          color: #94a3b8;
          margin-top: 4px;
          padding: 6px 8px;
          background: rgba(5, 10, 20, 0.55);
          border: 1px solid rgba(56, 189, 248, 0.12);
          border-radius: 5px;
          word-break: break-word;
        }
        .passage-text.is-hit {
          border-color: rgba(0, 212, 255, 0.45);
          background: rgba(0, 212, 255, 0.06);
        }
        .passage-quote {
          background: rgba(250, 204, 21, 0.28);
          color: #fef08a;
          padding: 1px 2px;
          border-radius: 2px;
        }
        .grounded-claim {
          cursor: pointer;
          transition: border-color 0.2s, background 0.2s;
        }
        .grounded-claim:hover {
          border-color: rgba(0, 212, 255, 0.5) !important;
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
        textarea::placeholder { color: #475569; }

        @media (max-width: 640px) {
          .app-shell {
            padding: 22px 12px 96px !important;
          }
          .app-header {
            margin-bottom: 20px !important;
          }
          .app-header h1 {
            font-size: 24px !important;
          }
          .input-card {
            padding: 14px !important;
            margin-bottom: 16px !important;
          }
          .findings-card,
          .process-card {
            padding: 16px 14px !important;
          }
          .finding-card {
            padding: 12px !important;
          }
        }

        @media print {
          body * { visibility: hidden; }
          #printable-research-doc, #printable-research-doc *,
          #printable-claim-doc, #printable-claim-doc * { visibility: visible; }
          #printable-research-doc,
          #printable-claim-doc { position: absolute; inset: 0; background: white; color: black; padding: 24px; }
          #printable-claim-doc { display: block !important; }
          .no-print { display: none !important; }
          a[href]::after { content: " (" attr(href) ")"; font-size: 11px; color: #555; }
          .finding { break-inside: avoid; page-break-inside: avoid; }
          img { max-width: 100%; height: auto; page-break-inside: avoid; }
        }
      `}</style>

      <SnowyMountainBackground />
      <div
        className="app-shell"
        style={{
          position: "relative",
          zIndex: 1,
          minHeight: "100vh",
          padding: "28px 24px 100px",
          maxWidth: 920,
          margin: "0 auto",
        }}
      >
        {/* Header */}
        <div className="app-header" style={{ marginBottom: 24 }}>
          <div
            style={{
              fontFamily: "'Space Mono', monospace",
              fontSize: 10,
              color: "#64748b",
              letterSpacing: "0.2em",
              marginBottom: 8,
            }}
          >
            VERIFIABLE RESEARCH PIPELINE · AGENT SWARMS · THEME 05
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 6 }}>
            <img
              src="/icon-192.png"
              alt="ResearchSwarm app icon"
              width={44}
              height={44}
              style={{ display: "block", flexShrink: 0 }}
            />
            <h1
              style={{
                fontFamily: "'Space Mono', monospace",
                fontSize: 26,
                fontWeight: 700,
                color: "#f1f5f9",
                lineHeight: 1.2,
              }}
            >
              Research<span style={{ color: "#00d4ff" }}>Swarm</span>
            </h1>
            <button
              onClick={handleToggleMotion}
              title="Force the winter background animation even when reduced motion is on"
              aria-pressed={motionOn}
              className="no-print"
              style={{
                marginLeft: "auto",
                background: motionOn ? "rgba(0,212,255,0.14)" : "rgba(10,16,28,0.7)",
                color: motionOn ? "#00d4ff" : "#94a3b8",
                border: motionOn ? "1px solid rgba(0,212,255,0.45)" : "1px solid rgba(56,189,248,0.18)",
                borderRadius: 6,
                padding: "5px 10px",
                fontFamily: "'Space Mono', monospace",
                fontSize: 9,
                fontWeight: 700,
                letterSpacing: "0.06em",
                cursor: "pointer",
                transition: "all 0.2s",
                flexShrink: 0,
              }}
            >
              {motionOn ? "MOTION: ON" : "MOTION: AUTO"}
            </button>
          </div>
          <p
            style={{
              fontFamily: "'Space Mono', monospace",
              fontSize: 11,
              color: "#64748b",
              lineHeight: 1.6,
            }}
          >
            Answer first · Process on demand · Verified sources
          </p>
        </div>

        {/* Compact query input + suggestion chips */}
        <div
          className="input-card"
          style={{
            background: "#0a0a15",
            border: "1px solid #1e1e30",
            borderRadius: 12,
            padding: 16,
            marginBottom: 16,
          }}
        >
          {/* Mode toggle: Deep Research | Claim Check */}
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
          <div
            role="tablist"
            aria-label="Run mode"
            style={{
              display: "inline-flex",
              gap: 4,
              padding: 4,
              background: "rgba(10,16,28,0.7)",
              border: "1px solid rgba(56,189,248,0.18)",
              borderRadius: 8,
            }}
          >
            {[
              { value: "research", label: "Deep Research" },
              { value: "claim", label: "Claim Check" },
            ].map((m) => {
              const active = mode === m.value;
              return (
                <button
                  key={m.value}
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    if (isRunning) return;
                    setMode(m.value);
                    setErrorMessage("");
                  }}
                  disabled={isRunning && !active}
                  style={{
                    background: active ? "rgba(0,212,255,0.16)" : "transparent",
                    color: active ? "#00d4ff" : "#94a3b8",
                    border: active ? "1px solid rgba(0,212,255,0.45)" : "1px solid transparent",
                    borderRadius: 6,
                    padding: "5px 14px",
                    fontFamily: "'Space Mono', monospace",
                    fontSize: 10,
                    fontWeight: 700,
                    letterSpacing: "0.06em",
                    cursor: isRunning && !active ? "not-allowed" : "pointer",
                    transition: "all 0.2s",
                  }}
                >
                  {m.label}
                </button>
              );
            })}
          </div>
            <button
              onClick={() => {
                if (isRunning || mode === "claim") return;
                setDeepThinking((d) => !d);
              }}
              disabled={mode === "claim"}
              aria-pressed={deepThinking}
              title="High-quality doc mode: deeper thinking for all agents, more sources and evidence, and a fuller senior-level report and Office pack"
              style={{
                background: deepThinking ? "rgba(168,85,247,0.18)" : "rgba(10,16,28,0.7)",
                color: mode === "claim" ? "#475569" : deepThinking ? "#c084fc" : "#94a3b8",
                border: deepThinking ? "1px solid rgba(168,85,247,0.5)" : "1px solid rgba(56,189,248,0.18)",
                borderRadius: 8,
                padding: "7px 10px",
                fontFamily: "'Space Mono', monospace",
                fontSize: 9,
                fontWeight: 700,
                letterSpacing: "0.05em",
                cursor: mode === "claim" ? "not-allowed" : "pointer",
                transition: "all 0.2s",
              }}
            >
              {deepThinking ? "HIGH-QUALITY DOC: ON" : "HIGH-QUALITY DOC: OFF"}
            </button>
          </div>

          {/* Example query chips */}
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
            {(mode === "claim"
              ? [
                  "Drinking coffee reduces the risk of dementia",
                  "Mars has liquid water at its south pole",
                  "The new policy takes effect on January 1",
                ]
              : [
                  "Compare the latest LLM architectures",
                  "Analyze RAG impact on hallucination rates",
                  "Summarize recent agent orchestration papers",
                ]
            ).map((q) => (
              <button
                key={q}
                onClick={() => setQuestion(q)}
                style={{
                  background: "rgba(10,16,28,0.7)",
                  border: "1px solid rgba(56,189,248,0.18)",
                  borderRadius: 6,
                  padding: "5px 10px",
                  fontFamily: "'Space Mono', monospace",
                  fontSize: 9,
                  color: "#94a3b8",
                  cursor: "pointer",
                  transition: "all 0.2s",
                  letterSpacing: "0.04em",
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.borderColor = "#00d4ff";
                  e.currentTarget.style.color = "#00d4ff";
                  e.currentTarget.style.background = "rgba(0,212,255,0.08)";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.borderColor = "rgba(56,189,248,0.18)";
                  e.currentTarget.style.color = "#94a3b8";
                  e.currentTarget.style.background = "rgba(10,16,28,0.7)";
                }}
              >
                {q}
              </button>
            ))}
          </div>

          <textarea
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder={
              mode === "claim"
                ? "Paste a headline, a single claim, or a short paragraph..."
                : "Ask a research question..."
            }
            rows={2}
            aria-label="Research question input"
            style={{
              width: "100%",
              background: "transparent",
              border: "none",
              fontFamily: "'Space Mono', monospace",
              fontSize: 13,
              color: "#e2e8f0",
              resize: "none",
              lineHeight: 1.6,
              paddingTop: 6,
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
              flexWrap: "wrap",
              gap: 10,
              marginTop: 8,
            }}
          >
            <span
              style={{
                fontFamily: "'Space Mono', monospace",
                fontSize: 9,
                color: "#64748b",
                letterSpacing: "0.04em",
              }}
            >
              {mode === "claim"
                ? "Claim Check runs two quick search passes, one verifier call, and a domain diversity guard."
                : "Ask one research question for best results."}
            </span>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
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
                    padding: "9px 18px",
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
                  padding: "9px 22px",
                  fontFamily: "'Space Mono', monospace",
                  fontSize: 11,
                  fontWeight: 700,
                  letterSpacing: "0.08em",
                  cursor: isRunning ? "not-allowed" : "pointer",
                  transition: "all 0.2s",
                }}
              >
                {isRunning ? "RUNNING..." : mode === "claim" ? "CHECK CLAIM ⬡" : "LAUNCH SWARM ⬡"}
              </button>
            </div>
          </div>
        </div>

        {errorMessage && (
          <div
            style={{
              marginBottom: 16,
              background: "#1a0d12",
              border: "1px solid #5c1f2f",
              borderRadius: 12,
              padding: "14px 18px",
            }}
            role="alert"
          >
            <div
              style={{
                fontFamily: "'Space Mono', monospace",
                fontSize: 11,
                color: "#ff6b8b",
                letterSpacing: "0.1em",
                marginBottom: 6,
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

        {/* Primary panel: answer first */}
        {mode === "claim" ? (
          <ClaimCheckPanel
            claimResult={claimResult}
            isRunning={isRunning}
            isComplete={isComplete}
            officeDoc={officeDoc}
          />
        ) : (
        <FindingsPanel
          events={events}
          isRunning={isRunning}
          isComplete={isComplete}
          runPartial={runPartial}
          synthesisText={synthesisText}
          researchDocument={researchDocument}
          officeDoc={officeDoc}
          verificationClaims={verificationClaims}
          groundedClaims={groundedClaims}
          passages={passages}
          verificationBadges={verificationBadges}
          trustScore={trustScore}
          sourceDiversityScore={sourceDiversityScore}
          lineage={lineage}
          trustDiversity={trustDiversity}
          echoChamber={echoChamber}
          sources={sources}
          images={images}
          processOpen={processOpen}
          onToggleProcess={handleToggleProcess}
          onViewProcess={handleViewProcess}
        />
        )}

        {/* Secondary panel: process on demand */}
        <ProcessPanel
          events={events}
          open={processOpen}
          onToggle={handleToggleProcess}
          tab={processTab}
          onTabChange={setProcessTab}
          isRunning={isRunning}
          thinkingText={thinkingText}
          reasoningCollapsed={reasoningCollapsed}
          onToggleReasoning={() => setReasoningCollapsed((c) => !c)}
          brainstormAngles={brainstormAngles}
          onAddAngle={(angle) => setQuestion((q) => `${q} ${angle.query}`.trim())}
        />

        {/* Metrics pop-up: button shows when metrics have data */}
        <MetricsPanel metrics={metrics} />
      </div>
    </>
  );
}
