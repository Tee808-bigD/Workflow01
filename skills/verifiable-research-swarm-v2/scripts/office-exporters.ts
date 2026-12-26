import ExcelJS from "exceljs";
import { Document, Packer, Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell, ExternalHyperlink } from "docx";
import PptxGenJS from "pptxgenjs";
import { saveAs } from "file-saver";

export async function exportExcel(doc: any, filename = "research-pack.xlsx") {
  const wb = new ExcelJS.Workbook();
  wb.creator = "ResearchSwarm";

  const summary = wb.addWorksheet("Executive Summary");
  summary.addRow(["Question", doc.meta.question]);
  summary.addRow(["Generated", doc.meta.generatedAt]);
  summary.addRow(["Verdict", doc.executiveSummary.verdict]);
  summary.addRow(["Source Diversity", doc.metrics.sourceDiversityScore]);
  summary.addRow(["Independent Roots", doc.metrics.independentRootSources]);
  summary.addRow(["Bottom Line", doc.executiveSummary.bottomLine]);

  const claims = wb.addWorksheet("Claims Matrix");
  claims.addRow([
    "Claim ID",
    "Claim",
    "Verdict",
    "Support Type",
    "Downgrade Reasons",
    "Independent Roots",
    "Audit Note",
  ]);
  claims.getRow(1).font = { bold: true };
  claims.views = [{ state: "frozen", ySplit: 1 }];
  doc.claims.forEach((c: any) => {
    claims.addRow([
      c.claimId,
      c.claimText,
      c.verification,
      c.supportType,
      (c.downgradeReasons || []).join(", "),
      c.independentRootSources ?? "",
      c.auditNote || "",
    ]);
  });
  claims.autoFilter = { from: "A1", to: "G1" };

  const sources = wb.addWorksheet("Sources & Lineage");
  sources.addRow(["ID", "Title", "Domain", "Cluster", "Root?", "Verification", "URL"]);
  sources.getRow(1).font = { bold: true };
  doc.sources.forEach((s: any) => {
    const row = sources.addRow([s.id, s.title, s.domain, s.clusterId || "", s.isRoot ? "YES" : "NO", s.verification, s.url]);
    row.getCell(7).value = { text: s.url, hyperlink: s.url };
  });

  const buf = await wb.xlsx.writeBuffer();
  saveAs(new Blob([buf]), filename);
}

export async function exportWord(doc: any, filename = "research-memo.docx") {
  const children: any[] = [
    new Paragraph({ text: doc.meta.title, heading: HeadingLevel.TITLE }),
    new Paragraph({ text: `Question: ${doc.meta.question}` }),
    new Paragraph({ text: `Verdict: ${doc.executiveSummary.verdict} | Diversity: ${doc.metrics.sourceDiversityScore}/100 | Independent Roots: ${doc.metrics.independentRootSources}` }),
    new Paragraph({ text: "Executive Summary", heading: HeadingLevel.HEADING_1 }),
    new Paragraph({ text: doc.executiveSummary.bottomLine }),
  ];

  for (const c of doc.claims) {
    children.push(
      new Paragraph({ text: `${c.claimId}: ${c.verification} — ${c.claimText}`, heading: HeadingLevel.HEADING_2 }),
      new Paragraph({ text: `Support: ${c.supportType} | Reasons: ${(c.downgradeReasons || []).join(", ") || "None"}` }),
      new Paragraph({ text: c.auditNote || "" })
    );
  }

  const d = new Document({ sections: [{ children }] });
  const blob = await Packer.toBlob(d);
  saveAs(blob, filename);
}

export async function exportPowerPoint(doc: any, filename = "research-briefing.pptx") {
  const pptx = new PptxGenJS();
  const titleSlide = pptx.addSlide();
  titleSlide.addText(doc.meta.title, { x: 0.5, y: 1.5, fontSize: 28, bold: true });
  titleSlide.addText(`Verdict: ${doc.executiveSummary.verdict}`, { x: 0.5, y: 2.5, fontSize: 18 });

  const execSlide = pptx.addSlide();
  execSlide.addText("Executive Summary", { x: 0.5, y: 0.3, fontSize: 22, bold: true });
  execSlide.addText(doc.executiveSummary.bottomLine, { x: 0.5, y: 1.0, w: 9, fontSize: 14 });

  const claimsSlide = pptx.addSlide();
  claimsSlide.addText("Key Claims & Audit", { x: 0.5, y: 0.3, fontSize: 22, bold: true });
  claimsSlide.addText(
    doc.claims
      .slice(0, 5)
      .map((c: any) => `• [${c.verification}] ${c.claimText} (${(c.downgradeReasons || []).join(", ") || "direct"})`)
      .join("\n"),
    { x: 0.5, y: 1.0, w: 9, fontSize: 12 }
  );

  await pptx.writeFile({ fileName: filename });
}
