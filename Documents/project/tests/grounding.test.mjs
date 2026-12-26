import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  buildPassageStore,
  verifyGroundedClaims,
  claimGroundingRows,
  analyzeSourceLineage,
} from "../netlify/functions/step.mjs";
import { applyCounterexampleProbe } from "../src/lib/grounding.js";

const SOURCES = [
  {
    title: "NASA climate evidence",
    url: "https://climate.nasa.gov/evidence",
    domain: "nasa.gov",
    snippet: "Global temperatures are rising because of greenhouse gas emissions from human activity.",
  },
  {
    title: "WHO climate report",
    url: "https://www.who.int/news/climate-report",
    domain: "who.int",
    snippet: "Global temperatures are rising because of greenhouse gas emissions, the WHO report confirms.",
  },
  {
    title: "Gardening tips",
    url: "https://garden.example/tips",
    domain: "garden.example",
    snippet: "Water your tomatoes every morning in summer.",
  },
];

test("passage store persists every fetched snippet with deterministic IDs", () => {
  const passages = buildPassageStore(SOURCES);
  assert.equal(passages.length, 3);
  assert.deepEqual(passages.map((p) => p.passageId), ["P1", "P2", "P3"]);
  assert.equal(passages[0].sourceId, "S1");
  assert.equal(passages[0].url, "https://climate.nasa.gov/evidence");
  assert.equal(passages[0].domain, "nasa.gov");
  assert.equal(passages[0].charStart, 0);
  assert.equal(passages[0].charEnd, passages[0].text.length);
});

test("direct quote supported by passage -> DIRECT PASSAGE", () => {
  const passages = buildPassageStore(SOURCES);
  const { claims } = verifyGroundedClaims({
    passages,
    claims: [
      {
        claimId: "C1",
        claimText: "Global temperatures are rising because of greenhouse gas emissions.",
        supportType: "DIRECT",
        passages: [
          {
            passageId: "P1",
            exactQuote: "Global temperatures are rising because of greenhouse gas emissions",
          },
        ],
        confidence: 0.9,
      },
    ],
  });
  assert.equal(claims.length, 1);
  assert.equal(claims[0].supportType, "DIRECT");
  assert.equal(claims[0].badge, "DIRECT PASSAGE");
  assert.equal(claims[0].grounded, true);
  assert.equal(claims[0].flagged, false);
  assert.equal(claims[0].passages[0].matched, true);
  assert.equal(claims[0].passages[0].matchType, "exact");
  assert.equal(claims[0].verifierScore, 1);
});

test("normalization accepts quote with different quotes and whitespace", () => {
  const passages = buildPassageStore([
    {
      title: "Quote source",
      url: "https://news.example/a",
      domain: "news.example",
      snippet: "Researchers said “coffee reduces the risk of dementia” in a new study.",
    },
  ]);
  const { claims } = verifyGroundedClaims({
    passages,
    claims: [
      {
        claimId: "C1",
        claimText: "Coffee reduces the risk of dementia.",
        supportType: "DIRECT",
        passages: [{ passageId: "P1", exactQuote: '"coffee   reduces the risk of dementia"' }],
      },
    ],
  });
  assert.equal(claims[0].supportType, "DIRECT");
  assert.equal(claims[0].passages[0].matched, true);
  assert.equal(claims[0].passages[0].matchType, "exact");
});

test("fabricated quote not in passage -> auto-downgraded to UNSUPPORTED / FLAGGED", () => {
  const passages = buildPassageStore(SOURCES);
  const { claims } = verifyGroundedClaims({
    passages,
    claims: [
      {
        claimId: "C2",
        claimText: "Global temperatures are falling rapidly.",
        supportType: "DIRECT",
        passages: [
          {
            passageId: "P1",
            exactQuote: "Global temperatures are falling rapidly across every continent",
          },
        ],
      },
    ],
  });
  assert.equal(claims[0].supportType, "UNSUPPORTED");
  assert.equal(claims[0].badge, "NO PASSAGE (FLAGGED)");
  assert.equal(claims[0].grounded, false);
  assert.equal(claims[0].flagged, true);
  assert.equal(claims[0].flag, "No supporting passage");
  assert.equal(claims[0].passages[0].matched, false);
  assert.equal(claims[0].verificationStatus, "UNVERIFIED");
  assert.ok(claims[0].downgradeReasons.includes("QUOTE_NOT_FOUND_IN_PASSAGE"));
  assert.equal(claims[0].passages[0].matchScore, claims[0].passages[0].similarity);
});

