import test from "node:test";
import assert from "node:assert/strict";
import { analyzeSourceLineage, capVerdictForLineage } from "../netlify/functions/step.mjs";

test("provenance clusters a source that cites another source and emits single-source echo warning", () => {
  const sources = [
    {
      url: "https://www.who.int/news/item/coffee-report",
      domain: "who.int",
      title: "WHO releases 2026 coffee and dementia report",
      snippet: "The 2026 coffee and dementia report says two to three cups may lower risk.",
      publishedAt: "2026-01-10T00:00:00Z",
    },
    {
      url: "https://healthblog.example/coffee-dementia",
      domain: "healthblog.example",
      title: "Coffee and dementia: what a new report says",
      snippet: "A blog summary of the WHO report (https://www.who.int/news/item/coffee-report) on coffee and dementia.",
      publishedAt: "2026-02-01T00:00:00Z",
    },
  ];
  const lineage = analyzeSourceLineage(sources);
  assert.equal(lineage.totalSources, 2);
  assert.equal(lineage.distinctDomains, 2);
  assert.equal(lineage.independentRootSources, 1);
  assert.equal(lineage.dependencyRatio, 0.5);
  assert.equal(lineage.singleSourceEcho, true);
  assert.equal(lineage.lineageClusters.length, 1);
  assert.equal(lineage.lineageClusters[0].rootDomain, "who.int");
  assert.equal(lineage.lineageClusters[0].rootOrigin, true);
  assert.equal(lineage.lineageClusters[0].rootBasis, "earliest_timestamp");
  assert.equal(lineage.lineageClusters[0].sources.length, 1);
  assert.equal(lineage.lineageClusters[0].sources[0].role, "derivative");
  assert.match(lineage.dependencyWarning, /^Single-Source Echo: 2 sources across 2 domains trace to 1 origin \(root: /);
  assert.equal(capVerdictForLineage("VERIFIED", lineage), "PARTIAL");
});

test("provenance clusters matching primary report titles and picks earliest timestamp as root", () => {
  const sources = [
    {
      url: "https://news.example/a",
      domain: "news.example",
      title: "Coverage of the 2024 Global Wellness Report",
      snippet: "The 2024 Global Wellness Report finds that sleep matters.",
      publishedAt: "2024-05-01T00:00:00Z",
    },
    {
      url: "https://daily.example/b",
      domain: "daily.example",
      title: "What the 2024 Global Wellness Report means",
      snippet: "A look at the 2024 Global Wellness Report and its sleep findings.",
      publishedAt: "2024-04-01T00:00:00Z",
    },
  ];
  const lineage = analyzeSourceLineage(sources);
  assert.equal(lineage.lineageClusters.length, 1);
  assert.equal(lineage.lineageClusters[0].rootUrl, "https://daily.example/b");
  assert.equal(lineage.lineageClusters[0].sources[0].url, "https://news.example/a");
  assert.equal(lineage.lineageClusters[0].rootPublishedAt, "2024-04-01T00:00:00.000Z");
});

test("provenance uses 6-word runs + shared entity and caps an unofficial single origin at UNVERIFIED", () => {
  const sharedSentence = "the new coffee trial shows that moderate drinking lowers dementia risk in older adults";
  const sources = [
    {
      url: "https://blog-one.example/post",
      domain: "blog-one.example",
      title: "Coffee trial update from Dr. Maria Lopez",
      snippet: `Dr. Maria Lopez said ${sharedSentence} according to the clinic.`,
    },
    {
      url: "https://blog-two.example/post",
      domain: "blog-two.example",
      title: "Dr. Maria Lopez on coffee and dementia",
      snippet: `Report: Dr. Maria Lopez said ${sharedSentence}.`,
    },
  ];
  const lineage = analyzeSourceLineage(sources);
  assert.equal(lineage.lineageClusters.length, 1);
  assert.equal(lineage.independentRootSources, 0);
  assert.equal(lineage.dependencyRatio, 1);
  assert.equal(lineage.singleSourceEcho, true);
  assert.equal(lineage.lineageClusters[0].rootHasPrimaryEvidence, false);
  assert.equal(capVerdictForLineage("VERIFIED", lineage), "UNVERIFIED");
});

test("provenance keeps unrelated sources in separate clusters", () => {
  const sources = [
    {
      url: "https://reuters.com/a",
      domain: "reuters.com",
      title: "Coffee and brain health",
      snippet: "A new clinical study from Harvard on coffee and dementia.",
      publishedAt: "2026-03-01T00:00:00Z",
    },
    {
      url: "https://nasa.gov/mars",
      domain: "nasa.gov",
      title: "Mars rover finds ice",
      snippet: "NASA's Perseverance rover found water ice near the Jezero crater.",
      publishedAt: "2026-03-02T00:00:00Z",
    },
  ];
  const lineage = analyzeSourceLineage(sources);
  assert.equal(lineage.lineageClusters.length, 2);
  assert.equal(lineage.independentRootSources, 2);
  assert.equal(lineage.singleSourceEcho, false);
  assert.equal(lineage.dependencyWarning, "");
});
