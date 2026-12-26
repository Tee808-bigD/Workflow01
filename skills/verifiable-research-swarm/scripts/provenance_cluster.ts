// Deterministic provenance clustering + single-source echo detection.
// Ported from netlify/functions/step.mjs for reuse in other projects.

export type Verdict = "VERIFIED" | "PARTIAL" | "UNVERIFIED";

export type SourceInput = {
  url: string;
  domain?: string;
  title?: string;
  snippet?: string;
  publishedAt?: string;
  citedUrls?: string[];
  outboundLinks?: string[];
  quotedStrings?: string[];
};

export type EnrichedSource = SourceInput & {
  canonicalUrl: string;
  rootDomain: string;
  domain: string;
  title: string;
  snippet: string;
  publishedAt: string;
  citedUrls: string[];
  outboundLinks: string[];
  quotedStrings: string[];
};

export type LineageCluster = {
  rootClaimOrSource: string;
  rootUrl: string;
  rootDomain: string;
  rootTitle: string;
  rootPublishedAt: string;
  rootOrigin: true;
  rootRole: "root";
  rootBasis: "earliest_timestamp" | "cited_primary_url" | "trust_rank";
  rootHasPrimaryEvidence: boolean;
  hasPrimaryEvidence: boolean;
  earliestPublishedAt: string;
  latestPublishedAt: string;
  clusterSize: number;
  independent: boolean;
  sources: Array<{
    title: string;
    url: string;
    domain: string;
    rootDomain: string;
    canonicalUrl: string;
    publishedAt: string;
    role: "derivative";
    rootOrigin: false;
  }>;
};

const SECOND_LEVEL = new Set(["co.uk", "org.uk", "ac.uk", "gov.uk", "com.au", "co.nz", "co.jp", "co.in", "com.br", "co.za"]);

export function rootDomain(input: string): string {
  let host = String(input || "").trim().toLowerCase();
  if (!host) return "";
  try {
    if (host.includes("://")) host = new URL(host).hostname;
  } catch {}
  if (!host.includes("://") && host.includes("/")) host = host.split("/")[0];
  host = host.replace(/^www\./, "").replace(/:\d+$/, "").replace(/\.$/, "");
  if (!host || /^\d+\.\d+\.\d+\.\d+$/.test(host)) return host;
  const parts = host.split(".");
  if (parts.length <= 2) return host;
  const lastTwo = parts.slice(-2).join(".");
  return SECOND_LEVEL.has(lastTwo) && parts.length >= 3 ? parts.slice(-3).join(".") : lastTwo;
}

export function canonicalUrl(input: string): string {
  const raw = String(input || "").trim();
  if (!raw) return "";
  try {
    const u = new URL(raw);
    u.hash = "";
    u.hostname = u.hostname.toLowerCase().replace(/^www\./, "");
    const drop = new Set(["ref", "oc", "cid", "mkt", "fbclid", "gclid", "dclid", "igshid", "mc_cid", "mc_eid", "source"]);
    for (const key of [...u.searchParams.keys()]) {
      const k = key.toLowerCase();
      if (drop.has(k) || k.startsWith("utm_")) u.searchParams.delete(key);
    }
    u.pathname = (u.pathname || "/").replace(/\/+$/, "") || "/";
    const qs = u.searchParams.toString();
    return `${u.protocol}//${u.hostname}${u.port ? `:${u.port}` : ""}${u.pathname}${qs ? `?${qs}` : ""}`;
  } catch {
    return raw.toLowerCase();
  }
}

function normalizeDate(value?: string): string {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const t = Date.parse(raw);
  return Number.isNaN(t) ? raw.slice(0, 40) : new Date(t).toISOString();
}

