// Client-side Office export builders: Excel (.xlsx), Word (.docx), PowerPoint (.pptx), CSV.
// Heavy generation stays in the browser so serverless time limits are never a risk.
import ExcelJS from "exceljs";
import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  Footer,
  Header,
  HeadingLevel,
  ImageRun,
  Packer,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import pptxgen from "pptxgenjs";
import fileSaver from "file-saver";

const saveAs: (blob: Blob, name: string) => void = (fileSaver as any).saveAs || (fileSaver as any);
import { normalizeOfficeDoc, officeWarning, lineageWarning, hostOf, safeHttpUrl } from "./officeSchema.js";

type OfficeDoc = ReturnType<typeof normalizeOfficeDoc>;

const BRAND = { navy: "0B2239", cyan: "0EA5C6", slate: "475569", light: "F1F5F9", white: "FFFFFF" };
const STATUS_FILL: Record<string, { fill: string; font: string }> = {
  VERIFIED: { fill: "C6EFCE", font: "006100" },
  PARTIAL: { fill: "FFEB9C", font: "9C5700" },
  UNVERIFIED: { fill: "FFC7CE", font: "9C0006" },
};
const LEVEL_FILL: Record<string, { fill: string; font: string }> = {
  HIGH: { fill: "FFC7CE", font: "9C0006" },
  P1: { fill: "FFC7CE", font: "9C0006" },
  MEDIUM: { fill: "FFEB9C", font: "9C5700" },
  MED: { fill: "FFEB9C", font: "9C5700" },
  LOW: { fill: "C6EFCE", font: "006100" },
  P2: { fill: "FFEB9C", font: "9C5700" },
  P3: { fill: "DDEBF7", font: "1F4E79" },
};

const fileBase = (doc: OfficeDoc) =>
  (doc.meta.question || "research-brief")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "research-brief";

const dateLabel = (iso: string) => {
  const d = new Date(iso || Date.now());
  return Number.isFinite(d.getTime()) ? d.toLocaleString() : String(iso || "");
};

const cleanText = (s: any, max = 4000) =>
  String(s || "")
    .replace(/[✅⚠️❌]+\s*(VERIFIED|PARTIAL|UNVERIFIED)/gi, "$1")
    .replace(/\*\*/g, "")
    .replace(/\r/g, "")
    .slice(0, max);

/** Fetch an image safely for embedding; returns null on any failure (CORS, timeout, bad type). */
async function fetchImage(url: string): Promise<{ data: Uint8Array; ext: "png" | "jpg" | "gif"; width: number; height: number } | null> {
  const safe = safeHttpUrl(url);
  if (!safe) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4500);
  try {
    const res = await fetch(safe, { signal: ctrl.signal, mode: "cors" });
    if (!res.ok) return null;
    const type = (res.headers.get("content-type") || "").toLowerCase();
    let ext: "png" | "jpg" | "gif" | null = null;
    if (type.includes("png")) ext = "png";
    else if (type.includes("jpeg") || type.includes("jpg")) ext = "jpg";
    else if (type.includes("gif")) ext = "gif";
    if (!ext) return null;
    const buf = await res.arrayBuffer();
    if (buf.byteLength < 800 || buf.byteLength > 6 * 1024 * 1024) return null;
    return { data: new Uint8Array(buf), ext, width: 480, height: 300 };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// ─── Excel ───────────────────────────────────────────────────

function styleHeaderRow(ws: ExcelJS.Worksheet, columns: number) {
  const row = ws.getRow(1);
  row.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
  row.fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${BRAND.navy}` } };
  row.alignment = { vertical: "middle", horizontal: "left", wrapText: true };
  row.height = 22;
  for (let c = 1; c <= columns; c++) {
    const cell = row.getCell(c);
    cell.border = { bottom: { style: "thin", color: { argb: "FF0EA5C6" } } };
  }
  ws.views = [{ state: "frozen", ySplit: 1 }];
}

function paint(cell: ExcelJS.Cell, style?: { fill: string; font: string }) {
  if (!style) return;
  cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${style.fill}` } };
  cell.font = { bold: true, color: { argb: `FF${style.font}` } };
}

function linkCell(cell: ExcelJS.Cell, rawUrl: string, label?: string) {
  const url = safeHttpUrl(rawUrl);
  if (!url) {
    cell.value = rawUrl || "";
    return;
  }
  cell.value = { text: label || url.slice(0, 60), hyperlink: url };
  cell.font = { color: { argb: "FF0563C1" }, underline: true };
}

