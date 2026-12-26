# Newsroom Claim Check

## Purpose

Given one headline or claim, return a fast, honest pre-publish verdict with evidence,
source diversity, dependency analysis, and missing-source guidance.

## Flow

1. Client calls `POST /api/step { action: "claim_check", payload: { claim } }`.
2. Server runs two search queries in parallel:
   - Claim text itself
   - `<claim> fact check official source`
3. Deduplicate up to 8 sources and 4 images.
4. Run deterministic keyword support scoring (plus optional verifier model) per source.
5. Build evidence cards: `title`, `url`, `domain`, `rootDomain`, `snippet`,
   `canonicalUrl`, `publishedAt`, `citedUrls`, `quotedStrings`, `stance`,
   `explanation`, optional `image`.
6. Compute source diversity (category + root domain breakdown) and provenance lineage.
7. Apply verdict rules and caps:
   - Single-source echo -> `VERIFIED` capped to `PARTIAL`
   - No independent root / no primary root evidence -> `UNVERIFIED`
8. Return `claim_result` plus `office_doc` and emit events.

## Verdict and Guidance

Possible verdicts: `VERIFIED`, `PARTIAL`, `UNVERIFIED`.

`publishGuidance` is a short editor action, for example:

- `PUBLISH` for verified, diverse support
- `HOLD` for partial or echo-affected evidence
- `DO NOT PUBLISH` for unsupported claims

`guardWarning` explains diversity/echo guard effects. `missingSources[]` lists concrete
gaps (primary document, official data, independent second source, fact-check source).

## UI Sections in `ClaimCheckPanel`

- Verdict, publish guidance, and summary
- Metrics cells: Total Sources, Distinct Domains, Independent Root Sources,
  Dependency Ratio
- Single-Source Echo warning banner
- Evidence grouped by provenance cluster:
  - Root card marked `ROOT SOURCE`
  - Derivative cards marked `DERIVATIVE` and nested under root
  - Unclustered sources rendered separately
- Domain breakdown and missing-source hints
- Export toolbar: MD, JSON, CSV, print
- Office pack buttons: XLSX, DOCX, PPTX, CSV
- One-page printable view with warning, verdict, lineage clusters, and evidence

## Print/PDF Report

`#printable-claim-doc` is shown only for print. It includes:

- Claim, verdict, publish guidance, diversity score
- Total sources, distinct domains, independent roots, dependency ratio
- "Single-Source Echo Warning" and editor guidance when active
- Clusters with root and derivative entries
- Evidence list and missing-source hints

Keep entries compact (`breakInside: avoid`) so the report stays to one page when
possible.

## Golden Cases for Claim Check

- **Bill Gates + WHO depopulation:** if a real quote exists, show origin analysis as
  `PARTIAL`; flag false author attribution; final claim `UNVERIFIED`.
- **Reptilian British Royal Family:** origin claim ("David Icke 1998") may be
  `VERIFIED`; shapeshifting claim `UNVERIFIED`; cite fact-check sources.
- **5 outlets rewrite 1 report:** all five collapse into one cluster; warning shows
  `5 sources across 5 domains trace to 1 origin`; verdict capped at `PARTIAL`.
- **Riemann proof headline:** no reliable support -> `UNVERIFIED`, low diversity,
  missing-source hints request primary paper and expert review.

These are target outcomes for eval runs, not cached answers.
