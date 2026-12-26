// Shared OfficeDocumentPackage schema (zod) + deterministic builders.
// Used by the backend (Netlify function) and the frontend (exporters, preview).
import { z } from "zod";
import { claimGroundingRows } from "./grounding.js";

export const LOW_DIVERSITY_WARNING =
  "Low source diversity — verify independently before publishing.";

const str = z.string().catch("");
const strArr = z.array(z.string()).catch([]);
const VERDICTS = ["VERIFIED", "PARTIAL", "UNVERIFIED"];
const LEVELS = ["LOW", "MEDIUM", "HIGH"];
const LEVELS_SHORT = ["LOW", "MED", "HIGH"];
const PRIORITIES = ["P1", "P2", "P3"];
const CLASSIFICATIONS = ["INTERNAL", "PUBLIC", "DRAFT"];

const enumOf = (values, fallback) =>
  z.preprocess(
    (v) => {
      const s = String(v ?? "").trim().toUpperCase();
      if (values.includes(s)) return s;
      if (s === "MED") return values.includes("MEDIUM") ? "MEDIUM" : "MED";
      if (s === "MEDIUM") return values.includes("MED") ? "MED" : "MEDIUM";
      if (s === "HIGH" || s === "P1") return values.includes(s) ? s : fallback;
      return fallback;
    },
    z.enum(values)
  ).catch(fallback);

const EvidenceSchema = z.object({
  title: str.default(""),
  url: str.default(""),
  domain: str.default(""),
  snippet: str.default(""),
});

const ImageSchema = z.object({
  url: str.default(""),
  caption: str.default(""),
  sourceUrl: str.default(""),
});

const FindingSchema = z.object({
  id: str.default(""),
  claim: str.default(""),
  detail: str.default(""),
  status: enumOf(VERDICTS, "UNVERIFIED"),
  impact: enumOf(LEVELS, "MEDIUM"),
  supportType: str.default(""),
  downgradeReasons: strArr,
  quoteMatchScore: z.coerce.number().catch(0),
  independentRootSources: z.coerce.number().catch(0),
  needsHumanReview: z.coerce.boolean().catch(false),
  reviewReason: str.default(""),
  probeAgreement: str.default(""),
  probeRunAFound: str.default(""),
  probeRunBFound: str.default(""),
  evidence: z.array(EvidenceSchema).catch([]),
  images: z.array(ImageSchema).catch([]).optional(),
});

const MatrixRowSchema = z.object({
  initiativeOrClaim: str.default(""),
  effort: enumOf(LEVELS_SHORT, "MED"),
  impact: enumOf(LEVELS_SHORT, "MED"),
  confidence: z.coerce.number().catch(0),
  owner: str.default(""),
  priority: enumOf(PRIORITIES, "P3"),
  nextStep: str.default(""),
});

const RiskRowSchema = z.object({
  risk: str.default(""),
  likelihood: enumOf(LEVELS_SHORT, "MED"),
  severity: enumOf(LEVELS_SHORT, "MED"),
  mitigation: str.default(""),
});

const RecommendationSchema = z.object({
  title: str.default(""),
  rationale: str.default(""),
  priority: enumOf(LEVELS, "MEDIUM"),
  nextSteps: strArr,
});

const GroundingRowSchema = z.object({
  claimId: str.default(""),
  claimText: str.default(""),
  passageId: str.default(""),
  exactQuote: str.default(""),
  sourceUrl: str.default(""),
  supportType: str.default(""),
  verification: str.default(""),
  badge: str.default(""),
  downgradeReasons: strArr,
  downgradeReasonText: str.default(""),
  independentRootSources: z.coerce.number().catch(0),
  inferenceBridge: str.default(""),
  auditNote: str.default(""),
  verifierStatus: str.default(""),
  matchScore: z.coerce.number().catch(0),
  flag: str.default(""),
  needsHumanReview: z.coerce.boolean().catch(false),
  reviewReason: str.default(""),
  probeAudit: z.any().optional(),
  probeAgreement: str.default(""),
  probeAgreementScope: str.default(""),
  probeRunAModel: str.default(""),
  probeRunAFound: str.default(""),
  probeRunBModel: str.default(""),
  probeRunBFound: str.default(""),
});