function extractUrls(text: string): string[] {
  return (String(text || "").match(/https?:\/\/[^\s"'<>)\]]+/gi) || []).map((u) => u.replace(/[.,;:!?]+$/, ""));
}

function extractQuotes(text: string): string[] {
  return (String(text || "").match(/["“]([^"”]{12,240})["”]/g) || [])
    .map((q) => q.replace(/["“”]/g, "").trim())
    .filter(Boolean);
}

export function enrichSource(source: SourceInput): EnrichedSource {
  const url = String(source.url || "").trim();
  const dom = rootDomain(source.domain || url);
  const title = String(source.title || "").trim();
  const snippet = String(source.snippet || "");
  const canonical = canonicalUrl(url) || url;
  const cited = new Set<string>();
  for (const u of [...(source.citedUrls || []), ...(source.outboundLinks || [])]) {
    const c = canonicalUrl(u);
    if (c && c !== canonical) cited.add(c);
  }
  for (const u of extractUrls(`${title} ${snippet}`)) {
    const c = canonicalUrl(u);
    if (c && c !== canonical) cited.add(c);
  }
  const quotedStrings = [
    ...new Set([
      ...(source.quotedStrings || []).map((q) => String(q).trim()).filter(Boolean),
      ...extractQuotes(`${title} ${snippet}`),
    ]),
  ];
  return {
    ...source,
    url,
    canonicalUrl: canonical,
    domain: dom || source.domain || "",
    rootDomain: dom,
    title,
    snippet,
    publishedAt: normalizeDate(source.publishedAt),
    citedUrls: [...cited],
    outboundLinks: [...cited],
    quotedStrings,
  };
}

const STOP = new Set(["the", "and", "for", "that", "this", "with", "from", "are", "was", "were", "have", "has", "had", "not", "but", "you", "your", "they", "their", "will", "would", "can", "could", "should", "about", "into", "more", "than", "then", "when", "what", "which", "who", "how", "why", "all", "any", "its", "also", "been", "being", "after", "before", "over", "under", "between", "while", "said", "says", "according", "report", "reports", "reported", "study", "studies", "researchers", "people", "one", "two", "three", "new", "may", "might", "very", "just", "like", "some", "many"]);

const words = (text: string) => String(text || "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length > 1);
const content = (text: string) => new Set(words(text).filter((w) => w.length > 2 && !STOP.has(w)));
const tokens = (text: string) => words(text);

function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

function intersects(a: Set<string>, b: Set<string>): boolean {
  for (const x of a) if (b.has(x)) return true;
  return false;
}

function sharedRun(a: string[], b: string[], n = 6): boolean {
  if (a.length < n || b.length < n) return false;
  const grams = new Set<string>();
  for (let i = 0; i <= a.length - n; i++) grams.add(a.slice(i, i + n).join(" "));
  for (let i = 0; i <= b.length - n; i++) if (grams.has(b.slice(i, i + n).join(" "))) return true;
  return false;
}

const ENTITY_STOP = new Set(["The", "A", "An", "This", "That", "These", "Those", "In", "On", "At", "For", "And", "But", "New", "Study", "Research", "Report", "According", "Source", "It", "They", "We", "You", "How", "Why", "What", "When", "Where", "Who", "Can", "Could", "Should", "Would", "Will", "Is", "Are", "Was", "Were", "One", "Two", "Three", "More", "Most", "Some", "Many", "Also", "After", "Before", "People", "Experts", "Scientists", "Doctors"]);

function entities(text: string): Set<string> {
  const out = new Set<string>();
  const cleaned = String(text || "").replace(/[“”"']/g, " ");
  const matches = cleaned.match(/\b(?:[A-Z][a-zA-Z0-9&.-]+)(?:\s+(?:[A-Z][a-zA-Z0-9&.-]+|of|for|and|the)){0,5}/g) || [];
  for (const raw of matches) {
    const parts = raw.trim().replace(/\s+/g, " ").split(" ");
    while (parts.length && ENTITY_STOP.has(parts[0])) parts.shift();
    if (!parts.length) continue;
    if (parts.length === 1 && (parts[0].length < 4 || /^[A-Z]$/.test(parts[0]))) continue;
    out.add(parts.join(" ").toLowerCase());
  }
  return out;
}

function docKeys(text: string): Set<string> {
  const keys = new Set<string>();
  const patterns = [
    /\b((?:19|20)\d{2}\s+[^.,;\n]{2,45}?\s+(?:report|study|survey|review|white paper|analysis|index))\b/gi,
    /\b([A-Z][\w&.'-]+(?:\s+(?:[A-Z][\w.'-]+|of|for|and|the)){0,5}\s+(?:Report|Study|Survey|Review|White Paper|Press Release|Annual Report|TED Talk))\b/g,
  ];
  for (const re of patterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      const key = m[1].toLowerCase().replace(/\s+/g, " ").trim();
      if (key.length >= 12) keys.add(key);
    }
  }
  for (const q of extractQuotes(text)) {
    if (q.length >= 12 && /\b(report|study|survey|review|talk|paper|release|analysis|index|plan|act|bill)\b/i.test(q)) {
      keys.add(q.toLowerCase());
    }
  }
  return keys;
}

function attribution(text: string): string {
  const m = String(text || "").match(/(?:according to|reported by|cited by|via|source:)\s+([A-Z][\w&.\- ]{2,40})/i);
  return m ? m[1].trim().toLowerCase().replace(/\s+/g, " ") : "";
}

const PEER = ["arxiv.org", "pubmed", "ncbi.nlm.nih.gov", "nature.com", "science.org", "sciencedirect", "springer", "wiley", "cell.com", "plos.org", "biorxiv", "jstor", "doi.org", "thelancet", "bmj.com", "nejm.org", "frontiersin.org", "mdpi.com", "ieee.org", "acm.org"];
const REPORTING = ["reuters.com", "apnews.com", "bbc.", "nytimes.com", "theguardian.com", "washingtonpost.com", "wsj.com", "ft.com", "economist.com", "npr.org", "pbs.org", "cbc.ca", "abc.net.au", "aljazeera.com", "bloomberg.com", "cnn.com", "nbcnews.com", "cbsnews.com", "politico.com", "axios.com", "propublica.org", "snopes.com", "politifact.com", "fullfact.org", "factcheck.org", "afp.com", "usatoday.com", "latimes.com", "thehill.com", "newsweek.com", "time.com", "forbes.com", "dw.com", "france24.com"];

function category(domain: string): "official" | "peer_reviewed" | "independent_reporting" | "other" {
  const d = domain.toLowerCase();
  if (!d) return "other";
  if (d.endsWith(".gov") || d.endsWith(".mil") || d.endsWith(".edu") || d.endsWith(".ac.uk") || d.includes(".gov.") || d.includes(".edu.") || d.endsWith("europa.eu") || d.endsWith("un.org") || d.endsWith("who.int")) return "official";
  if (PEER.some((h) => d.includes(h))) return "peer_reviewed";
  if (REPORTING.some((h) => d.includes(h))) return "independent_reporting";
  return "other";
}

const INDEPENDENT = new Set(["official", "peer_reviewed", "independent_reporting"]);
const RANK = { official: 4, peer_reviewed: 3, independent_reporting: 2, other: 1 } as const;

export type LineageResult = {
  totalSources: number;
  distinctDomains: number;
  independentRootSources: number;
  dependencyRatio: number;
  singleSourceEcho: boolean;
  singleSourceDependency: boolean;
  dependencyWarning: string;
  editorGuidance: string;
  lineageClusters: LineageCluster[];
};

export function analyzeSourceLineage(input: SourceInput[], opts: { llmLinks?: Array<[string, string]> } = {}): LineageResult {
  const sources = input.filter((s) => s && s.url).map(enrichSource);
  const n = sources.length;
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  const meta = sources.map((s) => {
    const text = `${s.title} ${s.snippet}`;
    const dom = rootDomain(s.rootDomain || s.domain || s.url);
    const canon = s.canonicalUrl || canonicalUrl(s.url) || s.url;
    return {
      s,
      dom,
      canon,
      citedCanon: new Set(s.citedUrls.map(canonicalUrl).filter((c) => c && c !== canon)),
      citedRoots: new Set(s.citedUrls.map(rootDomain).filter((r) => r && r !== dom)),
      words: tokens(text),
      content: content(text),
      quotes: new Set(s.quotedStrings.map((q) => q.toLowerCase())),
      ents: entities(text),
      docs: docKeys(text),
      attr: attribution(text),
      date: normalizeDate(s.publishedAt),
      cat: category(dom),
    };
  });

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const a = meta[i];
      const b = meta[j];
      let linked =
        a.canon === b.canon ||
        (!!a.dom && a.dom === b.dom) ||
        a.citedCanon.has(b.canon) ||
        b.citedCanon.has(a.canon) ||
        (!!a.dom && a.citedRoots.has(b.dom)) ||
        (!!b.dom && b.citedRoots.has(a.dom)) ||
        (a.docs.size > 0 && b.docs.size > 0 && intersects(a.docs, b.docs)) ||
        (!!a.attr && a.attr === b.attr);
      if (!linked) {
        const entityOrClaim = intersects(a.ents, b.ents) || [...a.content].filter((x) => b.content.has(x)).length >= 2;
        const textMatch = sharedRun(a.words, b.words, 6) || jaccard(a.content, b.content) > 0.35;
        if (entityOrClaim && textMatch) linked = true;
        if (!linked && intersects(a.quotes, b.quotes)) linked = true;
      }
      if (linked) union(i, j);
    }
  }

  for (const pair of opts.llmLinks || []) {
    const ia = meta.findIndex((m) => m.canon === canonicalUrl(pair[0]) || m.s.url === pair[0]);
    const ib = meta.findIndex((m) => m.canon === canonicalUrl(pair[1]) || m.s.url === pair[1]);
    if (ia >= 0 && ib >= 0 && ia !== ib) union(ia, ib);
  }

  const groups = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    groups.set(r, [...(groups.get(r) || []), i]);
  }

  type Meta = (typeof meta)[number];
  const rank = (a: Meta, b: Meta) =>
    RANK[b.cat] - RANK[a.cat] || String(a.s.url).localeCompare(String(b.s.url));

  const clusters: LineageCluster[] = [...groups.values()]
    .map((idxs) => {
      const members = idxs.map((i) => meta[i]);
      const dated = members.filter((m) => m.date && !Number.isNaN(Date.parse(m.date)));
      let root: Meta;
      let rootBasis: LineageCluster["rootBasis"];
      if (dated.length) {
        const min = Math.min(...dated.map((m) => Date.parse(m.date)));
        root = dated.filter((m) => Date.parse(m.date) === min).sort(rank)[0];
        rootBasis = "earliest_timestamp";
      } else {
        const cited = members.filter((m) =>
          members.some((o) => o !== m && (o.citedCanon.has(m.canon) || (!!m.dom && o.citedRoots.has(m.dom))))
        );
        root = (cited.length ? cited : [...members]).sort(rank)[0];
        rootBasis = cited.length ? "cited_primary_url" : "trust_rank";
      }
      const primary = root.cat === "official" || root.cat === "peer_reviewed";
      const dates = members.map((m) => m.date).filter((d) => d && !Number.isNaN(Date.parse(d))).map((d) => new Date(d).toISOString()).sort();
      return {
        rootClaimOrSource: String(root.s.title || root.s.url).slice(0, 200),
        rootUrl: root.s.url,
        rootDomain: root.dom,
        rootTitle: String(root.s.title || root.s.url).slice(0, 200),
        rootPublishedAt: root.date,
        rootOrigin: true,
        rootRole: "root",
        rootBasis,
        rootHasPrimaryEvidence: primary,
        hasPrimaryEvidence: primary,
        earliestPublishedAt: dates[0] || "",
        latestPublishedAt: dates[dates.length - 1] || "",
        clusterSize: members.length,
        independent: INDEPENDENT.has(root.cat),
        sources: members
          .filter((m) => m !== root)
          .sort(rank)
          .map((m) => ({
            title: String(m.s.title || m.s.url).slice(0, 200),
            url: m.s.url,
            domain: m.dom,
            rootDomain: m.dom,
            canonicalUrl: m.canon,
            publishedAt: m.date,
            role: "derivative" as const,
            rootOrigin: false as const,
          })),
      };
    })
    .sort((a, b) => b.clusterSize - a.clusterSize || a.rootUrl.localeCompare(b.rootUrl));

  const totalSources = n;
  const distinctDomains = new Set(meta.map((m) => m.dom).filter(Boolean)).size;
  const independentRootSources = clusters.filter((c) => c.independent).length;
  const dependencyRatio = totalSources > 0 ? Math.max(0, Math.min(1, 1 - independentRootSources / Math.max(1, totalSources))) : 0;
  const singleSourceEcho = totalSources > 0 && independentRootSources <= 1;
  const main = clusters[0];
  const rootLabel = main ? `${main.rootTitle} - ${main.rootDomain || "unknown"}` : "unknown";
  const dependencyWarning = singleSourceEcho
    ? `Single-Source Echo: ${totalSources} sources across ${distinctDomains} domains trace to 1 origin (root: ${rootLabel})`
    : "";
  const editorGuidance = singleSourceEcho
    ? main?.rootHasPrimaryEvidence
      ? `HOLD — Seek an independent second source before publishing. Verdict is capped at PARTIAL.`
      : `HOLD — Root has no primary evidence. Seek a primary document or independent second source. Verdict is capped at UNVERIFIED.`
    : "";

  return {
    totalSources,
    distinctDomains,
    independentRootSources,
    dependencyRatio,
    singleSourceEcho,
    singleSourceDependency: singleSourceEcho,
    dependencyWarning,
    editorGuidance,
    lineageClusters: clusters,
  };
}

export function capVerdictForLineage(verdict: Verdict, lineage: Pick<LineageResult, "singleSourceEcho" | "independentRootSources">): Verdict {
  if (!lineage.singleSourceEcho) return verdict;
  if (lineage.independentRootSources <= 0) return "UNVERIFIED";
  return verdict === "VERIFIED" ? "PARTIAL" : verdict;
}
