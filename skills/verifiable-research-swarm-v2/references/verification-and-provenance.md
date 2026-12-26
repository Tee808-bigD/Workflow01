# Verification & Provenance Rules

## 1. Immutable Passage Store
During retrieval, store every fetched snippet/chunk as:
`{ passageId, sourceId, url, domain, text, clusterId, isRoot, publishedAt }`
Never mutate or re-summarize passage text.

## 2. Claim-to-Passage Matching
- Normalize exactQuote + passage text (lowercase, strip punctuation/smart quotes, collapse whitespace).
- Pass if normalized quote is a substring OR 5-gram similarity >= 0.90 with >= 4 words / 20 chars.
- Empty quote -> `EMPTY_QUOTE`; fabricated/missing -> `QUOTE_NOT_FOUND_IN_PASSAGE`; unknown ID -> `PASSAGE_ID_MISSING`.

## 3. Inference Rules
- `INFERENCE` requires >= 2 matched premise passages AND structured bridge `{ premiseIds, bridgeAssumption, assumptionGrounded, conclusion }`.
- `INFERENCE` can NEVER be `VERIFIED`; cap at `PARTIAL`, or `UNVERIFIED` if premises/bridge invalid.
- Flag hidden empirical rules (`BRIDGE_HIDDEN_PREMISE` / `BRIDGE_ASSUMPTION_UNGROUNDED`).
- Flag scope/modality upgrades:
  - some/several -> all/every/always (`QUANTIFIER_UPGRADE`)
  - may/could/suggests -> will/does/proves/permanently (`SCOPE_OR_MODALITY_UPGRADE`)
  - correlated/associated -> causes/leads to (`UNGROUNDED_CAUSAL_LEAP`)
- Counterexample probe: if a plausible world makes premises+bridge true but claim false -> `BRIDGE_NON_SEQUITUR`.

## 4. Source Provenance Clustering (Echo Chamber Detection)
Group sources sharing:
- Canonical/original URL or cited root domain
- Identical quote n-grams (>35% Jaccard on snippets) + same named claim/document
- Same named primary document/report/press release/TED talk
- Earliest timestamp is root; later rewrites are derivatives
Metrics: `totalSources`, `distinctDomains`, `independentRootSources`, `dependencyRatio`, `singleSourceEcho`.
If `independentRootSources <= 1`: cap verdict at `PARTIAL` (or `UNVERIFIED` if root unverified) + `SINGLE_SOURCE_CLUSTER` chip.
