// Compact export starters for a BoardroomPackage-like object.
// The production version lives in Documents/project/src/lib/officeExporters.ts and
// adds full styling, hyperlinks, images, and claim-specific packs.
// Requires: exceljs, docx, pptxgenjs (browser download uses Blob).

import ExcelJS from "exceljs";
import { Document, Packer, Paragraph, HeadingLevel, TextRun, Table, TableRow, TableCell, WidthType } from "docx";
import PptxGenJS from "pptxgenjs";

export type BoardroomDoc = {
  meta: { title: string; question: string; generatedAt: string; model?: string; classification?: string };
  executiveSummary: {
    bottomLine: string;
    keyTakeaways: string[];
    confidenceScore: number;
    sourceDiversityScore: number;
    verdict: "VERIFIED" | "PARTIAL" | "UNVERIFIED";
  };
  findings: Array<{ heading: string; body: string; verification?: string }>;
  sources: Array<{ title: string; url: string; domain?: string; publishedAt?: string; verification?: string }>;
  lineage?: {
    totalSources: number;
    distinctDomains: number;
    independentRootSources: number;
    dependencyRatio: number;
    singleSourceEcho?: boolean;
    singleSourceDependency?: boolean;
    dependencyWarning?: string;
    editorGuidance?: string;
  };
  lineageClusters?: Array<{
    rootTitle?: string;
    rootClaimOrSource?: string;
    rootUrl?: string;
    rootDomain?: string;
    rootPublishedAt?: string;
    rootBasis?: string;
    independent?: boolean;
    sources?: Array<{ title?: string; url: string; domain?: string; rootDomain?: string; publishedAt?: string }>;
  }>;
  recommendations?: Array<{ title: string; rationale?: string; priority?: string }>;
};

const pct = (v: number | undefined) => `${Math.round((Number(v) || 0) * 100)}%`;
const echoOn = (doc: BoardroomDoc) => Boolean(doc.lineage?.singleSourceEcho || doc.lineage?.singleSourceDependency);

