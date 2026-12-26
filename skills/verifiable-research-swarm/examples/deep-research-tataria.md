# Example: Deep Research — Russia / Tataria narratives

## Input

```text
"Russia allegedly defeated Tataria. What do sources say, and where do the narratives conflict?"
```

## Expected Behavior

- Planner creates 3 mainstream + 3 counter-narrative angles.
- Researchers cover both angles with real sources; note fragmentation and terminology
  ambiguity (Tataria as historical name, internet lore, or misread source).
- Verification uses independent root sources, not domain count.
- Verdict can be `PARTIAL` or `VERIFIED` only if source lineage supports it.
- Report compares conflicting narratives rather than forcing one narrative.
- High-quality document mode, when enabled, should collect more sources, longer
  snippets, and senior-level structured findings without changing verdict caps.

## Provenance Review

- If many blogs copy one viral thread/article, collapse them into one cluster and
  show the echo warning with root title/domain and derivative list.
- Check cluster root basis: `earliest_timestamp`, `cited_primary_url`, or `trust_rank`.

## Export Checks

- Research Markdown/Text/HTML/Word/Excel/CSV include Source Lineage and dependency.
- Excel `Source Lineage` sheet shows root origin row and derivative rows.
- Word has warning callout when single-source echo is true.
- JSON includes source fields `publishedAt`, `citedUrls`, `quotedStrings`.

## Review Note

This is a target fixture for manual eval, not a stored live output. Actual verdicts
depend on the run's sources and should be honest about uncertainty.
