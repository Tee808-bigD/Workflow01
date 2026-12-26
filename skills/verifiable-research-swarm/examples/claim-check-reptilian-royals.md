# Example: Claim Check — Reptilian British Royal Family

## Input

```text
"British royals are shape-shifting reptilians, as first claimed by David Icke in 1998."
```

## Expected Behavior

- Split or compare the origin claim vs the extraordinary claim:
  - Origin attribution ("David Icke 1998") may be `VERIFIED` if sources confirm it.
  - The shapeshifting claim itself is `UNVERIFIED`.
- Cite fact-check and mainstream reporting sources.
- Do not upgrade confidence just because many sites discuss the rumor; check lineage.
- Low source diversity should trigger prominent warnings and missing-source hints
  (peer-reviewed evidence, primary interviews, reputable fact-check).

## Provenance Review

- Fact-check articles and reprints may cluster if they quote one origin document.
- A cluster of rumor sites repeating one post is one origin, not many.
- Root selection: earliest timestamp wins when dates exist; otherwise cited primary URL.

## Export Checks

- Claim report clearly separates verdict from origin analysis.
- Source Lineage section marks root origin and derivatives.
- Single-page print view remains readable and does not cut the warning.
