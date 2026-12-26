# Verification and Provenance

## Verdict Rules

- `VERIFIED`: the claim is supported by at least two independent root sources and no
  echo guard blocks it.
- `PARTIAL`: support exists, but root evidence is limited or mixed.
- `UNVERIFIED`: no clear support, no sources, or only an unofficial single origin.

Caps enforced after verifier output:

1. If `singleSourceEcho` is true (`independentRootSources <= 1`):
   - `VERIFIED` -> `PARTIAL`
   - If `independentRootSources == 0` (root has no primary evidence):
     `UNVERIFIED`
2. If diversity guard sees a single root domain, a claim or report cannot be `VERIFIED`.

Independent categories for a root: `official` (`.gov`, `.edu`, WHO/UN/EU, etc.),
`peer_reviewed` (PubMed, arXiv, Nature, DOI, etc.), and `independent_reporting`
(Reuters, AP, BBC, major outlets). Aggregators such as Yahoo/AOL and blogs are `other`.

## Source Fields

Every fetched source is enriched before storage:

```ts
type Source = {
  url: string;
  canonicalUrl: string;
  rootDomain: string;
  domain: string;
  title: string;
  snippet: string;
  publishedAt: string;      // ISO when parseable, else ""
  citedUrls: string[];      // canonical URLs found in result/snippet
  outboundLinks: string[];  // alias of citedUrls for exporters
  quotedStrings: string[];  // quoted phrases in title/snippet
  verification?: "VERIFIED" | "PARTIAL" | "UNVERIFIED";
};
```

`canonicalUrl` strips fragments, `www.`, `utm_*`, `fbclid`, `gclid`, `ref`, `oc`, `cid`,
`mkt`, and trailing slashes.

## Deterministic Clustering Rules

Union-find groups sources pairwise. Rules run in this order:

1. **URL/origin match**
   - Same `canonicalUrl`, or same `rootDomain`.
   - A `citedUrls` canonical URL or root domain matches the other source.

2. **Text/quote overlap**
   - 6+ consecutive matching words, or snippet Jaccard > 0.35 (stopwords removed),
     **and** shared named entity or at least 2 shared content terms.
   - Shared quoted phrase (12+ chars) also links.
   - Legacy keyword Jaccard >= 0.42 with entity/claim match is kept as a safety net.

3. **Primary document title**
   - Same quoted report/study title, "2023/2024 ... Report", "Annual Report",
     "Press Release", "TED Talk", etc.

4. **Root selection**
   - If any source has a valid timestamp: earliest source is `rootOrigin`
     (`rootBasis: "earliest_timestamp"`); later rewrites are derivatives.
   - Otherwise prefer a source cited by another source in the cluster
     (`rootBasis: "cited_primary_url"`); else highest category/reputation source
     (`rootBasis: "trust_rank"`).

Optional LLM tie-breaker: `analyzeSourceLineage(sources, { llmLinks: [[urlA, urlB]] })`.
Deterministic rules always run first; `llmLinks` only merges ambiguous pairs after them.

## Cluster Shape

```json
{
  "rootClaimOrSource": "WHO releases 2026 coffee and dementia report",
  "rootUrl": "https://www.who.int/news/item/coffee-report",
  "rootDomain": "who.int",
  "rootTitle": "WHO releases 2026 coffee and dementia report",
  "rootPublishedAt": "2026-01-10T00:00:00.000Z",
  "rootOrigin": true,
  "rootRole": "root",
  "rootBasis": "earliest_timestamp",
  "rootHasPrimaryEvidence": true,
  "hasPrimaryEvidence": true,
  "earliestPublishedAt": "2026-01-10T00:00:00.000Z",
  "latestPublishedAt": "2026-02-01T00:00:00.000Z",
  "clusterSize": 2,
  "independent": true,
  "sources": [
    {
      "title": "Coffee and dementia: what a new report says",
      "url": "https://healthblog.example/coffee-dementia",
      "domain": "healthblog.example",
      "rootDomain": "healthblog.example",
      "canonicalUrl": "https://healthblog.example/coffee-dementia",
      "publishedAt": "2026-02-01T00:00:00.000Z",
      "role": "derivative",
      "rootOrigin": false
    }
  ]
}
```

## Metrics

- `totalSources = number of fetched sources with a URL`
- `distinctDomains = unique root domains`
- `independentRootSources = clusters where root category is independent`
- `dependencyRatio = 1 - independentRootSources / max(1, totalSources)`
- `singleSourceEcho = totalSources > 0 && independentRootSources <= 1`
- `singleSourceDependency` is kept as an alias for older clients.

## Warning and Editor Guidance

When `singleSourceEcho` is true:

```text
Single-Source Echo: N sources across M domains trace to 1 origin (root: <title> - <domain>)
```

Editor guidance starts with `HOLD` and says whether the verdict is capped at `PARTIAL`
or `UNVERIFIED`, based on `rootHasPrimaryEvidence`.

## Output Surfaces

- Claim Check: evidence cards grouped by cluster, root highlighted, derivatives nested,
  metrics cells, warning banner, print view.
- Research: sources grouped by cluster, warning banner, print view.
- Exports: Markdown/Text/HTML/Word/Excel/JSON/CSV include a Source Lineage / Dependency
  section (root, derivatives, metrics, warning). JSON keeps full source metadata.

## Golden Provenance Checks

- Cited URL across two domains -> 1 cluster, 2 domains, 1 independent root,
  `dependencyRatio = 0.5`, echo warning present, `VERIFIED` -> `PARTIAL`.
- Two blogs repeating the same 6+ word sentence about one named person -> 1 cluster,
  0 independent roots, `dependencyRatio = 1`, `VERIFIED` -> `UNVERIFIED`.
- Two unrelated sources (for example Reuters health + NASA Mars) -> 2 clusters,
  2 independent roots, `singleSourceEcho = false`.
