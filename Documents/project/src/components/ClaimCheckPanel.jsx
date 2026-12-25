import { useState } from "react";
import { normalizeOfficeDoc, officeDocFromClaimResult } from "../lib/officeSchema.js";

const MONO = "'Space Mono', monospace";

const OFFICE_BUTTONS = [
  { kind: "xlsx", label: "EXCEL .XLSX" },
  { kind: "docx", label: "WORD .DOCX" },
  { kind: "pptx", label: "POWERPOINT .PPTX" },
  { kind: "csv", label: "CSV MATRIX" },
];

const VERDICT_STYLE = {
  VERIFIED: { color: "#10b981", bg: "rgba(16,185,129,0.12)", border: "rgba(16,185,129,0.45)" },
  PARTIAL: { color: "#f59e0b", bg: "rgba(245,158,11,0.12)", border: "rgba(245,158,11,0.45)" },
  UNVERIFIED: { color: "#ef4444", bg: "rgba(239,68,68,0.12)", border: "rgba(239,68,68,0.45)" },
};

const GUIDANCE_STYLE = {
  READY: { color: "#10b981", bg: "rgba(16,185,129,0.14)", border: "rgba(16,185,129,0.5)" },
  "HOLD — NEEDS SECOND SOURCE": { color: "#f59e0b", bg: "rgba(245,158,11,0.14)", border: "rgba(245,158,11,0.5)" },
  "DO NOT PUBLISH (UNSUPPORTED)": { color: "#ef4444", bg: "rgba(239,68,68,0.14)", border: "rgba(239,68,68,0.5)" },
};

const STANCE_STYLE = {
  supports: { label: "SUPPORTS", color: "#10b981", bg: "rgba(16,185,129,0.1)", border: "rgba(16,185,129,0.35)" },
  contradicts: { label: "CONTRADICTS", color: "#ef4444", bg: "rgba(239,68,68,0.1)", border: "rgba(239,68,68,0.35)" },
  neutral: { label: "NEUTRAL", color: "#94a3b8", bg: "rgba(148,163,184,0.08)", border: "rgba(148,163,184,0.3)" },
};

