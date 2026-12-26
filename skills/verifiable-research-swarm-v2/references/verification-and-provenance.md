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
- Counterexample probe: run as a separate verification pass (or BYOK model) with a forced per-claim schema:
  `{ "found": boolean, "counterexampleWorld": string, "whyPremisesHold": string, "whyConclusionFails": string }`
  (batching adds `claimId` per item).
- If `found: true` -> add `COUNTEREXAMPLE_FOUND` + `BRIDGE_NON_SEQUITUR` and cap at `PARTIAL`/`UNVERIFIED` (never `VERIFIED`).
- If `found: false` but `whyConclusionFails` is missing or trivial, or the bridge still shows an unstated rule -> keep `BRIDGE_HIDDEN_PREMISE`. The model cannot clear a hidden premise with a rubber-stamped `found: false`.
- Verbatim premise quotes do not protect a tidy non-sequitur; the bridge and probe decide the verdict.

## 4. Source Provenance Clustering (Echo Chamber Detection)
Group sources sharing:
- Canonical/original URL or cited root domain
- Identical quote n-grams (>35% Jaccard on snippets) + same named claim/document
- Same named primary document/report/press release/TED talk
- Earliest timestamp is root; later rewrites are derivatives
Metrics: `totalSources`, `distinctDomains`, `independentRootSources`, `dependencyRatio`, `singleSourceEcho`.
If `independentRootSources <= 1`: cap verdict at `PARTIAL` (or `UNVERIFIED` if root unverified) + `SINGLE_SOURCE_CLUSTER` chip.

## 5. Double-Run Counterexample Probe & Disagreement Audit
- Run the counterexample probe twice in isolated, blinded calls (only claim + bridge + matched passages).
- Return `probeAudit: { runs: [{ model, foundCounterexample, counterexampleWorld?, whyConclusionFails? }], agreed: boolean, agreementScope: "same-model" | "cross-model" }`.
- Use env var `NVIDIA_PROBE_MODEL` for cross-model probing; otherwise label `same-model`.
- On disagreement (`agreed === false`):
  - add `PROBE_DISAGREEMENT` to `downgradeReasons`
  - cap `verification` at `PARTIAL`
  - set `needsHumanReview = true`, `reviewReason = "PROBE_DISAGREEMENT"`
- UI: inline amber chip "⚠️ Probe disagreed (2 runs) — human review recommended", clicking opens side-by-side run audit. Claim Check header shows "Needs human review: N" with filter.
- Exports: JSON includes `probeAudit` + `needsHumanReview`; Excel Claims Matrix adds 5 columns (Needs Human Review, Review Reason, Probe Agreement, Run A Found?, Run B Found?); Word includes Appendix D — Human Review Queue with both probe explanations.
- Probe runs include `counterexampleCategory`: `sampling | confounding | measurement | temporal | scope | definitional | none`.

## 6. Sample Representativeness & Selection Bias
- Passage sample cues: `sample`, `survey`, `cohort`, `participants`, `respondents`, `volunteers`, `recruited`, `opt-in`, `self-selected`, `convenience sample`, `subset`, `single clinic/city/site/hospital/region`, `one city/region/clinic/hospital/metropolitan area`, `among surveyed`, `panel`.
- Selection cues: `self-selected`, `self-selection`, `opt-in`, `volunteers`, `convenience sample`, `non-response`, `recruited through`, `panel`.
- Claim population cues: `all`, `every`, `nationwide`, `countrywide`, `globally`, `universally`, `the public`, `the population`, `permanently`, `always`.
- Sample + population cues -> add `SAMPLE_REPRESENTATIVENESS_LEAP` + `EXTERNAL_VALIDITY_UPGRADE`; cap at `PARTIAL`.
- Selection + population cues -> also add `SELECTION_BIAS_UNACKNOWLEDGED`; cap at `PARTIAL`.
- The counterexample probe must test the sampling frame, excluded groups, self-selection/opt-in, non-response, sample-vs-population mismatch, and universal wording before returning `foundCounterexample: false`.
- Limitation: explicit sample-to-population wording is caught by deterministic cues. Fully unstated selection bias depends on the blinded/cross-model probe and human review. Do not treat a clean deterministic pass as proof of representativeness.