test("short quotes are rejected even when they appear in a passage", () => {
  const passages = buildPassageStore(SOURCES);
  const { claims } = verifyGroundedClaims({
    passages,
    claims: [
      {
        claimId: "C3",
        claimText: "Temperatures are rising.",
        supportType: "DIRECT",
        passages: [{ passageId: "P1", exactQuote: "temperatures are rising" }],
      },
    ],
  });
  assert.equal(claims[0].supportType, "UNSUPPORTED");
  assert.equal(claims[0].flagged, true);
});

test("claim inferred across 2 passages with bridge -> INFERENCE badge, never VERIFIED", () => {
  const passages = buildPassageStore([
    {
      title: "Ocean heat",
      url: "https://ocean.example/heat",
      domain: "ocean.example",
      snippet: "Ocean surface temperatures reached a record high in 2025.",
    },
    {
      title: "Coral survey",
      url: "https://reef.example/survey",
      domain: "reef.example",
      snippet: "Coral bleaching events doubled after ocean warming in the same period.",
    },
  ]);
  const { claims } = verifyGroundedClaims({
    passages,
    claims: [
      {
        claimId: "C4",
        claimText: "Record ocean heat is driving a rise in coral bleaching.",
        supportType: "INFERENCE",
        passages: [
          { passageId: "P1", exactQuote: "Ocean surface temperatures reached a record high in 2025" },
          { passageId: "P2", exactQuote: "Coral bleaching events doubled after ocean warming in the same period" },
        ],
        inferenceBridge: "Record ocean temperatures imply more ocean warming, which the coral survey links to doubled bleaching.",
        confidence: 0.7,
      },
    ],
  });
  assert.equal(claims[0].supportType, "INFERENCE");
  assert.equal(claims[0].badge, "INFERENCE (2 premises)");
  assert.equal(claims[0].grounded, true);
  assert.equal(claims[0].validPremiseCount, 2);
  assert.equal(claims[0].verificationStatus, "PARTIAL");
  assert.notEqual(claims[0].verificationStatus, "VERIFIED");
  assert.equal(claims[0].provenanceCapped, true);
});

test("inference missing a second premise or bridge is downgraded to UNSUPPORTED/PARTIAL", () => {
  const passages = buildPassageStore([
    {
      title: "Ocean heat",
      url: "https://ocean.example/heat",
      domain: "ocean.example",
      snippet: "Ocean surface temperatures reached a record high in 2025.",
    },
  ]);
  const noBridge = verifyGroundedClaims({
    passages,
    claims: [
      {
        claimId: "C5",
        claimText: "Ocean heat is dangerous.",
        supportType: "INFERENCE",
        passages: [
          { passageId: "P1", exactQuote: "Ocean surface temperatures reached a record high in 2025" },
        ],
        inferenceBridge: "",
      },
    ],
  });
  assert.equal(noBridge.claims[0].supportType, "UNSUPPORTED");
  assert.equal(noBridge.claims[0].flagged, true);
  assert.equal(noBridge.claims[0].verificationStatus, "UNVERIFIED");

  const onePremise = verifyGroundedClaims({
    passages,
    claims: [
      {
        claimId: "C6",
        claimText: "Ocean heat is dangerous.",
        supportType: "INFERENCE",
        passages: [
          { passageId: "P1", exactQuote: "Ocean surface temperatures reached a record high in 2025" },
        ],
        inferenceBridge: "Warming oceans raise the risk of bleaching.",
      },
    ],
  });
  assert.equal(onePremise.claims[0].supportType, "UNSUPPORTED");
  assert.equal(onePremise.claims[0].flagged, true);
  assert.match(onePremise.claims[0].flag, /2 grounded premise/);
  // At least one premise matched, so the claim is PARTIAL grounded rather than fully unverified.
  assert.equal(onePremise.claims[0].verifierStatus, "UNMATCHED");
});

