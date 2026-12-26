---
name: verifiable-research-swarm
description: Build or run a transparent multi-agent research pipeline with answer-first UX, provenance clustering, source-independence verification, rate-limit-safe chunking, and professional Office/PDF exports.
version: 0.2.0
---

# Verifiable Research Swarm Skill

A portable playbook for building or operating a multi-agent research system that does not
pretend to be certain when its sources are weak. The reference implementation lives in
`Documents/project/` in this repo.

## Core Principles

1. **Answer first, process on demand.**
   - Show verdict, findings, and verification badges before DAG and trace details.
   - Keep React Flow DAG and chain-of-thought behind an "Inspect Process" drawer or tab.

2. **Honesty over confidence.**
   - Verdicts: `VERIFIED` / `PARTIAL` / `UNVERIFIED`.
   - Never mark `VERIFIED` if independent root sources <= 1.
   - Cap `VERIFIED` to `PARTIAL` when `singleSourceEcho` is true.
   - Cap to `UNVERIFIED` when the root has no primary evidence (`official` or `peer_reviewed`).

3. **Provenance > domain count.**
   - Store per source: `url`, `canonicalUrl`, `rootDomain`, `title`, `snippet`, `publishedAt`,
     `citedUrls`, `outboundLinks`, `quotedStrings`.
   - Cluster by shared origin: canonical/cited URL or root domain, 6+ word quote/n-gram or
     >35% snippet Jaccard + same named entity/claim, same primary report/document title,
     same primary attribution.
   - Root: earliest timestamp when dates exist; otherwise cited primary URL or trust rank.
   - Metrics: `totalSources`, `distinctDomains`, `independentRootSources`, `dependencyRatio`,
     `singleSourceEcho`.

4. **Serverless-safe chunking.**
   - Client orchestrates the DAG state machine.
   - Thin `/api/step` endpoint handles one small action per call: `plan`, `research`,
     `synthesize`, `claim_check`.
   - Max 2 concurrent LLM calls; 500 ms minimum gap; 25 calls per minute; exponential backoff
     with jitter on 420/429 and retryable 5xx.

5. **Deterministic document generation.**
   - LLM extras are validated with Zod into a BoardroomPackage shape.
   - Client compiles `.xlsx` (ExcelJS), `.docx` (docx), `.pptx` (PptxGenJS), print-PDF, and
     Markdown/Text/JSON/XML/HTML/CSV without another LLM call.

6. **Search wider than Wikipedia.**
   - Keyed providers: Tavily, then Brave.
   - Keyless providers in parallel: Bing News RSS, Google News RSS, wire outlet search
     (Reuters/AP/BBC/Bloomberg/FT/NYT/Guardian), Yahoo/AOL search, DuckDuckGo HTML.
   - Topic providers: PubMed + arXiv for health/science queries, Hacker News for tech queries.
   - 15-minute in-memory search cache keyed by query + limits.
   - Wikipedia is a supplemental fallback, not the default evidence source.

## Workflows

- **Deep Research:** 6 angles (3 mainstream + 3 counter-narrative) -> 3 researchers ->
  deterministic claim verification + provenance clustering -> synthesis -> document architect
  -> exports.
- **Claim Check (Newsroom):** one headline/claim -> 2 targeted searches -> up to 8 sources ->
  verdict + diversity + dependency + missing-source hints + 1-page print/PDF.

## Golden Test Cases

Use these as eval fixtures. The expected results are review targets, not stored live outputs.

| Case | Expected behavior |
| :--- | :--- |
| Riemann proof headline | `UNVERIFIED`; low diversity; no false confidence |
| Bill Gates + WHO depopulation | Real quote can be `PARTIAL`; fake author attribution flagged; final claim `UNVERIFIED` |
| Reptilian British Royal Family | Claim origin ("David Icke 1998") can be `VERIFIED`; shapeshifting claim `UNVERIFIED`; fact-check sources cited |
| Russia defeat of Tataria | Multi-narrative; fragmentation nuance; `PARTIAL` or `VERIFIED` depending on source lineage |
| 5 outlets rewrite 1 report | Single-source echo detected; `VERIFIED` capped to `PARTIAL`; lineage cluster shown |

## References

Load the file you need:

- `references/architecture.md` - request flow, SSE events, state machine, deploy layout
- `references/verification-and-provenance.md` - claims, lineage rules, metrics, verdict caps
- `references/rate-limits-and-providers.md` - search order, cache, limiter, retry rules
- `references/office-exports.md` - BoardroomPackage, Excel/Word/PPT/PDF/CSV outputs
- `references/ux-observability.md` - answer-first tabs, motion fallback, responsive checks
- `references/newsroom-claim-check.md` - fact-check flow, evidence cards, print report

## Reusable Scripts

- `scripts/window_limiter.ts` - concurrency + gap + per-minute limiter
- `scripts/provenance_cluster.ts` - deterministic source clustering and verdict caps
- `scripts/step_proxy.mjs` - thin Node `.mjs` reverse proxy for `/api/step`
- `scripts/office_exporters.ts` - compact Excel/Word/PPT/CSV export starters
- `schemas/boardroom-package.schema.json` - machine-readable output contract
- `examples/` - golden-case fixtures and review notes

## Build Checklist

- [ ] Provenance clustering + single-source echo cap enabled in both research and claim flows.
- [ ] Cross-source limits enforced on both server and client.
- [ ] Claim Check exports one-page print/PDF with verdict, diversity, dependency, and missing hints.
- [ ] Office pack (`xlsx`, `docx`, `pptx`) opens with working hyperlinks and image fallback.
- [ ] Answer-first layout works on desktop and mobile; "Inspect Process" opens DAG and trace.
- [ ] Motion auto-fallback works with reduced motion and battery saver (`safeRoundRect`,
      `visibilitychange`, `Motion: Auto`).
- [ ] README has live link, architecture diagram, and 3 golden-case notes.
- [ ] `.env` stays out of git; API keys are only in deployment secrets.