export async function buildExcelPackage(input: OfficeDoc): Promise<Blob> {
  const doc = normalizeOfficeDoc(input);
  const wb = new ExcelJS.Workbook();
  wb.creator = "ResearchSwarm";
  wb.created = new Date();
  const warn = officeWarning(doc);
  const es = doc.executiveSummary;
  const hq = Boolean((doc.metrics as any)?.highQuality);

  // 1. Executive Summary
  const s1 = wb.addWorksheet("Executive Summary");
  s1.columns = [
    { key: "field", width: 30 },
    { key: "value", width: 96 },
  ];
  s1.addRow(["Field", "Value"]);
  styleHeaderRow(s1, 2);
  const rows: [string, any][] = [
    ["Title", doc.meta.title],
    ["Question", doc.meta.question],
    ["Generated", dateLabel(doc.meta.generatedAt)],
    ["Classification", doc.meta.classification],
    ["Model", doc.meta.model],
    ["Verdict", es.verdict],
    ["Confidence Score (0-100)", es.confidenceScore],
    ["Source Diversity Score (0-100)", es.sourceDiversityScore],
    ["Bottom Line (BLUF)", cleanText(es.bottomLine)],
    ["Key Takeaways", (es.keyTakeaways || []).map((t) => `- ${t}`).join("\n")],
    ["Findings count", { formula: `COUNTA('Claims Matrix'!A2:A${Math.max(2, doc.findings.length + 1)})` }],
    ["Sources count", { formula: `COUNTA('Evidence & Sources'!C2:C${Math.max(2, doc.sources.length + 1)})` }],
    ["Average confidence", { formula: `IFERROR(AVERAGE('Claims Matrix'!E2:E${Math.max(2, doc.findings.length + 1)}),0)` }],
    ["Total tokens", (doc.metrics as any)?.totalTokens || 0],
    ["Total latency (ms)", (doc.metrics as any)?.totalLatencyMs || 0],
  ];
  if (warn) rows.splice(5, 0, ["⚠ Warning", warn]);
  const lineage = doc.lineage || { totalSources: 0, distinctDomains: 0, independentRootSources: 0, dependencyRatio: 0, singleSourceEcho: false, singleSourceDependency: false, dependencyWarning: "", editorGuidance: "" };
  const echoActive = Boolean(lineage.singleSourceEcho || lineage.singleSourceDependency);
  rows.push(["Total Sources", lineage.totalSources || doc.sources.length]);
  rows.push(["Distinct Domains", lineage.distinctDomains || (doc.metrics as any)?.domains?.length || 0]);
  rows.push(["Independent Root Sources", lineage.independentRootSources || 0]);
  rows.push(["Dependency Ratio", `${Math.round((Number(lineage.dependencyRatio) || 0) * 100)}%`]);
  rows.push(["Single-Source Echo", echoActive ? "YES" : "NO"]);
  if (echoActive) {
    const depRows: [string, any][] = [
      ["⚠ Single-Source Echo", lineage.dependencyWarning || lineageWarning(doc) || `Single-Source Echo: ${lineage.totalSources || doc.sources.length} sources across ${lineage.distinctDomains || 0} domains trace to 1 origin`],
    ];
    if (lineage.editorGuidance) depRows.push(["Editor Guidance", lineage.editorGuidance]);
    rows.splice(5, 0, ...depRows);
  }
  for (const [field, value] of rows) {
    const r = s1.addRow([field, ""]);
    r.getCell(1).font = { bold: true };
    r.getCell(2).alignment = { wrapText: true, vertical: "top" };
    const cell = r.getCell(2);
    if (value && typeof value === "object" && "formula" in value) cell.value = value as any;
    else cell.value = value;
    cell.alignment = { wrapText: true, vertical: "top" };
    if (field === "Verdict") paint(cell, STATUS_FILL[es.verdict]);
    if (field === "⚠ Warning" || String(field).startsWith("⚠ Single-Source") || field === "Single-Source Echo") paint(cell, { fill: "FFEB9C", font: "9C0006" });
    if (field === "Editor Guidance") cell.font = { italic: true, color: { argb: "FF9C0006" } };
  }
  s1.getColumn(1).width = 30;
  s1.getColumn(2).width = 96;

  // 2. Claims Matrix
  const s2 = wb.addWorksheet("Claims Matrix");
  s2.columns = [
    { key: "claim", width: 40 },
    { key: "status", width: 14 },
    { key: "impact", width: 12 },
    { key: "confidence", width: 12 },
    { key: "sources", width: 10 },
    { key: "topSource", width: 46 },
    { key: "detail", width: 60 },
    { key: "supportType", width: 16 },
    { key: "downgradeReasons", width: 40 },
    { key: "quoteMatchScore", width: 16 },
    { key: "independentRoots", width: 16 },
    { key: "needsHumanReview", width: 18 },
    { key: "reviewReason", width: 24 },
    { key: "probeAgreement", width: 16 },
    { key: "probeRunAFound", width: 14 },
    { key: "probeRunBFound", width: 14 },
  ];
  s2.addRow([
    "Claim",
    "Verdict",
    "Impact",
    "Confidence",
    "Source Count",
    "Top Source URL",
    "Detail",
    "Support Type",
    "Downgrade Reasons",
    "Quote Match Score",
    "Independent Root Sources",
    "Needs Human Review",
    "Review Reason",
    "Probe Agreement",
    "Run A Found?",
    "Run B Found?",
  ]);
  styleHeaderRow(s2, 16);
  const statusConfidence: Record<string, number> = { VERIFIED: 85, PARTIAL: 55, UNVERIFIED: 25 };
  doc.findings.forEach((f: any) => {
    const top = safeHttpUrl(f.evidence?.[0]?.url || "");
    const reasons = Array.isArray(f.downgradeReasons) ? f.downgradeReasons.join(", ") : "";
    const r = s2.addRow([
      cleanText(f.claim, 200),
      f.status,
      f.impact,
      statusConfidence[f.status] || 25,
      (f.evidence || []).length,
      "",
      cleanText(f.detail, hq ? 8000 : 1200),
      f.supportType || "",
      cleanText(reasons, 300),
      Number(f.quoteMatchScore) || 0,
      Number(f.independentRootSources) || 0,
      f.needsHumanReview ? "YES" : "NO",
      cleanText(f.reviewReason || "", 200),
      cleanText(f.probeAgreement || "", 40),
      cleanText(f.probeRunAFound || "", 10),
      cleanText(f.probeRunBFound || "", 10),
    ]);
    paint(r.getCell(2), STATUS_FILL[f.status]);
    paint(r.getCell(3), LEVEL_FILL[f.impact]);
    r.getCell(4).numFmt = "0";
    r.getCell(5).numFmt = "0";
    r.getCell(7).alignment = { wrapText: true, vertical: "top" };
    r.getCell(9).alignment = { wrapText: true, vertical: "top" };
    r.getCell(10).numFmt = "0%";
    r.getCell(11).numFmt = "0";
    r.getCell(13).alignment = { wrapText: true, vertical: "top" };
    if (f.needsHumanReview) paint(r.getCell(12), { fill: "FFEB9C", font: "9C0006" });
    linkCell(r.getCell(6), top, top ? top.slice(0, 44) : "");
  });
  if (doc.findings.length) {
    s2.autoFilter = { from: "A1", to: `P${doc.findings.length + 1}` };
  }

  // 3. Evidence & Sources
  const s3 = wb.addWorksheet("Evidence & Sources");
  s3.columns = [
    { key: "id", width: 8 },
    { key: "title", width: 42 },
    { key: "domain", width: 24 },
    { key: "verification", width: 14 },
    { key: "snippet", width: 60 },
    { key: "url", width: 52 },
    { key: "usedBy", width: 26 },
  ];
  s3.addRow(["ID", "Title", "Domain", "Verification", "Snippet", "URL", "Used By"]);
  styleHeaderRow(s3, 7);
  doc.sources.forEach((s) => {
    const usedBy = doc.findings
      .filter((f) => (f.evidence || []).some((e) => safeHttpUrl(e.url) === safeHttpUrl(s.url)))
      .map((f) => f.id)
      .join(", ");
    const r = s3.addRow([s.id, cleanText(s.title, 200), s.domain, s.verification, cleanText(s.snippet, hq ? 800 : 400), "", usedBy]);
    paint(r.getCell(4), STATUS_FILL[s.verification]);
    r.getCell(5).alignment = { wrapText: true, vertical: "top" };
    linkCell(r.getCell(6), s.url, safeHttpUrl(s.url));
  });
  if (doc.sources.length) s3.autoFilter = { from: "A1", to: `G${doc.sources.length + 1}` };

  // 3a. Claim → Passage Grounding (deterministic claim-to-passage mapping)
  const sGround = wb.addWorksheet("Claim Grounding");
  sGround.columns = [
    { key: "claimId", width: 10 },
    { key: "claimText", width: 46 },
    { key: "verification", width: 14 },
    { key: "supportType", width: 16 },
    { key: "downgradeReasons", width: 40 },
    { key: "independentRoots", width: 14 },
    { key: "matchScore", width: 12 },
    { key: "passageId", width: 10 },
    { key: "exactQuote", width: 60 },
    { key: "sourceUrl", width: 52 },
    { key: "verifier", width: 34 },
    { key: "inferenceBridge", width: 50 },
    { key: "auditNote", width: 50 },
    { key: "flag", width: 34 },
  ];
  sGround.addRow(["Claim ID", "Claim", "Verdict", "Support Type", "Downgrade Reasons", "Independent Root Sources", "Quote Match Score", "Passage ID", "Exact Quote", "Source URL", "Verifier", "Inference Bridge", "Audit Note", "Flag"]);
  styleHeaderRow(sGround, 14);
  const groundingRows = ((doc as any).grounding || []) as any[];
  if (!groundingRows.length) {
    sGround.addRow(["", "No grounded claims recorded.", "", "", "", "", "", "", "", "", "", "", "", ""]);
  } else {
    groundingRows.forEach((g) => {
      const reasons = Array.isArray(g.downgradeReasons) ? g.downgradeReasons.join(", ") : g.downgradeReasonText || "";
      const r = sGround.addRow([
        g.claimId || "",
        cleanText(g.claimText, 300),
        g.verification || "",
        g.supportType || "",
        cleanText(reasons, 300),
        Number(g.independentRootSources) || 0,
        Number(g.matchScore) || 0,
        g.passageId || "",
        cleanText(g.exactQuote, 600),
        "",
        cleanText(g.verifierStatus, 200),
        cleanText(g.inferenceBridge, 500),
        cleanText(g.auditNote, 500),
        cleanText(g.flag, 200),
      ]);
      r.getCell(2).alignment = { wrapText: true, vertical: "top" };
      r.getCell(5).alignment = { wrapText: true, vertical: "top" };
      r.getCell(9).alignment = { wrapText: true, vertical: "top" };
      r.getCell(12).alignment = { wrapText: true, vertical: "top" };
      r.getCell(13).alignment = { wrapText: true, vertical: "top" };
      r.getCell(7).numFmt = "0%";
      r.getCell(6).numFmt = "0";
      if (g.verification === "VERIFIED") paint(r.getCell(3), STATUS_FILL.VERIFIED);
      else if (g.verification === "PARTIAL") paint(r.getCell(3), STATUS_FILL.PARTIAL);
      else if (g.verification === "UNVERIFIED") paint(r.getCell(3), STATUS_FILL.UNVERIFIED);
      if (g.supportType === "DIRECT") paint(r.getCell(4), STATUS_FILL.VERIFIED);
      else if (g.supportType === "INFERENCE") paint(r.getCell(4), STATUS_FILL.PARTIAL);
      else if (g.supportType === "UNSUPPORTED") paint(r.getCell(4), STATUS_FILL.UNVERIFIED);
      linkCell(r.getCell(10), g.sourceUrl, safeHttpUrl(g.sourceUrl) || g.sourceUrl || "");
    });
  }

  // 3b. Source Lineage (provenance clusters)
  const sLin = wb.addWorksheet("Source Lineage");
  sLin.columns = [
    { key: "root", width: 46 },
    { key: "derived", width: 54 },
    { key: "domain", width: 24 },
    { key: "type", width: 34 },
    { key: "published", width: 24 },
  ];
  sLin.addRow(["Root Source", "Derived URL", "Domain", "Dependency Type", "Published"]);
  styleHeaderRow(sLin, 5);
  const lineageClusters = doc.lineageClusters || [];
  if (!lineageClusters.length) {
    const r = sLin.addRow(["No lineage clusters recorded.", "", "", "", ""]);
    r.getCell(1).alignment = { wrapText: true, vertical: "top" };
  } else {
    lineageClusters.forEach((c) => {
      const rootType = c.independent ? "ROOT ORIGIN (independent)" : "ROOT ORIGIN (single-source echo)";
      const rootRow = sLin.addRow([cleanText(c.rootTitle || c.rootClaimOrSource, 200), "", c.rootDomain || (c.rootUrl ? hostOf(c.rootUrl) : ""), rootType, c.rootPublishedAt || ""]);
      rootRow.getCell(1).alignment = { wrapText: true, vertical: "top" };
      linkCell(rootRow.getCell(2), c.rootUrl, safeHttpUrl(c.rootUrl) || c.rootUrl || "");
      paint(rootRow.getCell(4), c.independent ? STATUS_FILL.VERIFIED : STATUS_FILL.PARTIAL);
      (c.sources || []).forEach((s) => {
        const depRow = sLin.addRow([
          cleanText(c.rootTitle || c.rootClaimOrSource, 200),
          "",
          s.rootDomain || s.domain || hostOf(s.url),
          c.independent ? "DERIVATIVE — repeats root" : "DERIVATIVE — single-source cluster",
          s.publishedAt || "",
        ]);
        depRow.getCell(1).alignment = { wrapText: true, vertical: "top" };
        linkCell(depRow.getCell(2), s.url, safeHttpUrl(s.url) || s.url || "");
      });
    });
  }

  // 4. Action Plan / Recommendations
  const s4 = wb.addWorksheet("Action Plan");
  s4.columns = [
    { key: "initiative", width: 44 },
    { key: "priority", width: 10 },
    { key: "effort", width: 10 },
    { key: "impact", width: 10 },
    { key: "confidence", width: 12 },
    { key: "owner", width: 18 },
    { key: "nextStep", width: 52 },
  ];
  s4.addRow(["Initiative / Claim", "Priority", "Effort", "Impact", "Confidence", "Owner", "Next Step"]);
  styleHeaderRow(s4, 7);
  doc.matrix.forEach((m) => {
    const r = s4.addRow([cleanText(m.initiativeOrClaim, 200), m.priority, m.effort, m.impact, m.confidence, m.owner || "", cleanText(m.nextStep, 400)]);
    paint(r.getCell(2), LEVEL_FILL[m.priority]);
    paint(r.getCell(3), LEVEL_FILL[m.effort]);
    paint(r.getCell(4), LEVEL_FILL[m.impact]);
    r.getCell(5).numFmt = "0";
    r.getCell(7).alignment = { wrapText: true, vertical: "top" };
  });
  let mr = 2 + doc.matrix.length + 1;
  s4.getCell(`A${mr}`).value = "Recommendations";
  s4.getCell(`A${mr}`).font = { bold: true, color: { argb: `FF${BRAND.navy}` } };
  mr += 1;
  const recRow = s4.addRow(["Recommendation", "Priority", "", "", "", "", "Rationale / Next Steps"]);
  recRow.font = { bold: true };
  recRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE2E8F0" } };
  doc.recommendations.forEach((r) => {
    const row = s4.addRow([
      cleanText(r.title, 200),
      r.priority,
      "",
      "",
      "",
      "",
      `${cleanText(r.rationale, 500)}${r.nextSteps?.length ? `\nNext: ${r.nextSteps.join("; ")}` : ""}`,
    ]);
    paint(row.getCell(2), LEVEL_FILL[r.priority]);
    row.getCell(7).alignment = { wrapText: true, vertical: "top" };
  });

  // 5. Risk Register
  const s5 = wb.addWorksheet("Risk Register");
  s5.columns = [
    { key: "risk", width: 56 },
    { key: "likelihood", width: 14 },
    { key: "severity", width: 12 },
    { key: "rating", width: 14 },
    { key: "mitigation", width: 64 },
  ];
  s5.addRow(["Risk / Caveat", "Likelihood", "Severity", "Risk Rating", "Mitigation"]);
  styleHeaderRow(s5, 5);
  const riskScore = (l: string, s: string) => {
    const v = (x: string) => (x === "HIGH" ? 3 : x === "MED" ? 2 : 1);
    return v(l) * v(s);
  };
  const riskRows = doc.riskRegister.length
    ? doc.riskRegister
    : [{ risk: "No material risks recorded.", likelihood: "LOW", severity: "LOW", mitigation: "Re-check sources before publication." }];
  riskRows.forEach((rk) => {
    const score = riskScore(rk.likelihood, rk.severity);
    const rating = score >= 6 ? "HIGH" : score >= 3 ? "MED" : "LOW";
    const r = s5.addRow([cleanText(rk.risk, 300), rk.likelihood, rk.severity, rating, cleanText(rk.mitigation, 400)]);
    paint(r.getCell(2), LEVEL_FILL[rk.likelihood]);
    paint(r.getCell(3), LEVEL_FILL[rk.severity]);
    paint(r.getCell(4), LEVEL_FILL[rating]);
    r.getCell(1).alignment = { wrapText: true, vertical: "top" };
    r.getCell(5).alignment = { wrapText: true, vertical: "top" };
  });

  // 6. Raw Metrics
  const s6 = wb.addWorksheet("Raw Metrics");
  s6.columns = [
    { key: "metric", width: 34 },
    { key: "value", width: 80 },
  ];
  s6.addRow(["Metric", "Value"]);
  styleHeaderRow(s6, 2);
  const metrics: any = doc.metrics || {};
  s6.addRow(["Model", doc.meta.model || metrics.model || ""]);
  s6.addRow(["Total latency (ms)", metrics.totalLatencyMs || 0]);
  s6.addRow(["Total tokens", metrics.totalTokens || 0]);
  s6.addRow(["Confidence score", es.confidenceScore]);
  s6.addRow(["Source diversity score", es.sourceDiversityScore]);
  s6.addRow(["Root domains found", (metrics.domains || []).join(", ")]);
  s6.addRow(["Total sources", lineage.totalSources || doc.sources.length]);
  s6.addRow(["Distinct domains", lineage.distinctDomains || 0]);
  s6.addRow(["Independent root sources", lineage.independentRootSources || 0]);
  s6.addRow(["Dependency ratio", Number(lineage.dependencyRatio) || 0]);
  s6.addRow(["Single-source echo", (lineage.singleSourceEcho || lineage.singleSourceDependency) ? "YES" : "NO"]);
  if (lineage.singleSourceEcho || lineage.singleSourceDependency) {
    s6.addRow(["Dependency warning", lineage.dependencyWarning || ""]);
    if (lineage.editorGuidance) s6.addRow(["Editor guidance", lineage.editorGuidance]);
  }
  Object.entries(metrics.perAgentLatencyMs || {}).forEach(([agent, ms]) => {
    s6.addRow([`${agent} latency (ms)`, Number(ms) || 0]);
  });
  s6.addRow(["Generated at", doc.meta.generatedAt]);

  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

// ─── Word ────────────────────────────────────────────────────

function badgeRun(status: string): TextRun {
  const s = STATUS_FILL[status] || STATUS_FILL.UNVERIFIED;
  return new TextRun({ text: ` ${status} `, bold: true, color: s.font, shading: { type: ShadingType.CLEAR, fill: s.fill } });
}

function cellPara(text: string, opts: { bold?: boolean; color?: string; size?: number } = {}) {
  return new Paragraph({
    children: [new TextRun({ text: cleanText(text, 1500), bold: opts.bold, color: opts.color, size: opts.size || 20 })],
  });
}

function tableHeaderCell(text: string) {
  return new TableCell({
    shading: { type: ShadingType.CLEAR, fill: BRAND.navy },
    margins: { top: 80, bottom: 80, left: 100, right: 100 },
    children: [new Paragraph({ children: [new TextRun({ text, bold: true, color: "FFFFFF", size: 19 })] })],
  });
}

function tableCell(children: any[] | string, opts: { fill?: string; width?: number } = {}) {
  return new TableCell({
    shading: opts.fill ? { type: ShadingType.CLEAR, fill: opts.fill } : undefined,
    margins: { top: 70, bottom: 70, left: 100, right: 100 },
    width: opts.width ? { size: opts.width, type: WidthType.PERCENTAGE } : undefined,
    children: Array.isArray(children) ? children : [cellPara(String(children))],
  });
}

const thinBorder = { style: BorderStyle.SINGLE, size: 4, color: "CBD5E1" };
const cellBorders = { top: thinBorder, bottom: thinBorder, left: thinBorder, right: thinBorder };

export async function buildWordMemo(input: OfficeDoc, opts: { withImages?: boolean } = {}): Promise<Blob> {
  const doc = normalizeOfficeDoc(input);
  const es = doc.executiveSummary;
  const warn = officeWarning(doc);
  const hq = Boolean((doc.metrics as any)?.highQuality);
  const children: any[] = [];

  const footer = new Footer({
    children: [
      new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [
          new TextRun({ text: `${doc.meta.title} · ${doc.meta.classification} · Page `, size: 16, color: "64748B" }),
          new TextRun({ children: [PageNumber.CURRENT], size: 16, color: "64748B" }),
          new TextRun({ text: " of ", size: 16, color: "64748B" }),
          new TextRun({ children: [PageNumber.TOTAL_PAGES], size: 16, color: "64748B" }),
        ],
      }),
    ],
  });
  const header = new Header({
    children: [
      new Paragraph({
        children: [new TextRun({ text: `ResearchSwarm · ${doc.meta.classification} · Executive Research Memo`, size: 16, color: "64748B" })],
      }),
    ],
  });

  // Cover block
  children.push(
    new Paragraph({ spacing: { before: 240, after: 60 }, children: [new TextRun({ text: doc.meta.title, bold: true, size: 40, color: BRAND.navy })] }),
    new Paragraph({
      spacing: { after: 120 },
      children: [new TextRun({ text: cleanText(doc.meta.question, 400), italics: true, size: 24, color: BRAND.slate })],
    }),
    new Paragraph({
      spacing: { after: 60 },
      children: [
        new TextRun({ text: "Classification: ", bold: true, size: 18 }),
        new TextRun({ text: doc.meta.classification, size: 18 }),
        new TextRun({ text: "   |   Generated: ", bold: true, size: 18 }),
        new TextRun({ text: dateLabel(doc.meta.generatedAt), size: 18 }),
        new TextRun({ text: "   |   Model: ", bold: true, size: 18 }),
        new TextRun({ text: doc.meta.model || "n/a", size: 18 }),
      ],
    }),
    new Paragraph({ spacing: { after: 200 }, border: { bottom: { style: BorderStyle.SINGLE, size: 12, color: "0EA5C6", space: 1 } }, children: [] })
  );

  if (warn) {
    children.push(
      new Paragraph({
        shading: { type: ShadingType.CLEAR, fill: "FFEB9C" },
        spacing: { before: 60, after: 160 },
        children: [new TextRun({ text: `⚠ ${warn}`, bold: true, color: "9C0006", size: 22 })],
      })
    );
  }

  const lineage = doc.lineage;
  const lineageClusters = doc.lineageClusters || [];
  if (lineage && (lineage.singleSourceEcho || lineage.singleSourceDependency)) {
    const depLines = [
      new Paragraph({
        spacing: { after: 60 },
        children: [new TextRun({ text: "SINGLE-SOURCE ECHO WARNING", bold: true, color: "9C0006", size: 22 })],
      }),
      new Paragraph({
        spacing: { after: 60 },
        children: [
          new TextRun({
            text: `⚠ ${lineage.dependencyWarning || lineageWarning(doc) || "Single-Source Echo: multiple sources trace to 1 origin"}`,
            bold: true,
            color: "9C0006",
            size: 21,
          }),
        ],
      }),
      new Paragraph({
        spacing: { after: 40 },
        children: [
          new TextRun({
            text: `Independent root sources: ${lineage.independentRootSources} of ${lineage.totalSources} total · Distinct domains: ${lineage.distinctDomains} · Dependency ratio: ${Math.round((Number(lineage.dependencyRatio) || 0) * 100)}%`,
            size: 18,
            color: "7C2D12",
          }),
        ],
      }),
    ];
    if (lineage.editorGuidance) {
      depLines.push(
        new Paragraph({
          spacing: { after: 40 },
          children: [new TextRun({ text: `Editor guidance: ${lineage.editorGuidance}`, italics: true, size: 20, color: "9C0006" })],
        })
      );
    }
    children.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: cellBorders,
        rows: [
          new TableRow({
            children: [
              new TableCell({
                shading: { type: ShadingType.CLEAR, fill: "FFEB9C" },
                margins: { top: 120, bottom: 120, left: 160, right: 160 },
                children: depLines,
              }),
            ],
          }),
        ],
      })
    );
    children.push(new Paragraph({ spacing: { after: 120 }, children: [] }));
  }

  // Executive summary (BLUF)
  children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun({ text: "1. Executive Summary — Bottom Line Up Front", color: BRAND.navy })] }));
  children.push(new Paragraph({ spacing: { after: 120 }, children: [new TextRun({ text: cleanText(es.bottomLine || "No summary was generated.", hq ? 4000 : 1800), size: 22 })] }));
  children.push(
    new Paragraph({
      spacing: { after: 100 },
      children: [
        new TextRun({ text: "Overall verdict: ", bold: true, size: 21 }),
        badgeRun(es.verdict),
        new TextRun({ text: `   Confidence: ${es.confidenceScore}/100   Source diversity: ${es.sourceDiversityScore}/100`, size: 21 }),
      ],
    })
  );
  (es.keyTakeaways || []).forEach((t) => {
    children.push(new Paragraph({ bullet: { level: 0 }, children: [new TextRun({ text: cleanText(t, 300), size: 21 })] }));
  });

  // Verification summary table
  if (doc.findings.length) {
    children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, spacing: { before: 240 }, children: [new TextRun({ text: "2. Verification Summary", color: BRAND.navy })] }));
    const rows = [
      new TableRow({
        tableHeader: true,
        children: [tableHeaderCell("#"), tableHeaderCell("Claim"), tableHeaderCell("Status"), tableHeaderCell("Impact"), tableHeaderCell("Sources")],
      }),
      ...doc.findings.map(
        (f, i) =>
          new TableRow({
            children: [
              tableCell(String(i + 1), { width: 5 }),
              tableCell([cellPara(f.claim, { bold: true })]),
              tableCell([new Paragraph({ children: [badgeRun(f.status)] })], { width: 14 }),
              tableCell(f.impact, { width: 11 }),
              tableCell(String((f.evidence || []).length), { width: 9 }),
            ],
          })
      ),
    ];
    children.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows, borders: cellBorders }));
  }

  // Key Findings
  children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, spacing: { before: 240 }, children: [new TextRun({ text: "3. Key Findings", color: BRAND.navy })] }));
  let imageBudget = opts.withImages === false ? 0 : 3;
  for (const f of doc.findings) {
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_2,
        spacing: { before: 160, after: 40 },
        children: [new TextRun({ text: `${f.id} · ${f.claim} `, color: BRAND.navy }), badgeRun(f.status)],
      })
    );
    const paragraphs = cleanText(f.detail, hq ? 12000 : 2500).split(/\n+/).filter((p) => p.trim());
    for (const p of paragraphs.slice(0, hq ? 24 : 8)) {
      children.push(new Paragraph({ spacing: { after: 60 }, children: [new TextRun({ text: p.trim(), size: 21 })] }));
    }
    for (const ev of f.evidence || []) {
      const url = safeHttpUrl(ev.url);
      const link = url
        ? new ExternalHyperlink({
            link: url,
            children: [new TextRun({ text: ev.title || url, style: "Hyperlink", color: "0563C1", underline: {}, size: 19 })],
          })
        : new TextRun({ text: ev.title || "", size: 19 });
      children.push(
        new Paragraph({
          bullet: { level: 0 },
          spacing: { after: 20 },
          children: [new TextRun({ text: `${ev.domain ? `${ev.domain}: ` : ""}`, bold: true, size: 19 }), link],
        })
      );
    }
    if (imageBudget > 0) {
      for (const im of (f.images || []).slice(0, imageBudget)) {
        const img = await fetchImage(im.url);
        if (!img) continue;
        imageBudget -= 1;
        children.push(
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 80, after: 20 },
            children: [new ImageRun({ type: img.ext, data: img.data, transformation: { width: img.width, height: img.height } } as any)],
          })
        );
        if (im.caption || im.sourceUrl) {
          children.push(
            new Paragraph({
              alignment: AlignmentType.CENTER,
              spacing: { after: 100 },
              children: [new TextRun({ text: `Figure: ${cleanText(im.caption || "Research image", 160)}`, italics: true, size: 16, color: "64748B" })],
            })
          );
        }
      }
    }
  }

  // Recommendations
  const recs = doc.recommendations || [];
  if (recs.length) {
    children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, spacing: { before: 240 }, children: [new TextRun({ text: "4. Recommendations", color: BRAND.navy })] }));
    const rows = [
      new TableRow({
        tableHeader: true,
        children: [tableHeaderCell("Priority"), tableHeaderCell("Recommendation"), tableHeaderCell("Rationale"), tableHeaderCell("Next Steps")],
      }),
      ...recs.map(
        (r) =>
          new TableRow({
            children: [
              tableCell([new Paragraph({ children: [badgeRun(r.priority === "HIGH" ? "UNVERIFIED" : r.priority === "MEDIUM" ? "PARTIAL" : "VERIFIED")] })]),
              tableCell([cellPara(r.title, { bold: true })], { width: 24 }),
              tableCell([cellPara(r.rationale, { size: 19 })]),
              tableCell([cellPara((r.nextSteps || []).map((s, i) => `${i + 1}. ${s}`).join("\n"), { size: 19 })], { width: 24 }),
            ],
          })
      ),
    ];
    children.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows, borders: cellBorders }));
  }

  // Priority matrix
  if (doc.matrix.length) {
    children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, spacing: { before: 240 }, children: [new TextRun({ text: "5. Action & Priority Matrix", color: BRAND.navy })] }));
    const rows = [
      new TableRow({
        tableHeader: true,
        children: [tableHeaderCell("Initiative / Claim"), tableHeaderCell("Priority"), tableHeaderCell("Effort"), tableHeaderCell("Impact"), tableHeaderCell("Conf."), tableHeaderCell("Owner"), tableHeaderCell("Next Step")],
      }),
      ...doc.matrix.map(
        (m) =>
          new TableRow({
            children: [
              tableCell([cellPara(m.initiativeOrClaim, { bold: true, size: 18 })]),
              tableCell(m.priority, { width: 9 }),
              tableCell(m.effort, { width: 8 }),
              tableCell(m.impact, { width: 8 }),
              tableCell(String(m.confidence), { width: 7 }),
              tableCell(m.owner || "", { width: 12 }),
              tableCell([cellPara(m.nextStep, { size: 18 })]),
            ],
          })
      ),
    ];
    children.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows, borders: cellBorders }));
  }

  // Risk register
  if (doc.riskRegister.length) {
    children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, spacing: { before: 240 }, children: [new TextRun({ text: "6. Risk Register & Limitations", color: BRAND.navy })] }));
    const rows = [
      new TableRow({
        tableHeader: true,
        children: [tableHeaderCell("Risk / Caveat"), tableHeaderCell("Likelihood"), tableHeaderCell("Severity"), tableHeaderCell("Mitigation")],
      }),
      ...doc.riskRegister.map(
        (r) =>
          new TableRow({
            children: [
              tableCell([cellPara(r.risk, { size: 19 })]),
              tableCell(r.likelihood, { width: 11 }),
              tableCell(r.severity, { width: 10 }),
              tableCell([cellPara(r.mitigation, { size: 19 })]),
            ],
          })
      ),
    ];
    children.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows, borders: cellBorders }));
  }
  children.push(
    new Paragraph({
      heading: HeadingLevel.HEADING_2,
      spacing: { before: 160 },
      children: [new TextRun({ text: "What would change this verdict", color: BRAND.navy })],
    }),
    new Paragraph({
      children: [
        new TextRun({
          text:
            es.verdict === "VERIFIED"
              ? "New evidence from a different root domain that contradicts the key findings, or a source that fails verification, would downgrade this verdict."
              : "Additional independent sources from other root domains that directly support the claim would raise the verdict. Contradicting primary sources would lower it.",
          size: 21,
        }),
      ],
    })
  );

  // Appendix: sources
  children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, spacing: { before: 240 }, children: [new TextRun({ text: "Appendix A — Full Source List", color: BRAND.navy })] }));
  if (!doc.sources.length) {
    children.push(new Paragraph({ children: [new TextRun({ text: "No sources were recorded.", size: 21 })] }));
  }
  doc.sources.forEach((s) => {
    const url = safeHttpUrl(s.url);
    children.push(
      new Paragraph({
        bullet: { level: 0 },
        spacing: { after: 40 },
        children: [
          new TextRun({ text: `[${s.id}] ${s.title} `, bold: true, size: 19 }),
          badgeRun(s.verification),
          new TextRun({ text: ` (${s.domain}) `, size: 19, color: "64748B" }),
          ...(url
            ? [new ExternalHyperlink({ link: url, children: [new TextRun({ text: url, style: "Hyperlink", color: "0563C1", underline: {}, size: 17 })] })]
            : []),
        ],
      })
    );
  });

  // Appendix B: source lineage clusters
  if (lineageClusters.length) {
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        spacing: { before: 240 },
        children: [new TextRun({ text: "Appendix B — Source Lineage", color: BRAND.navy })],
      })
    );
    lineageClusters.forEach((c, i) => {
      children.push(
        new Paragraph({
          spacing: { before: 100, after: 40 },
          children: [
            new TextRun({ text: `Cluster ${i + 1}: ${cleanText(c.rootTitle || c.rootClaimOrSource, 200)} `, bold: true, size: 20 }),
            new TextRun({
              text: `[${c.independent ? "independent root" : "single-source cluster"}]`,
              size: 18,
              color: c.independent ? "006100" : "9C5700",
            }),
          ],
        })
      );
      if (c.rootUrl) {
        children.push(
          new Paragraph({
            bullet: { level: 0 },
            spacing: { after: 20 },
            children: [
              new TextRun({ text: `ROOT ORIGIN${c.rootPublishedAt ? ` (${c.rootPublishedAt})` : ""}: `, bold: true, size: 18 }),
              new ExternalHyperlink({
                link: safeHttpUrl(c.rootUrl),
                children: [new TextRun({ text: c.rootUrl, style: "Hyperlink", color: "0563C1", underline: {}, size: 18 })],
              }),
            ],
          })
        );
      }
      (c.sources || []).forEach((s) => {
        const safe = safeHttpUrl(s.url);
        children.push(
          new Paragraph({
            bullet: { level: 1 },
            spacing: { after: 20 },
            children: [
              new TextRun({ text: `↳ DERIVATIVE: ${cleanText(s.title || s.url, 120)} (${s.domain || hostOf(s.url)})${s.publishedAt ? ` — ${s.publishedAt}` : ""} `, size: 18, color: "475569" }),
              ...(safe
                ? [new ExternalHyperlink({ link: safe, children: [new TextRun({ text: safe, style: "Hyperlink", color: "0563C1", underline: {}, size: 16 })] })]
                : []),
            ],
          })
        );
      });
    });
  }

  // Appendix C: claim → passage grounding
  const wordGrounding = ((doc as any).grounding || []) as any[];
  if (wordGrounding.length) {
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        spacing: { before: 240 },
        children: [new TextRun({ text: "Appendix C — Claim → Passage Grounding", color: BRAND.navy })],
      })
    );
    wordGrounding.forEach((g) => {
      const url = safeHttpUrl(g.sourceUrl);
      children.push(
        new Paragraph({
          spacing: { before: 80, after: 20 },
          children: [
            new TextRun({ text: `${g.claimId} [${g.verification || "UNVERIFIED"}] [${g.supportType}] `, bold: true, size: 19 }),
            new TextRun({ text: cleanText(g.claimText, 300), size: 19 }),
            ...(g.flag ? [new TextRun({ text: `  ⚠ ${cleanText(g.flag, 160)}`, bold: true, size: 18, color: "9C0006" })] : []),
          ],
        })
      );
      const reasonList = Array.isArray(g.downgradeReasons) ? g.downgradeReasons.join(", ") : g.downgradeReasonText || "";
      if (reasonList) {
        children.push(
          new Paragraph({
            bullet: { level: 0 },
            spacing: { after: 20 },
            children: [new TextRun({ text: `Downgrade reasons: ${cleanText(reasonList, 300)}`, size: 18, color: "9C0006", bold: true })],
          })
        );
      }
      children.push(
        new Paragraph({
          bullet: { level: 0 },
          spacing: { after: 20 },
          children: [
            new TextRun({ text: `Passage ${g.passageId || "—"}: `, bold: true, size: 18 }),
            new TextRun({ text: cleanText(g.exactQuote || "—", 600), italics: true, size: 18 }),
          ],
        })
      );
      children.push(
        new Paragraph({
          bullet: { level: 0 },
          spacing: { after: 20 },
          children: [
            new TextRun({ text: `Source: `, bold: true, size: 18 }),
            ...(url
              ? [new ExternalHyperlink({ link: url, children: [new TextRun({ text: url, style: "Hyperlink", color: "0563C1", underline: {}, size: 17 })] })]
              : [new TextRun({ text: g.sourceUrl || "—", size: 18 })]),
            new TextRun({ text: `  Match: ${Math.round((Number(g.matchScore) || 0) * 100)}% | Independent root sources: ${Number(g.independentRootSources) || 0} | Verifier: ${cleanText(g.verifierStatus || "", 160)}`, size: 17, color: "64748B" }),
          ],
        })
      );
      if (g.inferenceBridge) {
        children.push(
          new Paragraph({
            bullet: { level: 0 },
            spacing: { after: 20 },
            children: [new TextRun({ text: `Inference bridge: ${cleanText(g.inferenceBridge, 600)}`, size: 18, color: "475569" })],
          })
        );
      }
      if (g.auditNote) {
        children.push(
          new Paragraph({
            bullet: { level: 0 },
            spacing: { after: 20 },
            children: [new TextRun({ text: `Audit note: ${cleanText(g.auditNote, 600)}`, size: 18, italic: true, color: "475569" })],
          })
        );
      }
    });
  }

  // Appendix D: Human Review Queue (probe disagreement and probe explanations)
  const reviewQueue = wordGrounding.filter((g) => g.needsHumanReview || g.probeAudit);
  if (reviewQueue.length) {
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        spacing: { before: 240 },
        children: [new TextRun({ text: "Appendix D — Human Review Queue", color: BRAND.navy })],
      })
    );
    reviewQueue.forEach((g) => {
      children.push(
        new Paragraph({
          spacing: { before: 120, after: 40 },
          children: [
            new TextRun({ text: `${g.claimId} [${g.verification || "UNVERIFIED"}] `, bold: true, size: 19 }),
            new TextRun({ text: cleanText(g.claimText, 300), size: 19 }),
            ...(g.needsHumanReview
              ? [new TextRun({ text: `  NEEDS HUMAN REVIEW (${cleanText(g.reviewReason || "PROBE_DISAGREEMENT", 80)})`, bold: true, size: 18, color: "9C0006" })]
              : []),
          ],
        })
      );
      const probeAudit = g.probeAudit || null;
      const runs = Array.isArray(probeAudit?.runs) ? probeAudit.runs : [];
      if (probeAudit) {
        children.push(
          new Paragraph({
            bullet: { level: 0 },
            spacing: { after: 20 },
            children: [
              new TextRun({
                text: `Probe agreement: ${probeAudit.agreed ? "AGREED" : "DISAGREED"} (${probeAudit.agreementScope || "same-model"})`,
                bold: true,
                size: 18,
                color: probeAudit.agreed ? "166534" : "9C0006",
              }),
            ],
          })
        );
      }
      runs.forEach((run: any, idx: number) => {
        const label = idx === 0 ? "Run A" : "Run B";
        children.push(
          new Paragraph({
            bullet: { level: 0 },
            spacing: { before: 40, after: 10 },
            children: [
              new TextRun({
                text: `${label} (${cleanText(run.model || "unknown model", 80)}) — found counterexample: ${run.foundCounterexample ? "YES" : "NO"}${run.counterexampleCategory ? ` — category: ${cleanText(run.counterexampleCategory, 40)}` : ""}`,
                bold: true,
                size: 18,
              }),
            ],
          })
        );
        if (run.counterexampleWorld) {
          children.push(
            new Paragraph({
              bullet: { level: 1 },
              spacing: { after: 10 },
              children: [new TextRun({ text: `Counterexample world: ${cleanText(run.counterexampleWorld, 800)}`, size: 17 })],
            })
          );
        }
        if (run.whyConclusionFails) {
          children.push(
            new Paragraph({
              bullet: { level: 1 },
              spacing: { after: 10 },
              children: [new TextRun({ text: `Why the conclusion fails: ${cleanText(run.whyConclusionFails, 800)}`, size: 17 })],
            })
          );
        }
      });
    });
  }

  const word = new Document({
    creator: "ResearchSwarm",
    title: doc.meta.title,
    sections: [
      {
        properties: { page: { margin: { top: 1080, bottom: 1080, left: 1080, right: 1080 } } },
        headers: { default: header },
        footers: { default: footer },
        children,
      },
    ],
  });
  return await Packer.toBlob(word);
}