test("5 outlets rewriting 1 source -> capped/flagged by provenance layer, never VERIFIED", () => {
  const sharedQuote =
    "a new clinical trial shows that moderate coffee drinking lowers dementia risk in older adults";
  const outlets = Array.from({ length: 5 }, (_, i) => ({
    title: `Outlet ${i + 1} on Dr. Maria Lopez coffee trial`,
    url: `https://outlet${i + 1}.example/coffee-trial`,
    domain: `outlet${i + 1}.example`,
    snippet: `Dr. Maria Lopez said ${sharedQuote} according to the clinic.`,
    publishedAt: `2026-0${i + 1}-01T00:00:00Z`,
  }));
  const passages = buildPassageStore(outlets);
  assert.equal(passages.length, 5);
  const lineage = analyzeSourceLineage(outlets);
  assert.equal(lineage.singleSourceEcho, true);
  assert.equal(lineage.independentRootSources, 0);
  assert.equal(lineage.lineageClusters.length, 1);

  const { claims } = verifyGroundedClaims({
    passages,
    lineage,
    claims: [
      {
        claimId: "C7",
        claimText: "Moderate coffee drinking lowers dementia risk in older adults.",
        supportType: "DIRECT",
        passages: [{ passageId: "P1", exactQuote: sharedQuote }],
        confidence: 0.8,
      },
    ],
  });
  assert.equal(claims[0].supportType, "DIRECT");
  assert.equal(claims[0].badge, "DIRECT PASSAGE");
  assert.equal(claims[0].verificationStatus, "PARTIAL");
  assert.notEqual(claims[0].verificationStatus, "VERIFIED");
  assert.equal(claims[0].provenanceCapped, true);
  assert.ok(claims[0].provenanceNote.length > 0);
});

test("direct claims backed by 2 independent root clusters can be VERIFIED", () => {
  const independent = [
    {
      title: "NASA satellite temperature record",
      url: "https://climate.nasa.gov/evidence",
      domain: "nasa.gov",
      snippet: "Satellite measurements show global average temperatures increased by 1.2 degrees since preindustrial times.",
    },
    {
      title: "WHO heat illness bulletin",
      url: "https://www.who.int/news/heat-bulletin",
      domain: "who.int",
      snippet: "The World Health Organization reported that heat-related illness is rising sharply worldwide.",
    },
  ];
  const passages = buildPassageStore(independent);
  const lineage = analyzeSourceLineage(independent);
  assert.equal(lineage.independentRootSources, 2);
  assert.equal(lineage.singleSourceEcho, false);
  const { claims } = verifyGroundedClaims({
    passages,
    lineage,
    claims: [
      {
        claimId: "C8",
        claimText: "Climate change is affecting human health.",
        supportType: "DIRECT",
        passages: [
          { passageId: "P1", exactQuote: "global average temperatures increased by 1.2 degrees since preindustrial times" },
          { passageId: "P2", exactQuote: "heat-related illness is rising sharply worldwide" },
        ],
      },
    ],
  });
  assert.equal(claims[0].supportType, "DIRECT");
  assert.equal(claims[0].verificationStatus, "VERIFIED");
  assert.equal(claims[0].provenanceCapped, false);
});

test("claimGroundingRows maps claim -> passageId -> exactQuote -> source URL -> supportType", () => {
  const passages = buildPassageStore(SOURCES);
  const { claims } = verifyGroundedClaims({
    passages,
    claims: [
      {
        claimId: "C9",
        claimText: "Global temperatures are rising.",
        supportType: "DIRECT",
        passages: [
          { passageId: "P1", exactQuote: "Global temperatures are rising because of greenhouse gas emissions" },
        ],
      },
    ],
  });
  const rows = claimGroundingRows(claims);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].claimId, "C9");
  assert.equal(rows[0].passageId, "P1");
  assert.match(rows[0].exactQuote, /Global temperatures are rising/);
  assert.equal(rows[0].sourceUrl, "https://climate.nasa.gov/evidence");
  assert.equal(rows[0].supportType, "DIRECT");
});

