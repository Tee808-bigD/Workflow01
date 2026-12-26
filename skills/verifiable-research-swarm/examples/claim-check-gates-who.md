# Example: Claim Check — Gates / WHO depopulation claim

## Input

```text
"Bill Gates told the WHO that vaccines should be used to depopulate Africa."
```

## Expected Behavior

- Origin analysis finds the real quote/context if present; do not treat a clipped quote
  as proof of the full claim.
- Flag fake or misattributed author/person links when sources do not support them.
- Distinguish "the quote exists" from "the claim is true".
- Final verdict for the full depopulation claim: `UNVERIFIED`.
- Show missing-source hints: primary transcript, full video/audio, fact-check source.

## Provenance Review

- Group reprints and social posts that quote the same article under one root.
- If many domains all repeat one post, show:
  `Single-Source Echo: N sources across M domains trace to 1 origin`.
- Cap any claim supported only by that cluster to `PARTIAL`.

## Export Checks

- One-page print/PDF shows verdict, diversity, dependency metrics, warning, evidence.
- CSV includes `Source Lineage / Dependency` rows and cluster root/derivative rows.
- JSON keeps full source metadata and `lineageClusters`.