// ─── PowerPoint ──────────────────────────────────────────────

const PPT = {
  bg: "0B1220",
  panel: "13233A",
  white: "FFFFFF",
  muted: "94A3B8",
  cyan: "22D3EE",
  green: "10B981",
  amber: "F59E0B",
  red: "EF4444",
};

function pptBadgeColor(status: string) {
  return status === "VERIFIED" ? PPT.green : status === "PARTIAL" ? PPT.amber : PPT.red;
}

function addPptFooter(slide: any, pptx: any, doc: OfficeDoc, pageNo: number, total: number) {
  slide.addShape(pptx.ShapeType.rect, { x: 0, y: 5.35, w: 10, h: 0.28, fill: { color: "0E1B2E" }, line: { color: "0E1B2E", width: 0 } });
  slide.addText(`${doc.meta.classification} · ${doc.meta.title.slice(0, 70)}`, { x: 0.35, y: 5.38, w: 7.5, h: 0.22, fontSize: 8, color: PPT.muted, fontFace: "Aptos" });
  slide.addText(`${pageNo} / ${total}`, { x: 8.8, y: 5.38, w: 0.9, h: 0.22, fontSize: 8, color: PPT.muted, align: "right", fontFace: "Aptos" });
}

function slideTitle(slide: any, title: string, kicker = "") {
  slide.background = { color: PPT.bg };
  slide.addShape("rect", { x: 0, y: 0, w: 10, h: 0.09, fill: { color: PPT.cyan }, line: { color: PPT.cyan, width: 0 } });
  if (kicker) slide.addText(kicker.toUpperCase(), { x: 0.45, y: 0.3, w: 9.1, h: 0.3, fontSize: 10, bold: true, color: PPT.cyan, charSpacing: 1.5, fontFace: "Aptos" });
  slide.addText(title, { x: 0.45, y: 0.58, w: 9.1, h: 0.7, fontSize: 26, bold: true, color: PPT.white, fontFace: "Aptos" });
}