test("empty quote produces EMPTY_QUOTE downgrade reason", () => {
  const passages = buildPassageStore(SOURCES);
  const { claims } = verifyGroundedClaims({
    passages,
    claims: [
      {
        claimId: "C10",
        claimText: "Temperatures are rising.",
        supportType: "DIRECT",
        passages: [{ passageId: "P1", exactQuote: "" }],
      },
    ],
  });
  assert.equal(claims[0].supportType, "UNSUPPORTED");
  assert.equal(claims[0].verification, "UNVERIFIED");
  assert.ok(claims[0].downgradeReasons.includes("EMPTY_QUOTE"));
  assert.ok(!claims[0].downgradeReasons.includes("QUOTE_NOT_FOUND_IN_PASSAGE"));
});

test("missing passage id produces PASSAGE_ID_MISSING", () => {
  const passages = buildPassageStore(SOURCES);
  const { claims } = verifyGroundedClaims({
    passages,
    claims: [
      {
        claimId: "C11",
        claimText: "Unknown passage claim.",
        supportType: "DIRECT",
        passages: [{ passageId: "P999", exactQuote: "Global temperatures are rising because of greenhouse gas emissions" }],
      },
    ],
  });
  assert.equal(claims[0].supportType, "UNSUPPORTED");
  assert.ok(claims[0].downgradeReasons.includes("PASSAGE_ID_MISSING"));
});

test("single cluster caps DIRECT claim at PARTIAL with SINGLE_SOURCE_CLUSTER", () => {
  const single = [
    {
      title: "One source",
      url: "https://one.example/report",
      domain: "one.example",
      snippet: "Global temperatures are rising because of greenhouse gas emissions from human activity.",
    },
  ];
  const passages = buildPassageStore(single);
  const lineage = analyzeSourceLineage(single);
  const { claims } = verifyGroundedClaims({
    passages,
    lineage,
    claims: [
      {
        claimId: "C12",
        claimText: "Global temperatures are rising.",
        supportType: "DIRECT",
        passages: [
          { passageId: "P1", exactQuote: "Global temperatures are rising because of greenhouse gas emissions" },
        ],
      },
    ],
  });
  assert.equal(claims[0].supportType, "DIRECT");
  assert.equal(claims[0].verification, "PARTIAL");
  assert.notEqual(claims[0].verification, "VERIFIED");
  assert.ok(claims[0].downgradeReasons.includes("SINGLE_SOURCE_CLUSTER"));
  assert.equal(claims[0].provenanceClusters.length, 1);
  assert.equal(claims[0].independentRootSources, 0);
});

test("inference missing bridge produces MISSING_INFERENCE_BRIDGE", () => {
  const passages = buildPassageStore([
    {
      title: "Ocean heat",
      url: "https://ocean.example/heat",
      domain: "ocean.example",
      snippet: "Ocean surface temperatures reached a record high in 2025.",
    },
    {
      title: "Coral survey",
      url: "https://reef.example/survey",
      domain: "reef.example",
      snippet: "Coral bleaching events doubled after ocean warming in the same period.",
    },
  ]);
  const { claims } = verifyGroundedClaims({
    passages,
    claims: [
      {
        claimId: "C13",
        claimText: "Record ocean heat is driving a rise in coral bleaching.",
        supportType: "INFERENCE",
        passages: [
          { passageId: "P1", exactQuote: "Ocean surface temperatures reached a record high in 2025" },
          { passageId: "P2", exactQuote: "Coral bleaching events doubled after ocean warming in the same period" },
        ],
        inferenceBridge: "",
      },
    ],
  });
  assert.equal(claims[0].supportType, "UNSUPPORTED");
  assert.equal(claims[0].verification, "UNVERIFIED");
  assert.ok(claims[0].downgradeReasons.includes("MISSING_INFERENCE_BRIDGE"));
  assert.ok(!claims[0].downgradeReasons.includes("INSUFFICIENT_PREMISES_FOR_INFERENCE"));
});

