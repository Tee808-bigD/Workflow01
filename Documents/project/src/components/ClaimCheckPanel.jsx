import { useState } from "react";
import { normalizeOfficeDoc, officeDocFromClaimResult } from "../lib/officeSchema.js";
import { CAP_REASONS } from "../lib/grounding.js";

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
  const groundingClaims = Array.isArray(doc.claims) ? doc.claims : Array.isArray(doc.groundedClaims) ? doc.groundedClaims : [];
  const auditCounts = { VERIFIED: 0, PARTIAL: 0, UNVERIFIED: 0, downgraded: 0, reasons: {} };
  if (groundingClaims.length) {
    groundingClaims.forEach((cl) => {
      const v = cl.verification || cl.verificationStatus || "UNVERIFIED";
      if (auditCounts[v] !== undefined) auditCounts[v] += 1;
      const rs = Array.isArray(cl.downgradeReasons) ? cl.downgradeReasons : [];
      if (rs.length) auditCounts.downgraded += 1;
      rs.forEach((code) => {
        auditCounts.reasons[code] = (auditCounts.reasons[code] || 0) + 1;
      });
    });
  } else {
    auditCounts[verdict] = 1;
    const derived = [];
    if (doc.singleSourceEcho || doc.singleSourceDependency) derived.push("SINGLE_SOURCE_CLUSTER");
    if (score < 35) derived.push("LOW_SOURCE_DIVERSITY");
    if (derived.length) auditCounts.downgraded = 1;
    derived.forEach((code) => {
      auditCounts.reasons[code] = (auditCounts.reasons[code] || 0) + 1;
    });
  }
  const lineage = {
    totalSources: doc.totalSources ?? diversity.totalSources ?? evidence.length,
    distinctDomains:
      doc.distinctDomains ??
      diversity.distinctDomains ??
      diversity.uniqueRootDomains ??
      new Set(evidence.map((e) => e.rootDomain || e.domain).filter(Boolean)).size,
    independentRootSources: doc.independentRootSources ?? diversity.independentRootSources ?? 0,
    dependencyRatio: doc.dependencyRatio ?? diversity.dependencyRatio ?? 0,
    singleSourceEcho: Boolean(
      doc.singleSourceEcho ?? diversity.singleSourceEcho ?? doc.singleSourceDependency ?? diversity.singleSourceDependency ?? false
    ),
    singleSourceDependency: Boolean(
      doc.singleSourceDependency ?? diversity.singleSourceDependency ?? doc.singleSourceEcho ?? diversity.singleSourceEcho ?? false
    ),
    dependencyWarning: doc.dependencyWarning || "",
    editorGuidance: doc.editorGuidance || "",
    clusters: doc.lineageClusters || [],
  };
  const rootCluster = lineage.clusters[0];
  const rootClusterLabel = rootCluster
    ? `${rootCluster.rootTitle || rootCluster.rootClaimOrSource || rootCluster.rootUrl || "unknown"}${rootCluster.rootDomain ? ` — ${rootCluster.rootDomain}` : ""}`
    : "unknown";
  const echoWarning =
    lineage.dependencyWarning ||
    (lineage.singleSourceEcho
      ? `Single-Source Echo: ${lineage.totalSources} sources across ${lineage.distinctDomains} domains trace to 1 origin (root: ${rootClusterLabel})`
      : "");
  const repeatCount = lineage.clusters.length
    ? Math.max(...lineage.clusters.map((c) => 1 + (c.sources?.length || 0)))
    : lineage.totalSources;
  const clusteredUrls = new Set();
  lineage.clusters.forEach((c) => {
    if (c.rootUrl) clusteredUrls.add(c.rootUrl);
    (c.sources || []).forEach((s) => s.url && clusteredUrls.add(s.url));
  });

  const renderEvidenceCard = (e, i, role = "other") => {
    const st = STANCE_STYLE[e.stance] || STANCE_STYLE.neutral;
    const isRoot = role === "root";
    return (
      <article
        key={e.url || `${role}-${i}`}
        className="evidence-card"
        style={{
          padding: "14px 16px",
          borderRadius: 10,
          border: isRoot ? "1px solid rgba(0,212,255,0.55)" : `1px solid ${st.border}`,
          background: isRoot ? "rgba(0,212,255,0.06)" : "rgba(6,11,22,0.6)",
          display: "flex",
          gap: 14,
          flexWrap: "wrap",
        }}
      >
        {e.image && e.image.url && (
          <a href={e.url} target="_blank" rel="noopener noreferrer" style={{ flex: "0 0 120px", display: "block" }}>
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
            {isRoot && (
              <span
                style={{
                  fontFamily: MONO,
                  fontSize: 8,
                  fontWeight: 700,
                  letterSpacing: "0.08em",
                  color: "#00d4ff",
                  background: "rgba(0,212,255,0.12)",
                  border: "1px solid rgba(0,212,255,0.45)",
                  borderRadius: 4,
                  padding: "2px 6px",
                }}
              >
                ROOT SOURCE
              </span>
            )}
            {role === "derivative" && (
              <span
                style={{
                  fontFamily: MONO,
                  fontSize: 8,
                  fontWeight: 700,
                  letterSpacing: "0.08em",
                  color: "#94a3b8",
                  background: "rgba(148,163,184,0.1)",
                  border: "1px solid rgba(148,163,184,0.3)",
                  borderRadius: 4,
                  padding: "2px 6px",
                }}
              >
                DERIVATIVE
              </span>
            )}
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
  };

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

      {/* Aggregate audit counts + reason breakdown */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          flexWrap: "wrap",
          marginBottom: 12,
          padding: "6px 8px",
          borderRadius: 6,
          border: "1px solid rgba(56,189,248,0.16)",
          background: "rgba(5,10,20,0.45)",
          fontFamily: MONO,
          fontSize: 8,
          color: "#94a3b8",
        }}
      >
        <span style={{ color: "#10b981" }}>VERIFIED {auditCounts.VERIFIED}</span>
        <span style={{ color: "#64748b" }}>·</span>
        <span style={{ color: "#f59e0b" }}>PARTIAL {auditCounts.PARTIAL}</span>
        <span style={{ color: "#64748b" }}>·</span>
        <span style={{ color: "#ef4444" }}>UNVERIFIED {auditCounts.UNVERIFIED}</span>
        <span style={{ color: "#64748b" }}>·</span>
        <span style={{ color: "#fbbf24" }}>DOWNGRADED {auditCounts.downgraded}</span>
        {Object.entries(auditCounts.reasons).map(([code, n]) => (
          <span
            key={code}
            style={{
              padding: "2px 6px",
              borderRadius: 999,
              border: `1px solid ${CAP_REASONS.has(code) ? "rgba(251,191,36,0.45)" : "rgba(239,68,68,0.45)"}`,
              background: CAP_REASONS.has(code) ? "rgba(251,191,36,0.1)" : "rgba(239,68,68,0.1)",
              color: CAP_REASONS.has(code) ? "#fbbf24" : "#ff6b8b",
            }}
          >
            {code} ×{n}
          </span>
        ))}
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

        {/* Source independence metrics */}
        <div
          style={{
            border: "1px solid rgba(56,189,248,0.25)",
            background: "rgba(6,11,22,0.6)",
            borderRadius: 10,
            padding: "12px 14px",
            display: "grid",
            gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
            gap: 8,
          }}
        >
          {[
            { label: "TOTAL SOURCES", value: lineage.totalSources, color: "#e2e8f0" },
            { label: "DISTINCT DOMAINS", value: lineage.distinctDomains, color: "#e2e8f0" },
            {
              label: "INDEPENDENT ROOT SOURCES",
              value: lineage.independentRootSources,
              color: lineage.independentRootSources <= 1 ? "#f59e0b" : "#10b981",
            },
            {
              label: "DEPENDENCY RATIO",
              value: `${Math.round((Number(lineage.dependencyRatio) || 0) * 100)}%`,
              color: lineage.singleSourceDependency ? "#ef4444" : "#10b981",
            },
          ].map((m) => (
            <div key={m.label}>
              <div style={{ fontFamily: MONO, fontSize: 8, color: "#94a3b8", letterSpacing: "0.08em", marginBottom: 3 }}>
                {m.label}
              </div>
              <div style={{ fontFamily: MONO, fontSize: 16, fontWeight: 700, color: m.color }}>{m.value}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Single-source dependency warning */}
      {lineage.singleSourceDependency && (
        <div
          role="status"
          style={{
            marginBottom: 14,
            border: "1px solid rgba(245,158,11,0.55)",
            background: "rgba(245,158,11,0.1)",
            borderRadius: 8,
            padding: "10px 14px",
            fontFamily: MONO,
            fontSize: 11,
            color: "#fbbf24",
            lineHeight: 1.6,
          }}
        >
          <div style={{ fontWeight: 700 }}>
            ⚠️ {echoWarning || `Single-Source Echo: ${lineage.totalSources} sources across ${lineage.distinctDomains} domains trace to 1 origin`}
          </div>
          <div style={{ color: "#fcd34d", fontSize: 10 }}>
            {lineage.independentRootSources} independent root source(s) · {lineage.distinctDomains} distinct domain(s) · dependency ratio {Math.round((Number(lineage.dependencyRatio) || 0) * 100)}%
          </div>
          {lineage.editorGuidance && (
            <div style={{ marginTop: 4, color: "#fde68a", fontSize: 10 }}>Editor: {lineage.editorGuidance}</div>
          )}
        </div>
      )}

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
        {lineage.clusters.length > 0 ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {lineage.clusters.map((cluster, ci) => {
              const rootIdx = evidence.findIndex((e) => e.url === cluster.rootUrl);
              const rootEv = rootIdx >= 0 ? evidence[rootIdx] : null;
              const derivatives = (cluster.sources || [])
                .map((s) => ({ src: s, ev: evidence.find((e) => e.url === s.url) }))
                .filter((x) => x.ev);
              return (
                <div
                  key={`pcluster-${ci}`}
                  style={{
                    border: "1px solid rgba(56,189,248,0.22)",
                    borderRadius: 10,
                    padding: 10,
                    background: "rgba(5,10,20,0.4)",
                  }}
                >
                  <div style={{ fontFamily: MONO, fontSize: 9, color: "#64748b", letterSpacing: "0.08em", marginBottom: 8 }}>
                    PROVENANCE CLUSTER {ci + 1} · {cluster.independent ? "INDEPENDENT ROOT" : "SINGLE-SOURCE"} ·{" "}
                    {1 + (cluster.sources?.length || 0)} source(s)
                  </div>
                  {rootEv ? (
                    renderEvidenceCard(rootEv, rootIdx, "root")
                  ) : (
                    <div style={{ fontFamily: MONO, fontSize: 10, color: "#7dd3fc", wordBreak: "break-all" }}>
                      ROOT SOURCE: {cluster.rootUrl || cluster.rootClaimOrSource}
                    </div>
                  )}
                  {derivatives.length > 0 && (
                    <div
                      style={{
                        marginTop: 8,
                        marginLeft: 16,
                        paddingLeft: 12,
                        borderLeft: "1px dashed rgba(56,189,248,0.25)",
                        display: "flex",
                        flexDirection: "column",
                        gap: 8,
                      }}
                    >
                      {derivatives.map(({ ev }, di) =>
                        renderEvidenceCard(ev, evidence.indexOf(ev), "derivative")
                      )}
                    </div>
                  )}
                </div>
              );
            })}
            {evidence
              .filter((e) => !clusteredUrls.has(e.url))
              .map((e, i) => renderEvidenceCard(e, i, "other"))}
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {evidence.map((e, i) => renderEvidenceCard(e, i, "other"))}
          </div>
        )}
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
              { value: "csv", label: "CSV" },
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

          {lineage.singleSourceDependency && (
            <div
              style={{
                border: "1px solid #b45309",
                background: "#fff4d6",
                color: "#7c2d12",
                padding: "10px 12px",
                borderRadius: 6,
                marginBottom: 10,
                fontFamily: MONO,
                fontSize: 10,
              }}
            >
              <strong>⚠️ Single-Source Echo Warning</strong>
              <div>{echoWarning || `Single-Source Echo: ${lineage.totalSources} sources across ${lineage.distinctDomains} domains trace to 1 origin`}</div>
              {lineage.editorGuidance && <div><em>{lineage.editorGuidance}</em></div>}
            </div>
          )}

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

          {lineage.clusters.length > 0 && (
            <>
              <h2 style={{ fontFamily: MONO, fontSize: 12, marginTop: 8, borderBottom: "1px solid #ccc", paddingBottom: 3 }}>Source Lineage</h2>
              {lineage.clusters.map((c, i) => (
                <div key={`print-cluster-${i}`} style={{ marginBottom: 8, fontSize: 11, breakInside: "avoid", pageBreakInside: "avoid" }}>
                  <div><strong>Cluster {i + 1}: {c.rootClaimOrSource}</strong> ({c.independent ? "independent root" : "single-source cluster"})</div>
                  {c.rootUrl && (
                    <div style={{ marginLeft: 12 }}>
                      ROOT: <a href={c.rootUrl} style={{ color: "#0645ad", wordBreak: "break-all" }}>{c.rootUrl}</a>
                    </div>
                  )}
                  {(c.sources || []).map((s, j) => (
                    <div key={j} style={{ marginLeft: 24 }}>
                      ↳ <a href={s.url} style={{ color: "#0645ad", wordBreak: "break-all" }}>{s.title || s.url}</a> — {s.domain}
                    </div>
                  ))}
                </div>
              ))}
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
