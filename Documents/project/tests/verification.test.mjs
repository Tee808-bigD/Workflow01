import test from "node:test";
import assert from "node:assert/strict";
import { computeVerification, verifyClaims, buildRecommendations, claimSupportScore } from "../netlify/functions/step.mjs";

const sources = [
  {
    title: "Climate change",
    url: "https://en.wikipedia.org/wiki/Climate_change",
    snippet: "Global temperatures are rising because of greenhouse gas emissions.",
    domain: "wikipedia.org",
  },
  {
    title: "NASA climate evidence",
    url: "https://climate.nasa.gov/evidence",
    snippet: "Global temperatures are rising because of greenhouse gas emissions from human activity.",
    domain: "climate.nasa.gov",
  },
  {
    title: "Gardening tips",
    url: "https://garden.example/tips",
    snippet: "Water your tomatoes every morning in summer.",
    domain: "garden.example",
  },
];

test("claimSupportScore is high when source text matches the claim", () => {
  const high = claimSupportScore("Global temperatures are rising because of greenhouse gas emissions", sources[0]);
  const low = claimSupportScore("Global temperatures are rising because of greenhouse gas emissions", sources[2]);
  assert.ok(high >= 0.25);
  assert.ok(low < 0.25);
});

test("verifyClaims marks VERIFIED, PARTIAL and UNVERIFIED claims by cited source support", () => {
  const research = [
    {
      index: 1,
      content: [
        "- Global temperatures are rising because of greenhouse gas emissions (wikipedia.org)",
        "- Global temperatures are rising because of greenhouse gas emissions (wikipedia.org, climate.nasa.gov)",
        "- Global temperatures are rising because of greenhouse gas emissions",
        "- Global temperatures are rising because of greenhouse gas emissions (garden.example)",
      ].join("\n"),
      sources,
    },
  ];
  const { claims, byResult } = verifyClaims(research);
  assert.equal(claims.length, 4);
  assert.equal(claims[0].status, "PARTIAL");
  assert.equal(claims[1].status, "VERIFIED");
  assert.equal(claims[2].status, "UNVERIFIED");
  assert.equal(claims[2].detail, "No cited source in this claim");
  assert.equal(claims[3].status, "UNVERIFIED");
  assert.match(claims[3].detail, /does not support/);
  assert.equal(byResult[0].status, "PARTIAL");
});

test("verifyClaims returns UNVERIFIED finding when all claims are unsupported", () => {
  const research = [
    {
      index: 1,
      content: "- Secret moon bases control the ocean tides (nasa.gov)",
      sources,
    },
  ];
  const { claims, byResult } = verifyClaims(research);
  assert.equal(claims.length, 1);
  assert.equal(claims[0].status, "UNVERIFIED");
  assert.equal(byResult[0].status, "UNVERIFIED");
});

test("computeVerification scores diversity and detects echo chamber", () => {
  const many = Array.from({ length: 6 }, (_, i) => ({
    url: `https://w${i}.wikipedia.org/a`,
    domain: "wikipedia.org",
    snippet: "text",
  }));
  const v = computeVerification(many, false);
  assert.equal(v.echoChamber, true);
  assert.equal(v.domains.length, 1);
  assert.ok(v.score >= 0 && v.score <= 100);
});

test("buildRecommendations reports unverified claims and low diversity", () => {
  const claimVerification = {
    claims: [
      { claim: "Unsupported claim about the moon", status: "UNVERIFIED" },
      { claim: "Partial claim", status: "PARTIAL" },
    ],
    byResult: [],
  };
  const verificationData = { echoChamber: true, diversity: 20, domains: ["wikipedia.org"] };
  const recs = buildRecommendations({
    question: "What is true?",
    researchResults: [{ index: 1 }],
    verificationData,
    claimVerification,
    isPartial: true,
  });
  assert.ok(recs.length >= 3);
  assert.ok(recs.some((r) => r.priority === "HIGH" && r.title.includes("missing research")));
  assert.ok(recs.some((r) => r.title.includes("unsupported claim")));
  assert.ok(recs.some((r) => r.title.includes("source diversity")));
  for (const r of recs) {
    assert.ok(r.title && r.rationale && r.priority);
    assert.ok(Array.isArray(r.nextSteps));
  }
});