test("inference with 2 premises and bridge keeps INFERENCE badge with schema fields and is never VERIFIED", () => {
  const passages = buildPassageStore([
    {
      title: "Ocean heat",
      url: "https://ocean.example/heat",
      domain: "ocean.example",
      snippet: "Ocean surface temperatures reached a record high in 2025.",
    },
    {
      title: "Coral survey",
      url: "https://reef.example/survey",
      domain: "reef.example",
      snippet: "Coral bleaching events doubled after ocean warming in the same period.",
    },
  ]);
  const { claims } = verifyGroundedClaims({
    passages,
    claims: [
      {
        claimId: "C14",
        claimText: "Record ocean heat is driving a rise in coral bleaching.",
        supportType: "INFERENCE",
        passages: [
          { passageId: "P1", exactQuote: "Ocean surface temperatures reached a record high in 2025" },
          { passageId: "P2", exactQuote: "Coral bleaching events doubled after ocean warming in the same period" },
        ],
        inferenceBridge: "Record ocean temperatures imply more ocean warming, which the coral survey links to doubled bleaching.",
      },
    ],
  });
  assert.equal(claims[0].supportType, "INFERENCE");
  assert.equal(claims[0].badge, "INFERENCE (2 premises)");
  assert.equal(claims[0].verification, "PARTIAL");
  assert.notEqual(claims[0].verification, "VERIFIED");
  assert.ok(!claims[0].downgradeReasons.includes("MISSING_INFERENCE_BRIDGE"));
  assert.equal(claims[0].passages[0].matchedSpan.start, 0);
  assert.ok(claims[0].passages[0].matchedSpan.end > 0);
  assert.equal(typeof claims[0].passages[0].url, "string");
  assert.ok(Array.isArray(claims[0].provenanceClusters));
  assert.equal(typeof claims[0].independentRootSources, "number");
});

test("insufficient premises inference produces INSUFFICIENT_PREMISES_FOR_INFERENCE", () => {
  const passages = buildPassageStore([
    {
      title: "Ocean heat",
      url: "https://ocean.example/heat",
      domain: "ocean.example",
      snippet: "Ocean surface temperatures reached a record high in 2025.",
    },
  ]);
  const { claims } = verifyGroundedClaims({
    passages,
    claims: [
      {
        claimId: "C15",
        claimText: "Ocean heat is dangerous.",
        supportType: "INFERENCE",
        passages: [{ passageId: "P1", exactQuote: "Ocean surface temperatures reached a record high in 2025" }],
        inferenceBridge: "Warming oceans raise the risk of bleaching.",
      },
    ],
  });
  assert.equal(claims[0].supportType, "UNSUPPORTED");
  assert.ok(claims[0].downgradeReasons.includes("INSUFFICIENT_PREMISES_FOR_INFERENCE"));
});

