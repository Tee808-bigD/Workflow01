# Office and Document Exports

## Output Contract: BoardroomPackage

Validated by `src/lib/officeSchema.js` and mirrored in
`schemas/boardroom-package.schema.json`.

Top-level fields:

- `meta`: `title`, `question`, `generatedAt`, `model`, `classification`
- `executiveSummary`: `bottomLine`, `keyTakeaways[]`, `confidenceScore`,
  `sourceDiversityScore`, `verdict`
- `findings[]`: heading, body, verification, source URLs
- `matrix[]`: initiative/claim, effort, impact, confidence, owner, priority, next step
- `riskRegister[]`: risk, likelihood, severity, mitigation
- `recommendations[]`: title, rationale, priority, nextSteps[]
- `sources[]`: title, url, domain, rootDomain, canonicalUrl, publishedAt,
  citedUrls, outboundLinks, quotedStrings, snippet, verification
- `lineage`: totalSources, distinctDomains, independentRootSources, dependencyRatio,
  singleSourceEcho, singleSourceDependency, dependencyWarning, editorGuidance
- `lineageClusters[]`: root fields + derivative sources (see verification reference)
- `metrics`: latency, tokens, per-agent latency, domains, model, lineage metrics,
  `highQuality`

Zod `.catch(...)` fallbacks make malformed LLM extras safe instead of crashing export.

## Deterministic Pipeline

1. LLM produces prose findings and optional JSON "document architect" extras.
2. `parseOfficeExtras()` validates extras; `buildResearchOfficeDocFrom` and
   `officeDocFromClaimResult` merge findings, sources, lineage, metrics.
3. `normalizeOfficeDoc()` clamps scores/ratio, fills defaults, keeps lineage clusters.
4. Exporters compile the validated object; no second LLM call is needed.

## Export Formats

### Research

- `md`, `txt`, `json`, `xml`, `html`, `csv` via `src/lib/exporters.js`
- `xlsx`, `docx`, `pptx` (plus `csv`) via `src/lib/officeExporters.ts`

### Claim Check

- `md`, `json`, `csv` via `downloadClaimDocument`
- Browser print view (`#printable-claim-doc`) for one-page PDF
- `xlsx`, `docx`, `pptx` office pack also available from claim result

## Office Pack Contents

### Excel (`.xlsx`, ExcelJS)

- Executive Summary
- Claims Matrix
- Evidence & Sources
- Source Lineage sheet: root origin row and derivative rows with domain,
  dependency type, published timestamp
- Action Plan
- Risk Register
- Metrics / Raw data
- Hyperlink cells use validated `http(s)` URLs; text is wrapped for long titles.

### Word (`.docx`, docx)

- Cover/meta
- Executive Summary with verdict
- Findings and evidence tables
- Matrix, risks, recommendations
- **SINGLE-SOURCE ECHO WARNING** callout when active, including root source,
  independent root count, distinct domains, dependency ratio, editor guidance
- Appendix B: Source Lineage with ROOT ORIGIN and DERIVATIVE bullets and hyperlinks
- High-quality mode increases detail limits (longer finding bodies and bottom line)

### PowerPoint (`.pptx`, PptxGenJS)

- Title slide with question and verdict
- Bottom line / key takeaways
- Key findings and evidence
- Source diversity + lineage summary
- Recommendations and next steps
- Graceful fallback when an image URL is missing or unsafe

### CSV

- Research CSV columns:
  `Section,Title,URL,Domain,Role,Cluster,PublishedAt,Verification,Priority`
  Includes Source Lineage summary, warning, root/derivative rows, sources,
  recommendations.
- Claim CSV columns: `Section,Field,Value` with a
  `Source Lineage / Dependency` section, warning, cluster root/derivative rows,
  and evidence rows.

## Lineage in Exports

All human-readable formats include:

- Total Sources, Distinct Domains, Independent Root Sources, Dependency Ratio
- Single-Source Echo warning text when true
- Cluster list: root title/URL/domain/published time and derivative rows
- JSON keeps original `lineage`, `lineageClusters`, and source metadata

## High-Quality Mode

`deepThinking = true` raises limits across agents and exports:

- Plan/research/synthesize prompts request senior-level depth.
- More sources and longer snippets are collected.
- Office doc detail limit, snippet limit, evidence limit, bottom line length,
  takeaways count, and Word/Excel cell limits increase.
- It changes capture/output depth only; it never bypasses verdict or echo caps.