export async function buildWorkbook(doc: BoardroomDoc): Promise<Blob> {
  const wb = new ExcelJS.Workbook();
  const lin = doc.lineage;
  const summary = wb.addWorksheet("Executive Summary");
  summary.addRow(["Field", "Value"]);
  summary.addRow(["Title", doc.meta.title]);
  summary.addRow(["Question", doc.meta.question]);
  summary.addRow(["Verdict", doc.executiveSummary.verdict]);
  summary.addRow(["Bottom line", doc.executiveSummary.bottomLine]);
  summary.addRow(["Confidence", doc.executiveSummary.confidenceScore]);
  summary.addRow(["Diversity", doc.executiveSummary.sourceDiversityScore]);
  if (lin) {
    summary.addRow(["Total Sources", lin.totalSources]);
    summary.addRow(["Distinct Domains", lin.distinctDomains]);
    summary.addRow(["Independent Root Sources", lin.independentRootSources]);
    summary.addRow(["Dependency Ratio", pct(lin.dependencyRatio)]);
    summary.addRow(["Single-Source Echo", echoOn(doc) ? "YES" : "NO"]);
    if (echoOn(doc)) summary.addRow(["⚠ Single-Source Echo", lin.dependencyWarning || ""]);
  }
  summary.columns = [{ width: 32 }, { width: 110 }];

  const sources = wb.addWorksheet("Sources");
  sources.addRow(["Title", "URL", "Domain", "Published", "Verification"]);
  doc.sources.forEach((s) => sources.addRow([s.title, s.url, s.domain || "", s.publishedAt || "", s.verification || ""]));

  const lineage = wb.addWorksheet("Source Lineage");
  lineage.addRow(["Root Source", "Derived URL", "Domain", "Dependency Type", "Published"]);
  (doc.lineageClusters || []).forEach((c) => {
    lineage.addRow([c.rootTitle || c.rootClaimOrSource, c.rootUrl, c.rootDomain, c.independent ? "ROOT ORIGIN (independent)" : "ROOT ORIGIN (single-source echo)", c.rootPublishedAt || ""]);
    (c.sources || []).forEach((s) => lineage.addRow([c.rootTitle || c.rootClaimOrSource, s.url, s.rootDomain || s.domain, "DERIVATIVE — repeats root", s.publishedAt || ""]));
  });
  lineage.columns = [{ width: 44 }, { width: 56 }, { width: 24 }, { width: 38 }, { width: 24 }];

  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

export async function buildDocx(doc: BoardroomDoc): Promise<Blob> {
  const lin = doc.lineage;
  const children: Array<Paragraph | Table> = [
    new Paragraph({ text: doc.meta.title, heading: HeadingLevel.TITLE }),
    new Paragraph({ text: doc.meta.question }),
    new Paragraph({
      children: [new TextRun({ text: `VERDICT: ${doc.executiveSummary.verdict}`, bold: true })],
    }),
    new Paragraph({ text: doc.executiveSummary.bottomLine }),
  ];
  if (echoOn(doc)) {
    children.push(
      new Paragraph({ spacing: { before: 200 }, children: [new TextRun({ text: "SINGLE-SOURCE ECHO WARNING", bold: true, color: "9C0006" })] }),
      new Paragraph({ children: [new TextRun({ text: lin?.dependencyWarning || "" , bold: true })] }),
      ...(lin?.editorGuidance ? [new Paragraph({ children: [new TextRun({ text: lin.editorGuidance, italics: true })] })] : [])
    );
  }
  children.push(new Paragraph({ text: "Key Findings", heading: HeadingLevel.HEADING_1 }));
  doc.findings.forEach((f) => {
    children.push(new Paragraph({ children: [new TextRun({ text: `${f.heading} [${f.verification || "UNVERIFIED"}]`, bold: true })] }));
    children.push(new Paragraph({ text: f.body }));
  });
  if ((doc.lineageClusters || []).length) {
    children.push(new Paragraph({ text: "Source Lineage", heading: HeadingLevel.HEADING_1 }));
    (doc.lineageClusters || []).forEach((c, i) => {
      children.push(new Paragraph({ children: [new TextRun({ text: `Cluster ${i + 1}: ${c.rootTitle || c.rootClaimOrSource}`, bold: true })] }));
      children.push(new Paragraph({ children: [new TextRun({ text: `ROOT ORIGIN: ${c.rootUrl} (${c.rootDomain || ""}) ${c.rootPublishedAt || ""}` })] }));
      (c.sources || []).forEach((s) => children.push(new Paragraph({ text: `↳ DERIVATIVE: ${s.title || s.url} — ${s.url} ${s.publishedAt || ""}` })));
    });
  }
  const table = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({ children: [new TableCell({ children: [new Paragraph("Metric")] }), new TableCell({ children: [new Paragraph("Value")] })] }),
      ...(
        [
          ["Total Sources", String(lin?.totalSources ?? doc.sources.length)],
          ["Distinct Domains", String(lin?.distinctDomains ?? "")],
          ["Independent Root Sources", String(lin?.independentRootSources ?? "")],
          ["Dependency Ratio", pct(lin?.dependencyRatio)],
          ["Single-Source Echo", echoOn(doc) ? "YES" : "NO"],
        ] as Array<[string, string]>
      ).map(([k, v]) => new TableRow({ children: [new TableCell({ children: [new Paragraph(k)] }), new TableCell({ children: [new Paragraph(v)] })] })),
    ],
  });
  children.push(new Paragraph({ text: "Dependency Metrics", heading: HeadingLevel.HEADING_1 }), table);
  const docx = new Document({ sections: [{ children }] });
  return Packer.toBlob(docx);
}