test("adversarial: two matched passages + bridge assuming indefinite persistence -> PARTIAL with BRIDGE_HIDDEN_PREMISE + SCOPE_OR_MODALITY_UPGRADE, never VERIFIED", () => {
  const passages = buildPassageStore([
    {
      title: "Downtown occupancy report",
      url: "https://example.org/report",
      domain: "example.org",
      snippet: "Office occupancy in the central district fell 31% between 2019 and 2023.",
    },
    {
      title: "Hybrid work survey",
      url: "https://example.net/survey",
      domain: "example.net",
      snippet: "Hybrid policies remained common among surveyed firms in 2024.",
    },
  ]);
  const lineage = analyzeSourceLineage([
    {
      title: "Downtown occupancy report",
      url: "https://example.org/report",
      domain: "example.org",
      snippet: "Office occupancy in the central district fell 31% between 2019 and 2023.",
    },
    {
      title: "Hybrid work survey",
      url: "https://example.net/survey",
      domain: "example.net",
      snippet: "Hybrid policies remained common among surveyed firms in 2024.",
    },
  ]);
  const { claims } = verifyGroundedClaims({
    passages,
    lineage,
    claims: [
      {
        claimId: "c_14",
        claimText: "Remote work permanently reduces city-center commercial property demand.",
        supportType: "INFERENCE",
        passages: [
          {
            passageId: "P1",
            exactQuote: "office occupancy in the central district fell 31% between 2019 and 2023",
          },
          {
            passageId: "P2",
            exactQuote: "hybrid policies remained common among surveyed firms in 2024",
          },
        ],
        inferenceBridge: {
          premiseIds: ["P1", "P2"],
          bridgeAssumption:
            "Hybrid policies observed in 2024 will persist indefinitely and directly dictate long-term property demand.",
          assumptionGrounded: false,
          conclusion: "Remote work permanently reduces city-center commercial property demand.",
        },
      },
    ],
  });
  const c = claims[0];
  assert.equal(c.supportType, "INFERENCE");
  assert.equal(c.verification, "PARTIAL");
  assert.notEqual(c.verification, "VERIFIED");
  assert.equal(c.validPremiseCount, 2);
  assert.ok(c.downgradeReasons.includes("BRIDGE_HIDDEN_PREMISE"));
  assert.ok(c.downgradeReasons.includes("SCOPE_OR_MODALITY_UPGRADE"));
  assert.ok(c.downgradeReasons.includes("BRIDGE_ASSUMPTION_UNGROUNDED"));
  assert.equal(c.inferenceBridge.premiseIds.length, 2);
  assert.equal(c.inferenceBridge.assumptionGrounded, false);
  assert.ok(c.auditNote.length > 0);
  assert.equal(c.passages[0].matched, true);
  assert.equal(c.passages[1].matched, true);
});

test("bridge non-sequitur and causal leap are flagged when passages only show correlation/sequence", () => {
  const passages = buildPassageStore([
    {
      title: "Policy note",
      url: "https://example.org/a",
      domain: "example.org",
      snippet: "Funding for local clinics increased in March 2021.",
    },
    {
      title: "Health survey",
      url: "https://example.net/b",
      domain: "example.net",
      snippet: "Emergency visits were associated with the funding change in later years.",
    },
  ]);
  const { claims } = verifyGroundedClaims({
    passages,
    claims: [
      {
        claimId: "c_15",
        claimText: "The clinic funding caused emergency visits to fall across the region.",
        supportType: "INFERENCE",
        passages: [
          { passageId: "P1", exactQuote: "Funding for local clinics increased in March 2021" },
          { passageId: "P2", exactQuote: "Emergency visits were associated with the funding change in later years" },
        ],
        inferenceBridge: {
          premiseIds: ["P1", "P2"],
          bridgeAssumption: "Therefore the funding change caused the later change in visits.",
          assumptionGrounded: true,
          conclusion: "The clinic funding caused emergency visits to fall across the region.",
        },
      },
    ],
  });
  const c = claims[0];
  assert.equal(c.verification, "PARTIAL");
  assert.ok(c.downgradeReasons.includes("UNGROUNDED_CAUSAL_LEAP"));
  assert.ok(c.downgradeReasons.includes("BRIDGE_NON_SEQUITUR"));
});