export default function ClaimCheckPanel({ claimResult, isRunning, isComplete, officeDoc }) {
  const [previewOpen, setPreviewOpen] = useState(false);
  const [officeBusy, setOfficeBusy] = useState(null);
  const [officeError, setOfficeError] = useState("");
  const doc = claimResult;
  const effectiveOfficeDoc = officeDoc
    ? normalizeOfficeDoc(officeDoc)
    : doc
      ? officeDocFromClaimResult(doc)
      : null;
  const officeReady = Boolean(isComplete && effectiveOfficeDoc && effectiveOfficeDoc.findings.length > 0);

  const handleOfficeExport = async (kind) => {
    if (!effectiveOfficeDoc || officeBusy) return;
    setOfficeBusy(kind);
    setOfficeError("");
    try {
      const { downloadOffice } = await import("../lib/officeExporters.ts");
      await downloadOffice(effectiveOfficeDoc, kind);
    } catch (err) {
      setOfficeError(`Office export failed: ${err?.message || err}`);
    } finally {
      setOfficeBusy(null);
    }
  };

  const handleExport = async (format) => {
    if (!doc) return;
    const { downloadClaimDocument } = await import("../lib/exporters.js");
    downloadClaimDocument(doc, format);
  };

  const handlePrint = () => {
    setPreviewOpen(true);
    setTimeout(() => {
      const el = document.getElementById("printable-claim-doc");
      if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
      setTimeout(() => window.print(), 120);
    }, 60);
  };

  if (!doc) {
    return (
      <div
        className="panel findings-card"
        style={{
          background: "#0a0a15",
          border: "1px solid #1e1e30",
          borderRadius: 12,
          padding: "18px 20px",
          marginBottom: 16,
          animation: "fade-up 0.3s ease",
        }}
      >
        <div style={{ fontFamily: MONO, fontSize: 10, color: "#00d4ff", letterSpacing: "0.1em", marginBottom: 8 }}>
          CLAIM CHECK (NEWSROOM)
        </div>
        <div style={{ fontFamily: MONO, fontSize: 11, color: "#64748b", lineHeight: 1.8 }}>
          {isRunning
            ? "Checking the claim against live sources. Running the claim-verifier and the domain diversity guard..."
            : "Paste a headline, a single claim, or a short paragraph. The claim-verifier checks it against live sources, then the diversity guard caps unsupported single-domain verdicts."}
        </div>
      </div>
    );
  }

  const verdict = doc.verdict || "UNVERIFIED";
  const vStyle = VERDICT_STYLE[verdict] || VERDICT_STYLE.UNVERIFIED;
  const gStyle = GUIDANCE_STYLE[doc.publishGuidance] || GUIDANCE_STYLE["HOLD — NEEDS SECOND SOURCE"];
  const diversity = doc.diversity || {};
  const score = diversity.score ?? 0;
  const scoreColor = score >= 70 ? "#10b981" : score >= 35 ? "#f59e0b" : "#ef4444";
  const breakdown = diversity.breakdown || [];
  const missing = doc.missingSources || [];
  const evidence = doc.evidence || [];
  const lowDiversity = score < 35;

  return (
    <div
      className="panel findings-card claim-card"
      style={{
        background: "#0a0a15",
        border: "1px solid #1e1e30",
        borderRadius: 12,
        padding: "18px 20px",
        marginBottom: 16,
        animation: "fade-up 0.3s ease",
      }}
    >
      {/* Header */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 8,
          marginBottom: 14,
        }}
      >
        <span style={{ fontFamily: MONO, fontSize: 10, color: "#00d4ff", letterSpacing: "0.1em", fontWeight: 700 }}>
          CLAIM CHECK (NEWSROOM)
        </span>
        <span style={{ fontFamily: MONO, fontSize: 9, color: "#64748b" }}>
          {isComplete ? "CHECK COMPLETE" : isRunning ? "RUNNING..." : ""}
        </span>
      </div>

      {/* The claim */}
      <div
        style={{
          fontFamily: "Georgia, serif",
          fontSize: 14,
          color: "#e2e8f0",
          lineHeight: 1.7,
          padding: "10px 14px",
          borderLeft: "2px solid #00d4ff",
          background: "rgba(0,212,255,0.04)",
          borderRadius: "0 8px 8px 0",
          marginBottom: 16,
          whiteSpace: "pre-wrap",
        }}
      >
        {doc.claim}
      </div>

      {/* Top summary: verdict + guidance + diversity */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
          gap: 10,
          marginBottom: 14,
        }}
      >
        {/* Verdict */}
        <div
          style={{
            border: `1px solid ${vStyle.border}`,
            background: vStyle.bg,
            borderRadius: 10,
            padding: "12px 14px",
          }}
        >
          <div style={{ fontFamily: MONO, fontSize: 9, color: "#94a3b8", letterSpacing: "0.1em", marginBottom: 6 }}>
            VERDICT
          </div>
          <div style={{ fontFamily: MONO, fontSize: 18, fontWeight: 700, color: vStyle.color, letterSpacing: "0.06em" }}>
            {verdict}
          </div>
        </div>

        {/* Publish guidance */}
        <div
          style={{
            border: `1px solid ${gStyle.border}`,
            background: gStyle.bg,
            borderRadius: 10,
            padding: "12px 14px",
          }}
        >
          <div style={{ fontFamily: MONO, fontSize: 9, color: "#94a3b8", letterSpacing: "0.1em", marginBottom: 6 }}>
            PUBLISH GUIDANCE
          </div>
          <div style={{ fontFamily: MONO, fontSize: 12, fontWeight: 700, color: gStyle.color, letterSpacing: "0.04em", lineHeight: 1.5 }}>
            {doc.publishGuidance}
          </div>
        </div>

        {/* Source diversity */}
        <div
          style={{
            border: "1px solid rgba(56,189,248,0.25)",
            background: "rgba(6,11,22,0.6)",
            borderRadius: 10,
            padding: "12px 14px",
          }}
        >
          <div style={{ fontFamily: MONO, fontSize: 9, color: "#94a3b8", letterSpacing: "0.1em", marginBottom: 6 }}>
            SOURCE DIVERSITY
          </div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
            <span style={{ fontFamily: MONO, fontSize: 22, fontWeight: 700, color: scoreColor }}>{score}</span>
            <span style={{ fontFamily: MONO, fontSize: 10, color: "#64748b" }}>/ 100</span>
            <span style={{ fontFamily: MONO, fontSize: 9, color: "#64748b" }}>
              {diversity.uniqueRootDomains ?? 0} root domain(s) · {diversity.totalSources ?? 0} source(s)
            </span>
          </div>
          <div
            style={{
              height: 6,
              borderRadius: 3,
              background: "rgba(148,163,184,0.15)",
              marginTop: 8,
              overflow: "hidden",
            }}
          >
            <div style={{ width: `${Math.max(0, Math.min(100, score))}%`, height: "100%", background: scoreColor }} />
          </div>
        </div>
      </div>

      {/* Guard warning */}
      {doc.guardWarning && (
        <div
          style={{
            marginBottom: 14,
            border: "1px solid rgba(245,158,11,0.5)",
            background: "rgba(245,158,11,0.1)",
            borderRadius: 8,
            padding: "10px 14px",
            fontFamily: MONO,
            fontSize: 11,
            color: "#fbbf24",
            lineHeight: 1.6,
          }}
          role="status"
        >
          ⚠️ {doc.guardWarning}
        </div>
      )}

      {/* Verifier summary */}
      {doc.summary && (
        <div style={{ marginBottom: 14 }}>
          <div style={{ fontFamily: MONO, fontSize: 9, color: "#00d4ff", letterSpacing: "0.1em", marginBottom: 6 }}>
            VERIFIER SUMMARY
          </div>
          <div style={{ fontFamily: "Georgia, serif", fontSize: 13, color: "#cbd5e1", lineHeight: 1.75 }}>
            {doc.summary}
          </div>
          {doc.guidanceReason && (
            <div style={{ fontFamily: MONO, fontSize: 9, color: "#64748b", marginTop: 6, lineHeight: 1.6 }}>
              WHY: {doc.guidanceReason}
            </div>
          )}
        </div>
      )}

      {/* Diversity breakdown + missing hints */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
          gap: 10,
          marginBottom: 16,
        }}
      >
        <div
          style={{
            border: "1px solid rgba(56,189,248,0.16)",
            background: "rgba(6,11,22,0.55)",
            borderRadius: 10,
            padding: "12px 14px",
          }}
        >
          <div style={{ fontFamily: MONO, fontSize: 9, color: "#00d4ff", letterSpacing: "0.1em", marginBottom: 8 }}>
            DOMAIN BREAKDOWN {lowDiversity ? "· LOW DIVERSITY" : ""}
          </div>
          {breakdown.length === 0 ? (
            <div style={{ fontFamily: MONO, fontSize: 10, color: "#64748b" }}>No sources found.</div>
          ) : (
            <ul style={{ listStyle: "none", display: "flex", flexDirection: "column", gap: 5 }}>
              {breakdown.map((b) => (
                <li
                  key={b.domain}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    gap: 10,
                    fontFamily: MONO,
                    fontSize: 10,
                    color: lowDiversity ? "#fbbf24" : "#94a3b8",
                  }}
                >
                  <span style={{ wordBreak: "break-all" }}>{b.domain}</span>
                  <span style={{ color: "#64748b", flexShrink: 0 }}>{b.count} src</span>
                </li>
              ))}
            </ul>
          )}
          {lowDiversity && (
            <div style={{ fontFamily: MONO, fontSize: 9, color: "#fbbf24", marginTop: 8, lineHeight: 1.6 }}>
              Domains found: {breakdown.length ? breakdown.map((b) => b.domain).join(", ") : "none"} — diversity below 35.
            </div>
          )}
        </div>

        <div
          style={{
            border: "1px solid rgba(56,189,248,0.16)",
            background: "rgba(6,11,22,0.55)",
            borderRadius: 10,
            padding: "12px 14px",
          }}
        >
          <div style={{ fontFamily: MONO, fontSize: 9, color: "#00d4ff", letterSpacing: "0.1em", marginBottom: 8 }}>
            MISSING-SOURCE HINTS
          </div>
          {missing.length === 0 ? (
            <div style={{ fontFamily: MONO, fontSize: 10, color: "#10b981" }}>
              No gaps detected. Coverage looks balanced.
            </div>
          ) : (
            <ul style={{ listStyle: "none", display: "flex", flexDirection: "column", gap: 6 }}>
              {missing.map((h, i) => (
                <li key={i} style={{ fontFamily: MONO, fontSize: 10, color: "#94a3b8", lineHeight: 1.6, display: "flex", gap: 6 }}>
                  <span style={{ color: "#f59e0b", flexShrink: 0 }}>+</span>
                  <span>{h}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Evidence cards */}
      <div style={{ marginBottom: 16 }}>
        <div style={{ fontFamily: MONO, fontSize: 10, color: "#00d4ff", letterSpacing: "0.1em", marginBottom: 10 }}>
          EVIDENCE ({evidence.length})
        </div>
        {evidence.length === 0 && (
          <div style={{ fontFamily: MONO, fontSize: 11, color: "#ef4444", lineHeight: 1.7 }}>
            No sources found for this claim. Treat it as unsupported until sources are added.
          </div>
        )}
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {evidence.map((e, i) => {
            const st = STANCE_STYLE[e.stance] || STANCE_STYLE.neutral;
            return (
              <article
                key={e.url || i}
                className="evidence-card"
                style={{
                  padding: "14px 16px",
                  borderRadius: 10,
                  border: `1px solid ${st.border}`,
                  background: "rgba(6,11,22,0.6)",
                  display: "flex",
                  gap: 14,
                  flexWrap: "wrap",
                }}
              >
                {e.image && e.image.url && (
                  <a
                    href={e.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ flex: "0 0 120px", display: "block" }}
                  >
                    <img
                      src={e.image.url}
                      alt={e.image.description || e.title || "Evidence image"}
                      loading="lazy"
                      style={{
                        width: 120,
                        height: 84,
                        objectFit: "cover",
                        borderRadius: 8,
                        border: "1px solid rgba(56,189,248,0.2)",
                        display: "block",
                      }}
                    />
                  </a>
                )}
                <div style={{ flex: "1 1 240px", minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 6 }}>
                    <span
                      style={{
                        fontFamily: MONO,
                        fontSize: 8,
                        fontWeight: 700,
                        letterSpacing: "0.08em",
                        color: st.color,
                        background: st.bg,
                        border: `1px solid ${st.border}`,
                        borderRadius: 4,
                        padding: "2px 6px",
                      }}
                    >
                      {st.label}
                    </span>
                    <span style={{ fontFamily: MONO, fontSize: 9, color: "#64748b", wordBreak: "break-all" }}>
                      {e.rootDomain || e.domain}
                    </span>
                  </div>
                  <a
                    href={e.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{
                      display: "block",
                      fontFamily: MONO,
                      fontSize: 12,
                      fontWeight: 700,
                      color: "#7dd3fc",
                      textDecoration: "none",
                      lineHeight: 1.5,
                      marginBottom: 6,
                      wordBreak: "break-word",
                    }}
                  >
                    {e.title} ↗
                  </a>
                  <div style={{ fontFamily: "Georgia, serif", fontSize: 12.5, color: "#cbd5e1", lineHeight: 1.7, marginBottom: 6 }}>
                    {e.explanation}
                  </div>
                  {e.snippet && (
                    <div style={{ fontFamily: MONO, fontSize: 9, color: "#64748b", lineHeight: 1.6, wordBreak: "break-word" }}>
                      “{e.snippet.slice(0, 180)}{e.snippet.length > 180 ? "…" : ""}”
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </div>

      {/* Export toolbar */}
      <div style={{ paddingTop: 14, borderTop: "1px solid rgba(56,189,248,0.14)" }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 10,
          }}
        >
          <span style={{ fontFamily: MONO, fontSize: 10, color: "#00d4ff", letterSpacing: "0.1em", fontWeight: 700 }}>
            EXPORT FACT-CHECK
          </span>
          <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
            {[
              { value: "md", label: "MD" },
              { value: "json", label: "JSON" },
            ].map((fmt) => (
              <button
                key={fmt.value}
                onClick={() => handleExport(fmt.value)}
                style={{
                  background: "rgba(0,212,255,0.08)",
                  color: "#7dd3fc",
                  border: "1px solid rgba(0,212,255,0.3)",
                  borderRadius: 6,
                  padding: "6px 12px",
                  fontFamily: MONO,
                  fontSize: 9,
                  fontWeight: 700,
                  cursor: "pointer",
                  letterSpacing: "0.06em",
                }}
              >
                {fmt.label}
              </button>
            ))}
            <button
              onClick={handlePrint}
              style={{
                background: "#a855f7",
                color: "#fff",
                border: "none",
                borderRadius: 6,
                padding: "6px 12px",
                fontFamily: MONO,
                fontSize: 9,
                fontWeight: 700,
                cursor: "pointer",
                letterSpacing: "0.06em",
              }}
            >
              PDF / PRINT
            </button>
            <button
              onClick={() => setPreviewOpen((o) => !o)}
              aria-expanded={previewOpen}
              style={{
                background: previewOpen ? "rgba(0,212,255,0.18)" : "transparent",
                color: previewOpen ? "#00d4ff" : "#94a3b8",
                border: "1px solid rgba(148,163,184,0.3)",
                borderRadius: 6,
                padding: "6px 12px",
                fontFamily: MONO,
                fontSize: 9,
                fontWeight: 700,
                cursor: "pointer",
                letterSpacing: "0.06em",
              }}
            >
              {previewOpen ? "HIDE PREVIEW" : "PREVIEW"}
            </button>
          </div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 10,
              marginTop: 12,
              paddingTop: 12,
              borderTop: "1px dashed rgba(56,189,248,0.14)",
            }}
          >
            <span style={{ fontFamily: MONO, fontSize: 10, color: "#a855f7", letterSpacing: "0.1em", fontWeight: 700 }}>
              OFFICE PACK
            </span>
            <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
              {OFFICE_BUTTONS.map((b) => {
                const disabled = !officeReady || Boolean(officeBusy);
                const busy = officeBusy === b.kind;
                return (
                  <button
                    key={b.kind}
                    onClick={() => handleOfficeExport(b.kind)}
                    disabled={disabled}
                    title={officeReady ? `Download ${b.label}` : "Available when the check completes"}
                    style={{
                      background: disabled ? "rgba(30,41,59,0.5)" : "rgba(168,85,247,0.12)",
                      color: disabled ? "#475569" : "#d8b4fe",
                      border: disabled ? "1px solid rgba(71,85,105,0.4)" : "1px solid rgba(168,85,247,0.45)",
                      borderRadius: 6,
                      padding: "6px 12px",
                      fontFamily: MONO,
                      fontSize: 9,
                      fontWeight: 700,
                      cursor: disabled ? "not-allowed" : "pointer",
                      letterSpacing: "0.06em",
                    }}
                  >
                    {busy ? "BUILDING..." : b.label}
                  </button>
                );
              })}
            </div>
          </div>
          {officeError && (
            <div style={{ marginTop: 8, fontFamily: MONO, fontSize: 10, color: "#ff6b8b" }} role="alert">
              {officeError}
            </div>
          )}
        </div>

        {/* One-page print view */}
        <div
          id="printable-claim-doc"
          style={{
            display: previewOpen ? "block" : "none",
            marginTop: 14,
            background: "#fff",
            color: "#000",
            padding: 24,
            borderRadius: 8,
            fontFamily: "Georgia, serif",
            fontSize: 12,
            lineHeight: 1.55,
            overflowX: "auto",
          }}
        >
          <h1 style={{ fontFamily: MONO, fontSize: 18, color: "#000", borderBottom: "2px solid #00d4ff", paddingBottom: 6, marginBottom: 8 }}>
            Pre-Publish Fact-Check
          </h1>
          <div style={{ fontFamily: MONO, fontSize: 10, color: "#555", marginBottom: 10 }}>
            <strong>Claim:</strong> {doc.claim}
            <br />
            <strong>Generated:</strong> {doc.generatedAt} · <strong>Model:</strong> {doc.model}
          </div>

          <table style={{ width: "100%", borderCollapse: "collapse", marginBottom: 10, fontFamily: MONO, fontSize: 11 }}>
            <tbody>
              <tr>
                <td style={{ border: "1px solid #999", padding: "6px 8px" }}><strong>Verdict</strong></td>
                <td style={{ border: "1px solid #999", padding: "6px 8px" }}>
                  <strong>{verdict}</strong>
                  {doc.guardWarning ? ` — ${doc.guardWarning}` : ""}
                </td>
                <td style={{ border: "1px solid #999", padding: "6px 8px" }}><strong>Publish Guidance</strong></td>
                <td style={{ border: "1px solid #999", padding: "6px 8px" }}><strong>{doc.publishGuidance}</strong></td>
                <td style={{ border: "1px solid #999", padding: "6px 8px" }}><strong>Diversity</strong></td>
                <td style={{ border: "1px solid #999", padding: "6px 8px" }}>
                  {score}/100 · {diversity.uniqueRootDomains ?? 0} root domain(s)
                </td>
              </tr>
            </tbody>
          </table>

          {doc.summary && (
            <>
              <h2 style={{ fontFamily: MONO, fontSize: 12, marginTop: 8, borderBottom: "1px solid #ccc", paddingBottom: 3 }}>Verifier Summary</h2>
              <p style={{ marginBottom: 6 }}>{doc.summary}</p>
              {doc.guidanceReason && <p style={{ fontSize: 10, color: "#444", marginBottom: 8 }}><strong>Why:</strong> {doc.guidanceReason}</p>}
            </>
          )}

          <h2 style={{ fontFamily: MONO, fontSize: 12, marginTop: 8, borderBottom: "1px solid #ccc", paddingBottom: 3 }}>Domain Breakdown</h2>
          <ul style={{ margin: "4px 0 8px 18px", fontSize: 11 }}>
            {breakdown.length === 0 ? <li>No sources found.</li> : breakdown.map((b) => <li key={b.domain}>{b.domain} — {b.count} source(s)</li>)}
          </ul>

          {missing.length > 0 && (
            <>
              <h2 style={{ fontFamily: MONO, fontSize: 12, marginTop: 8, borderBottom: "1px solid #ccc", paddingBottom: 3 }}>Missing-Source Hints</h2>
              <ul style={{ margin: "4px 0 8px 18px", fontSize: 11 }}>
                {missing.map((h, i) => <li key={i}>{h}</li>)}
              </ul>
            </>
          )}

          <h2 style={{ fontFamily: MONO, fontSize: 12, marginTop: 8, borderBottom: "1px solid #ccc", paddingBottom: 3 }}>Evidence</h2>
          {evidence.map((e, i) => (
            <div key={e.url || i} style={{ marginBottom: 8, fontSize: 11, breakInside: "avoid", pageBreakInside: "avoid" }}>
              <div>
                <strong>[{String(e.stance || "neutral").toUpperCase()}] {e.title}</strong>
                {" — "}
                <a href={e.url} style={{ color: "#0645ad", wordBreak: "break-all" }}>{e.url}</a>
              </div>
              <div>{e.explanation}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
