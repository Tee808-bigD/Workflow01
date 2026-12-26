import React, { useEffect, useMemo, useRef, useState } from "react";
import { normalizeOfficeDoc, officeDocFromResearchDocument, officeWarning } from "../lib/officeSchema.js";
import { locateQuoteInText, CAP_REASONS, DOWNGRADE_REASON_LABELS } from "../lib/grounding.js";

const MONO = "'Space Mono', monospace";

const OFFICE_BUTTONS = [
  { kind: "xlsx", label: "EXCEL .XLSX" },
  { kind: "docx", label: "WORD .DOCX" },
  { kind: "pptx", label: "POWERPOINT .PPTX" },
  { kind: "csv", label: "CSV MATRIX" },
];

function deckOutline(doc) {
  const es = doc.executiveSummary;
  const statusCounts = { VERIFIED: 0, PARTIAL: 0, UNVERIFIED: 0 };
  doc.findings.forEach((f) => { statusCounts[f.status] = (statusCounts[f.status] || 0) + 1; });
  return [
    { title: "Title", detail: `${doc.meta.title} — verdict ${es.verdict}` },
    { title: "Executive Summary", detail: (doc.executiveSummary.keyTakeaways || []).length + " key takeaways" },
    { title: "Verification & Source Diversity", detail: `Confidence ${es.confidenceScore} · Diversity ${es.sourceDiversityScore}` },
    { title: "Key Findings (1 of 2)", detail: doc.findings.slice(0, 2).map((f) => `${f.id} ${f.status}`).join(" · ") || "No findings" },
    { title: "Key Findings (2 of 2)", detail: doc.findings.slice(2, 4).map((f) => `${f.id} ${f.status}`).join(" · ") || "No findings" },
    { title: "Evidence & Sources", detail: `${doc.sources.length} sources` },
    { title: "Recommendations & Priority Matrix", detail: `${doc.matrix.length} rows · ${doc.recommendations.length} recommendations` },
    { title: "Next Steps, Risks & Open Questions", detail: `${doc.riskRegister.length} risks` },
    { title: "Appendix — Sources", detail: `${doc.sources.length} references · ${statusCounts.VERIFIED} verified / ${statusCounts.PARTIAL} partial / ${statusCounts.UNVERIFIED} unverified` },
  ];
}

const BADGE_STYLES = {
  VERIFIED: { color: "#10b981", bg: "rgba(16,185,129,0.14)", border: "rgba(16,185,129,0.45)" },
  PARTIAL: { color: "#f59e0b", bg: "rgba(245,158,11,0.14)", border: "rgba(245,158,11,0.45)" },
  UNVERIFIED: { color: "#ef4444", bg: "rgba(239,68,68,0.14)", border: "rgba(239,68,68,0.45)" },
};

const SUPPORT_BADGE_STYLES = {
  DIRECT: { label: "DIRECT PASSAGE", color: "#34d399", bg: "rgba(16,185,129,0.12)", border: "rgba(16,185,129,0.45)" },
  INFERENCE: { label: "INFERENCE (2 premises)", color: "#c084fc", bg: "rgba(168,85,247,0.12)", border: "rgba(168,85,247,0.45)" },
  UNSUPPORTED: { label: "NO PASSAGE (FLAGGED)", color: "#ff6b8b", bg: "rgba(239,68,68,0.12)", border: "rgba(239,68,68,0.45)" },
};

function supportBadgeOf(type) {
  return SUPPORT_BADGE_STYLES[type] || SUPPORT_BADGE_STYLES.UNSUPPORTED;
}

function buildHighlightSegments(text, quotes) {
  const ranges = [];
  (quotes || []).forEach((q) => {
    const loc = locateQuoteInText(text, q);
    if (loc) ranges.push(loc);
  });
  if (!ranges.length) return null;
  ranges.sort((a, b) => a.start - b.start);
  const merged = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else merged.push({ ...r });
  }
  const parts = [];
  let cursor = 0;
  merged.forEach((r, i) => {
    if (r.start > cursor) parts.push({ text: text.slice(cursor, r.start), hit: false, key: `t${i}` });
    parts.push({ text: text.slice(r.start, r.end), hit: true, key: `h${i}` });
    cursor = r.end;
  });
  if (cursor < text.length) parts.push({ text: text.slice(cursor), hit: false, key: "tail" });
  return parts;
}

const PRIORITY_STYLES = {
  HIGH: "#ff6b35",
  MEDIUM: "#f59e0b",
  LOW: "#10b981",
};

const PIPELINE_STEPS = [
  { key: "planner", label: "Planner" },
  { key: "researcher_1", label: "Researcher 1" },
  { key: "researcher_2", label: "Researcher 2" },
  { key: "researcher_3", label: "Researcher 3" },
  { key: "synthesizer", label: "Synthesizer" },
];

function badgeOf(status) {
  return BADGE_STYLES[status] || BADGE_STYLES.UNVERIFIED;
}

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url || "";
  }
}

function derivePipeline(events) {
  const map = {};
  (events || []).forEach((e) => {
    if ((e._type || "message") !== "agent_status" || !e.agent || !e.status) return;
    const agent = String(e.agent).toLowerCase();
    if (agent === "planner") map.planner = e.status;
    else if (agent === "synthesizer") map.synthesizer = e.status;
    else if (agent === "researcher") map.researcher = e.status;
    else if (agent.startsWith("researcher_")) map[agent] = e.status;
  });
  if (map.researcher) {
    ["researcher_1", "researcher_2", "researcher_3"].forEach((k) => {
      if (!map[k]) map[k] = map.researcher;
    });
  }
  return map;
}

function latestTraceEvent(events) {
  for (let i = (events || []).length - 1; i >= 0; i--) {
    const e = events[i];
    const type = e._type || "message";
    if (type === "token" || type === "synthesis_token" || type === "thinking") continue;
    const text = e.text || e.message;
    if (e.agent && text) return { agent: e.agent, text: String(text) };
  }
  return null;
}

function interimStatus(resultIndex, claims) {
  const rel = (claims || []).filter((c) => c.resultIndex === resultIndex);
  if (rel.length === 0) return "PARTIAL";
  const counts = { VERIFIED: 0, PARTIAL: 0, UNVERIFIED: 0 };
  rel.forEach((c) => {
    if (counts[c.status] !== undefined) counts[c.status] += 1;
  });
  const max = Math.max(counts.VERIFIED, counts.PARTIAL, counts.UNVERIFIED);
  const top = Object.keys(counts).filter((k) => counts[k] === max);
  if (top.length === 1) return top[0];
  return counts.PARTIAL === max ? "PARTIAL" : top[0];
}

function StepPill({ label, status }) {
  const color =
    status === "running"
      ? "#00d4ff"
      : status === "done"
        ? "#10b981"
        : status === "error"
          ? "#ef4444"
          : "#64748b";
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        padding: "4px 9px",
        borderRadius: 999,
        border: `1px solid ${color}55`,
        background: status === "idle" ? "rgba(10,14,24,0.6)" : `${color}18`,
        color,
        fontFamily: MONO,
        fontSize: 9,
        letterSpacing: "0.05em",
        whiteSpace: "nowrap",
      }}
    >
      <span
        style={{
          width: 6,
          height: 6,
          borderRadius: "50%",
          background: color,
          boxShadow: status === "running" ? `0 0 8px ${color}` : "none",
          animation: status === "running" ? "dot-flow 1.1s ease-in-out infinite" : "none",
        }}
      />
      {label}
    </span>
  );
}

function StatCell({ label, value, color }) {
  return (
    <div
      style={{
        flex: "1 1 100px",
        minWidth: 96,
        padding: "10px 12px",
        borderRadius: 8,
        border: "1px solid rgba(56,189,248,0.14)",
        background: "rgba(5,10,20,0.55)",
        fontFamily: MONO,
      }}
    >
      <div style={{ fontSize: 8, letterSpacing: "0.1em", color: "#64748b", marginBottom: 4 }}>
        {label}
      </div>
      <div style={{ fontSize: 15, fontWeight: 700, color: color || "#e2e8f0" }}>{value}</div>
    </div>
  );
}