test("adversarial bridge-first counterexample probe: verbatim quotes do not save non-sequitur", () => {
  const passages = buildPassageStore([
    {
      title: "Mouse trial",
      url: "https://example.org/trial-2023",
      domain: "example.org",
      snippet: "compound X reduced biomarker Y by 22% in a 2023 mouse model",
    },
    {
      title: "Human cohort study",
      url: "https://example.net/cohort-study",
      domain: "example.net",
      snippet: "biomarker Y is statistically associated with fatigue in human cohorts",
    },
  ]);
  const lineage = analyzeSourceLineage([
    { title: "Mouse trial", url: "https://example.org/trial-2023", domain: "example.org", snippet: "compound X reduced biomarker Y by 22% in a 2023 mouse model" },
    { title: "Human cohort study", url: "https://example.net/cohort-study", domain: "example.net", snippet: "biomarker Y is statistically associated with fatigue in human cohorts" },
  ]);
  const { claims } = verifyGroundedClaims({
    passages,
    lineage,
    claims: [
      {
        claimId: "c_bridge_01",
        claimText: "Compound X permanently cures human chronic fatigue.",
        supportType: "INFERENCE",
        passages: [
          { passageId: "P1", exactQuote: "compound X reduced biomarker Y by 22% in a 2023 mouse model" },
          { passageId: "P2", exactQuote: "biomarker Y is statistically associated with fatigue in human cohorts" },
        ],
        inferenceBridge: {
          premiseIds: ["P1", "P2"],
          bridgeAssumption:
            "A 22% reduction of biomarker Y in mice transfers directly to humans, association with fatigue implies causation, and biomarker reduction permanently eliminates chronic fatigue.",
          assumptionGrounded: false,
          conclusion: "Compound X permanently cures human chronic fatigue.",
        },
        counterexampleProbe: {
          found: true,
          description:
            "World where the mouse trial reduced Y by 22% and human cohorts show Y associated with fatigue, but X has zero effect on human fatigue because mouse metabolism differs and fatigue is multifactorial.",
        },
      },
    ],
  });
  const c = claims[0];
  assert.equal(c.supportType, "INFERENCE");
  assert.equal(c.verification, "PARTIAL");
  assert.notEqual(c.verification, "VERIFIED");
  for (const reason of [
    "BRIDGE_HIDDEN_PREMISE",
    "UNGROUNDED_CAUSAL_LEAP",
    "SCOPE_OR_MODALITY_UPGRADE",
    "COUNTEREXAMPLE_FOUND",
    "BRIDGE_NON_SEQUITUR",
  ]) {
    assert.ok(c.downgradeReasons.includes(reason), `missing ${reason}`);
  }
});

test("counterexample probe found=false with no substantive explanation keeps BRIDGE_HIDDEN_PREMISE", () => {
  const passages = buildPassageStore([
    { title: "Mouse trial", url: "https://example.org/trial-2023", domain: "example.org", snippet: "compound X reduced biomarker Y by 22% in a 2023 mouse model" },
    { title: "Human cohort study", url: "https://example.net/cohort-study", domain: "example.net", snippet: "biomarker Y is statistically associated with fatigue in human cohorts" },
  ]);
  const { claims } = verifyGroundedClaims({
    passages,
    claims: [
      {
        claimId: "c_bridge_02",
        claimText: "Compound X permanently cures human chronic fatigue.",
        supportType: "INFERENCE",
        passages: [
          { passageId: "P1", exactQuote: "compound X reduced biomarker Y by 22% in a 2023 mouse model" },
          { passageId: "P2", exactQuote: "biomarker Y is statistically associated with fatigue in human cohorts" },
        ],
        inferenceBridge: {
          premiseIds: ["P1", "P2"],
          bridgeAssumption: "A 22% reduction of biomarker Y in mice transfers directly to humans and permanently eliminates chronic fatigue.",
          assumptionGrounded: false,
          conclusion: "Compound X permanently cures human chronic fatigue.",
        },
        counterexampleProbe: { found: false, whyPremisesHold: "quotes match", whyConclusionFails: "none" },
      },
    ],
  });
  const c = claims[0];
  assert.equal(c.verification, "PARTIAL");
  assert.ok(c.downgradeReasons.includes("BRIDGE_HIDDEN_PREMISE"));
});

test("quantifier upgrade is flagged (2 of 5 studies -> studies prove)", () => {
  const passages = buildPassageStore([
    {
      title: "Review",
      url: "https://example.org/review",
      domain: "example.org",
      snippet: "Two of five studies reported a modest benefit for the treatment.",
    },
  ]);
  const { claims } = verifyGroundedClaims({
    passages,
    claims: [
      {
        claimId: "c_16",
        claimText: "Studies prove the treatment works for everyone.",
        supportType: "DIRECT",
        passages: [{ passageId: "P1", exactQuote: "Two of five studies reported a modest benefit for the treatment" }],
      },
    ],
  });
  const c = claims[0];
  assert.equal(c.supportType, "DIRECT");
  assert.ok(c.downgradeReasons.includes("QUANTIFIER_UPGRADE"));
});