const SourceSchema = z.object({
  id: str.default(""),
  title: str.default(""),
  url: str.default(""),
  domain: str.default(""),
  rootDomain: str.default(""),
  canonicalUrl: str.default(""),
  publishedAt: str.default(""),
  citedUrls: strArr,
  outboundLinks: strArr,
  quotedStrings: strArr,
  snippet: str.default(""),
  verification: enumOf(VERDICTS, "UNVERIFIED"),
});

const DEFAULT_LINEAGE = {
  totalSources: 0,
  distinctDomains: 0,
  independentRootSources: 0,
  dependencyRatio: 0,
  singleSourceEcho: false,
  singleSourceDependency: false,
  dependencyWarning: "",
  editorGuidance: "",
};

const LineageSourceSchema = z.object({
  title: str.default(""),
  url: str.default(""),
  domain: str.default(""),
  rootDomain: str.default(""),
  canonicalUrl: str.default(""),
  publishedAt: str.default(""),
  role: str.default(""),
  rootOrigin: z.boolean().catch(false),
});

const LineageClusterSchema = z.object({
  rootClaimOrSource: str.default(""),
  rootUrl: str.default(""),
  rootDomain: str.default(""),
  rootTitle: str.default(""),
  rootPublishedAt: str.default(""),
  rootOrigin: z.boolean().catch(true),
  rootRole: str.default("root"),
  rootBasis: str.default(""),
  rootHasPrimaryEvidence: z.boolean().catch(false),
  hasPrimaryEvidence: z.boolean().catch(false),
  earliestPublishedAt: str.default(""),
  latestPublishedAt: str.default(""),
  clusterSize: z.coerce.number().catch(0),
  sources: z.array(LineageSourceSchema).catch([]),
  independent: z.boolean().catch(false),
});

const LineageSchema = z
  .object({
    totalSources: z.coerce.number().catch(0),
    distinctDomains: z.coerce.number().catch(0),
    independentRootSources: z.coerce.number().catch(0),
    dependencyRatio: z.coerce.number().catch(0),
    singleSourceEcho: z.coerce.boolean().catch(false),
    singleSourceDependency: z.coerce.boolean().catch(false),
    dependencyWarning: str.default(""),
    editorGuidance: str.default(""),
  })
  .catch({ ...DEFAULT_LINEAGE });

const MetricsSchema = z
  .object({
    totalLatencyMs: z.coerce.number().catch(0),
    totalTokens: z.coerce.number().catch(0),
    perAgentLatencyMs: z.record(z.string(), z.coerce.number()).catch({}),
    domains: strArr,
    model: str.default(""),
    totalSources: z.coerce.number().catch(0),
    distinctDomains: z.coerce.number().catch(0),
    independentRootSources: z.coerce.number().catch(0),
    dependencyRatio: z.coerce.number().catch(0),
    singleSourceEcho: z.coerce.boolean().catch(false),
    singleSourceDependency: z.coerce.boolean().catch(false),
    dependencyWarning: str.default(""),
    editorGuidance: str.default(""),
    highQuality: z.coerce.boolean().catch(false),
  })
  .catch({ totalLatencyMs: 0, totalTokens: 0, perAgentLatencyMs: {}, domains: [], model: "", highQuality: false });

export const OfficeDocSchema = z.object({
  meta: z
    .object({
      title: str.default("Research Brief"),
      question: str.default(""),
      generatedAt: str.default(""),
      model: str.default(""),
      classification: enumOf(CLASSIFICATIONS, "INTERNAL"),
    })
    .catch({ title: "Research Brief", question: "", generatedAt: "", model: "", classification: "INTERNAL" }),
  executiveSummary: z
    .object({
      bottomLine: str.default(""),
      keyTakeaways: strArr,
      confidenceScore: z.coerce.number().catch(0),
      sourceDiversityScore: z.coerce.number().catch(0),
      verdict: enumOf(VERDICTS, "UNVERIFIED"),
    })
    .catch({ bottomLine: "", keyTakeaways: [], confidenceScore: 0, sourceDiversityScore: 0, verdict: "UNVERIFIED" }),
  findings: z.array(FindingSchema).catch([]),
  matrix: z.array(MatrixRowSchema).catch([]),
  riskRegister: z.array(RiskRowSchema).catch([]),
  recommendations: z.array(RecommendationSchema).catch([]),
  sources: z.array(SourceSchema).catch([]),
  lineageClusters: z.array(LineageClusterSchema).catch([]),
  grounding: z.array(GroundingRowSchema).catch([]),
  lineage: LineageSchema,
  metrics: MetricsSchema.optional(),
});