export async function buildPowerPointBriefing(input: OfficeDoc, opts: { withImages?: boolean } = {}): Promise<Blob> {
  const doc = normalizeOfficeDoc(input);
  const es = doc.executiveSummary;
  const warn = officeWarning(doc);
  const pptx = new pptxgen();
  pptx.layout = "LAYOUT_16x9";
  pptx.author = "ResearchSwarm";
  pptx.title = doc.meta.title;
  const slides: any[] = [];
  let total = 9;
  let n = 0;

  // 1. Title
  {
    const s = pptx.addSlide();
    s.background = { color: PPT.bg };
    s.addShape("rect", { x: 0, y: 0, w: 10, h: 5.63, fill: { color: PPT.bg }, line: { color: PPT.bg, width: 0 } });
    s.addShape("rect", { x: 0.6, y: 1.35, w: 0.09, h: 2.1, fill: { color: PPT.cyan }, line: { color: PPT.cyan, width: 0 } });
    s.addText("RESEARCHSWARM · EXECUTIVE BRIEFING", { x: 0.9, y: 1.25, w: 8.4, h: 0.3, fontSize: 11, bold: true, color: PPT.cyan, charSpacing: 1.5, fontFace: "Aptos" });
    s.addText(cleanText(doc.meta.title, 120), { x: 0.9, y: 1.6, w: 8.4, h: 0.9, fontSize: 34, bold: true, color: PPT.white, fontFace: "Aptos" });
    s.addText(cleanText(doc.meta.question, 220), { x: 0.9, y: 2.55, w: 8.3, h: 0.75, fontSize: 14, color: PPT.muted, fontFace: "Aptos" });
    s.addShape("roundRect", { x: 0.9, y: 3.55, w: es.verdict.length * 0.13 + 0.7, h: 0.42, fill: { color: pptBadgeColor(es.verdict) }, rectRadius: 0.08, line: { color: pptBadgeColor(es.verdict), width: 0 } });
    s.addText(es.verdict, { x: 0.9, y: 3.55, w: es.verdict.length * 0.13 + 0.7, h: 0.42, fontSize: 13, bold: true, color: "08101C", align: "center", fontFace: "Aptos" });
    s.addText(`Confidence ${es.confidenceScore}/100  ·  Source diversity ${es.sourceDiversityScore}/100`, { x: 0.9, y: 4.1, w: 8.3, h: 0.3, fontSize: 11, color: PPT.muted, fontFace: "Aptos" });
    s.addText(`${doc.meta.classification} · ${dateLabel(doc.meta.generatedAt)}${doc.meta.model ? ` · ${doc.meta.model}` : ""}`, { x: 0.9, y: 4.75, w: 8.3, h: 0.3, fontSize: 10, color: "64748B", fontFace: "Aptos" });
    s.addNotes(`Title slide. Verdict: ${es.verdict}. Question: ${doc.meta.question}. Classification: ${doc.meta.classification}. Generated ${dateLabel(doc.meta.generatedAt)}.`);
    slides.push(s);
    void n;
  }

  // 2. Executive summary
  {
    const s = pptx.addSlide();
    slideTitle(s, "Executive Summary — Bottom Line Up Front", "BLUF");
    if (warn) {
      s.addShape("rect", { x: 0.45, y: 1.38, w: 9.1, h: 0.42, fill: { color: "7C2D12" }, line: { color: PPT.amber, width: 1 } });
      s.addText(`⚠ ${warn}`, { x: 0.6, y: 1.43, w: 8.8, h: 0.32, fontSize: 11, bold: true, color: "FDE68A", fontFace: "Aptos" });
    }
    s.addShape("rect", { x: 0.45, y: warn ? 1.95 : 1.45, w: 9.1, h: 1.35, fill: { color: PPT.panel }, line: { color: "1E3A5F", width: 1 } });
    s.addText(cleanText(es.bottomLine || "No summary was generated.", 600), { x: 0.65, y: warn ? 2.05 : 1.55, w: 8.7, h: 1.15, fontSize: 15, color: PPT.white, valign: "top", fontFace: "Aptos" });
    const takeaways = (es.keyTakeaways || []).slice(0, 5).map((t) => ({ text: cleanText(t, 160), options: { bullet: { code: "2022" }, fontSize: 13, color: "E2E8F0", breakLine: true } }));
    if (takeaways.length) {
      s.addText(takeaways, { x: 0.6, y: warn ? 3.45 : 2.98, w: 8.8, h: 1.75, valign: "top", fontFace: "Aptos", paraSpaceAfter: 4 });
    }
    s.addNotes(`Bottom line up front: ${es.bottomLine || "n/a"}. Key takeaways: ${(es.keyTakeaways || []).join("; ")}`);
    slides.push(s);
  }

  // 3. Verification & diversity dashboard
  {
    const s = pptx.addSlide();
    slideTitle(s, "Verification & Source Diversity", "Dashboard");
    const kpis = [
      { label: "VERDICT", value: es.verdict, color: pptBadgeColor(es.verdict) },
      { label: "CONFIDENCE", value: `${es.confidenceScore}/100`, color: PPT.cyan },
      { label: "DIVERSITY", value: `${es.sourceDiversityScore}/100`, color: es.sourceDiversityScore >= 65 ? PPT.green : es.sourceDiversityScore >= 35 ? PPT.amber : PPT.red },
      { label: "SOURCES", value: String(doc.sources.length), color: PPT.white },
    ];
    kpis.forEach((k, i) => {
      const x = 0.45 + i * 2.31;
      s.addShape("rect", { x, y: 1.45, w: 2.12, h: 1.15, fill: { color: PPT.panel }, line: { color: k.color, width: 1.25 } });
      s.addText(k.label, { x: x + 0.12, y: 1.53, w: 1.9, h: 0.25, fontSize: 9, bold: true, color: PPT.muted, charSpacing: 1, fontFace: "Aptos" });
      s.addText(k.value, { x: x + 0.12, y: 1.83, w: 1.9, h: 0.55, fontSize: k.value.length > 6 ? 17 : 22, bold: true, color: k.color, fontFace: "Aptos" });
    });
    s.addChart(pptx.ChartType.bar, [{ name: "Score", labels: ["Confidence", "Diversity"], values: [es.confidenceScore, es.sourceDiversityScore] }], {
      x: 0.45, y: 2.8, w: 4.4, h: 2.35, barDir: "bar", chartColors: [PPT.cyan], showValue: true, showLegend: false, valAxisMaxVal: 100,
      catAxisLabelColor: "E2E8F0", valAxisLabelColor: "94A3B8", title: "Scores out of 100", showTitle: true, titleColor: "E2E8F0", titleFontSize: 11,
    });
    const statusCounts = { VERIFIED: 0, PARTIAL: 0, UNVERIFIED: 0 } as Record<string, number>;
    doc.findings.forEach((f) => { statusCounts[f.status] = (statusCounts[f.status] || 0) + 1; });
    const lines = [
      { text: `Findings: ${doc.findings.length}`, options: { bold: true, fontSize: 13, color: PPT.white, breakLine: true } },
      { text: `VERIFIED: ${statusCounts.VERIFIED}   PARTIAL: ${statusCounts.PARTIAL}   UNVERIFIED: ${statusCounts.UNVERIFIED}`, options: { fontSize: 11, color: "CBD5E1", breakLine: true } },
      { text: `Root domains: ${((doc.metrics as any)?.domains || [...new Set(doc.sources.map((x) => x.domain))]).slice(0, 10).join(", ") || "none"}`, options: { fontSize: 10, color: PPT.muted, breakLine: true, paraSpaceBefore: 8 } },
      { text: `Tokens: ${(doc.metrics as any)?.totalTokens || 0} · Latency: ${((doc.metrics as any)?.totalLatencyMs || 0) / 1000}s`, options: { fontSize: 10, color: PPT.muted } },
    ];
    s.addText(lines, { x: 5.05, y: 2.85, w: 4.55, h: 2.25, valign: "top", fontFace: "Aptos" });
    s.addNotes(`Verification dashboard. Verdict ${es.verdict}, confidence ${es.confidenceScore}/100, diversity ${es.sourceDiversityScore}/100 across ${doc.sources.length} sources.${warn ? ` Warning: ${warn}` : ""}`);
    slides.push(s);
  }

  // 4-5. Key findings (2 slides)
  const findingPages = (chunk: typeof doc.findings) => {
    const s = pptx.addSlide();
    slideTitle(s, "Key Findings", "Evidence");
    let y = 1.45;
    for (const f of chunk) {
      const rowH = 1.72;
      s.addShape("rect", { x: 0.45, y, w: 9.1, h: rowH - 0.12, fill: { color: PPT.panel }, line: { color: "1E3A5F", width: 1 } });
      s.addShape("rect", { x: 0.45, y, w: 0.08, h: rowH - 0.12, fill: { color: pptBadgeColor(f.status) }, line: { color: pptBadgeColor(f.status), width: 0 } });
      s.addText(cleanText(f.claim, 120), { x: 0.68, y: y + 0.08, w: 7.3, h: 0.36, fontSize: 13.5, bold: true, color: PPT.white, fontFace: "Aptos" });
      s.addShape("roundRect", { x: 8.05, y: y + 0.1, w: 1.35, h: 0.3, fill: { color: pptBadgeColor(f.status) }, rectRadius: 0.06, line: { color: pptBadgeColor(f.status), width: 0 } });
      s.addText(f.status, { x: 8.05, y: y + 0.1, w: 1.35, h: 0.3, fontSize: 9.5, bold: true, color: "08101C", align: "center", fontFace: "Aptos" });
      s.addText(cleanText(f.detail, 340), { x: 0.68, y: y + 0.5, w: 8.7, h: 0.8, fontSize: 10.5, color: "CBD5E1", valign: "top", fontFace: "Aptos" });
      s.addText(`${f.id} · Impact ${f.impact} · ${(f.evidence || []).length} source(s): ${(f.evidence || []).slice(0, 3).map((e) => e.domain).filter(Boolean).join(", ") || "none"}`, { x: 0.68, y: y + rowH - 0.43, w: 8.7, h: 0.25, fontSize: 8.5, color: PPT.muted, fontFace: "Aptos" });
      y += rowH;
    }
    s.addNotes(chunk.map((f) => `${f.id} [${f.status}] ${f.claim}: ${cleanText(f.detail, 200)}`).join("\n"));
    slides.push(s);
  };
  const fChunks = [doc.findings.slice(0, 2), doc.findings.slice(2, 4)].filter((c) => c.length);
  if (!fChunks.length) {
    const s = pptx.addSlide();
    slideTitle(s, "Key Findings", "Evidence");
    s.addText("No findings were recorded for this run.", { x: 0.45, y: 1.6, w: 9.1, h: 0.6, fontSize: 16, color: PPT.muted, fontFace: "Aptos" });
    slides.push(s);
  } else {
    fChunks.forEach(findingPages);
  }

  // 6. Evidence & images
  {
    const s = pptx.addSlide();
    slideTitle(s, "Evidence & Sources", "Provenance");
    const topSources = doc.sources.slice(0, 6);
    const srcLines = topSources.flatMap((src) => [
      { text: `[${src.id}] ${cleanText(src.title, 80)} (${src.domain || "unknown"}) — ${src.verification}`, options: { fontSize: 10, bold: true, color: PPT.white, breakLine: true } },
      { text: cleanText(src.snippet, 120), options: { fontSize: 8.5, color: PPT.muted, breakLine: true, paraSpaceAfter: 4 } },
    ]);
    s.addText(srcLines.length ? srcLines : [{ text: "No sources recorded.", options: { fontSize: 12, color: PPT.muted } }], { x: 0.45, y: 1.45, w: 5.0, h: 3.7, valign: "top", fontFace: "Aptos" });

    let placed = 0;
    if (opts.withImages !== false) {
      const imgs = doc.findings.flatMap((f) => f.images || []).slice(0, 2);
      let iy = 1.45;
      for (const im of imgs) {
        const img = await fetchImage(im.url);
        if (!img) continue;
        try {
          s.addImage({ data: `image/${img.ext === "jpg" ? "jpeg" : img.ext};base64,${btoa(String.fromCharCode(...img.data))}`, x: 5.65, y: iy, w: 3.9, h: 1.9, sizing: { type: "contain", w: 3.9, h: 1.9 } });
          s.addText(cleanText(im.caption || "Research image", 90), { x: 5.65, y: iy + 1.92, w: 3.9, h: 0.25, fontSize: 8, italic: true, color: PPT.muted, fontFace: "Aptos" });
          placed += 1;
          iy += 2.25;
        } catch {}
      }
    }
    if (!placed) {
      s.addShape("rect", { x: 5.65, y: 1.45, w: 3.9, h: 3.2, fill: { color: PPT.panel }, line: { color: "1E3A5F", width: 1 } });
      s.addText("No embeddable factual images were available for this run.", { x: 5.85, y: 2.6, w: 3.5, h: 0.9, fontSize: 11, color: PPT.muted, align: "center", fontFace: "Aptos" });
    }
    s.addNotes(`Key sources: ${topSources.map((x) => `[${x.id}] ${x.title} (${x.domain})`).join("; ")}`);
    slides.push(s);
  }

  // 7. Recommendations & priority matrix
  {
    const s = pptx.addSlide();
    slideTitle(s, "Recommendations & Priority Matrix", "Action");
    const rows: any[] = [
      [
        { text: "Initiative / Claim", options: { bold: true, color: PPT.white, fill: { color: "1E3A5F" }, fontSize: 9.5 } },
        { text: "Priority", options: { bold: true, color: PPT.white, fill: { color: "1E3A5F" }, fontSize: 9.5 } },
        { text: "Effort", options: { bold: true, color: PPT.white, fill: { color: "1E3A5F" }, fontSize: 9.5 } },
        { text: "Impact", options: { bold: true, color: PPT.white, fill: { color: "1E3A5F" }, fontSize: 9.5 } },
        { text: "Conf.", options: { bold: true, color: PPT.white, fill: { color: "1E3A5F" }, fontSize: 9.5 } },
        { text: "Next step", options: { bold: true, color: PPT.white, fill: { color: "1E3A5F" }, fontSize: 9.5 } },
      ],
    ];
    doc.matrix.slice(0, 4).forEach((m) => {
      rows.push([
        { text: cleanText(m.initiativeOrClaim, 70), options: { fontSize: 9, color: PPT.white } },
        { text: m.priority, options: { fontSize: 9, bold: true, color: m.priority === "P1" ? PPT.red : m.priority === "P2" ? PPT.amber : PPT.green } },
        { text: m.effort, options: { fontSize: 9, color: "CBD5E1" } },
        { text: m.impact, options: { fontSize: 9, color: "CBD5E1" } },
        { text: String(m.confidence), options: { fontSize: 9, color: "CBD5E1" } },
        { text: cleanText(m.nextStep, 70), options: { fontSize: 9, color: "CBD5E1" } },
      ]);
    });
    s.addTable(rows, { x: 0.45, y: 1.45, w: 5.3, colW: [1.55, 0.62, 0.55, 0.62, 0.5, 1.46], border: { pt: 0.5, color: "1E3A5F" }, rowH: 0.42, valign: "middle" });
    const recLines = doc.recommendations.slice(0, 4).flatMap((r) => [
      { text: `${r.title} [${r.priority}]`, options: { fontSize: 10.5, bold: true, color: PPT.cyan, breakLine: true } },
      { text: cleanText(r.nextSteps?.[0] || r.rationale || "", 140), options: { fontSize: 9, color: "CBD5E1", breakLine: true, paraSpaceAfter: 5 } },
    ]);
    s.addText("RECOMMENDATIONS", { x: 5.95, y: 1.45, w: 3.6, h: 0.25, fontSize: 9, bold: true, color: PPT.muted, charSpacing: 1, fontFace: "Aptos" });
    s.addText(recLines.length ? recLines : [{ text: "No recommendations recorded.", options: { fontSize: 10, color: PPT.muted } }], { x: 5.95, y: 1.75, w: 3.6, h: 3.4, valign: "top", fontFace: "Aptos" });
    s.addNotes(`Priority matrix rows: ${doc.matrix.slice(0, 4).map((m) => `${m.priority} ${m.initiativeOrClaim} (${m.nextStep})`).join("; ")}`);
    slides.push(s);
  }

  // 8. Next steps & risks
  {
    const s = pptx.addSlide();
    slideTitle(s, "Next Steps, Risks & Open Questions", "Watch-outs");
    const risks = doc.riskRegister.slice(0, 4).flatMap((r) => [
      { text: `${r.likelihood}/${r.severity} — ${cleanText(r.risk, 100)}`, options: { fontSize: 10.5, bold: true, color: PPT.white, breakLine: true } },
      { text: cleanText(r.mitigation, 130), options: { fontSize: 9, color: PPT.muted, breakLine: true, paraSpaceAfter: 5 } },
    ]);
    s.addText("RISK REGISTER", { x: 0.45, y: 1.42, w: 4.4, h: 0.25, fontSize: 9, bold: true, color: PPT.muted, charSpacing: 1, fontFace: "Aptos" });
    s.addText(risks.length ? risks : [{ text: "No material risks recorded.", options: { fontSize: 10, color: PPT.muted } }], { x: 0.45, y: 1.72, w: 4.45, h: 3.4, valign: "top", fontFace: "Aptos" });
    const steps = (doc.matrix.slice(0, 5).map((m, i) => `${i + 1}. ${cleanText(m.nextStep || m.initiativeOrClaim, 120)}`));
    const openQ = [
      ...(warn ? ["What independent sources would resolve the low diversity?"] : []),
      ...(es.verdict === "UNVERIFIED" ? ["Which primary source could confirm or refute the claim?"] : ["What new evidence would change the verdict?"]),
    ];
    s.addText("NEXT STEPS", { x: 5.2, y: 1.42, w: 4.35, h: 0.25, fontSize: 9, bold: true, color: PPT.muted, charSpacing: 1, fontFace: "Aptos" });
    s.addText(steps.length ? steps.map((t) => ({ text: t, options: { fontSize: 10, color: "E2E8F0", breakLine: true, paraSpaceAfter: 3 } })) : [{ text: "Confirm the sources before publishing.", options: { fontSize: 10, color: PPT.muted } }], { x: 5.2, y: 1.72, w: 4.35, h: 2.0, valign: "top", fontFace: "Aptos" });
    s.addText("OPEN QUESTIONS", { x: 5.2, y: 3.75, w: 4.35, h: 0.25, fontSize: 9, bold: true, color: PPT.muted, charSpacing: 1, fontFace: "Aptos" });
    s.addText(openQ.map((t) => ({ text: `? ${t}`, options: { fontSize: 10, color: "E2E8F0", breakLine: true } })), { x: 5.2, y: 4.02, w: 4.35, h: 1.05, valign: "top", fontFace: "Aptos" });
    s.addNotes(`Risks: ${doc.riskRegister.map((r) => r.risk).join("; ") || "none"}. Next steps: ${steps.join(" ")}`);
    slides.push(s);
  }

  // 9. Sources appendix
  {
    const s = pptx.addSlide();
    slideTitle(s, "Appendix — Sources", "References");
    const lines = doc.sources.slice(0, 14).flatMap((src, i) => {
      const url = safeHttpUrl(src.url);
      return [{ text: `${i + 1}. [${src.id}] ${cleanText(src.title, 70)} — ${src.domain} (${src.verification})${url ? `  ${url.slice(0, 70)}` : ""}`, options: { fontSize: 9, color: "E2E8F0", breakLine: true, paraSpaceAfter: 3 } }];
    });
    s.addText(lines.length ? lines : [{ text: "No sources recorded.", options: { fontSize: 12, color: PPT.muted } }], { x: 0.45, y: 1.4, w: 9.1, h: 3.75, valign: "top", fontFace: "Aptos" });
    s.addNotes(`Full source list (${doc.sources.length}). Each source is marked VERIFIED, PARTIAL or UNVERIFIED.`);
    slides.push(s);
  }

  total = slides.length;
  slides.forEach((s, i) => {
    if (i === 0) return;
    addPptFooter(s, pptx, doc, i + 1, total);
  });
  const out = await pptx.write({ outputType: "blob" });
  return out as Blob;
}