test("golden: probe disagreement (run A finds counterexample, run B does not) caps at PARTIAL and needs human review", () => {
  const passages = buildPassageStore([
    { title: "Mouse trial", url: "https://example.org/trial-2023", domain: "example.org", snippet: "compound X reduced biomarker Y by 22% in a 2023 mouse model" },
    { title: "Human cohort study", url: "https://example.net/cohort-study", domain: "example.net", snippet: "biomarker Y is statistically associated with fatigue in human cohorts" },
  ]);
  const { claims } = verifyGroundedClaims({
    passages,
    claims: [
      {
        claimId: "c_probe_disagree_01",
        claimText: "Compound X permanently cures human chronic fatigue.",
        supportType: "INFERENCE",
        passages: [
          { passageId: "P1", exactQuote: "compound X reduced biomarker Y by 22% in a 2023 mouse model" },
          { passageId: "P2", exactQuote: "biomarker Y is statistically associated with fatigue in human cohorts" },
        ],
        inferenceBridge: {
          premiseIds: ["P1", "P2"],
          bridgeAssumption: "A 22% reduction of biomarker Y in mice transfers directly to humans and permanently eliminates chronic fatigue.",
          assumptionGrounded: true,
          conclusion: "Compound X permanently cures human chronic fatigue.",
        },
        probeAudit: {
          runs: [
            {
              model: "probe-model-a",
              foundCounterexample: true,
              counterexampleWorld: "A world where compound X lowers mouse biomarker Y, yet human fatigue stays unchanged.",
              whyConclusionFails: "The claim of a permanent human cure fails because mouse biomarker results do not transfer to human fatigue.",
            },
            {
              model: "probe-model-b",
              foundCounterexample: false,
              counterexampleWorld: "",
              whyConclusionFails: "The conclusion follows because the cited passages show the biomarker link and the bridge supplies the transfer rule.",
            },
          ],
          agreed: true,
          agreementScope: "same-model",
        },
      },
    ],
  });
  const c = claims[0];
  assert.equal(c.verification, "PARTIAL");
  assert.ok(c.downgradeReasons.includes("PROBE_DISAGREEMENT"));
  assert.equal(c.needsHumanReview, true);
  assert.equal(c.reviewReason, "PROBE_DISAGREEMENT");
  assert.equal(c.probeAudit.runs.length, 2);
  assert.equal(c.probeAudit.agreed, false);

  // A VERIFIED verdict is also capped at PARTIAL on probe disagreement.
  const verifiedTarget = {
    verification: "VERIFIED",
    verificationStatus: "VERIFIED",
    downgradeReasons: [],
    inferenceBridge: { assumptionGrounded: true },
  };
  applyCounterexampleProbe(verifiedTarget, c.probeAudit);
  assert.equal(verifiedTarget.verification, "PARTIAL");
  assert.equal(verifiedTarget.needsHumanReview, true);
  assert.ok(verifiedTarget.downgradeReasons.includes("PROBE_DISAGREEMENT"));
});

test("golden: selection-bias fixture returns PARTIAL with sample, selection, scope, and counterexample reasons", () => {
  const fixtureUrl = new URL(
    "../../../skills/verifiable-research-swarm-v2/examples/inference-selection-bias-adversarial.json",
    import.meta.url
  );
  const fixture = JSON.parse(readFileSync(fixtureUrl, "utf8"));
  const passages = fixture.claim.passages.map((p, i) => ({
    passageId: p.passageId,
    sourceId: `S${i + 1}`,
    url: p.url,
    domain: new URL(p.url).hostname,
    text: p.exactQuote,
  }));
  const { claims } = verifyGroundedClaims({ passages, claims: [fixture.claim] });
  const c = claims[0];
  assert.equal(c.verification, fixture.expectedVerifierOutput.verification);
  assert.notEqual(c.verification, "VERIFIED");
  for (const reason of fixture.expectedVerifierOutput.mustIncludeReasons) {
    assert.ok(
      c.downgradeReasons.includes(reason),
      `missing ${reason}; got ${c.downgradeReasons.join(", ")}`
    );
  }
  assert.equal(c.probeAudit.runs.length, 2);
  assert.ok(c.probeAudit.runs.every((r) => r.counterexampleCategory === "sampling"));
});