export async function buildPptx(doc: BoardroomDoc): Promise<Blob> {
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_WIDE";
  const s1 = pptx.addSlide();
  s1.addText(doc.meta.title, { x: 0.6, y: 0.6, w: 12, h: 0.8, fontSize: 30, bold: true });
  s1.addText(doc.meta.question, { x: 0.6, y: 1.5, w: 12, h: 0.8, fontSize: 18 });
  s1.addText(`Verdict: ${doc.executiveSummary.verdict}`, { x: 0.6, y: 2.5, w: 6, h: 0.5, fontSize: 20, bold: true });
  const s2 = pptx.addSlide();
  s2.addText("Bottom line", { x: 0.6, y: 0.4, w: 12, h: 0.5, fontSize: 24, bold: true });
  s2.addText(doc.executiveSummary.bottomLine, { x: 0.6, y: 1.0, w: 12, h: 1.5, fontSize: 16 });
  const lin = doc.lineage;
  if (lin) {
    const s3 = pptx.addSlide();
    s3.addText("Source Lineage", { x: 0.6, y: 0.4, w: 12, h: 0.5, fontSize: 24, bold: true });
    s3.addText(
      `Total sources: ${lin.totalSources} | Domains: ${lin.distinctDomains} | Independent roots: ${lin.independentRootSources} | Dependency: ${pct(lin.dependencyRatio)}`,
      { x: 0.6, y: 1.1, w: 12, h: 0.8, fontSize: 16 }
    );
    if (echoOn(doc)) s3.addText(lin.dependencyWarning || "Single-Source Echo detected", { x: 0.6, y: 2.1, w: 12, h: 0.9, fontSize: 16, color: "9C0006", bold: true });
  }
  return (await pptx.write({ outputType: "blob" })) as Blob;
}

export function toResearchCsv(doc: BoardroomDoc): string {
  const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lin = doc.lineage || { totalSources: doc.sources.length, distinctDomains: 0, independentRootSources: 0, dependencyRatio: 0 };
  const rows = ['Section,Title,URL,Domain,Role,Cluster,PublishedAt,Verification,Priority'];
  const add = (cells: unknown[]) => rows.push(cells.map(esc).join(","));
  add(["Source Lineage", "Total Sources", "", "", "summary", "", "", lin.totalSources, ""]);
  add(["Source Lineage", "Distinct Domains", "", "", "summary", "", "", lin.distinctDomains, ""]);
  add(["Source Lineage", "Independent Root Sources", "", "", "summary", "", "", lin.independentRootSources, ""]);
  add(["Source Lineage", "Dependency Ratio", "", "", "summary", "", "", pct(lin.dependencyRatio), ""]);
  add(["Source Lineage", "Single-Source Echo", "", "", "summary", "", "", echoOn(doc) ? "YES" : "NO", ""]);
  if (doc.lineage?.dependencyWarning) add(["Source Lineage", "Dependency Warning", "", "", "summary", "", "", doc.lineage.dependencyWarning, ""]);
  (doc.lineageClusters || []).forEach((c, i) => {
    add(["Source Lineage", c.rootTitle || c.rootClaimOrSource, c.rootUrl, c.rootDomain, "root", `Cluster ${i + 1}`, c.rootPublishedAt, c.independent ? "independent root" : "single-source cluster", ""]);
    (c.sources || []).forEach((s) => add(["Source Lineage", s.title || s.url, s.url, s.rootDomain || s.domain, "derivative", `Cluster ${i + 1}`, s.publishedAt, "same origin as root", ""]));
  });
  doc.sources.forEach((s) => add(["Sources", s.title, s.url, s.domain, "source", "", s.publishedAt, s.verification, ""]));
  (doc.recommendations || []).forEach((r) => add(["Recommendations", r.title, "", "", "recommendation", "", "", "", r.priority]));
  return rows.join("\n");
}

export async function downloadOffice(doc: BoardroomDoc, kind: "xlsx" | "docx" | "pptx" | "csv") {
  const base = `research-${(doc.meta.title || "brief").replace(/[^a-z0-9-_]+/gi, "_").slice(0, 60)}`;
  const map = {
    xlsx: { blob: () => buildWorkbook(doc), ext: "xlsx", type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
    docx: { blob: () => buildDocx(doc), ext: "docx", type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
    pptx: { blob: () => buildPptx(doc), ext: "pptx", type: "application/vnd.openxmlformats-officedocument.presentationml.presentation" },
    csv: { blob: async () => new Blob([toResearchCsv(doc)], { type: "text/csv" }), ext: "csv", type: "text/csv" },
  }[kind];
  const blob = await map.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${base}.${map.ext}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