// ─── CSV ─────────────────────────────────────────────────────

function csvCell(v: any) {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function matrixToCsv(input: OfficeDoc): string {
  const doc = normalizeOfficeDoc(input);
  const header = ["Initiative / Claim", "Priority", "Effort", "Impact", "Confidence", "Owner", "Next Step"];
  const rows = doc.matrix.map((m) => [m.initiativeOrClaim, m.priority, m.effort, m.impact, m.confidence, m.owner, m.nextStep]);
  return [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n");
}

// ─── Download dispatcher ─────────────────────────────────────

export async function downloadOffice(doc: OfficeDoc, kind: "xlsx" | "docx" | "pptx" | "csv") {
  const base = fileBase(doc);
  if (kind === "csv") {
    saveAs(new Blob([matrixToCsv(doc)], { type: "text/csv;charset=utf-8" }), `${base}-claims-matrix.csv`);
    return;
  }
  if (kind === "xlsx") {
    saveAs(await buildExcelPackage(doc), `${base}-analysis-pack.xlsx`);
    return;
  }
  if (kind === "docx") {
    saveAs(await buildWordMemo(doc), `${base}-executive-memo.docx`);
    return;
  }
  if (kind === "pptx") {
    saveAs(await buildPowerPointBriefing(doc), `${base}-executive-briefing.pptx`);
  }
}
