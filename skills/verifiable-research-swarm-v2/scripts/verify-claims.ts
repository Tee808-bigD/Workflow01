export type DowngradeReason =
  | "EMPTY_QUOTE"
  | "QUOTE_TOO_SHORT"
  | "QUOTE_NOT_FOUND_IN_PASSAGE"
  | "PASSAGE_ID_MISSING"
  | "SINGLE_SOURCE_CLUSTER"
  | "INSUFFICIENT_PREMISES_FOR_INFERENCE"
  | "MISSING_INFERENCE_BRIDGE"
  | "BRIDGE_HIDDEN_PREMISE"
  | "BRIDGE_NON_SEQUITUR"
  | "BRIDGE_ASSUMPTION_UNGROUNDED"
  | "UNGROUNDED_CAUSAL_LEAP"
  | "SCOPE_OR_MODALITY_UPGRADE"
  | "QUANTIFIER_UPGRADE"
  | "LOW_SOURCE_DIVERSITY"
  | "UNVERIFIED_ROOT_SOURCE";

export interface Passage {
  passageId: string;
  sourceId: string;
  url: string;
  domain: string;
  text: string;
  clusterId?: string;
  isRoot?: boolean;
}

export interface RawClaim {
  claimId: string;
  claimText: string;
  supportType: "DIRECT" | "INFERENCE" | "UNSUPPORTED";
  passages: { passageId: string; exactQuote: string }[];
  inferenceBridge?: {
    premiseIds?: string[];
    bridgeAssumption?: string;
    assumptionGrounded?: boolean;
    conclusion?: string;
  };
  provenanceClusters?: string[];
  independentRootSources?: number;
}

const normalize = (s: string) =>
  s
    .toLowerCase()
    .replace(/[\u2018\u2019\u201c\u201d]/g, "'")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

function nGramSimilarity(a: string, b: string, n = 5): number {
  const wa = normalize(a).split(" ").filter(Boolean);
  const wb = normalize(b).split(" ").filter(Boolean);
  if (wa.length < n || wb.length < n) return 0;
  const gramsA = new Set<string>();
  for (let i = 0; i <= wa.length - n; i++) gramsA.add(wa.slice(i, i + n).join(" "));
  let hits = 0;
  for (let i = 0; i <= wb.length - n; i++) {
    if (gramsA.has(wb.slice(i, i + n).join(" "))) hits++;
  }
  return hits / Math.max(1, wb.length - n + 1);
}

export function matchQuoteInPassage(exactQuote: string, passageText: string) {
  const q = normalize(exactQuote);
  const p = normalize(passageText);
  if (!q) return { matched: false, matchScore: 0, reason: "EMPTY_QUOTE" as DowngradeReason };
  if (q.split(" ").length < 4 && q.length < 20) {
    return { matched: false, matchScore: 0, reason: "QUOTE_TOO_SHORT" as DowngradeReason };
  }
  const idx = p.indexOf(q);
  if (idx !== -1) {
    return {
      matched: true,
      matchScore: 1,
      matchedSpan: { start: idx, end: idx + q.length },
    };
  }
  const sim = nGramSimilarity(q, p, 5);
  if (sim >= 0.9) {
    return { matched: true, matchScore: Number(sim.toFixed(3)) };
  }
  return {
    matched: false,
    matchScore: Number(sim.toFixed(3)),
    reason: "QUOTE_NOT_FOUND_IN_PASSAGE" as DowngradeReason,
  };
}

const CAUSAL_WORDS = /\b(causes?|caused|leads? to|results? in|produces?)\b/i;
const CORRELATION_WORDS = /\b(associated|correlated|linked|relates? to)\b/i;
const UPGRADE_PAIRS: [RegExp, RegExp, DowngradeReason][] = [
  [/\b(some|several|many)\b/i, /\b(all|every|always)\b/i, "QUANTIFIER_UPGRADE"],
  [/\b(may|could|might|suggests?)\b/i, /\b(will|does|proves?|permanently)\b/i, "SCOPE_OR_MODALITY_UPGRADE"],
  [CORRELATION_WORDS, CAUSAL_WORDS, "UNGROUNDED_CAUSAL_LEAP"],
];

export function verifyClaim(raw: RawClaim, passageStore: Map<string, Passage>) {
  const reasons = new Set<DowngradeReason>();
  const verifiedPassages: any[] = [];

  if (!raw.passages?.length) {
    reasons.add("EMPTY_QUOTE");
  }

  for (const p of raw.passages || []) {
    const stored = passageStore.get(p.passageId);
    if (!stored) {
      reasons.add("PASSAGE_ID_MISSING");
      verifiedPassages.push({ ...p, matched: false, matchScore: 0 });
      continue;
    }
    const res = matchQuoteInPassage(p.exactQuote, stored.text);
    if (!res.matched && res.reason) reasons.add(res.reason);
    verifiedPassages.push({
      ...p,
      url: stored.url,
      matched: res.matched,
      matchScore: res.matchScore,
      matchedSpan: res.matchedSpan,
    });
  }

  const matchedCount = verifiedPassages.filter((p) => p.matched).length;
  let supportType = raw.supportType;
  let verification: "VERIFIED" | "PARTIAL" | "UNVERIFIED" = "VERIFIED";

  if (supportType === "DIRECT") {
    if (matchedCount === 0) {
      verification = "UNVERIFIED";
    } else if (matchedCount < raw.passages.length) {
      verification = "PARTIAL";
    }
  } else if (supportType === "INFERENCE") {
    verification = "PARTIAL"; // INFERENCE is never VERIFIED
    if (matchedCount < 2) {
      reasons.add("INSUFFICIENT_PREMISES_FOR_INFERENCE");
      verification = "UNVERIFIED";
    }
    if (!raw.inferenceBridge?.bridgeAssumption || !raw.inferenceBridge?.conclusion) {
      reasons.add("MISSING_INFERENCE_BRIDGE");
      verification = "UNVERIFIED";
    } else {
      if (raw.inferenceBridge.assumptionGrounded === false) {
        reasons.add("BRIDGE_HIDDEN_PREMISE");
        reasons.add("BRIDGE_ASSUMPTION_UNGROUNDED");
      }
      const passageText = verifiedPassages
        .map((p) => passageStore.get(p.passageId)?.text || "")
        .join(" ");
      for (const [fromRe, toRe, code] of UPGRADE_PAIRS) {
        if (fromRe.test(passageText) && toRe.test(raw.claimText)) {
          reasons.add(code);
        }
      }
    }
  } else {
    verification = "UNVERIFIED";
  }

  if (
    raw.independentRootSources !== undefined &&
    raw.independentRootSources <= 1 &&
    matchedCount > 0
  ) {
    reasons.add("SINGLE_SOURCE_CLUSTER");
    if (verification === "VERIFIED") verification = "PARTIAL";
  }

  if (reasons.size > 0 && verification === "VERIFIED") {
    verification = "PARTIAL";
  }

  return {
    ...raw,
    supportType,
    verification,
    passages: verifiedPassages,
    downgradeReasons: Array.from(reasons),
  };
}