// Schema for the optional LLM "Document Architect" extras (validated before merge).
export const OfficeExtrasSchema = z.object({
  bottomLine: str.optional(),
  keyTakeaways: z.array(z.string()).optional(),
  matrix: z
    .array(
      z.object({
        initiativeOrClaim: z.string(),
        effort: z.string().optional(),
        impact: z.string().optional(),
        confidence: z.coerce.number().optional(),
        owner: z.string().optional(),
        priority: z.string().optional(),
        nextStep: z.string().optional(),
      })
    )
    .optional(),
  riskRegister: z
    .array(
      z.object({
        risk: z.string(),
        likelihood: z.string().optional(),
        severity: z.string().optional(),
        mitigation: z.string().optional(),
      })
    )
    .optional(),
  recommendations: z
    .array(
      z.object({
        title: z.string(),
        rationale: z.string().optional(),
        priority: z.string().optional(),
        nextSteps: z.array(z.string()).optional(),
      })
    )
    .optional(),
});

export function safeHttpUrl(raw) {
  try {
    const u = new URL(String(raw || ""));
    if (u.protocol !== "https:" && u.protocol !== "http:") return "";
    return u.toString();
  } catch {
    return "";
  }
}

export function hostOf(raw) {
  try {
    return new URL(String(raw || "")).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

export function lowDiversityWarning(doc) {
  const score = Number(doc?.executiveSummary?.sourceDiversityScore ?? 0);
  return score < 35 ? LOW_DIVERSITY_WARNING : "";
}

/** Single-source dependency warning line, or "" when sources are independent. */
export function lineageWarning(doc) {
  const l = doc?.lineage;
  if (!l || !(l.singleSourceEcho || l.singleSourceDependency)) return "";
  return l.dependencyWarning || `Single-Source Echo: ${l.totalSources || 0} sources across ${l.distinctDomains || 0} domains trace to 1 origin`;
}

function lineageFieldsFromDoc(rawDoc, sources) {
  const doc = rawDoc || {};
  const l = doc.lineage && typeof doc.lineage === "object" ? doc.lineage : {};
  const m = doc.metrics && typeof doc.metrics === "object" ? doc.metrics : {};
  const div = doc.diversity && typeof doc.diversity === "object" ? doc.diversity : {};
  const src = Array.isArray(sources) ? sources : [];
  const totalSources =
    Number(l.totalSources ?? m.totalSources ?? doc.totalSources ?? div.totalSources ?? src.length) || 0;
  const domainSet = new Set(src.map((s) => String(s.domain || hostOf(s.url)).toLowerCase()).filter(Boolean));
  const distinctDomains =
    Number(
      l.distinctDomains ?? m.distinctDomains ?? doc.distinctDomains ?? div.distinctDomains ?? div.uniqueRootDomains ?? domainSet.size
    ) || 0;
  const explicitIndependent =
    l.independentRootSources ?? m.independentRootSources ?? doc.independentRootSources ?? div.independentRootSources;
  const independentRootSources = Number(explicitIndependent ?? distinctDomains) || 0;
  const ratioRaw = Number(
    l.dependencyRatio ??
      m.dependencyRatio ??
      doc.dependencyRatio ??
      div.dependencyRatio ??
      (totalSources > 0 ? 1 - independentRootSources / totalSources : 0)
  );
  const dependencyRatio = Number.isFinite(ratioRaw)
    ? Math.max(0, Math.min(1, Math.round(ratioRaw * 100) / 100))
    : 0;
  const singleSourceEcho = Boolean(
    l.singleSourceEcho ??
      m.singleSourceEcho ??
      doc.singleSourceEcho ??
      div.singleSourceEcho ??
      (totalSources > 0 && independentRootSources <= 1)
  );
  const singleSourceDependency = Boolean(
    l.singleSourceDependency ??
      m.singleSourceDependency ??
      doc.singleSourceDependency ??
      div.singleSourceDependency ??
      singleSourceEcho
  );
  const clusters = Array.isArray(doc.lineageClusters) ? doc.lineageClusters : [];
  const rootCluster = clusters[0];
  const rootLabel = rootCluster
    ? `${rootCluster.rootTitle || rootCluster.rootClaimOrSource || rootCluster.rootUrl || "unknown"}${rootCluster.rootDomain ? ` — ${rootCluster.rootDomain}` : ""}`
    : "unknown";
  const dependencyWarning = String(
    l.dependencyWarning ??
      m.dependencyWarning ??
      doc.dependencyWarning ??
      (singleSourceEcho ? `Single-Source Echo: ${totalSources} sources across ${distinctDomains} domains trace to 1 origin (root: ${rootLabel})` : "")
  );
  const editorGuidance = String(l.editorGuidance ?? m.editorGuidance ?? doc.editorGuidance ?? "");
  return {
    lineage: {
      totalSources,
      distinctDomains,
      independentRootSources,
      dependencyRatio,
      singleSourceEcho,
      singleSourceDependency,
      dependencyWarning,
      editorGuidance,
    },
    lineageClusters: clusters,
  };
}

function clampScore(n, fallback = 0) {
  const v = Number(n);
  if (!Number.isFinite(v)) return fallback;
  return Math.max(0, Math.min(100, Math.round(v)));
}

/** Validate + fill defaults. Never throws. */
export function normalizeOfficeDoc(raw) {
  try {
    const parsed = OfficeDocSchema.safeParse(raw || {});
    if (parsed.success) return finalizeOfficeDoc(parsed.data);
  } catch {}
  return finalizeOfficeDoc({
    meta: { title: "Research Brief", question: "", generatedAt: new Date().toISOString(), model: "", classification: "INTERNAL" },
    executiveSummary: { bottomLine: "", keyTakeaways: [], confidenceScore: 0, sourceDiversityScore: 0, verdict: "UNVERIFIED" },
    findings: [],
    matrix: [],
    riskRegister: [],
    recommendations: [],
    sources: [],
    lineageClusters: [],
    grounding: [],
    lineage: { ...DEFAULT_LINEAGE },
  });
}

function finalizeOfficeDoc(doc) {
  doc.executiveSummary.confidenceScore = clampScore(doc.executiveSummary.confidenceScore);
  doc.executiveSummary.sourceDiversityScore = clampScore(doc.executiveSummary.sourceDiversityScore);
  doc.findings = doc.findings.map((f, i) => ({
    ...f,
    id: f.id || `F${i + 1}`,
    claim: f.claim || `Finding ${i + 1}`,
    downgradeReasons: Array.isArray(f.downgradeReasons) ? f.downgradeReasons : [],
    quoteMatchScore: clampScore((Number(f.quoteMatchScore) || 0) * 100) / 100,
    independentRootSources: Number(f.independentRootSources) || 0,
    evidence: (f.evidence || []).filter((e) => e && (e.title || e.url)),
    images: (f.images || []).filter((im) => im && safeHttpUrl(im.url)),
  }));
  doc.sources = doc.sources.map((s, i) => ({
    ...s,
    id: s.id || `S${i + 1}`,
    domain: s.domain || hostOf(s.url),
  }));
  doc.matrix = doc.matrix.map((r) => ({
    ...r,
    initiativeOrClaim: r.initiativeOrClaim || "Untitled",
    confidence: clampScore(r.confidence),
  }));
  doc.grounding = (doc.grounding || []).map((g) => ({
    ...g,
    downgradeReasons: Array.isArray(g.downgradeReasons) ? g.downgradeReasons : [],
    downgradeReasonText: g.downgradeReasonText || (Array.isArray(g.downgradeReasons) ? g.downgradeReasons.join(", ") : ""),
    independentRootSources: Number(g.independentRootSources) || 0,
    inferenceBridge: g.inferenceBridge || "",
    auditNote: g.auditNote || "",
    matchScore: Math.max(0, Math.min(1, Number(g.matchScore) || 0)),
    sourceUrl: safeHttpUrl(g.sourceUrl) || g.sourceUrl || "",
  }));
  doc.lineage = doc.lineage || { ...DEFAULT_LINEAGE };
  doc.lineage.dependencyRatio = Math.max(0, Math.min(1, Number(doc.lineage.dependencyRatio) || 0));
  doc.lineageClusters = (doc.lineageClusters || []).map((c) => ({
    ...c,
    sources: (c.sources || []).filter((s) => s && (s.url || s.title)),
    independent: Boolean(c.independent),
  }));
  return doc;
}

/** Parse optional LLM extras. Returns null when nothing usable is present. */
export function parseOfficeExtras(raw) {
  try {
    const parsed = OfficeExtrasSchema.safeParse(raw || {});
    if (!parsed.success) return null;
    const d = parsed.data;
    const hasAny =
      (d.bottomLine && d.bottomLine.trim()) ||
      (d.keyTakeaways || []).length ||
      (d.matrix || []).length ||
      (d.riskRegister || []).length ||
      (d.recommendations || []).length;
    return hasAny ? d : null;
  } catch {
    return null;
  }
}

/** Merge validated LLM extras into a deterministic base package. Never throws. */
export function applyOfficeExtras(baseDoc, extras) {
  const doc = normalizeOfficeDoc(baseDoc);
  if (!extras) return doc;
  if (typeof extras.bottomLine === "string" && extras.bottomLine.trim()) {
    doc.executiveSummary.bottomLine = extras.bottomLine.trim().slice(0, 800);
  }
  if (Array.isArray(extras.keyTakeaways) && extras.keyTakeaways.length) {
    doc.executiveSummary.keyTakeaways = extras.keyTakeaways
      .filter((t) => typeof t === "string" && t.trim())
      .map((t) => t.trim().slice(0, 240))
      .slice(0, 6);
  }
  if (Array.isArray(extras.matrix) && extras.matrix.length) {
    const rows = normalizeOfficeDoc({ matrix: extras.matrix, findings: [], sources: [] }).matrix.slice(0, 8);
    if (rows.length) doc.matrix = rows.map((r) => ({ ...r, owner: r.owner || "Research lead" }));
  }
  if (Array.isArray(extras.riskRegister) && extras.riskRegister.length) {
    const rows = normalizeOfficeDoc({ riskRegister: extras.riskRegister }).riskRegister.slice(0, 8);
    if (rows.length) doc.riskRegister = rows;
  }
  if (Array.isArray(extras.recommendations) && extras.recommendations.length) {
    const rows = normalizeOfficeDoc({ recommendations: extras.recommendations }).recommendations.slice(0, 6);
    if (rows.length) {
      doc.recommendations = rows.map((r) => ({
        ...r,
        title: r.title || "Recommendation",
        nextSteps: r.nextSteps?.length ? r.nextSteps : ["Assign an owner and confirm the next check."],
      }));
    }
  }
  return finalizeOfficeDoc(doc);
}

const CONFIDENCE_BY_STATUS = { VERIFIED: 85, PARTIAL: 55, UNVERIFIED: 25 };
const IMPACT_LEVEL = { HIGH: "HIGH", MEDIUM: "MED", LOW: "LOW" };
const PRIORITY_BY_IMPACT = { HIGH: "P1", MEDIUM: "P2", LOW: "P3" };

function majorityVerdict(findings) {
  const counts = { VERIFIED: 0, PARTIAL: 0, UNVERIFIED: 0 };
  findings.forEach((f) => {
    if (counts[f.status] !== undefined) counts[f.status] += 1;
  });
  const total = findings.length;
  if (!total) return "UNVERIFIED";
  if (counts.VERIFIED >= Math.ceil(total * 0.6) && counts.VERIFIED >= 2) return "VERIFIED";
  if (counts.VERIFIED + counts.PARTIAL >= Math.ceil(total * 0.5) && counts.UNVERIFIED < total) return "PARTIAL";
  return counts.PARTIAL > 0 ? "PARTIAL" : "UNVERIFIED";
}

/** Deterministic package from the app's researchDocument. */
export function officeDocFromResearchDocument(researchDoc, opts = {}) {
  const doc = researchDoc || {};
  const question = String(doc.question || "").trim();
  const srcList = Array.isArray(doc.sources) ? doc.sources : [];
  const srcByUrl = new Map(srcList.filter((s) => s?.url).map((s) => [s.url, s]));
  const allImages = Array.isArray(doc.images) ? doc.images : [];
  const model = String(doc.model || "");
  const metrics = doc.metrics || {};
  const hq = Boolean(metrics.highQuality || doc.highQuality || opts.highQuality);
  const detailLimit = hq ? 16000 : 4000;
  const snippetLimit = hq ? 700 : 400;
  const evidenceLimit = hq ? 10 : 6;

  const sources = srcList.map((s, i) => ({
    id: `S${i + 1}`,
    title: String(s.title || s.url || "").slice(0, 200),
    url: safeHttpUrl(s.url),
    domain: String(s.domain || hostOf(s.url)),
    snippet: String(s.snippet || "").slice(0, snippetLimit),
    verification: VERDICTS.includes(s.verification) ? s.verification : "UNVERIFIED",
  }));

  const findings = (Array.isArray(doc.findings) ? doc.findings : []).map((f, i) => {
    const urls = (Array.isArray(f.sourceUrls) ? f.sourceUrls : []).map(safeHttpUrl).filter(Boolean);
    const evidence = urls.slice(0, evidenceLimit).map((u) => {
      const meta = srcByUrl.get(u) || {};
      return {
        title: String(meta.title || u).slice(0, 200),
        url: u,
        domain: String(meta.domain || hostOf(u)),
        snippet: String(meta.snippet || "").slice(0, snippetLimit),
      };
    });
    const domains = new Set(evidence.map((e) => e.domain).filter(Boolean));
    const images = allImages
      .filter((im) => {
        const u = safeHttpUrl(im.url);
        if (!u) return false;
        return (
          urls.includes(im.sourceUrl) ||
          urls.includes(im.url) ||
          (im.domain && domains.has(im.domain))
        );
      })
      .slice(0, 2)
      .map((im) => ({
        url: safeHttpUrl(im.url),
        caption: String(im.caption || im.alt || "").slice(0, 200),
        sourceUrl: safeHttpUrl(im.sourceUrl || im.url),
      }));
    const status = VERDICTS.includes(f.verification) ? f.verification : "UNVERIFIED";
    const impact = urls.length >= 3 ? "HIGH" : urls.length === 2 ? "MEDIUM" : "LOW";
    const gClaims = Array.isArray(f.claims) ? f.claims : [];
    const gSupportTypes = [...new Set(gClaims.map((c) => c.supportType).filter(Boolean))];
    const gSupportType =
      gSupportTypes.length === 1
        ? gSupportTypes[0]
        : gSupportTypes.includes("INFERENCE")
          ? "INFERENCE"
          : gSupportTypes.includes("DIRECT")
            ? "DIRECT"
            : gSupportTypes.includes("UNSUPPORTED")
              ? "UNSUPPORTED"
              : "";
    const gReasons = [...new Set(gClaims.flatMap((c) => (Array.isArray(c.downgradeReasons) ? c.downgradeReasons : [])))];
    const gMatchScore = gClaims.length
      ? Math.round((gClaims.reduce((sum, c) => sum + (Number(c.verifierScore) || 0), 0) / gClaims.length) * 100) / 100
      : 0;
    const gIndependentRoots = gClaims.length
      ? Math.max(...gClaims.map((c) => Number(c.independentRootSources) || 0))
      : 0;
    const gProbeClaims = gClaims.filter((c) => c && c.probeAudit);
    const gNeedsHumanReview = gClaims.some((c) => Boolean(c && c.needsHumanReview));
    const gReviewReasons = [
      ...new Set(gClaims.map((c) => String(c?.reviewReason || "")).filter(Boolean)),
    ];
    const gProbeAgreement = gProbeClaims.length
      ? gProbeClaims.some((c) => c.probeAudit?.agreed === false) || gNeedsHumanReview
        ? "DISAGREED"
        : "AGREED"
      : "";
    const runFound = (index) => {
      const runs = gProbeClaims
        .map((c) => c.probeAudit?.runs?.[index])
        .filter(Boolean);
      if (!runs.length) return "";
      return runs.some((r) => r.foundCounterexample) ? "YES" : "NO";
    };
    return {
      id: `F${i + 1}`,
      claim: String(f.heading || `Finding ${i + 1}`).slice(0, 200),
      detail: String(f.body || "").slice(0, detailLimit),
      status,
      impact,
      supportType: gSupportType,
      downgradeReasons: gReasons,
      quoteMatchScore: gMatchScore,
      independentRootSources: gIndependentRoots,
      needsHumanReview: gNeedsHumanReview,
      reviewReason: gReviewReasons.join(", "),
      probeAgreement: gProbeAgreement,
      probeRunAFound: runFound(0),
      probeRunBFound: runFound(1),
      evidence,
      images,
    };
  });

  const recs = (Array.isArray(doc.recommendations) ? doc.recommendations : []).map((r) => ({
    title: String(r.title || "Recommendation").slice(0, 200),
    rationale: String(r.rationale || "").slice(0, 800),
    priority: LEVELS.includes(String(r.priority || "").toUpperCase()) ? String(r.priority).toUpperCase() : "MEDIUM",
    nextSteps: (Array.isArray(r.nextSteps) ? r.nextSteps : []).map((s) => String(s).slice(0, 240)).slice(0, 5),
  }));

  const matrix = findings.slice(0, 6).map((f) => ({
    initiativeOrClaim: f.claim.slice(0, 120),
    effort: f.detail.length > 700 ? "HIGH" : f.detail.length > 300 ? "MED" : "LOW",
    impact: IMPACT_LEVEL[f.impact] || "MED",
    confidence: CONFIDENCE_BY_STATUS[f.status] || 25,
    owner: "Research lead",
    priority: PRIORITY_BY_IMPACT[f.impact] || "P3",
    nextStep:
      f.status === "VERIFIED"
        ? "Use in the brief with the cited sources."
        : f.status === "PARTIAL"
          ? "Confirm with a second independent source."
          : "Verify or remove before publishing.",
  }));

  const riskRegister = [];
  if (findings.some((f) => f.status === "UNVERIFIED")) {
    riskRegister.push({
      risk: "Unverified findings could be repeated as fact.",
      likelihood: "MED",
      severity: "HIGH",
      mitigation: "Remove or clearly label unverified claims before publication.",
    });
  }
  const diversity = clampScore(opts.sourceDiversityScore ?? metrics.sourceDiversityScore ?? 0);
  if (diversity < 35) {
    riskRegister.push({
      risk: "Low source diversity; sources may share one root domain or viewpoint.",
      likelihood: "HIGH",
      severity: "HIGH",
      mitigation: "Add independent sources from other root domains before publishing.",
    });
  }
  if (metrics.partial) {
    riskRegister.push({
      risk: "Partial run; some researchers failed and data is missing.",
      likelihood: "MED",
      severity: "MED",
      mitigation: "Re-run the missing sub-tasks before using the findings.",
    });
  }

  const confidence = clampScore(
    opts.trustScore ??
      (findings.length
        ? findings.reduce((sum, f) => sum + (CONFIDENCE_BY_STATUS[f.status] || 25), 0) / findings.length
        : 0)
  );

  const lineageData = lineageFieldsFromDoc(doc, sources);
  const grounding = Array.isArray(doc.groundingRows) && doc.groundingRows.length
    ? doc.groundingRows
    : claimGroundingRows(Array.isArray(doc.groundedClaims) ? doc.groundedClaims : []);
  return finalizeOfficeDoc({
    meta: {
      title: `Research Brief: ${question.slice(0, 90) || "Untitled"}`,
      question,
      generatedAt: doc.generatedAt || new Date().toISOString(),
      model,
      classification: "INTERNAL",
    },
    executiveSummary: {
      bottomLine: String(doc.summary || "").slice(0, hq ? 2500 : 800),
      keyTakeaways: findings.slice(0, hq ? 8 : 5).map((f) => `[${f.status}] ${f.claim}`),
      confidenceScore: confidence,
      sourceDiversityScore: diversity,
      verdict: majorityVerdict(findings),
    },
    findings,
    matrix,
    riskRegister,
    recommendations: recs,
    sources,
    grounding,
    ...lineageData,
    metrics: {
      totalLatencyMs: Number(metrics.totalLatencyMs || 0),
      totalTokens: Number(metrics.totalTokens || 0),
      perAgentLatencyMs: opts.perAgentLatencyMs || {},
      domains: opts.domains || [...new Set(sources.map((s) => s.domain).filter(Boolean))],
      model,
      highQuality: hq,
      ...lineageData.lineage,
    },
  });
}

/** Deterministic package from a Claim Check result. */
export function officeDocFromClaimResult(claim) {
  const doc = claim || {};
  const claimText = String(doc.claim || doc.question || "").trim();
  const evidence = Array.isArray(doc.evidence) ? doc.evidence : [];
  const verdict = VERDICTS.includes(doc.verdict) ? doc.verdict : "UNVERIFIED";
  const diversity = clampScore(doc.diversity?.score ?? 0);
  const label =
    doc.publishGuidance === "READY"
      ? "READY TO PUBLISH"
      : doc.publishGuidance || "DO NOT PUBLISH (UNSUPPORTED)";

  const sources = evidence.map((e, i) => ({
    id: `S${i + 1}`,
    title: String(e.title || e.url || "").slice(0, 200),
    url: safeHttpUrl(e.url),
    domain: String(e.domain || hostOf(e.url)),
    snippet: String(e.explanation || e.snippet || "").slice(0, 400),
    verification: e.stance === "supports" ? verdict : e.stance === "contradicts" ? "UNVERIFIED" : "PARTIAL",
  }));

  const findings = [
    {
      id: "F1",
      claim: claimText.slice(0, 200),
      detail: `Verdict: ${verdict}. Publish guidance: ${label}. ${doc.summary || ""}`.trim(),
      status: verdict,
      impact: verdict === "VERIFIED" ? "HIGH" : "MEDIUM",
      evidence: evidence.slice(0, 8).map((e) => ({
        title: String(e.title || e.url).slice(0, 200),
        url: safeHttpUrl(e.url),
        domain: String(e.domain || hostOf(e.url)),
        snippet: String(e.explanation || e.snippet || "").slice(0, 400),
      })),
      images: evidence
        .map((e) => e.image)
        .filter((im) => im && safeHttpUrl(im.url))
        .slice(0, 3)
        .map((im) => ({
          url: safeHttpUrl(im.url),
          caption: String(im.description || im.caption || "").slice(0, 200),
          sourceUrl: safeHttpUrl(im.source || im.sourceUrl || im.url),
        })),
    },
  ];

  const riskRegister = [];
  if (doc.guardWarning) {
    riskRegister.push({
      risk: doc.guardWarning,
      likelihood: "HIGH",
      severity: "HIGH",
      mitigation: "Find at least one independent root domain that supports or contradicts the claim.",
    });
  }
  if (diversity < 35 && !doc.guardWarning) {
    riskRegister.push({
      risk: LOW_DIVERSITY_WARNING,
      likelihood: "HIGH",
      severity: "HIGH",
      mitigation: "Add sources from other root domains before publishing.",
    });
  }
  if (verdict !== "VERIFIED") {
    riskRegister.push({
      risk: "Claim may be published without adequate support.",
      likelihood: verdict === "UNVERIFIED" ? "HIGH" : "MED",
      severity: "HIGH",
      mitigation: "Hold publication until a second independent source confirms the claim.",
    });
  }

  const matrix = [
    {
      initiativeOrClaim: claimText.slice(0, 120),
      effort: "LOW",
      impact: verdict === "VERIFIED" ? "HIGH" : "MED",
      confidence: verdict === "VERIFIED" ? 85 : verdict === "PARTIAL" ? 55 : 25,
      owner: "Desk editor",
      priority: verdict === "VERIFIED" ? "P2" : "P1",
      nextStep: label,
    },
  ];

  const recommendations = [
    {
      title: doc.publishGuidance === "READY" ? "Proceed with publication" : "Hold for a second source",
      rationale: doc.guidanceReason || doc.summary || `Verifier verdict: ${verdict}.`,
      priority: doc.publishGuidance === "READY" ? "MEDIUM" : "HIGH",
      nextSteps: (Array.isArray(doc.missingSources) && doc.missingSources.length
        ? doc.missingSources
        : ["Check primary or official sources for the claim."]
      ).slice(0, 4),
    },
  ];

  const lineageData = lineageFieldsFromDoc(doc, sources);
  return finalizeOfficeDoc({
    meta: {
      title: `Fact-Check Brief: ${claimText.slice(0, 90) || "Untitled"}`,
      question: claimText,
      generatedAt: doc.generatedAt || new Date().toISOString(),
      model: String(doc.model || ""),
      classification: "DRAFT",
    },
    executiveSummary: {
      bottomLine: `${verdict} — ${label}. ${doc.summary || ""}`.trim().slice(0, 800),
      keyTakeaways: [
        `Verdict: ${verdict}`,
        `Publish guidance: ${label}`,
        `Source diversity: ${diversity}/100`,
        ...(Array.isArray(doc.missingSources) ? doc.missingSources.slice(0, 3) : []),
      ],
      confidenceScore: diversity,
      sourceDiversityScore: diversity,
      verdict,
    },
    findings,
    matrix,
    riskRegister,
    recommendations,
    sources,
    grounding: [],
    ...lineageData,
    metrics: {
      totalLatencyMs: Number(doc.metrics?.totalLatencyMs || 0),
      totalTokens: Number(doc.metrics?.totalTokens || 0),
      perAgentLatencyMs: {},
      domains: Array.isArray(doc.diversity?.domainsFound) ? doc.diversity.domainsFound : [],
      model: String(doc.model || ""),
      ...lineageData.lineage,
    },
  });
}

/** One-line status banner for page 1 when diversity is low. */
export function officeWarning(doc) {
  return lowDiversityWarning(doc) || (doc?.executiveSummary?.verdict === "UNVERIFIED" ? "Unverified research — do not publish without checking the sources." : "");
}
