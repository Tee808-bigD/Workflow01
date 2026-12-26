// ─── Export Utilities ─────────────────────────────────────────
import { claimGroundingRows } from "./grounding.js";

function groundingRowsFor(doc) {
  if (Array.isArray(doc?.groundingRows) && doc.groundingRows.length) return doc.groundingRows;
  if (Array.isArray(doc?.groundedClaims) && doc.groundedClaims.length) return claimGroundingRows(doc.groundedClaims);
  return [];
}

const downloadBlob = (filename, content, mime) => {
  const blob = new Blob([content], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const escapeXml = (s) =>
  String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/'/g, "&apos;")
    .replace(/"/g, "&quot;");

const badge = (v) =>
  v === "VERIFIED" ? "✅ VERIFIED" : v === "PARTIAL" ? "⚠️ PARTIAL" : "❌ UNVERIFIED";

const slug = (doc) => (doc.id || "report").replace(/[^a-zA-Z0-9-_]/g, "_");

// Resolve source-independence / lineage info from a research or claim document.
function lineageInfo(doc) {
  const m = doc?.metrics || {};
  const l = doc?.lineage || {};
  const d = doc?.diversity || {};
  const totalSources = m.totalSources ?? l.totalSources ?? doc.totalSources ?? d.totalSources ?? (doc.sources?.length || 0);
  const distinctDomains =
    m.distinctDomains ?? l.distinctDomains ?? doc.distinctDomains ?? d.distinctDomains ?? d.uniqueRootDomains ?? 0;
  const independentRootSources =
    m.independentRootSources ?? l.independentRootSources ?? doc.independentRootSources ?? d.independentRootSources ?? distinctDomains;
  const dependencyRatio =
    m.dependencyRatio ??
    l.dependencyRatio ??
    doc.dependencyRatio ??
    d.dependencyRatio ??
    (totalSources > 0 ? 1 - independentRootSources / totalSources : 0);
  const singleSourceEcho = Boolean(
    m.singleSourceEcho ??
      l.singleSourceEcho ??
      doc.singleSourceEcho ??
      d.singleSourceEcho ??
      m.singleSourceDependency ??
      l.singleSourceDependency ??
      doc.singleSourceDependency ??
      d.singleSourceDependency ??
      (totalSources > 0 && independentRootSources <= 1)
  );
  const singleSourceDependency = singleSourceEcho;
  const clusters = doc.lineageClusters || l.lineageClusters || [];
  const rootCluster = clusters[0];
  const rootLabel = rootCluster
    ? `${rootCluster.rootTitle || rootCluster.rootClaimOrSource || rootCluster.rootUrl || "unknown"}${rootCluster.rootDomain ? ` — ${rootCluster.rootDomain}` : ""}`
    : "unknown";
  const dependencyWarning =
    m.dependencyWarning ??
    l.dependencyWarning ??
    doc.dependencyWarning ??
    (singleSourceEcho ? `Single-Source Echo: ${totalSources} sources across ${distinctDomains} domains trace to 1 origin (root: ${rootLabel})` : "");
  const editorGuidance = m.editorGuidance ?? l.editorGuidance ?? doc.editorGuidance ?? "";
  return { totalSources, distinctDomains, independentRootSources, dependencyRatio, singleSourceEcho, singleSourceDependency, dependencyWarning, editorGuidance, clusters };
}

// ─── Markdown ────────────────────────────────────────────────
export function toMarkdown(doc) {
  const lines = [];
  lines.push(`# Research Report`);
  lines.push("");
  lines.push(`**Question:** ${doc.question}`);
  lines.push(`**Generated:** ${doc.generatedAt}`);
  lines.push(`**Model:** ${doc.model}`);
  lines.push(`**Source Diversity Score:** ${doc.metrics.sourceDiversityScore}/100`);
  lines.push(`**Total Latency:** ${doc.metrics.totalLatencyMs}ms`);
  lines.push(`**Total Tokens:** ${doc.metrics.totalTokens}`);
  const lin = lineageInfo(doc);
  lines.push(`**Total Sources:** ${lin.totalSources} · **Distinct Domains:** ${lin.distinctDomains}`);
  lines.push(`**Independent Root Sources:** ${lin.independentRootSources} · **Dependency Ratio:** ${Math.round((Number(lin.dependencyRatio) || 0) * 100)}%`);
  lines.push("");
  if (lin.singleSourceEcho) {
    lines.push(`> ⚠️ **Single-Source Echo Warning** — ${lin.dependencyWarning}`);
    if (lin.editorGuidance) lines.push(`>`);
    if (lin.editorGuidance) lines.push(`> **Editor guidance:** ${lin.editorGuidance}`);
    lines.push("");
  }

  if (doc.summary) {
    lines.push("## Executive Summary");
    lines.push("");
    lines.push(doc.summary);
    lines.push("");
  }

  if (doc.findings && doc.findings.length > 0) {
    lines.push("## Key Findings");
    lines.push("");
    doc.findings.forEach((f) => {
      lines.push(`### ${f.heading} ${badge(f.verification)}`);
      lines.push("");
      lines.push(f.body);
      lines.push("");
      if (f.sourceUrls && f.sourceUrls.length > 0) {
        lines.push("**Sources:**");
        f.sourceUrls.forEach((u) => lines.push(`- ${u}`));
        lines.push("");
      }
    });
  }

  const groundingRows = groundingRowsFor(doc);
  if (groundingRows.length > 0) {
    lines.push("## Claim → Passage Grounding");
    lines.push("");
    lines.push("| Claim | Verdict | Support Type | Downgrade Reasons | Inference Bridge | Audit Note | Passage | Exact Quote | Source URL | Match Score | Independent Root Sources | Verifier |");
    lines.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
    groundingRows.forEach((r) => {
      const esc = (v) => String(v ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");
      const reasons = Array.isArray(r.downgradeReasons) ? r.downgradeReasons.join(", ") : r.downgradeReasonText || "";
      lines.push(
        `| ${esc(r.claimId)} ${esc(r.claimText)} | ${esc(r.verification)} | ${esc(r.supportType)}${r.flag ? ` (${esc(r.flag)})` : ""} | ${esc(reasons) || "—"} | ${esc(r.inferenceBridge) || "—"} | ${esc(r.auditNote) || "—"} | ${esc(r.passageId)} | ${esc(r.exactQuote)} | ${esc(r.sourceUrl)} | ${r.matchScore ? `${Math.round(Number(r.matchScore) * 100)}%` : "0%"} | ${Number(r.independentRootSources) || 0} | ${esc(r.verifierStatus)} |`
      );
    });
    lines.push("");
  }

  if (doc.images && doc.images.length > 0) {
    lines.push("## Factual Images");
    lines.push("");
    doc.images.forEach((img) => {
      lines.push(`![${img.alt}](${img.url})`);
      lines.push(`*${img.caption} — [source](${img.sourceUrl}) (${img.domain})${img.license ? ` — ${img.license}` : ""}*`);
      lines.push("");
    });
  }

  if (doc.sources && doc.sources.length > 0) {
    lines.push("## Sources");
    lines.push("");
    doc.sources.forEach((s) => {
      lines.push(`- [${s.title}](${s.url}) — ${s.domain} — ${badge(s.verification)} — ${s.snippet.slice(0, 120)}`);
    });
    lines.push("");
  }

  if (lin.clusters.length > 0) {
    lines.push("## Source Lineage");
    lines.push("");
    lin.clusters.forEach((c, i) => {
      lines.push(`### Cluster ${i + 1}: ${c.rootTitle || c.rootClaimOrSource} ${c.independent ? "(independent root)" : "(single-source cluster)"}`);
      lines.push("");
      if (c.rootUrl) {
        lines.push(`- **Root origin:** [${c.rootTitle || c.rootUrl}](${c.rootUrl}) — ${c.rootDomain || ""}${c.rootPublishedAt ? ` — ${c.rootPublishedAt}` : ""}`);
        lines.push(`- **Root basis:** ${c.rootBasis || "deterministic rules"}`);
      }
      (c.sources || []).forEach((s) => {
        lines.push(`  - ↳ [${s.title || s.url}](${s.url}) — ${s.domain || ""}${s.publishedAt ? ` — ${s.publishedAt}` : ""} (derivative)`);
      });
      lines.push("");
    });
  }

  if (doc.recommendations && doc.recommendations.length > 0) {
    lines.push("## Recommendations");
    lines.push("");
    doc.recommendations.forEach((r) => {
      lines.push(`### ${r.title} [${r.priority}]`);
      lines.push("");
      lines.push(r.rationale);
      lines.push("");
      if (r.nextSteps && r.nextSteps.length > 0) {
        lines.push("**Next Steps:**");
        r.nextSteps.forEach((ns) => lines.push(`- ${ns}`));
        lines.push("");
      }
    });
  }

  return lines.join("\n");
}

// ─── Plain Text ──────────────────────────────────────────────
export function toText(doc) {
  const lines = [];
  lines.push("RESEARCH REPORT");
  lines.push("=".repeat(60));
  lines.push("");
  lines.push(`Question: ${doc.question}`);
  lines.push(`Generated: ${doc.generatedAt}`);
  lines.push(`Model: ${doc.model}`);
  lines.push(`Source Diversity Score: ${doc.metrics.sourceDiversityScore}/100`);
  lines.push(`Total Latency: ${doc.metrics.totalLatencyMs}ms`);
  lines.push(`Total Tokens: ${doc.metrics.totalTokens}`);
  const lin = lineageInfo(doc);
  lines.push(`Total Sources: ${lin.totalSources} | Distinct Domains: ${lin.distinctDomains}`);
  lines.push(`Independent Root Sources: ${lin.independentRootSources} | Dependency Ratio: ${Math.round((Number(lin.dependencyRatio) || 0) * 100)}%`);
  lines.push("");
  if (lin.singleSourceEcho) {
    lines.push("!!! SINGLE-SOURCE ECHO WARNING !!!");
    lines.push(lin.dependencyWarning);
    if (lin.editorGuidance) lines.push(`Editor guidance: ${lin.editorGuidance}`);
    lines.push("");
  }

  if (doc.summary) {
    lines.push("EXECUTIVE SUMMARY");
    lines.push("-".repeat(40));
    lines.push(doc.summary);
    lines.push("");
  }

  if (doc.findings && doc.findings.length > 0) {
    lines.push("KEY FINDINGS");
    lines.push("-".repeat(40));
    doc.findings.forEach((f) => {
      lines.push(`[${f.verification}] ${f.heading}`);
      lines.push(f.body);
      if (f.sourceUrls && f.sourceUrls.length > 0) {
        lines.push("Sources: " + f.sourceUrls.join(", "));
      }
      lines.push("");
    });
  }

  const textGroundingRows = groundingRowsFor(doc);
  if (textGroundingRows.length > 0) {
    lines.push("CLAIM → PASSAGE GROUNDING");
    lines.push("-".repeat(40));
    textGroundingRows.forEach((r) => {
      const reasons = Array.isArray(r.downgradeReasons) ? r.downgradeReasons.join(", ") : r.downgradeReasonText || "";
      lines.push(`${r.claimId} [${r.verification}] [${r.supportType}] ${r.claimText}`);
      lines.push(`  Passage: ${r.passageId || "—"} | Quote: ${r.exactQuote || "—"}`);
      lines.push(`  Source: ${r.sourceUrl || "—"} | Match: ${Math.round((Number(r.matchScore) || 0) * 100)}% | Independent roots: ${Number(r.independentRootSources) || 0}`);
      if (reasons) lines.push(`  Downgrade reasons: ${reasons}`);
      if (r.inferenceBridge) lines.push(`  Inference bridge: ${r.inferenceBridge}`);
      if (r.auditNote) lines.push(`  Audit note: ${r.auditNote}`);
      lines.push(`  Verifier: ${r.verifierStatus}${r.flag ? ` | FLAG: ${r.flag}` : ""}`);
      lines.push("");
    });
  }

  if (doc.images && doc.images.length > 0) {
    lines.push("FACTUAL IMAGES");
    lines.push("-".repeat(40));
    doc.images.forEach((img) => {
      lines.push(`Caption: ${img.caption}`);
      lines.push(`URL: ${img.url}`);
      lines.push(`Source: ${img.sourceUrl} (${img.domain})${img.license ? " — " + img.license : ""}`);
      lines.push("");
    });
  }

  if (doc.sources && doc.sources.length > 0) {
    lines.push("SOURCES");
    lines.push("-".repeat(40));
    doc.sources.forEach((s) => {
      lines.push(`${s.title}`);
      lines.push(`  URL: ${s.url}`);
      lines.push(`  Domain: ${s.domain} | ${s.verification}`);
      lines.push(`  ${s.snippet.slice(0, 150)}`);
      lines.push("");
    });
  }

  if (lin.clusters.length > 0) {
    lines.push("SOURCE LINEAGE");
    lines.push("-".repeat(40));
    lin.clusters.forEach((c, i) => {
      lines.push(`Cluster ${i + 1}: ${c.rootTitle || c.rootClaimOrSource} [${c.independent ? "independent root" : "single-source cluster"}]`);
      if (c.rootUrl) lines.push(`  ROOT ORIGIN: ${c.rootTitle || c.rootUrl} — ${c.rootDomain || ""}${c.rootPublishedAt ? ` — ${c.rootPublishedAt}` : ""}`);
      (c.sources || []).forEach((s) => lines.push(`    ↳ ${s.title || s.url} — ${s.domain || ""}${s.publishedAt ? ` — ${s.publishedAt}` : ""} — ${s.url} (derivative)`));
      lines.push("");
    });
  }

  if (doc.recommendations && doc.recommendations.length > 0) {
    lines.push("RECOMMENDATIONS");
    lines.push("-".repeat(40));
    doc.recommendations.forEach((r) => {
      lines.push(`[${r.priority}] ${r.title}`);
      lines.push(r.rationale);
      if (r.nextSteps && r.nextSteps.length > 0) {
        r.nextSteps.forEach((ns) => lines.push(`  - ${ns}`));
      }
      lines.push("");
    });
  }

  return lines.join("\n");
}

// ─── XML ─────────────────────────────────────────────────────
export function toXml(doc) {
  const lines = [];
  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  lines.push("<research>");
  lines.push(`  <question>${escapeXml(doc.question)}</question>`);
  lines.push(`  <generatedAt>${escapeXml(doc.generatedAt)}</generatedAt>`);
  lines.push(`  <model>${escapeXml(doc.model)}</model>`);
  lines.push(`  <summary>${escapeXml(doc.summary)}</summary>`);
  lines.push("  <metrics>");
  lines.push(`    <totalLatencyMs>${doc.metrics.totalLatencyMs}</totalLatencyMs>`);
  lines.push(`    <totalTokens>${doc.metrics.totalTokens}</totalTokens>`);
  lines.push(`    <sourceDiversityScore>${doc.metrics.sourceDiversityScore}</sourceDiversityScore>`);
  lines.push("  </metrics>");

  lines.push("  <findings>");
  (doc.findings || []).forEach((f) => {
    lines.push("    <finding>");
    lines.push(`      <heading>${escapeXml(f.heading)}</heading>`);
    lines.push(`      <body>${escapeXml(f.body)}</body>`);
    lines.push(`      <verification>${escapeXml(f.verification)}</verification>`);
    lines.push("      <sourceUrls>");
    (f.sourceUrls || []).forEach((u) => lines.push(`        <url>${escapeXml(u)}</url>`));
    lines.push("      </sourceUrls>");
    lines.push("    </finding>");
  });
  lines.push("  </findings>");

  lines.push("  <images>");
  (doc.images || []).forEach((img) => {
    lines.push("    <image>");
    lines.push(`      <url>${escapeXml(img.url)}</url>`);
    lines.push(`      <caption>${escapeXml(img.caption)}</caption>`);
    lines.push(`      <alt>${escapeXml(img.alt)}</alt>`);
    lines.push(`      <sourceUrl>${escapeXml(img.sourceUrl)}</sourceUrl>`);
    lines.push(`      <domain>${escapeXml(img.domain)}</domain>`);
    if (img.license) lines.push(`      <license>${escapeXml(img.license)}</license>`);
    lines.push("    </image>");
  });
  lines.push("  </images>");

  lines.push("  <sources>");
  (doc.sources || []).forEach((s) => {
    lines.push("    <source>");
    lines.push(`      <title>${escapeXml(s.title)}</title>`);
    lines.push(`      <url>${escapeXml(s.url)}</url>`);
    lines.push(`      <domain>${escapeXml(s.domain)}</domain>`);
    lines.push(`      <snippet>${escapeXml(s.snippet)}</snippet>`);
    lines.push(`      <verification>${escapeXml(s.verification)}</verification>`);
    lines.push("      <usedBy>");
    (s.usedBy || []).forEach((u) => lines.push(`        <agent>${escapeXml(u)}</agent>`));
    lines.push("      </usedBy>");
    lines.push("    </source>");
  });
  lines.push("  </sources>");

  lines.push("  <recommendations>");
  (doc.recommendations || []).forEach((r) => {
    lines.push("    <recommendation>");
    lines.push(`      <title>${escapeXml(r.title)}</title>`);
    lines.push(`      <rationale>${escapeXml(r.rationale)}</rationale>`);
    lines.push(`      <priority>${escapeXml(r.priority)}</priority>`);
    lines.push("      <nextSteps>");
    (r.nextSteps || []).forEach((ns) => lines.push(`        <step>${escapeXml(ns)}</step>`));
    lines.push("      </nextSteps>");
    lines.push("    </recommendation>");
  });
  lines.push("  </recommendations>");

  lines.push("</research>");
  return lines.join("\n");
}

// ─── HTML (self-contained) ──────────────────────────────────
export function toHtml(doc) {
  const esc = (s) => String(s || "").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/&/g, "&amp;");
  const badgeHtml = (v) =>
    v === "VERIFIED"
      ? '<span style="color:#10b981">✅ VERIFIED</span>'
      : v === "PARTIAL"
        ? '<span style="color:#f59e0b">⚠️ PARTIAL</span>'
        : '<span style="color:#ef4444">❌ UNVERIFIED</span>';

  const findingsHtml = (doc.findings || [])
    .map(
      (f) => `
      <div class="finding">
        <h3>${esc(f.heading)} ${badgeHtml(f.verification)}</h3>
        <p>${esc(f.body).replace(/\n/g, "<br>")}</p>
        ${
          f.sourceUrls && f.sourceUrls.length
            ? `<div class="sources"><strong>Sources:</strong> ${f.sourceUrls.map((u) => `<a href="${esc(u)}" target="_blank">${esc(u)}</a>`).join(", ")}</div>`
            : ""
        }
      </div>`
    )
    .join("");

  const imagesHtml = (doc.images || [])
    .map(
      (img) => `
      <div class="img-card">
        <img src="${esc(img.url)}" alt="${esc(img.alt)}" loading="lazy" onerror="this.style.display='none'" />
        <div class="caption">${esc(img.caption)} — <a href="${esc(img.sourceUrl)}" target="_blank">${esc(img.domain)}</a>${img.license ? " — " + esc(img.license) : ""}</div>
      </div>`
    )
    .join("");

  const sourcesHtml = (doc.sources || [])
    .map(
      (s) => `
      <div class="source-card">
        <a href="${esc(s.url)}" target="_blank">${esc(s.title)}</a> — ${esc(s.domain)} — ${badgeHtml(s.verification)}
        <p>${esc(s.snippet.slice(0, 200))}</p>
      </div>`
    )
    .join("");

  const recsHtml = (doc.recommendations || [])
    .map(
      (r) => `
      <div class="rec-card">
        <h4>${esc(r.title)} <span class="priority">${esc(r.priority)}</span></h4>
        <p>${esc(r.rationale)}</p>
        ${
          r.nextSteps && r.nextSteps.length
            ? `<ul>${r.nextSteps.map((ns) => `<li>${esc(ns)}</li>`).join("")}</ul>`
            : ""
        }
      </div>`
    )
    .join("");

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Research Report — ${esc(doc.question)}</title>
<style>
  body { font-family: "Space Mono", monospace, sans-serif; background: #05050d; color: #ccc; margin: 0; padding: 24px; max-width: 900px; margin: 0 auto; }
  h1 { color: #eee; font-size: 24px; }
  h2 { color: #00d4ff; font-size: 16px; margin-top: 24px; border-bottom: 1px solid #1e1e30; padding-bottom: 8px; }
  h3 { color: #a855f7; font-size: 14px; margin-top: 16px; }
  h4 { color: #ff6b35; font-size: 13px; }
  .meta { font-size: 11px; color: #555; margin-bottom: 24px; }
  .finding { background: #0d0d18; border: 1px solid #1e1e30; border-radius: 8px; padding: 16px; margin-bottom: 12px; }
  .img-card { background: #0a0a15; border: 1px solid #1e1e30; border-radius: 8px; overflow: hidden; margin-bottom: 12px; }
  .img-card img { width: 100%; height: 200px; object-fit: cover; display: block; }
  .caption { padding: 8px 12px; font-size: 9px; color: #888; }
  .source-card { background: #0a0a15; border: 1px solid #1e1e30; border-radius: 6px; padding: 10px 12px; margin-bottom: 8px; font-size: 10px; }
  .source-card a { color: #00d4ff; text-decoration: none; }
  .source-card p { color: #777; font-size: 9px; margin-top: 4px; }
  .rec-card { background: #0d0d18; border: 1px solid #a855f744; border-radius: 8px; padding: 16px; margin-bottom: 12px; }
  .priority { font-size: 9px; color: #ff6b35; margin-left: 8px; }
  .images-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 12px; }
  .sources-list { display: flex; flex-direction: column; gap: 8px; }
  @media print {
    body { background: white; color: black; }
    .finding, .img-card, .source-card, .rec-card { border-color: #ccc; background: white; }
    h1, h2, h3, h4 { color: black; }
  }
</style>
</head>
<body>
  <h1>Research Report</h1>
  <div class="meta">
    <strong>Question:</strong> ${esc(doc.question)}<br>
    <strong>Generated:</strong> ${esc(doc.generatedAt)}<br>
    <strong>Model:</strong> ${esc(doc.model)}<br>
    <strong>Source Diversity Score:</strong> ${doc.metrics.sourceDiversityScore}/100<br>
    <strong>Total Latency:</strong> ${doc.metrics.totalLatencyMs}ms | <strong>Total Tokens:</strong> ${doc.metrics.totalTokens}<br>
    <strong>Total Sources:</strong> ${lineageInfo(doc).totalSources} | <strong>Distinct Domains:</strong> ${lineageInfo(doc).distinctDomains} | <strong>Independent Root Sources:</strong> ${lineageInfo(doc).independentRootSources} | <strong>Dependency Ratio:</strong> ${Math.round((Number(lineageInfo(doc).dependencyRatio) || 0) * 100)}%
  </div>
  ${lineageInfo(doc).singleSourceEcho ? `<div style="border:1px solid #f59e0b;background:#fff4d6;color:#7c2d12;padding:10px 12px;border-radius:6px;margin-bottom:16px;font-size:11px;"><strong>⚠️ Single-Source Echo Warning</strong><br>${esc(lineageInfo(doc).dependencyWarning)}${lineageInfo(doc).editorGuidance ? `<br><em>${esc(lineageInfo(doc).editorGuidance)}</em>` : ""}</div>` : ""}

  ${doc.summary ? `<h2>Executive Summary</h2><p>${esc(doc.summary).replace(/\n/g, "<br>")}</p>` : ""}

  ${doc.findings && doc.findings.length ? `<h2>Key Findings</h2>${findingsHtml}` : ""}

  ${doc.images && doc.images.length ? `<h2>Factual Images</h2><div class="images-grid">${imagesHtml}</div>` : ""}

  ${doc.sources && doc.sources.length ? `<h2>Sources</h2><div class="sources-list">${sourcesHtml}</div>` : ""}

  ${lineageInfo(doc).clusters.length ? `<h2>Source Lineage</h2><div class="sources-list">${lineageInfo(doc).clusters.map((c, i) => `<div class="source-card"><strong>Cluster ${i + 1}: ${esc(c.rootTitle || c.rootClaimOrSource)}</strong> — ${c.independent ? "independent root" : "single-source cluster"}${c.rootUrl ? `<div>ROOT ORIGIN: <a href="${esc(c.rootUrl)}" target="_blank">${esc(c.rootTitle || c.rootUrl)}</a> — ${esc(c.rootDomain || "")}${c.rootPublishedAt ? ` — ${esc(c.rootPublishedAt)}` : ""}</div>` : ""}${(c.sources || []).map((s) => `<div style="margin-left:14px">↳ DERIVATIVE: <a href="${esc(s.url)}" target="_blank">${esc(s.title || s.url)}</a> — ${esc(s.domain || "")}${s.publishedAt ? ` — ${esc(s.publishedAt)}` : ""}</div>`).join("")}</div>`).join("")}</div>` : ""}

  ${doc.recommendations && doc.recommendations.length ? `<h2>Recommendations</h2>${recsHtml}` : ""}
</body>
</html>`;
}

// ─── Download Dispatcher ─────────────────────────────────────
export function downloadDocument(doc, format) {
  const base = `research-${slug(doc)}`;
  if (format === "md") return downloadBlob(`${base}.md`, toMarkdown(doc), "text/markdown");
  if (format === "txt") return downloadBlob(`${base}.txt`, toText(doc), "text/plain");
  if (format === "json") return downloadBlob(`${base}.json`, toJson(doc), "application/json");
  if (format === "xml") return downloadBlob(`${base}.xml`, toXml(doc), "application/xml");
  if (format === "html") return downloadBlob(`${base}.html`, toHtml(doc), "text/html");
  if (format === "csv") return downloadBlob(`${base}.csv`, toCsv(doc), "text/csv");
}

export function toJson(doc) {
  return JSON.stringify(doc, null, 2);
}

function csvCell(value) {
  return `"${String(value ?? "").replace(/"/g, '""')}"`;
}

export function toCsv(doc) {
  const lin = lineageInfo(doc);
  const rows = ["Section,Title,URL,Domain,Role,Cluster,PublishedAt,Verification,Priority"];
  const add = (cells) => rows.push(cells.map(csvCell).join(","));
  add(["Source Lineage", "Total Sources", "", "", "summary", "", "", String(lin.totalSources), ""]);
  add(["Source Lineage", "Distinct Domains", "", "", "summary", "", "", String(lin.distinctDomains), ""]);
  add(["Source Lineage", "Independent Root Sources", "", "", "summary", "", "", String(lin.independentRootSources), ""]);
  add(["Source Lineage", "Dependency Ratio", "", "", "summary", "", "", `${Math.round((Number(lin.dependencyRatio) || 0) * 100)}%`, ""]);
  add(["Source Lineage", "Single-Source Echo", "", "", "summary", "", "", lin.singleSourceEcho ? "YES" : "NO", ""]);
  if (lin.dependencyWarning) add(["Source Lineage", "Dependency Warning", "", "", "summary", "", "", lin.dependencyWarning, ""]);
  if (lin.editorGuidance) add(["Source Lineage", "Editor Guidance", "", "", "summary", "", "", lin.editorGuidance, ""]);
  lin.clusters.forEach((c, i) => {
    add(["Source Lineage", c.rootTitle || c.rootClaimOrSource || "", c.rootUrl || "", c.rootDomain || "", "root", `Cluster ${i + 1}`, c.rootPublishedAt || "", c.independent ? "independent root" : "single-source cluster", ""]);
    (c.sources || []).forEach((s) => {
      add(["Source Lineage", s.title || s.url || "", s.url || "", s.rootDomain || s.domain || "", "derivative", `Cluster ${i + 1}`, s.publishedAt || "", "same origin as root", ""]);
    });
  });
  (doc.sources || []).forEach((s) => {
    add(["Sources", s.title || "", s.url || "", s.domain || "", "source", "", s.publishedAt || "", s.verification || "", ""]);
  });
  (doc.recommendations || []).forEach((r) => {
    add(["Recommendations", r.title || "", "", "", "recommendation", "", "", "", r.priority || ""]);
  });
  return rows.join("\n");
}

// ─── Claim Check (Newsroom) exports ───────────────────────────
export function toClaimMarkdown(doc) {
  const d = doc.diversity || {};
  const lin = lineageInfo(doc);
  const lines = [];
  lines.push("# Pre-Publish Fact-Check");
  lines.push("");
  lines.push(`**Claim:** ${doc.claim}`);
  lines.push(`**Generated:** ${doc.generatedAt}`);
  lines.push(`**Verdict:** ${doc.verdict}`);
  lines.push(`**Publish Guidance:** ${doc.publishGuidance}`);
  lines.push(`**Source Diversity Score:** ${d.score ?? 0}/100 (${d.uniqueRootDomains ?? 0} unique root domain(s), ${d.totalSources ?? 0} source(s))`);
  lines.push(`**Total Sources:** ${lin.totalSources} · **Distinct Domains:** ${lin.distinctDomains} · **Independent Root Sources:** ${lin.independentRootSources} · **Dependency Ratio:** ${Math.round((Number(lin.dependencyRatio) || 0) * 100)}%`);
  lines.push("");
  if (lin.singleSourceEcho) {
    lines.push(`> ⚠️ **Single-Source Echo Warning** — ${lin.dependencyWarning}`);
    if (lin.editorGuidance) lines.push(`>`);
    if (lin.editorGuidance) lines.push(`> **Editor guidance:** ${lin.editorGuidance}`);
    lines.push("");
  }
  if (doc.guardWarning) {
    lines.push(`> ⚠️ ${doc.guardWarning}`);
    lines.push("");
  }
  if (doc.summary) {
    lines.push("## Verifier Summary");
    lines.push("");
    lines.push(doc.summary);
    lines.push("");
  }
  if (doc.guidanceReason) {
    lines.push(`**Why this guidance:** ${doc.guidanceReason}`);
    lines.push("");
  }
  if (d.breakdown && d.breakdown.length > 0) {
    lines.push("## Domain Breakdown");
    lines.push("");
    d.breakdown.forEach((b) => lines.push(`- ${b.domain}: ${b.count} source(s)`));
    lines.push("");
  }
  if (doc.missingSources && doc.missingSources.length > 0) {
    lines.push("## Missing-Source Hints");
    lines.push("");
    doc.missingSources.forEach((h) => lines.push(`- ${h}`));
    lines.push("");
  }
  if (lin.clusters.length > 0) {
    lines.push("## Source Lineage");
    lines.push("");
    lin.clusters.forEach((c, i) => {
      lines.push(`### Cluster ${i + 1}: ${c.rootTitle || c.rootClaimOrSource} ${c.independent ? "(independent root)" : "(single-source cluster)"}`);
      lines.push("");
      if (c.rootUrl) {
        lines.push(`- **Root origin:** [${c.rootTitle || c.rootUrl}](${c.rootUrl}) — ${c.rootDomain || ""}${c.rootPublishedAt ? ` — ${c.rootPublishedAt}` : ""}`);
        lines.push(`- **Root basis:** ${c.rootBasis || "deterministic rules"}`);
      }
      (c.sources || []).forEach((s) => {
        lines.push(`  - ↳ [${s.title || s.url}](${s.url}) — ${s.domain || ""}${s.publishedAt ? ` — ${s.publishedAt}` : ""} (derivative)`);
      });
      lines.push("");
    });
  }
  const claimGrounding = groundingRowsFor(doc);
  if (claimGrounding.length > 0) {
    lines.push("## Claim → Passage Grounding");
    lines.push("");
    lines.push("| Claim | Verdict | Support Type | Downgrade Reasons | Inference Bridge | Audit Note | Passage | Exact Quote | Source URL | Match Score | Independent Root Sources |");
    lines.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
    claimGrounding.forEach((r) => {
      const esc = (v) => String(v ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");
      const reasons = Array.isArray(r.downgradeReasons) ? r.downgradeReasons.join(", ") : r.downgradeReasonText || "";
      lines.push(
        `| ${esc(r.claimId)} ${esc(r.claimText)} | ${esc(r.verification)} | ${esc(r.supportType)} | ${esc(reasons) || "—"} | ${esc(r.inferenceBridge) || "—"} | ${esc(r.auditNote) || "—"} | ${esc(r.passageId)} | ${esc(r.exactQuote)} | ${esc(r.sourceUrl)} | ${Math.round((Number(r.matchScore) || 0) * 100)}% | ${Number(r.independentRootSources) || 0} |`
      );
    });
    lines.push("");
  }
  if (doc.evidence && doc.evidence.length > 0) {
    lines.push("## Evidence");
    lines.push("");
    doc.evidence.forEach((e, i) => {
      lines.push(`### ${i + 1}. ${e.title} — ${String(e.stance || "neutral").toUpperCase()}`);
      lines.push("");
      lines.push(`- Source: [${e.domain}](${e.url}) (root domain: ${e.rootDomain || e.domain})`);
      lines.push(`- Explanation: ${e.explanation}`);
      if (e.image && e.image.url) lines.push(`- Image: ![${e.image.description || "Evidence image"}](${e.image.url})`);
      lines.push("");
    });
  }
  lines.push("---");
  lines.push(`Generated by ResearchSwarm Claim Check · ${doc.model || ""}`);
  lines.push("");
  return lines.join("\n");
}

export function toClaimCsv(doc) {
  const d = doc.diversity || {};
  const lin = lineageInfo(doc);
  const rows = ["Section,Field,Value"];
  const add = (section, field, value) => rows.push([section, field, value].map(csvCell).join(","));
  add("Summary", "Claim", doc.claim || "");
  add("Summary", "Verdict", doc.verdict || "");
  add("Summary", "Publish Guidance", doc.publishGuidance || "");
  add("Summary", "Source Diversity Score", `${d.score ?? 0}/100`);
  add("Source Lineage / Dependency", "Total Sources", lin.totalSources);
  add("Source Lineage / Dependency", "Distinct Domains", lin.distinctDomains);
  add("Source Lineage / Dependency", "Independent Root Sources", lin.independentRootSources);
  add("Source Lineage / Dependency", "Dependency Ratio", `${Math.round((Number(lin.dependencyRatio) || 0) * 100)}%`);
  add("Source Lineage / Dependency", "Single-Source Echo", lin.singleSourceEcho ? "YES" : "NO");
  if (lin.dependencyWarning) add("Source Lineage / Dependency", "Dependency Warning", lin.dependencyWarning);
  if (lin.editorGuidance) add("Source Lineage / Dependency", "Editor Guidance", lin.editorGuidance);
  lin.clusters.forEach((c, i) => {
    add(`Cluster ${i + 1}`, "Root Origin", `${c.rootTitle || c.rootClaimOrSource || ""} | ${c.rootUrl || ""} | ${c.rootDomain || ""} | ${c.rootPublishedAt || ""} | ${c.independent ? "independent root" : "single-source cluster"} | basis: ${c.rootBasis || ""}`);
    (c.sources || []).forEach((s) => {
      add(`Cluster ${i + 1}`, "Derivative", `${s.title || s.url || ""} | ${s.url || ""} | ${s.domain || ""} | ${s.publishedAt || ""}`);
    });
  });
  (doc.evidence || []).forEach((e, i) => {
    add("Evidence", `Source ${i + 1}`, `${e.title || e.url || ""} | ${e.url || ""} | ${e.domain || ""} | ${e.stance || "neutral"}`);
  });
  groundingRowsFor(doc).forEach((r) => {
    const reasons = Array.isArray(r.downgradeReasons) ? r.downgradeReasons.join(", ") : r.downgradeReasonText || "";
    add("Claim Grounding", r.claimId || "", `${r.claimText || ""} | ${r.verification} | ${r.supportType} | ${reasons} | bridge=${r.inferenceBridge || ""} | audit=${r.auditNote || ""} | ${r.passageId || ""} | ${r.exactQuote || ""} | ${r.sourceUrl || ""} | ${Math.round((Number(r.matchScore) || 0) * 100)}% | indepRoots=${Number(r.independentRootSources) || 0}`);
  });
  return rows.join("\n");
}

export function downloadClaimDocument(doc, format) {
  const base = `fact-check-${(doc.id || "claim").replace(/[^a-zA-Z0-9-_]/g, "_")}`;
  if (format === "json") return downloadBlob(`${base}.json`, JSON.stringify(doc, null, 2), "application/json");
  if (format === "csv") return downloadBlob(`${base}.csv`, toClaimCsv(doc), "text/csv");
  return downloadBlob(`${base}.md`, toClaimMarkdown(doc), "text/markdown");
}

export const EXPORT_FORMATS = [
  { value: "md", label: "Markdown (.md)" },
  { value: "txt", label: "Plain Text (.txt)" },
  { value: "json", label: "JSON (.json)" },
  { value: "xml", label: "XML (.xml)" },
  { value: "html", label: "HTML (.html)" },
  { value: "csv", label: "CSV (.csv)" },
];