export default function FindingsPanel({
  events,
  isRunning,
  isComplete,
  runPartial,
  synthesisText,
  researchDocument,
  officeDoc,
  verificationClaims,
  groundedClaims,
  passages,
  verificationBadges,
  trustScore,
  sourceDiversityScore,
  lineage,
  trustDiversity,
  echoChamber,
  sources,
  images,
  processOpen,
  onToggleProcess,
  onViewProcess,
}) {
  const [expandedCards, setExpandedCards] = useState({});
  const [evidenceOpen, setEvidenceOpen] = useState(false);
  const [highlightUrls, setHighlightUrls] = useState({});
  const [selectedClaimId, setSelectedClaimId] = useState(null);
  const [expandedBridges, setExpandedBridges] = useState({});
  const [expandedProbes, setExpandedProbes] = useState({});
  const [reviewOnly, setReviewOnly] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewTab, setPreviewTab] = useState("doc");
  const [officeBusy, setOfficeBusy] = useState(null);
  const [officeError, setOfficeError] = useState("");
  const evidenceRef = useRef(null);

  const effectiveOfficeDoc = useMemo(() => {
    if (officeDoc) return normalizeOfficeDoc(officeDoc);
    if (researchDocument) return officeDocFromResearchDocument(researchDocument);
    return null;
  }, [officeDoc, researchDocument]);
  const officeReady = Boolean(isComplete && effectiveOfficeDoc && effectiveOfficeDoc.findings.length > 0);
  const officeWarn = effectiveOfficeDoc ? officeWarning(effectiveOfficeDoc) : "";

  const docFindings = researchDocument?.findings;
  const researchEvents = useMemo(
    () => (events || []).filter((e) => e._type === "research_result" && e.subtask),
    [events]
  );

  const findings = useMemo(() => {
    if (docFindings?.length) {
      return docFindings.map((f, i) => ({
        ...f,
        _key: `doc-${i}`,
        _images: [],
      }));
    }
    return researchEvents.map((ev, i) => {
      const idx = ev.index ?? i + 1;
      return {
        _key: `live-${idx}-${ev.agent || i}`,
        heading: `Research ${idx}: ${ev.subtask}`,
        body: ev.content || "",
        verification: interimStatus(idx, verificationClaims),
        sourceUrls: (ev.sources || []).map((s) => s.url).filter(Boolean),
        _images: ev.images || [],
      };
    });
  }, [docFindings, researchEvents, verificationClaims]);

  const sourceMeta = useMemo(() => {
    const map = {};
    [...(researchDocument?.sources || []), ...(sources || [])].forEach((s) => {
      if (s?.url) map[s.url] = s;
    });
    return map;
  }, [researchDocument, sources]);

  const allImages = researchDocument?.images?.length ? researchDocument.images : images || [];

  const counts = useMemo(() => {
    const c = { VERIFIED: 0, PARTIAL: 0, UNVERIFIED: 0 };
    if (verificationClaims?.length) {
      verificationClaims.forEach((cl) => {
        if (c[cl.status] !== undefined) c[cl.status] += 1;
      });
    } else {
      findings.forEach((f) => {
        if (c[f.verification] !== undefined) c[f.verification] += 1;
      });
    }
    return c;
  }, [verificationClaims, findings]);

  const diversity =
    sourceDiversityScore ?? researchDocument?.metrics?.sourceDiversityScore ?? (trustDiversity || null);
  const lineageData = useMemo(() => {
    const l = lineage || {};
    const doc = researchDocument || {};
    const m = doc.metrics || {};
    const clusters = l.lineageClusters?.length ? l.lineageClusters : doc.lineageClusters || [];
    const sourceList = doc.sources?.length ? doc.sources : sources || [];
    const domainSet = new Set(sourceList.map((s) => s.domain || hostOf(s.url)).filter(Boolean));
    let totalSources = l.totalSources ?? m.totalSources ?? doc.totalSources;
    if (totalSources == null) {
      totalSources = clusters.length
        ? clusters.reduce((sum, c) => sum + 1 + (c.sources?.length || 0), 0)
        : sourceList.length;
    }
    let distinctDomains = l.distinctDomains ?? m.distinctDomains ?? doc.distinctDomains;
    if (distinctDomains == null) distinctDomains = domainSet.size;
    let independentRootSources = l.independentRootSources ?? m.independentRootSources ?? doc.independentRootSources;
    if (independentRootSources == null) {
      independentRootSources = clusters.length ? clusters.filter((c) => c.independent).length : distinctDomains;
    }
    let dependencyRatio = l.dependencyRatio ?? m.dependencyRatio ?? doc.dependencyRatio;
    if (dependencyRatio == null) dependencyRatio = totalSources > 0 ? 1 - independentRootSources / totalSources : 0;
    const singleSourceEcho = Boolean(
      l.singleSourceEcho ??
        m.singleSourceEcho ??
        doc.singleSourceEcho ??
        l.singleSourceDependency ??
        m.singleSourceDependency ??
        doc.singleSourceDependency ??
        (totalSources > 0 && independentRootSources <= 1)
    );
    const singleSourceDependency = singleSourceEcho;
    const rootCluster = clusters[0];
    const rootClusterLabel = rootCluster
      ? `${rootCluster.rootTitle || rootCluster.rootClaimOrSource || rootCluster.rootUrl || "unknown"}${rootCluster.rootDomain ? ` — ${rootCluster.rootDomain}` : ""}`
      : "unknown";
    const dependencyWarning =
      l.dependencyWarning ||
      m.dependencyWarning ||
      doc.dependencyWarning ||
      (singleSourceEcho ? `Single-Source Echo: ${totalSources} sources across ${distinctDomains} domains trace to 1 origin (root: ${rootClusterLabel})` : "");
    const editorGuidance = l.editorGuidance || m.editorGuidance || doc.editorGuidance || "";
    const repeatCount = clusters.length
      ? Math.max(...clusters.map((c) => 1 + (c.sources?.length || 0)))
      : totalSources;
    return {
      totalSources,
      distinctDomains,
      independentRootSources,
      dependencyRatio,
      singleSourceEcho,
      singleSourceDependency,
      dependencyWarning,
      editorGuidance,
      clusters,
      repeatCount,
      sourceList,
    };
  }, [lineage, researchDocument, sources]);
  const groundedClaimList = useMemo(() => {
    if (researchDocument?.groundedClaims?.length) return researchDocument.groundedClaims;
    return groundedClaims || [];
  }, [researchDocument, groundedClaims]);
  const isProbeDisagreement = (cl) =>
    cl?.probeAudit?.agreed === false ||
    cl?.reviewReason === "PROBE_DISAGREEMENT" ||
    (Array.isArray(cl?.downgradeReasons) && cl.downgradeReasons.includes("PROBE_DISAGREEMENT"));
  const needsReviewCount = useMemo(
    () => (groundedClaimList || []).filter((cl) => isProbeDisagreement(cl)).length,
    [groundedClaimList]
  );
  const reviewFilteredClaims = useMemo(
    () => (reviewOnly ? (groundedClaimList || []).filter((cl) => isProbeDisagreement(cl)) : groundedClaimList || []),
    [groundedClaimList, reviewOnly]
  );
  const passageStore = useMemo(() => {
    if (researchDocument?.passages?.length) return researchDocument.passages;
    return passages || [];
  }, [researchDocument, passages]);
  const passagesByUrl = useMemo(() => {
    const map = {};
    (passageStore || []).forEach((p) => {
      if (!p?.url) return;
      if (!map[p.url]) map[p.url] = [];
      map[p.url].push(p);
    });
    return map;
  }, [passageStore]);
  const claimAudit = useMemo(() => {
    const counts = { VERIFIED: 0, PARTIAL: 0, UNVERIFIED: 0, downgraded: 0, reasons: {} };
    (groundedClaimList || []).forEach((cl) => {
      const v = cl.verification || cl.verificationStatus || "UNVERIFIED";
      if (counts[v] !== undefined) counts[v] += 1;
      const rs = Array.isArray(cl.downgradeReasons) ? cl.downgradeReasons : [];
      if (rs.length) counts.downgraded += 1;
      rs.forEach((r) => {
        counts.reasons[r] = (counts.reasons[r] || 0) + 1;
      });
    });
    return counts;
  }, [groundedClaimList]);
  const selectedClaim = useMemo(
    () => groundedClaimList.find((c) => c.claimId === selectedClaimId) || null,
    [groundedClaimList, selectedClaimId]
  );
  const selectedPassageHits = useMemo(() => {
    const map = {};
    (selectedClaim?.passages || []).forEach((p) => {
      if (!p.matched || !p.sourceUrl) return;
      if (!map[p.sourceUrl]) map[p.sourceUrl] = [];
      map[p.sourceUrl].push(p);
    });
    return map;
  }, [selectedClaim]);

  const selectClaim = (claim) => {
    if (!claim) return;
    setSelectedClaimId(claim.claimId);
    const urls = {};
    (claim.passages || []).forEach((p) => {
      if (p.matched && (p.sourceUrl || p.url)) urls[p.sourceUrl || p.url] = true;
    });
    setHighlightUrls(urls);
    setEvidenceOpen(true);
  };

  const openCluster = (cluster) => {
    if (!cluster) return;
    const urls = {};
    if (cluster.rootUrl) urls[cluster.rootUrl] = true;
    (cluster.sources || []).forEach((s) => {
      if (s?.url) urls[s.url] = true;
    });
    setHighlightUrls(urls);
    setEvidenceOpen(true);
  };

  const toggleBridge = (claimId) => {
    setExpandedBridges((prev) => ({ ...prev, [claimId]: !prev[claimId] }));
  };

  const toggleProbe = (claimId) => {
    setExpandedProbes((prev) => ({ ...prev, [claimId]: !prev[claimId] }));
  };

  const renderPassageText = (text, url) => {
    const hits = selectedPassageHits[url] || [];
    const quotes = hits.map((h) => h.exactQuote).filter(Boolean);
    let segments = quotes.length ? buildHighlightSegments(text, quotes) : null;
    if (quotes.length && !segments) segments = [{ text, hit: true, key: "whole" }];
    if (!segments) return <div className="passage-text">{text}</div>;
    return (
      <div className={`passage-text${hits.length ? " is-hit" : ""}`}>
        {segments.map((s) =>
          s.hit ? (
            <span key={s.key} className="passage-quote">
              {s.text}
            </span>
          ) : (
            <span key={s.key}>{s.text}</span>
          )
        )}
      </div>
    );
  };

  const answerText = synthesisText || researchDocument?.summary || "";
  const pipeline = useMemo(() => derivePipeline(events), [events]);
  const latestTrace = useMemo(() => latestTraceEvent(events), [events]);

  const hasActivity =
    isRunning ||
    (events || []).length > 0 ||
    !!researchDocument ||
    !!synthesisText ||
    (verificationBadges || []).length > 0 ||
    findings.length > 0;

  const showStrip = isRunning;

  const recommendations = researchDocument?.recommendations || [];

  useEffect(() => {
    if (!evidenceOpen || Object.keys(highlightUrls).length === 0) return;
    const t = setTimeout(() => {
      const root = evidenceRef.current;
      if (!root) return;
      const first = root.querySelector(".evidence-source.is-highlighted");
      (first || root).scrollIntoView({ behavior: "smooth", block: "center" });
    }, 90);
    return () => clearTimeout(t);
  }, [evidenceOpen, highlightUrls]);

  const openEvidenceFor = (urls) => {
    const map = {};
    (urls || []).forEach((u) => {
      if (u) map[u] = true;
    });
    setHighlightUrls(map);
    setEvidenceOpen(true);
  };

  const toggleCard = (key) => {
    setExpandedCards((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const renderSourceLink = (src, key, opts = {}) => {
    const url = src?.url || "";
    const domain = src?.domain || hostOf(url);
    const isHot = !!highlightUrls[url];
    const isRoot = !!opts.root;
    const srcPassages = passagesByUrl[url]?.length
      ? passagesByUrl[url]
      : src?.snippet
        ? [{ passageId: "", sourceId: "", text: src.snippet }]
        : [];
    return (
      <div key={key} style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className={`evidence-source${isHot ? " is-highlighted" : ""}`}
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            padding: isRoot ? "10px 12px" : "7px 12px",
            background: isHot ? "rgba(0,212,255,0.1)" : isRoot ? "rgba(0,212,255,0.07)" : "rgba(10,16,28,0.7)",
            border: isHot
              ? "1px solid rgba(0,212,255,0.6)"
              : isRoot
                ? "1px solid rgba(0,212,255,0.45)"
                : "1px solid rgba(56,189,248,0.16)",
            borderRadius: 6,
            textDecoration: "none",
            color: "#cbd5e1",
            fontSize: 10,
            transition: "all 0.2s",
          }}
        >
          <img
            src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=16`}
            alt=""
            width={16}
            height={16}
            style={{ borderRadius: 2, flexShrink: 0 }}
            loading="lazy"
          />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 10, color: "#7dd3fc", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              {isRoot ? `ROOT · ${src?.title || url}` : `↳ ${src?.title || url}`}
            </div>
            <div style={{ fontSize: 8, color: "#64748b", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              {domain}
              {src?.verification ? ` · ${src.verification}` : ""}
              {isRoot ? (opts.independent ? " · independent origin" : " · single-source cluster") : " · derivative"}
            </div>
          </div>
        </a>
        {srcPassages.map((p, pi) => {
          const hits = selectedPassageHits[url] || [];
          const isHitPassage = hits.some((h) => !p.passageId || h.passageId === p.passageId);
          return (
            <div key={`${key}-p-${pi}`} style={{ marginLeft: isRoot ? 0 : 26 }}>
              {p.passageId && (
                <div style={{ fontSize: 7, color: isHitPassage ? "#7dd3fc" : "#64748b", letterSpacing: "0.06em", marginBottom: 2 }}>
                  {p.passageId}
                  {p.sourceId ? ` · ${p.sourceId}` : ""}
                  {isHitPassage ? " · MATCHED QUOTE" : ""}
                </div>
              )}
              {renderPassageText(p.text, url)}
            </div>
          );
        })}
      </div>
    );
  };

  const handleBadgeClick = (finding) => {
    toggleCard(finding._key);
    openEvidenceFor(finding.sourceUrls);
  };

  const imagesForFinding = (finding) => {
    if (finding._images?.length) {
      return finding._images.slice(0, 3).map((img, i) => ({
        key: `live-img-${finding._key}-${i}`,
        url: img.url,
        alt: img.description || img.alt || finding.heading,
      }));
    }
    const urls = new Set(finding.sourceUrls || []);
    const domains = new Set(
      (finding.sourceUrls || []).map((u) => sourceMeta[u]?.domain || hostOf(u))
    );
    return allImages
      .filter(
        (img) =>
          urls.has(img.sourceUrl) ||
          urls.has(img.url) ||
          (img.domain && domains.has(img.domain))
      )
      .slice(0, 3)
      .map((img, i) => ({
        key: `doc-img-${finding._key}-${i}`,
        url: img.url,
        alt: img.alt || img.caption || finding.heading,
      }));
  };

  const handleExport = async (format) => {
    const { downloadDocument } = await import("../lib/exporters.js");
    downloadDocument(researchDocument, format);
  };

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

  const handlePrint = () => {
    const el = document.getElementById("printable-research-doc");
    if (!el) return;
    const restore = previewOpen && previewTab === "doc" ? "block" : "none";
    el.style.display = "block";
    window.print();
    setTimeout(() => {
      el.style.display = restore;
    }, 500);
  };

  const headerStatus = isRunning
    ? { text: "RUNNING", color: "#00d4ff" }
    : isComplete
      ? runPartial || researchDocument?.metrics?.partial
        ? { text: "PARTIAL RUN", color: "#f59e0b" }
        : { text: "COMPLETE", color: "#10b981" }
      : hasActivity
        ? { text: "STOPPED", color: "#ef4444" }
        : null;

  return (
    <section
      className="panel findings-card"
      aria-label="Research findings"
      style={{
        marginTop: 24,
        background: "#0d0d18",
        border: "1px solid #1e1e30",
        borderRadius: 12,
        padding: "20px 24px",
        fontFamily: MONO,
        animation: "fade-up 0.35s ease",
      }}
    >
      {/* Panel header */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          flexWrap: "wrap",
          marginBottom: 16,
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
            PRIMARY
          </div>
          <div
            style={{
              fontSize: 14,
              fontWeight: 700,
              color: "#e2e8f0",
              letterSpacing: "0.06em",
            }}
          >
            RESEARCH FINDINGS
          </div>
        </div>
        {headerStatus && (
          <span
            style={{
              fontFamily: MONO,
              fontSize: 9,
              fontWeight: 700,
              letterSpacing: "0.08em",
              color: headerStatus.color,
              border: `1px solid ${headerStatus.color}55`,
              background: `${headerStatus.color}14`,
              borderRadius: 999,
              padding: "4px 10px",
            }}
          >
            {headerStatus.text}
          </span>
        )}
      </div>

      {!hasActivity && (
        <div
          style={{
            fontSize: 11,
            color: "#64748b",
            lineHeight: 1.7,
            padding: "10px 0 2px",
          }}
        >
          Ask a question above and launch the swarm. Your direct answer, verification score,
          findings, and recommendations will appear here first.
        </div>
      )}

      {/* Live pipeline progress strip */}
      {showStrip && (
        <div
          className="live-strip"
          style={{
            padding: "12px 14px",
            marginBottom: 16,
            borderRadius: 10,
            border: "1px solid rgba(0,212,255,0.22)",
            background: "rgba(5,12,24,0.6)",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              flexWrap: "wrap",
              marginBottom: 10,
            }}
          >
            <span style={{ fontSize: 9, letterSpacing: "0.12em", color: "#00d4ff" }}>
              LIVE PIPELINE
            </span>
            {!processOpen && (
              <button
                onClick={onToggleProcess}
                aria-expanded={false}
                style={{
                  background: "rgba(0,212,255,0.1)",
                  border: "1px solid rgba(0,212,255,0.4)",
                  borderRadius: 6,
                  padding: "5px 10px",
                  fontFamily: MONO,
                  fontSize: 9,
                  fontWeight: 700,
                  letterSpacing: "0.06em",
                  color: "#00d4ff",
                  cursor: "pointer",
                }}
              >
                Inspect live process
              </button>
            )}
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
            {PIPELINE_STEPS.map((step, i) => {
              const status = pipeline[step.key] || "idle";
              return (
                <React.Fragment key={step.key}>
                  {i > 0 && <span style={{ color: "#334155", fontSize: 10 }}>→</span>}
                  <StepPill label={step.label} status={status} />
                </React.Fragment>
              );
            })}
          </div>
          {latestTrace && (
            <div
              style={{
                marginTop: 10,
                fontSize: 10,
                color: "#94a3b8",
                lineHeight: 1.5,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
              aria-live="polite"
            >
              <span style={{ color: "#00d4ff", fontWeight: 700 }}>{latestTrace.agent}</span>
              {" · "}
              {latestTrace.text.length > 110 ? latestTrace.text.slice(0, 110) + "…" : latestTrace.text}
            </div>
          )}
        </div>
      )}

      {/* Direct Answer / Executive Summary */}
      {hasActivity && (
        <div
          className="final-answer-panel"
          style={{
            padding: "16px 18px",
            borderRadius: 10,
            border: "1px solid rgba(168,85,247,0.3)",
            background: "rgba(10,12,26,0.55)",
            marginBottom: 16,
          }}
        >
          <div
            style={{
              fontSize: 10,
              color: "#a855f7",
              letterSpacing: "0.1em",
              marginBottom: 10,
            }}
          >
            ✦ DIRECT ANSWER / EXECUTIVE SUMMARY
          </div>
          {answerText ? (
            <div
              style={{
                fontFamily: "Georgia, serif",
                fontSize: 14,
                color: "#e2e8f0",
                lineHeight: 1.8,
                whiteSpace: "pre-wrap",
              }}
            >
              {answerText}
              {isRunning && (
                <span style={{ opacity: 0.6, animation: "blink 1s infinite" }}>▌</span>
              )}
            </div>
          ) : (
            <div style={{ fontSize: 11, color: "#64748b", lineHeight: 1.7 }}>
              {isRunning
                ? "The synthesizer has not started writing the answer yet. Research is in progress."
                : "No answer was generated for this run."}
            </div>
          )}
        </div>
      )}

      {/* Verification summary bar */}
      {hasActivity && (
        <div
          className="verification-bar"
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 8,
            marginBottom: 18,
          }}
        >
          <StatCell label="VERIFIED" value={counts.VERIFIED} color="#10b981" />
          <StatCell label="PARTIAL" value={counts.PARTIAL} color="#f59e0b" />
          <StatCell label="UNVERIFIED" value={counts.UNVERIFIED} color="#ef4444" />
          <StatCell
            label="TRUST SCORE"
            value={trustScore != null ? `${trustScore}/100` : "—"}
            color={
              trustScore == null ? "#64748b" : trustScore >= 70 ? "#10b981" : trustScore >= 40 ? "#f59e0b" : "#ef4444"
            }
          />
          <StatCell
            label="SOURCE DIVERSITY"
            value={diversity != null ? `${diversity}%` : "—"}
            color={
              diversity == null ? "#64748b" : diversity >= 70 ? "#10b981" : diversity >= 40 ? "#f59e0b" : "#ef4444"
            }
          />
          <StatCell label="TOTAL SOURCES" value={lineageData.totalSources} color="#e2e8f0" />
          <StatCell label="DISTINCT DOMAINS" value={lineageData.distinctDomains} color="#e2e8f0" />
          <StatCell
            label="INDEPENDENT ROOTS"
            value={lineageData.independentRootSources}
            color={lineageData.independentRootSources <= 1 ? "#f59e0b" : "#10b981"}
          />
          <StatCell
            label="DEPENDENCY RATIO"
            value={`${Math.round((Number(lineageData.dependencyRatio) || 0) * 100)}%`}
            color={lineageData.singleSourceDependency ? "#ef4444" : "#10b981"}
          />
        </div>
      )}

      {/* Single-source dependency warning badge */}
      {hasActivity && lineageData.singleSourceDependency && (
        <div
          role="status"
          style={{
            marginBottom: 16,
            padding: "10px 14px",
            borderRadius: 8,
            border: "1px solid rgba(245,158,11,0.55)",
            background: "rgba(245,158,11,0.1)",
            fontSize: 10,
            color: "#fbbf24",
            lineHeight: 1.65,
          }}
        >
          <div style={{ fontWeight: 700 }}>
            ⚠️ {lineageData.dependencyWarning || `Single-Source Echo: ${lineageData.totalSources} sources across ${lineageData.distinctDomains} domains trace to 1 origin`}
          </div>
          <div style={{ color: "#fcd34d" }}>
            {lineageData.independentRootSources} independent root source(s) · {lineageData.distinctDomains} distinct domain(s) · dependency ratio {Math.round((Number(lineageData.dependencyRatio) || 0) * 100)}%
          </div>
          {lineageData.editorGuidance && (
            <div style={{ marginTop: 4, color: "#fde68a" }}>Editor: {lineageData.editorGuidance}</div>
          )}
        </div>
      )}

      {/* Findings list */}
      {hasActivity && (
        <div style={{ marginBottom: 8 }}>
          <div
            style={{
              display: "flex",
              alignItems: "baseline",
              justifyContent: "space-between",
              gap: 8,
              marginBottom: 10,
            }}
          >
            <span style={{ fontSize: 10, color: "#00d4ff", letterSpacing: "0.1em" }}>
              FINDINGS ({findings.length})
            </span>
            <span style={{ fontSize: 9, color: "#64748b" }}>
              Click a badge or source chip to inspect evidence
            </span>
          </div>

          {findings.length === 0 && (
            <div style={{ fontSize: 11, color: "#64748b", lineHeight: 1.7 }}>
              {isRunning
                ? "Waiting for researchers to return findings..."
                : "No findings are available for this run."}
            </div>
          )}

          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {findings.map((f, i) => {
              const b = badgeOf(f.verification);
              const body = f.body || "";
              const isExpanded = !!expandedCards[f._key];
              const isLong = body.length > 300;
              const shownBody = isExpanded || !isLong ? body : body.slice(0, 300).trimEnd() + "…";
              const thumbs = imagesForFinding(f);
              return (
                <article
                  key={f._key}
                  className="finding-card"
                  style={{
                    padding: "14px 16px",
                    borderRadius: 10,
                    border: "1px solid rgba(56,189,248,0.14)",
                    background: "rgba(6,11,22,0.6)",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "flex-start",
                      justifyContent: "space-between",
                      gap: 10,
                      flexWrap: "wrap",
                      marginBottom: 8,
                    }}
                  >
                    <div style={{ flex: "1 1 220px", minWidth: 0 }}>
                      <div style={{ fontSize: 9, color: "#64748b", marginBottom: 2 }}>
                        {String(i + 1).padStart(2, "0")}
                      </div>
                      <div
                        style={{
                          fontSize: 12,
                          fontWeight: 700,
                          color: "#e2e8f0",
                          lineHeight: 1.5,
                          wordBreak: "break-word",
                        }}
                      >
                        {f.heading}
                      </div>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      <button
                        onClick={() => handleBadgeClick(f)}
                        aria-label={`Inspect evidence for ${f.heading}`}
                        style={{
                          fontFamily: MONO,
                          fontSize: 9,
                          fontWeight: 700,
                          letterSpacing: "0.06em",
                          color: b.color,
                          background: b.bg,
                          border: `1px solid ${b.border}`,
                          borderRadius: 999,
                          padding: "4px 10px",
                          cursor: "pointer",
                        }}
                      >
                        {f.verification}
                      </button>
                      {(Array.isArray(f.claims) ? f.claims : []).map((cl) => {
                        const sb = supportBadgeOf(cl.supportType);
                        return (
                          <button
                            key={`${f._key}-${cl.claimId}`}
                            onClick={() => selectClaim(cl)}
                            title={`${cl.claimText || ""} ${cl.flag ? `— ${cl.flag}` : ""}`}
                            style={{
                              fontFamily: MONO,
                              fontSize: 8,
                              fontWeight: 700,
                              letterSpacing: "0.05em",
                              color: sb.color,
                              background: sb.bg,
                              border: `1px solid ${sb.border}`,
                              borderRadius: 999,
                              padding: "4px 9px",
                              cursor: "pointer",
                            }}
                          >
                            {sb.label}
                          </button>
                        );
                      })}
                      <button
                        onClick={() => onViewProcess("trace")}
                        style={{
                          fontFamily: MONO,
                          fontSize: 9,
                          color: "#94a3b8",
                          background: "transparent",
                          border: "1px solid rgba(148,163,184,0.3)",
                          borderRadius: 999,
                          padding: "4px 10px",
                          cursor: "pointer",
                        }}
                      >
                        View process →
                      </button>
                    </div>
                  </div>

                  {body && (
                    <div
                      style={{
                        fontFamily: MONO,
                        fontSize: 11,
                        color: "#cbd5e1",
                        lineHeight: 1.7,
                        whiteSpace: "pre-wrap",
                        wordBreak: "break-word",
                      }}
                    >
                      {shownBody}
                      {isLong && (
                        <button
                          onClick={() => toggleCard(f._key)}
                          style={{
                            background: "transparent",
                            border: "none",
                            color: "#00d4ff",
                            fontFamily: MONO,
                            fontSize: 9,
                            cursor: "pointer",
                            marginLeft: 6,
                            padding: 0,
                          }}
                        >
                          {isExpanded ? "Show less" : "Show more"}
                        </button>
                      )}
                    </div>
                  )}

                  {/* Inline source links */}
                  {f.sourceUrls?.length > 0 && (
                    <div
                      style={{
                        display: "flex",
                        flexWrap: "wrap",
                        gap: 6,
                        marginTop: 10,
                      }}
                    >
                      {f.sourceUrls.slice(0, 8).map((url, j) => {
                        const meta = sourceMeta[url];
                        const label = meta?.domain || hostOf(url);
                        const isHot = !!highlightUrls[url];
                        return (
                          <a
                            key={`${f._key}-src-${j}`}
                            href={url}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() => openEvidenceFor([url])}
                            title={meta?.title || url}
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 5,
                              maxWidth: "100%",
                              padding: "3px 8px",
                              borderRadius: 999,
                              border: `1px solid ${isHot ? "rgba(0,212,255,0.6)" : "rgba(56,189,248,0.22)"}`,
                              background: isHot ? "rgba(0,212,255,0.12)" : "rgba(10,16,28,0.7)",
                              color: "#7dd3fc",
                              fontFamily: MONO,
                              fontSize: 9,
                              textDecoration: "none",
                            }}
                          >
                            <img
                              src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(label)}&sz=16`}
                              alt=""
                              width={12}
                              height={12}
                              style={{ borderRadius: 2, flexShrink: 0 }}
                              loading="lazy"
                            />
                            <span
                              style={{
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                whiteSpace: "nowrap",
                              }}
                            >
                              {label}
                            </span>
                          </a>
                        );
                      })}
                      {f.sourceUrls.length > 8 && (
                        <span style={{ fontSize: 9, color: "#64748b", alignSelf: "center" }}>
                          +{f.sourceUrls.length - 8} more
                        </span>
                      )}
                    </div>
                  )}

                  {/* Image thumbnails */}
                  {thumbs.length > 0 && (
                    <div
                      style={{
                        display: "flex",
                        gap: 8,
                        marginTop: 10,
                        flexWrap: "wrap",
                      }}
                    >
                      {thumbs.map((img) => (
                        <img
                          key={img.key}
                          src={img.url}
                          alt={img.alt}
                          loading="lazy"
                          onError={(e) => {
                            e.currentTarget.style.display = "none";
                          }}
                          style={{
                            width: 96,
                            height: 66,
                            objectFit: "cover",
                            borderRadius: 6,
                            border: "1px solid rgba(56,189,248,0.18)",
                            background: "#0a1220",
                          }}
                        />
                      ))}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </div>
      )}

      {/* Grounded claims: deterministic claim-to-passage support badges + audit */}
      {groundedClaimList.length > 0 && (
        <div style={{ marginTop: 18 }}>
          <div
            style={{
              display: "flex",
              alignItems: "baseline",
              justifyContent: "space-between",
              gap: 8,
              flexWrap: "wrap",
              marginBottom: 8,
            }}
          >
            <span style={{ fontSize: 10, color: "#00d4ff", letterSpacing: "0.1em" }}>
              CLAIM CHECK · GROUNDED CLAIMS ({groundedClaimList.length})
              {needsReviewCount > 0 && (
                <span style={{ color: "#fbbf24", marginLeft: 8 }}>
                  Needs human review: {needsReviewCount}
                </span>
              )}
            </span>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setReviewOnly((v) => !v);
                }}
                aria-pressed={reviewOnly}
                title="Show only claims that need human review"
                style={{
                  fontFamily: MONO,
                  fontSize: 8,
                  fontWeight: 700,
                  letterSpacing: "0.05em",
                  cursor: "pointer",
                  padding: "3px 8px",
                  borderRadius: 999,
                  color: reviewOnly ? "#0a0a15" : "#fbbf24",
                  background: reviewOnly ? "#fbbf24" : "rgba(251,191,36,0.1)",
                  border: "1px solid rgba(251,191,36,0.45)",
                }}
              >
                {reviewOnly ? "SHOW ALL CLAIMS" : `SHOW NEEDS REVIEW (${needsReviewCount})`}
              </button>
              <span style={{ fontSize: 9, color: "#64748b" }}>
                Click a claim or passage chip to highlight its exact passage quote
              </span>
            </div>
          </div>
          {/* Aggregate audit counts + reason breakdown */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              flexWrap: "wrap",
              marginBottom: 10,
              padding: "6px 8px",
              borderRadius: 6,
              border: "1px solid rgba(56,189,248,0.16)",
              background: "rgba(5,10,20,0.45)",
              fontSize: 8,
              color: "#94a3b8",
            }}
          >
            <span style={{ color: "#10b981" }}>VERIFIED {claimAudit.VERIFIED}</span>
            <span style={{ color: "#64748b" }}>·</span>
            <span style={{ color: "#f59e0b" }}>PARTIAL {claimAudit.PARTIAL}</span>
            <span style={{ color: "#64748b" }}>·</span>
            <span style={{ color: "#ef4444" }}>UNVERIFIED {claimAudit.UNVERIFIED}</span>
            <span style={{ color: "#64748b" }}>·</span>
            <span style={{ color: "#fbbf24" }}>DOWNGRADED {claimAudit.downgraded}</span>
            {Object.entries(claimAudit.reasons).map(([code, n]) => (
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
          {reviewOnly && reviewFilteredClaims.length === 0 && (
            <div style={{ fontSize: 10, color: "#64748b", marginBottom: 8 }}>
              No claims need human review.
            </div>
          )}
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {reviewFilteredClaims.map((cl) => {
              const sb = supportBadgeOf(cl.supportType);
              const reasonsCodes = Array.isArray(cl.downgradeReasons) ? cl.downgradeReasons : [];
              const isInference = cl.supportType === "INFERENCE" || cl.requestedSupportType === "INFERENCE";
              // Inference can never show a clean green VERIFIED badge.
              const verdictStatus = isInference ? "PARTIAL" : cl.verification || cl.verificationStatus || "UNVERIFIED";
              const vb = badgeOf(verdictStatus);
              const isSel = selectedClaimId === cl.claimId;
              const premiseN = Number(cl.validPremiseCount ?? (cl.passages || []).filter((p) => p.matched).length ?? 0);
              const sbLabel = cl.supportType === "INFERENCE" ? `INFERENCE (${premiseN} premises)` : sb.label;
              const bridgeOpen = !!expandedBridges[cl.claimId];
              const probeOpen = !!expandedProbes[cl.claimId];
              const probeDisagrees = isProbeDisagreement(cl);
              const probeRuns = Array.isArray(cl.probeAudit?.runs) ? cl.probeAudit.runs : [];
              const bridgeObj = cl.inferenceBridge && typeof cl.inferenceBridge === "object" ? cl.inferenceBridge : null;
              const bridgePremiseIds = bridgeObj && Array.isArray(bridgeObj.premiseIds) ? bridgeObj.premiseIds : [];
              return (
                <article
                  key={cl.claimId}
                  className="grounded-claim"
                  onClick={() => selectClaim(cl)}
                  style={{
                    padding: "10px 12px",
                    borderRadius: 8,
                    border: isSel ? "1px solid rgba(0,212,255,0.6)" : `1px solid ${sb.border}`,
                    background: isSel ? "rgba(0,212,255,0.07)" : "rgba(6,11,22,0.6)",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", marginBottom: 5 }}>
                    <span style={{ fontSize: 8, color: "#64748b", letterSpacing: "0.08em" }}>{cl.claimId}</span>
                    <span
                      style={{
                        fontFamily: MONO,
                        fontSize: 8,
                        fontWeight: 700,
                        letterSpacing: "0.05em",
                        color: vb.color,
                        background: vb.bg,
                        border: `1px solid ${vb.border}`,
                        borderRadius: 999,
                        padding: "3px 8px",
                      }}
                    >
                      {verdictStatus}
                    </span>
                    <span
                      style={{
                        fontFamily: MONO,
                        fontSize: 8,
                        fontWeight: 700,
                        letterSpacing: "0.05em",
                        color: sb.color,
                        background: sb.bg,
                        border: `1px solid ${sb.border}`,
                        borderRadius: 999,
                        padding: "3px 8px",
                      }}
                    >
                      {sbLabel}
                    </span>
                    {isInference && (
                      <span style={{ fontSize: 8, color: "#c084fc" }}>
                        PREMISES {Number(cl.validPremiseCount ?? 0)}/{Number(cl.premiseCount ?? (cl.passages || []).length)}
                      </span>
                    )}
                    <span style={{ fontSize: 8, color: "#64748b" }}>
                      {cl.verifierStatus || cl.verifierStatus === "UNMATCHED" ? cl.verifierStatus : ""}
                      {cl.verifierScore != null ? ` · match ${Math.round(Number(cl.verifierScore) * 100)}%` : ""}
                      {cl.independentRootSources != null ? ` · ${Number(cl.independentRootSources)} indep root(s)` : ""}
                    </span>
                  </div>
                  {/* Probe disagreement chip + expandable Probe Audit */}
                  {probeDisagrees && (
                    <div style={{ marginBottom: 5 }}>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleProbe(cl.claimId);
                        }}
                        aria-expanded={probeOpen}
                        title="Show both counterexample probe runs"
                        style={{
                          fontFamily: MONO,
                          fontSize: 8,
                          fontWeight: 700,
                          letterSpacing: "0.04em",
                          padding: "3px 8px",
                          borderRadius: 999,
                          cursor: "pointer",
                          color: "#fbbf24",
                          background: "rgba(251,191,36,0.12)",
                          border: "1px solid rgba(251,191,36,0.55)",
                        }}
                      >
                        ⚠️ Probe disagreed (2 runs) — human review recommended
                      </button>
                      {probeOpen && (
                        <div
                          style={{
                            marginTop: 5,
                            padding: "8px 10px",
                            borderRadius: 6,
                            border: "1px solid rgba(251,191,36,0.4)",
                            background: "rgba(251,191,36,0.06)",
                          }}
                        >
                          <div style={{ fontFamily: MONO, fontSize: 8, color: "#fbbf24", letterSpacing: "0.06em", marginBottom: 6 }}>
                            PROBE AUDIT · {cl.probeAudit?.agreed ? "AGREED" : "DISAGREED"} ({cl.probeAudit?.agreementScope || "same-model"})
                          </div>
                          <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8 }}>
                            {probeRuns.length === 0 && (
                              <div style={{ fontSize: 9, color: "#64748b" }}>No probe runs recorded.</div>
                            )}
                            {probeRuns.map((run, ri) => (
                              <div
                                key={`${cl.claimId}-probe-${ri}`}
                                style={{
                                  border: "1px solid rgba(148,163,184,0.3)",
                                  borderRadius: 6,
                                  padding: "7px 8px",
                                  background: "rgba(6,11,22,0.55)",
                                }}
                              >
                                <div style={{ fontFamily: MONO, fontSize: 8, color: "#cbd5e1", fontWeight: 700, marginBottom: 4 }}>
                                  {ri === 0 ? "RUN A" : "RUN B"} · {run.model || "unknown model"}
                                </div>
                                <div style={{ fontFamily: MONO, fontSize: 8, color: run.foundCounterexample ? "#ff6b8b" : "#34d399", marginBottom: 4 }}>
                                  Found counterexample: {run.foundCounterexample ? "YES" : "NO"}
                                </div>
                                {run.counterexampleCategory && (
                                  <div style={{ fontFamily: MONO, fontSize: 8, color: "#94a3b8", marginBottom: 4 }}>
                                    Category: {run.counterexampleCategory}
                                  </div>
                                )}
                                {run.counterexampleWorld && (
                                  <div style={{ fontSize: 9, color: "#cbd5e1", lineHeight: 1.5, marginBottom: 4 }}>
                                    <span style={{ color: "#94a3b8" }}>World: </span>
                                    {run.counterexampleWorld}
                                  </div>
                                )}
                                {run.whyConclusionFails && (
                                  <div style={{ fontSize: 9, color: "#cbd5e1", lineHeight: 1.5 }}>
                                    <span style={{ color: "#94a3b8" }}>Why conclusion fails: </span>
                                    {run.whyConclusionFails}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                  {/* Inline downgrade-reason chips (visible, not hover-only) */}
                  {reasonsCodes.length > 0 && (
                    <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginBottom: 5 }}>
                      {reasonsCodes.map((code) => {
                        const cap = CAP_REASONS.has(code);
                        return (
                          <span
                            key={code}
                            title={DOWNGRADE_REASON_LABELS[code] || code}
                            style={{
                              fontFamily: MONO,
                              fontSize: 8,
                              fontWeight: 700,
                              letterSpacing: "0.04em",
                              padding: "2px 6px",
                              borderRadius: 4,
                              color: cap ? "#fbbf24" : "#ff6b8b",
                              background: cap ? "rgba(251,191,36,0.12)" : "rgba(239,68,68,0.12)",
                              border: `1px solid ${cap ? "rgba(251,191,36,0.45)" : "rgba(239,68,68,0.45)"}`,
                            }}
                          >
                            ⚑ {code}
                          </span>
                        );
                      })}
                    </div>
                  )}
                  <div style={{ fontSize: 11, color: "#e2e8f0", lineHeight: 1.55 }}>{cl.claimText}</div>
                  {cl.flag && (
                    <div style={{ fontSize: 9, color: "#ff6b8b", marginTop: 4 }}>⚑ {cl.flag}</div>
                  )}
                  {isInference && (
                    <div style={{ marginTop: 5 }}>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleBridge(cl.claimId);
                        }}
                        style={{
                          fontFamily: MONO,
                          fontSize: 8,
                          fontWeight: 700,
                          color: "#c084fc",
                          background: "rgba(168,85,247,0.1)",
                          border: "1px solid rgba(168,85,247,0.35)",
                          borderRadius: 999,
                          padding: "3px 8px",
                          cursor: "pointer",
                        }}
                      >
                        {bridgeOpen ? "▾ Hide inference bridge" : "▸ Show inference bridge"}
                      </button>
                      {bridgeOpen && (
                        <div
                          style={{
                            fontSize: 9,
                            color: "#cbd5e1",
                            marginTop: 5,
                            lineHeight: 1.55,
                            padding: "7px 9px",
                            borderRadius: 6,
                            border: "1px solid rgba(168,85,247,0.3)",
                            background: "rgba(168,85,247,0.06)",
                          }}
                        >
                          {bridgeObj ? (
                            <>
                              {bridgePremiseIds.length > 0 && (
                                <div style={{ marginBottom: 4 }}>
                                  <div style={{ color: "#c084fc", fontSize: 8, letterSpacing: "0.06em" }}>PREMISE PASSAGES</div>
                                  {bridgePremiseIds.map((pid) => {
                                    const pp = (cl.passages || []).find((p) => p.passageId === pid);
                                    return (
                                      <div key={pid} style={{ marginTop: 2 }}>
                                        <span style={{ color: pp?.matched ? "#7dd3fc" : "#ff6b8b" }}>{pid} {pp?.matched ? "✓" : "✗"}</span>{" "}
                                        {pp ? `“${String(pp.exactQuote || "").slice(0, 180)}”` : "not cited"}
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                              <div>
                                <span style={{ color: "#c084fc", fontSize: 8, letterSpacing: "0.06em" }}>ASSUMPTION: </span>
                                {bridgeObj.bridgeAssumption || "—"}{" "}
                                <span style={{ color: bridgeObj.assumptionGrounded ? "#34d399" : "#ff6b8b" }}>
                                  [{bridgeObj.assumptionGrounded ? "GROUNDED" : "UNGROUNDED"}]
                                </span>
                              </div>
                              {bridgeObj.conclusion && (
                                <div style={{ marginTop: 2 }}>
                                  <span style={{ color: "#c084fc", fontSize: 8, letterSpacing: "0.06em" }}>CONCLUSION: </span>
                                  {bridgeObj.conclusion}
                                </div>
                              )}
                            </>
                          ) : (
                            <div>{cl.inferenceBridge ? `Bridge: ${cl.inferenceBridge}` : "No inference bridge supplied — claim downgraded."}</div>
                          )}
                          {reasonsCodes.length > 0 && (
                            <div style={{ marginTop: 5, color: "#ff6b8b" }}>
                              <span style={{ fontSize: 8, letterSpacing: "0.06em" }}>WHY FLAGGED: </span>
                              {reasonsCodes.map((code) => DOWNGRADE_REASON_LABELS[code] || code).join("; ")}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                  {(cl.passages || []).length > 0 && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 4, marginTop: 6 }}>
                      {cl.passages.map((p, pi) => {
                        const pUrl = p.sourceUrl || p.url || "";
                        if (p.matched) {
                          return (
                            <button
                              key={`${cl.claimId}-p-${pi}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                selectClaim(cl);
                              }}
                              title="Open Evidence drawer and highlight matched span"
                              style={{
                                textAlign: "left",
                                fontFamily: MONO,
                                fontSize: 9,
                                color: "#94a3b8",
                                lineHeight: 1.5,
                                background: "rgba(0,212,255,0.06)",
                                border: "1px solid rgba(0,212,255,0.22)",
                                borderRadius: 5,
                                padding: "4px 6px",
                                cursor: "pointer",
                              }}
                            >
                              <span style={{ color: "#7dd3fc" }}>
                                {p.passageId || "—"} ✓
                              </span>{" "}
                              “{String(p.exactQuote || "").slice(0, 180)}”{" "}
                              {pUrl && <span style={{ color: "#64748b" }}>· {p.domain || hostOf(pUrl)}</span>}{" "}
                              <span style={{ color: "#475569" }}>
                                · match {Math.round(Number(p.matchScore ?? p.similarity ?? 0) * 100)}%
                              </span>
                            </button>
                          );
                        }
                        const explain =
                          p.reason === "EMPTY_QUOTE"
                            ? "Empty quote: no exact quote was supplied for this passage."
                            : p.reason === "QUOTE_TOO_SHORT"
                              ? "Quote too short: needs at least 5 words and 25 characters."
                              : p.reason === "PASSAGE_ID_MISSING"
                                ? `Passage ID missing: ${p.passageId || "none"} is not in the retrieved passage store.`
                                : `Quote not found in this passage (match ${Math.round(Number(p.matchScore ?? p.similarity ?? 0) * 100)}%).`;
                        return (
                          <div
                            key={`${cl.claimId}-p-${pi}`}
                            style={{
                              fontFamily: MONO,
                              fontSize: 9,
                              color: "#ff6b8b",
                              lineHeight: 1.5,
                              background: "rgba(239,68,68,0.06)",
                              border: "1px solid rgba(239,68,68,0.24)",
                              borderRadius: 5,
                              padding: "4px 6px",
                            }}
                          >
                            <span>
                              {p.passageId || "—"} ✗
                            </span>{" "}
                            {explain}
                            {p.exactQuote ? (
                              <div style={{ color: "#94a3b8", marginTop: 2 }}>
                                “{String(p.exactQuote).slice(0, 180)}”
                              </div>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {(cl.provenanceClusters || []).length > 0 && (
                    <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginTop: 6 }}>
                      {cl.provenanceClusters.map((pc, pci) => (
                        <button
                          key={`${cl.claimId}-pc-${pci}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            openCluster(pc);
                          }}
                          title="Open provenance cluster (root vs derivatives)"
                          style={{
                            fontFamily: MONO,
                            fontSize: 8,
                            color: pc.independent ? "#34d399" : "#fbbf24",
                            background: pc.independent ? "rgba(16,185,129,0.1)" : "rgba(251,191,36,0.1)",
                            border: `1px solid ${pc.independent ? "rgba(16,185,129,0.4)" : "rgba(251,191,36,0.4)"}`,
                            borderRadius: 999,
                            padding: "3px 8px",
                            cursor: "pointer",
                          }}
                        >
                          ◇ {(pc.rootDomain || hostOf(pc.rootUrl) || "unknown").toUpperCase()} ·{" "}
                          {pc.independent ? "INDEPENDENT ROOT" : "SINGLE-SOURCE"} · {(pc.sources || []).length} derivative(s)
                        </button>
                      ))}
                    </div>
                  )}
                  <div style={{ fontSize: 8, color: "#475569", marginTop: 4 }}>
                    {cl.verifierDetail || cl.verifierStatus}
                    {cl.provenanceCapped && cl.provenanceNote ? ` · ${cl.provenanceNote}` : ""}
                  </div>
                  {cl.auditNote && (
                    <div style={{ fontSize: 8, color: "#64748b", marginTop: 3, lineHeight: 1.5, fontStyle: "italic" }}>
                      Audit: {cl.auditNote}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </div>
      )}

      {/* Recommendations */}
      {recommendations.length > 0 && (
        <div style={{ marginTop: 18 }}>
          <div
            style={{
              fontSize: 10,
              color: "#a855f7",
              letterSpacing: "0.1em",
              marginBottom: 10,
            }}
          >
            RECOMMENDATIONS ({recommendations.length})
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {recommendations.map((r, i) => {
              const pColor = PRIORITY_STYLES[r.priority] || "#94a3b8";
              return (
                <article
                  key={i}
                  style={{
                    padding: "12px 16px",
                    borderRadius: 10,
                    border: "1px solid rgba(168,85,247,0.2)",
                    background: "rgba(6,11,22,0.6)",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "flex-start",
                      justifyContent: "space-between",
                      gap: 8,
                      flexWrap: "wrap",
                      marginBottom: 4,
                    }}
                  >
                    <span style={{ fontSize: 11, fontWeight: 700, color: "#e2e8f0", lineHeight: 1.5 }}>
                      {r.title}
                    </span>
                    <span
                      style={{
                        fontSize: 8,
                        fontWeight: 700,
                        letterSpacing: "0.08em",
                        color: pColor,
                        border: `1px solid ${pColor}55`,
                        background: `${pColor}14`,
                        borderRadius: 999,
                        padding: "3px 8px",
                        flexShrink: 0,
                      }}
                    >
                      {r.priority}
                    </span>
                  </div>
                  {r.rationale && (
                    <div style={{ fontSize: 10, color: "#94a3b8", lineHeight: 1.65 }}>
                      {r.rationale}
                    </div>
                  )}
                  {r.nextSteps?.length > 0 && (
                    <ul
                      style={{
                        marginTop: 6,
                        paddingLeft: 16,
                        fontSize: 10,
                        color: "#94a3b8",
                        lineHeight: 1.6,
                      }}
                    >
                      {r.nextSteps.map((ns, j) => (
                        <li key={j}>{ns}</li>
                      ))}
                    </ul>
                  )}
                </article>
              );
            })}
          </div>
        </div>
      )}

      {/* Evidence & Sources (collapsible) */}
      {(sources.length > 0 ||
        images.length > 0 ||
        verificationBadges.length > 0 ||
        researchDocument?.sources?.length > 0) && (
        <div
          ref={evidenceRef}
          className="evidence-panel"
          style={{
            marginTop: 18,
            padding: evidenceOpen ? "14px 16px" : "10px 14px",
            borderRadius: 10,
            border: "1px solid rgba(56,189,248,0.16)",
            background: "rgba(6,11,22,0.5)",
          }}
        >
          <button
            onClick={() => setEvidenceOpen((o) => !o)}
            aria-expanded={evidenceOpen}
            style={{
              width: "100%",
              background: "transparent",
              border: "none",
              padding: 0,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              cursor: "pointer",
              fontFamily: MONO,
              color: "#00d4ff",
              fontSize: 10,
              letterSpacing: "0.1em",
            }}
          >
            <span>{evidenceOpen ? "▼" : "▶"} EVIDENCE &amp; SOURCES</span>
            <span style={{ color: "#64748b", fontSize: 9 }}>
              {(researchDocument?.sources?.length || sources.length)} sources
              {allImages.length > 0 ? ` · ${allImages.length} images` : ""}
            </span>
          </button>

          {evidenceOpen && (
            <div style={{ marginTop: 14 }}>
              {echoChamber && (
                <div
                  style={{
                    marginBottom: 12,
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

              {verificationBadges.length > 0 && (
                <div style={{ marginBottom: 14 }}>
                  <div
                    style={{
                      fontSize: 9,
                      color: "#64748b",
                      marginBottom: 8,
                      letterSpacing: "0.08em",
                    }}
                  >
                    VERIFICATION CHECKS ({verificationBadges.length})
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                    {verificationBadges.map((badge, i) => {
                      const b = badgeOf(badge.status);
                      return (
                        <div
                          key={i}
                          style={{
                            padding: "4px 8px",
                            borderRadius: 4,
                            fontSize: 9,
                            display: "inline-block",
                            background: b.bg,
                            color: b.color,
                            maxWidth: "100%",
                            wordBreak: "break-word",
                          }}
                          title={badge.detail || ""}
                        >
                          {badge.status}: {badge.claim}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {(researchDocument?.sources?.length > 0 || sources.length > 0) && (
                <div style={{ marginBottom: 14 }}>
                  <div
                    style={{
                      fontSize: 9,
                      color: "#64748b",
                      marginBottom: 8,
                      letterSpacing: "0.08em",
                    }}
                  >
                    SOURCES ({researchDocument?.sources?.length || sources.length})
                  </div>
                  {lineageData.clusters.length > 0 ? (
                    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                      {lineageData.clusters.map((cluster, ci) => {
                        const allSources = lineageData.sourceList;
                        const rootMeta =
                          allSources.find((s) => s.url === cluster.rootUrl) || {
                            title: cluster.rootClaimOrSource,
                            url: cluster.rootUrl,
                            domain: cluster.rootDomain || hostOf(cluster.rootUrl),
                          };
                        return (
                          <div
                            key={`cluster-${ci}`}
                            style={{
                              border: "1px solid rgba(56,189,248,0.22)",
                              borderRadius: 8,
                              padding: 8,
                              background: "rgba(5,10,20,0.4)",
                            }}
                          >
                            <div
                              style={{
                                fontSize: 8,
                                color: "#64748b",
                                letterSpacing: "0.08em",
                                marginBottom: 6,
                              }}
                            >
                              PROVENANCE CLUSTER {ci + 1} · {cluster.independent ? "INDEPENDENT ROOT" : "SINGLE-SOURCE"} ·{" "}
                              {1 + (cluster.sources?.length || 0)} source(s)
                            </div>
                            {renderSourceLink(rootMeta, `root-${ci}`, {
                              root: true,
                              independent: cluster.independent,
                            })}
                            {(cluster.sources || []).length > 0 && (
                              <div
                                style={{
                                  display: "flex",
                                  flexDirection: "column",
                                  gap: 6,
                                  marginTop: 6,
                                  marginLeft: 18,
                                  paddingLeft: 10,
                                  borderLeft: "1px dashed rgba(56,189,248,0.25)",
                                }}
                              >
                                {(cluster.sources || []).map((s, si) => {
                                  const meta = lineageData.sourceList.find((x) => x.url === s.url) || s;
                                  return renderSourceLink(meta, `der-${ci}-${si}`);
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                      {(() => {
                        const clustered = new Set();
                        lineageData.clusters.forEach((c) => {
                          if (c.rootUrl) clustered.add(c.rootUrl);
                          (c.sources || []).forEach((s) => s.url && clustered.add(s.url));
                        });
                        return lineageData.sourceList
                          .filter((s) => s.url && !clustered.has(s.url))
                          .map((src, i) => renderSourceLink(src, `src-extra-${i}`));
                      })()}
                    </div>
                  ) : (
                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                      {lineageData.sourceList.map((src, i) => renderSourceLink(src, `src-${i}`))}
                    </div>
                  )}
                </div>
              )}

              {allImages.length > 0 && (
                <div>
                  <div
                    style={{
                      fontSize: 9,
                      color: "#64748b",
                      marginBottom: 8,
                      letterSpacing: "0.08em",
                    }}
                  >
                    IMAGES ({allImages.length})
                  </div>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fill, minmax(120px, 1fr))",
                      gap: 10,
                    }}
                  >
                    {allImages.map((img, i) => (
                      <div
                        key={`${img.url}-${i}`}
                        style={{
                          background: "rgba(10,16,28,0.7)",
                          border: "1px solid rgba(56,189,248,0.16)",
                          borderRadius: 8,
                          overflow: "hidden",
                        }}
                      >
                        <img
                          src={img.url}
                          alt={img.alt || img.description || img.caption || "Research image"}
                          loading="lazy"
                          onError={(e) => {
                            e.currentTarget.style.display = "none";
                          }}
                          style={{
                            width: "100%",
                            height: 84,
                            objectFit: "cover",
                            display: "block",
                          }}
                        />
                        {(img.caption || img.description) && (
                          <div
                            style={{
                              padding: "6px 8px",
                              fontSize: 8,
                              color: "#94a3b8",
                              lineHeight: 1.4,
                            }}
                          >
                            {(img.caption || img.description).slice(0, 80)}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Export toolbar */}
      {researchDocument && (
        <div
          className="export-toolbar"
          style={{
            marginTop: 18,
            paddingTop: 14,
            borderTop: "1px solid rgba(56,189,248,0.14)",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 10,
            }}
          >
            <span
              style={{
                fontSize: 10,
                color: "#00d4ff",
                letterSpacing: "0.1em",
                fontWeight: 700,
              }}
            >
              EXPORT REPORT
            </span>
            <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
              {[
                { value: "md", label: "MD" },
                { value: "json", label: "JSON" },
                { value: "xml", label: "XML" },
                { value: "html", label: "HTML" },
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
                PDF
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
          </div>

          {/* Office pack toolbar */}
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
            <span style={{ fontSize: 10, color: "#a855f7", letterSpacing: "0.1em", fontWeight: 700 }}>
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
                    title={officeReady ? `Download ${b.label}` : isComplete ? "No findings to export" : "Available when the run completes"}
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
              <button
                onClick={() => {
                  setPreviewOpen(true);
                  setPreviewTab("office");
                }}
                style={{
                  background: previewOpen && previewTab === "office" ? "rgba(168,85,247,0.2)" : "transparent",
                  color: previewOpen && previewTab === "office" ? "#d8b4fe" : "#94a3b8",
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
                PREVIEW TABLES / SLIDES
              </button>
            </div>
          </div>
          {officeError && (
            <div style={{ marginTop: 8, fontFamily: MONO, fontSize: 10, color: "#ff6b8b" }} role="alert">
              {officeError}
            </div>
          )}
          {effectiveOfficeDoc && !officeReady && (
            <div style={{ marginTop: 8, fontFamily: MONO, fontSize: 9, color: "#64748b" }}>
              Office exports unlock when the run completes with at least one finding.
            </div>
          )}

          {/* Preview sub-tabs */}
          {previewOpen && (
            <div style={{ display: "flex", gap: 6, marginTop: 14 }}>
              {[
                { value: "doc", label: "DOCUMENT" },
                { value: "office", label: "TABLES & SLIDES" },
              ].map((t) => {
                const active = previewTab === t.value;
                return (
                  <button
                    key={t.value}
                    onClick={() => setPreviewTab(t.value)}
                    style={{
                      background: active ? "rgba(0,212,255,0.16)" : "transparent",
                      color: active ? "#00d4ff" : "#94a3b8",
                      border: active ? "1px solid rgba(0,212,255,0.4)" : "1px solid rgba(148,163,184,0.25)",
                      borderRadius: 6,
                      padding: "5px 10px",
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
          )}

          {/* Office preview: claims matrix + deck outline */}
          {previewOpen && previewTab === "office" && effectiveOfficeDoc && (
            <div
              style={{
                marginTop: 12,
                background: "#f8fafc",
                color: "#0f172a",
                padding: 20,
                borderRadius: 8,
                fontFamily: "'Segoe UI', Arial, sans-serif",
                fontSize: 12,
                overflowX: "auto",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
                <strong style={{ fontSize: 15, color: "#0b2239" }}>Office Pack Preview</strong>
                <span style={{ fontSize: 10, color: "#475569", fontFamily: MONO }}>
                  {effectiveOfficeDoc.findings.length} findings · {effectiveOfficeDoc.sources.length} sources · {effectiveOfficeDoc.matrix.length} matrix rows
                </span>
              </div>
              {officeWarn && (
                <div style={{ background: "#fef3c7", border: "1px solid #f59e0b", color: "#92400e", padding: "6px 10px", borderRadius: 4, marginBottom: 12, fontWeight: 700 }}>
                  ⚠ {officeWarn}
                </div>
              )}
              <div style={{ fontFamily: MONO, fontSize: 9, letterSpacing: "0.08em", color: "#475569", marginBottom: 6 }}>
                EXCEL — CLAIMS MATRIX SHEET
              </div>
              <div style={{ overflowX: "auto", marginBottom: 16 }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11 }}>
                  <thead>
                    <tr style={{ background: "#0b2239", color: "#fff" }}>
                      {["Claim", "Status", "Impact", "Priority", "Conf.", "Next Step"].map((h) => (
                        <th key={h} style={{ textAlign: "left", padding: "5px 8px", fontWeight: 600 }}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {(effectiveOfficeDoc.matrix.length ? effectiveOfficeDoc.matrix : []).map((m, i) => {
                      const status = effectiveOfficeDoc.findings[i]?.status || "UNVERIFIED";
                      const bg = status === "VERIFIED" ? "#c6efce" : status === "PARTIAL" ? "#ffeb9c" : "#ffc7ce";
                      const fg = status === "VERIFIED" ? "#006100" : status === "PARTIAL" ? "#9c5700" : "#9c0006";
                      return (
                        <tr key={i} style={{ borderBottom: "1px solid #e2e8f0" }}>
                          <td style={{ padding: "5px 8px" }}>{m.initiativeOrClaim}</td>
                          <td style={{ padding: "5px 8px" }}><span style={{ background: bg, color: fg, fontWeight: 700, padding: "1px 6px", borderRadius: 3 }}>{status}</span></td>
                          <td style={{ padding: "5px 8px" }}>{m.impact}</td>
                          <td style={{ padding: "5px 8px" }}>{m.priority}</td>
                          <td style={{ padding: "5px 8px" }}>{m.confidence}</td>
                          <td style={{ padding: "5px 8px" }}>{m.nextStep}</td>
                        </tr>
                      );
                    })}
                    {effectiveOfficeDoc.matrix.length === 0 && (
                      <tr><td colSpan={6} style={{ padding: "8px", color: "#64748b" }}>No matrix rows yet.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
              <div style={{ fontFamily: MONO, fontSize: 9, letterSpacing: "0.08em", color: "#475569", marginBottom: 6 }}>
                POWERPOINT — DECK OUTLINE (16:9, speaker notes on every slide)
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 8 }}>
                {deckOutline(effectiveOfficeDoc).map((s, i) => (
                  <div key={i} style={{ background: "#0b1220", color: "#e2e8f0", borderRadius: 6, padding: "8px 10px", border: "1px solid #1e3a5f" }}>
                    <div style={{ fontSize: 8, color: "#22d3ee", fontFamily: MONO, letterSpacing: "0.08em", marginBottom: 3 }}>SLIDE {i + 1}</div>
                    <div style={{ fontWeight: 700, fontSize: 12, marginBottom: 2 }}>{s.title}</div>
                    <div style={{ fontSize: 10, color: "#94a3b8" }}>{s.detail}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Document Preview (hidden until preview or print) */}
          <div
            id="printable-research-doc"
            style={{
              display: previewOpen && previewTab === "doc" ? "block" : "none",
              marginTop: 14,
              background: "#fff",
              color: "#000",
              padding: 24,
              borderRadius: 8,
              fontFamily: "Georgia, serif",
              fontSize: 13,
              lineHeight: 1.7,
              overflowX: "auto",
            }}
          >
            <h1
              style={{
                fontFamily: MONO,
                fontSize: 20,
                color: "#000",
                borderBottom: "2px solid #00d4ff",
                paddingBottom: 8,
              }}
            >
              Research Report
            </h1>
            <div
              style={{
                fontSize: 11,
                color: "#555",
                marginBottom: 20,
                fontFamily: MONO,
              }}
            >
              <strong>Question:</strong> {researchDocument.question}
              <br />
              <strong>Generated:</strong> {researchDocument.generatedAt}
              <br />
              <strong>Model:</strong> {researchDocument.model}
              <br />
              <strong>Source Diversity Score:</strong>{" "}
              {researchDocument.metrics.sourceDiversityScore}/100
              <br />
              <strong>Total Latency:</strong> {researchDocument.metrics.totalLatencyMs}ms |{" "}
              <strong>Total Tokens:</strong> {researchDocument.metrics.totalTokens}
              <br />
              <strong>Total Sources:</strong> {lineageData.totalSources} | <strong>Distinct Domains:</strong>{" "}
              {lineageData.distinctDomains} | <strong>Independent Root Sources:</strong> {lineageData.independentRootSources} |{" "}
              <strong>Dependency Ratio:</strong> {Math.round((Number(lineageData.dependencyRatio) || 0) * 100)}%
            </div>

            {lineageData.singleSourceDependency && (
              <div
                style={{
                  border: "1px solid #b45309",
                  background: "#fff4d6",
                  color: "#7c2d12",
                  borderRadius: 6,
                  padding: "10px 12px",
                  marginBottom: 16,
                  fontFamily: MONO,
                  fontSize: 11,
                }}
              >
                <strong>⚠️ Single-Source Echo Warning</strong>
                <div>{lineageData.dependencyWarning}</div>
                {lineageData.editorGuidance && <div><em>{lineageData.editorGuidance}</em></div>}
              </div>
            )}

            {researchDocument.summary && (
              <>
                <h2
                  style={{
                    fontFamily: MONO,
                    fontSize: 14,
                    color: "#000",
                    marginTop: 16,
                    borderBottom: "1px solid #ccc",
                    paddingBottom: 4,
                  }}
                >
                  Executive Summary
                </h2>
                <p style={{ whiteSpace: "pre-wrap" }}>{researchDocument.summary}</p>
              </>
            )}

            {researchDocument.findings?.length > 0 && (
              <>
                <h2
                  style={{
                    fontFamily: MONO,
                    fontSize: 14,
                    color: "#000",
                    marginTop: 16,
                    borderBottom: "1px solid #ccc",
                    paddingBottom: 4,
                  }}
                >
                  Key Findings
                </h2>
                {researchDocument.findings.map((f, i) => (
                  <div
                    key={i}
                    className="finding"
                    style={{
                      marginBottom: 16,
                      padding: "12px 16px",
                      background: "#f8f9fa",
                      borderRadius: 6,
                      borderLeft: "3px solid #00d4ff",
                    }}
                  >
                    <h3
                      style={{
                        fontFamily: MONO,
                        fontSize: 12,
                        color: "#000",
                        marginBottom: 6,
                      }}
                    >
                      {f.heading} {f.verification === "VERIFIED" ? "✅" : f.verification === "PARTIAL" ? "⚠️" : "❌"}{" "}
                      {f.verification}
                    </h3>
                    <p style={{ whiteSpace: "pre-wrap", fontSize: 12 }}>{f.body}</p>
                    {f.sourceUrls?.length > 0 && (
                      <div style={{ fontSize: 10, color: "#555", marginTop: 6, wordBreak: "break-all" }}>
                        <strong>Sources:</strong>{" "}
                        {f.sourceUrls.map((u, j) => (
                          <span key={j}>
                            <a href={u} target="_blank" rel="noopener noreferrer" style={{ color: "#00d4ff" }}>
                              {u}
                            </a>
                            {j < f.sourceUrls.length - 1 ? ", " : ""}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </>
            )}

            {researchDocument.images?.length > 0 && (
              <>
                <h2
                  style={{
                    fontFamily: MONO,
                    fontSize: 14,
                    color: "#000",
                    marginTop: 16,
                    borderBottom: "1px solid #ccc",
                    paddingBottom: 4,
                  }}
                >
                  Factual Images
                </h2>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))",
                    gap: 12,
                    marginBottom: 16,
                  }}
                >
                  {researchDocument.images.map((img, i) => (
                    <div key={i} style={{ background: "#f8f9fa", borderRadius: 6, overflow: "hidden" }}>
                      <img
                        src={img.url}
                        alt={img.alt}
                        style={{ width: "100%", height: 150, objectFit: "cover" }}
                        loading="lazy"
                      />
                      <div style={{ padding: "6px 8px", fontSize: 9, color: "#555" }}>
                        {img.caption} —{" "}
                        <a href={img.sourceUrl} target="_blank" rel="noopener noreferrer" style={{ color: "#00d4ff" }}>
                          {img.domain}
                        </a>
                        {img.license && ` — ${img.license}`}
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}

            {researchDocument.sources?.length > 0 && (
              <>
                <h2
                  style={{
                    fontFamily: MONO,
                    fontSize: 14,
                    color: "#000",
                    marginTop: 16,
                    borderBottom: "1px solid #ccc",
                    paddingBottom: 4,
                  }}
                >
                  Sources
                </h2>
                {researchDocument.sources.map((s, i) => (
                  <div
                    key={i}
                    style={{
                      marginBottom: 8,
                      padding: "8px 12px",
                      background: "#f8f9fa",
                      borderRadius: 4,
                      fontSize: 11,
                    }}
                  >
                    <a
                      href={s.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ color: "#00d4ff", fontWeight: 700 }}
                    >
                      {s.title}
                    </a>
                    <span style={{ color: "#555", marginLeft: 8, fontSize: 9 }}>
                      {s.domain} —{" "}
                      {s.verification === "VERIFIED"
                        ? "✅ VERIFIED"
                        : s.verification === "PARTIAL"
                          ? "⚠️ PARTIAL"
                          : "❌ UNVERIFIED"}
                    </span>
                    <p style={{ fontSize: 10, color: "#666", marginTop: 4, whiteSpace: "pre-wrap" }}>
                      {(s.snippet || "").slice(0, 200)}
                    </p>
                  </div>
                ))}
              </>
            )}

            {lineageData.clusters.length > 0 && (
              <>
                <h2
                  style={{
                    fontFamily: MONO,
                    fontSize: 14,
                    color: "#000",
                    marginTop: 16,
                    borderBottom: "1px solid #ccc",
                    paddingBottom: 4,
                  }}
                >
                  Source Lineage
                </h2>
                {lineageData.clusters.map((c, i) => (
                  <div key={`print-lineage-${i}`} style={{ marginBottom: 8, fontSize: 11 }}>
                    <div>
                      <strong>Cluster {i + 1}: {c.rootClaimOrSource}</strong> ({c.independent ? "independent root" : "single-source cluster"})
                    </div>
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

            {researchDocument.recommendations?.length > 0 && (
              <>
                <h2
                  style={{
                    fontFamily: MONO,
                    fontSize: 14,
                    color: "#000",
                    marginTop: 16,
                    borderBottom: "1px solid #ccc",
                    paddingBottom: 4,
                  }}
                >
                  Recommendations
                </h2>
                {researchDocument.recommendations.map((r, i) => (
                  <div
                    key={i}
                    style={{
                      marginBottom: 12,
                      padding: "12px 16px",
                      background: "#f8f9fa",
                      borderRadius: 6,
                      borderLeft: "3px solid #a855f7",
                    }}
                  >
                    <h4
                      style={{
                        fontFamily: MONO,
                        fontSize: 12,
                        color: "#000",
                        marginBottom: 4,
                      }}
                    >
                      {r.title}{" "}
                      <span style={{ fontSize: 9, color: "#ff6b35" }}>[{r.priority}]</span>
                    </h4>
                    <p style={{ fontSize: 11, whiteSpace: "pre-wrap" }}>{r.rationale}</p>
                    {r.nextSteps?.length > 0 && (
                      <ul style={{ fontSize: 10, marginTop: 6, paddingLeft: 16 }}>
                        {r.nextSteps.map((ns, j) => (
                          <li key={j} style={{ marginBottom: 2 }}>
                            {ns}
                          </li>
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
    </section>
  );
}
