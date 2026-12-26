// Deterministic claim-to-passage grounding.
// Shared by the backend synthesizer pass, the UI and the exporters.

export const MIN_QUOTE_WORDS = 5;
export const MIN_QUOTE_CHARS = 25;
export const NGRAM_SIMILARITY_THRESHOLD = 0.9;

export const SUPPORT_BADGES = {
  DIRECT: "DIRECT PASSAGE",
  INFERENCE: "INFERENCE (2 premises)",
  UNSUPPORTED: "NO PASSAGE (FLAGGED)",
};

export const DOWNGRADE_CODES = {
  EMPTY_QUOTE: "EMPTY_QUOTE",
  QUOTE_TOO_SHORT: "QUOTE_TOO_SHORT",
  QUOTE_NOT_FOUND_IN_PASSAGE: "QUOTE_NOT_FOUND_IN_PASSAGE",
  PASSAGE_ID_MISSING: "PASSAGE_ID_MISSING",
  SINGLE_SOURCE_CLUSTER: "SINGLE_SOURCE_CLUSTER",
  INSUFFICIENT_PREMISES_FOR_INFERENCE: "INSUFFICIENT_PREMISES_FOR_INFERENCE",
  MISSING_INFERENCE_BRIDGE: "MISSING_INFERENCE_BRIDGE",
  LOW_SOURCE_DIVERSITY: "LOW_SOURCE_DIVERSITY",
  UNVERIFIED_ROOT_SOURCE: "UNVERIFIED_ROOT_SOURCE",
  BRIDGE_HIDDEN_PREMISE: "BRIDGE_HIDDEN_PREMISE",
  BRIDGE_NON_SEQUITUR: "BRIDGE_NON_SEQUITUR",
  BRIDGE_ASSUMPTION_UNGROUNDED: "BRIDGE_ASSUMPTION_UNGROUNDED",
  UNGROUNDED_CAUSAL_LEAP: "UNGROUNDED_CAUSAL_LEAP",
  SCOPE_OR_MODALITY_UPGRADE: "SCOPE_OR_MODALITY_UPGRADE",
  QUANTIFIER_UPGRADE: "QUANTIFIER_UPGRADE",
  COUNTEREXAMPLE_FOUND: "COUNTEREXAMPLE_FOUND",
  PROBE_DISAGREEMENT: "PROBE_DISAGREEMENT",
  SAMPLE_REPRESENTATIVENESS_LEAP: "SAMPLE_REPRESENTATIVENESS_LEAP",
  SELECTION_BIAS_UNACKNOWLEDGED: "SELECTION_BIAS_UNACKNOWLEDGED",
  EXTERNAL_VALIDITY_UPGRADE: "EXTERNAL_VALIDITY_UPGRADE",
};

export const DOWNGRADE_REASON_LABELS = {
  EMPTY_QUOTE: "Empty quote",
  QUOTE_TOO_SHORT: "Quote too short",
  QUOTE_NOT_FOUND_IN_PASSAGE: "Quote not found in passage",
  PASSAGE_ID_MISSING: "Passage ID missing",
  SINGLE_SOURCE_CLUSTER: "Single source cluster",
  INSUFFICIENT_PREMISES_FOR_INFERENCE: "Needs 2 premise passages",
  MISSING_INFERENCE_BRIDGE: "Missing inference bridge",
  LOW_SOURCE_DIVERSITY: "Low source diversity",
  UNVERIFIED_ROOT_SOURCE: "Unverified root source",
  BRIDGE_HIDDEN_PREMISE: "Bridge hides an empirical premise",
  BRIDGE_NON_SEQUITUR: "Bridge does not follow (non-sequitur)",
  BRIDGE_ASSUMPTION_UNGROUNDED: "Bridge assumption is ungrounded",
  UNGROUNDED_CAUSAL_LEAP: "Causal leap not grounded in passages",
  SCOPE_OR_MODALITY_UPGRADE: "Scope or modality upgraded",
  QUANTIFIER_UPGRADE: "Quantifier upgraded",
  COUNTEREXAMPLE_FOUND: "Counterexample found",
  PROBE_DISAGREEMENT: "Counterexample probe runs disagreed — human review recommended",
  SAMPLE_REPRESENTATIVENESS_LEAP: "Sample treated as representative of a wider population",
  SELECTION_BIAS_UNACKNOWLEDGED: "Selection or self-selection bias not acknowledged",
  EXTERNAL_VALIDITY_UPGRADE: "Sample findings upgraded to a broader population",
};

// Codes that cap the verdict but do not mean the quote is ungrounded.
export const CAP_REASONS = new Set([
  "SINGLE_SOURCE_CLUSTER",
  "LOW_SOURCE_DIVERSITY",
  "UNVERIFIED_ROOT_SOURCE",
  "PROBE_DISAGREEMENT",
]);

const SECOND_LEVEL = new Set(["co.uk", "org.uk", "ac.uk", "gov.uk", "com.au", "co.nz", "co.jp", "com.br", "co.in", "co.za"]);

function simpleRootDomain(input) {
  let host = String(input || "").trim().toLowerCase();
  if (!host) return "";
  if (host.includes("://")) {
    try { host = new URL(host).hostname; } catch {}
  } else if (host.includes("/")) {
    host = host.split("/")[0];
  }
  host = host.replace(/^www\./, "").replace(/:\d+$/, "").replace(/\.$/, "");
  const parts = host.split(".");
  if (parts.length <= 2) return host;
  const lastTwo = parts.slice(-2).join(".");
  if (SECOND_LEVEL.has(lastTwo) && parts.length >= 3) return parts.slice(-3).join(".");
  return lastTwo;
}

function canonicalUrl(input) {
  const raw = String(input || "").trim();
  if (!raw) return "";
  try {
    const u = new URL(raw);
    u.hash = "";
    u.hostname = u.hostname.toLowerCase().replace(/^www\./, "");
    u.pathname = (u.pathname || "/").replace(/\/+$/, "") || "/";
    return `${u.protocol}//${u.hostname}${u.port ? `:${u.port}` : ""}${u.pathname}${u.search || ""}`;
  } catch {
    return raw.toLowerCase();
  }
}

// Lowercase, normalize quotes/punctuation, collapse whitespace.
export function normalizeForMatch(text) {
  return String(text ?? "")
    .replace(/[\u2018\u2019\u201A\u201B\u2032\u2035`\u00B4]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F\u2033\u2036]/g, '"')
    .replace(/[\u2013\u2014\u2212]/g, "-")
    .replace(/\u00A0/g, " ")
    .toLowerCase()
    .replace(/['"\-]/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenize(normalized) {
  return normalized ? normalized.split(" ").filter(Boolean) : [];
}

function ngrams(tokens, n) {
  const set = new Set();
  if (tokens.length < n) {
    if (tokens.length) set.add(tokens.join(" "));
    return set;
  }
  for (let i = 0; i <= tokens.length - n; i++) set.add(tokens.slice(i, i + n).join(" "));
  return set;
}

/** Fraction of quote n-grams that appear anywhere in the passage (0..1). */
export function ngramSimilarity(quote, passageText) {
  const qTokens = tokenize(normalizeForMatch(quote));
  const pTokens = tokenize(normalizeForMatch(passageText));
  if (!qTokens.length || !pTokens.length) return 0;
  if (qTokens.length === 1) return pTokens.includes(qTokens[0]) ? 1 : 0;
  const n = Math.min(3, qTokens.length);
  const qGrams = ngrams(qTokens, n);
  const pGrams = ngrams(pTokens, n);
  let hits = 0;
  for (const g of qGrams) if (pGrams.has(g)) hits++;
  return qGrams.size ? hits / qGrams.size : 0;
}

/** Locate a quote inside the original passage text (tolerates punctuation/whitespace). Returns char range or null. */
export function locateQuoteInText(text, quote) {
  const raw = String(text ?? "");
  const tokens = tokenize(normalizeForMatch(quote));
  if (!raw || !tokens.length) return null;
  const escaped = tokens.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const pattern = new RegExp(escaped.join("[^A-Za-z0-9]+"), "i");
  const m = pattern.exec(raw);
  if (!m) return null;
  return { start: m.index, end: m.index + m[0].length };
}

/** Verify one quote against one passage. Returns { valid, reason, ... }. */
export function verifyPassageMatch(quote, passage) {
  const rawQuote = String(quote ?? "").trim();
  const quoteNorm = normalizeForMatch(rawQuote);
  const qWords = tokenize(quoteNorm);
  const quoteLengthOk = qWords.length >= MIN_QUOTE_WORDS && quoteNorm.length >= MIN_QUOTE_CHARS;
  const base = {
    valid: false,
    quoteLengthOk,
    reason: null,
    matchType: "none",
    similarity: 0,
    charStart: 0,
    charEnd: 0,
  };
  if (!rawQuote || !quoteNorm) return { ...base, reason: DOWNGRADE_CODES.EMPTY_QUOTE };
  if (!quoteLengthOk) return { ...base, reason: DOWNGRADE_CODES.QUOTE_TOO_SHORT };
  if (!passage) return { ...base, reason: DOWNGRADE_CODES.PASSAGE_ID_MISSING };
  const passageText = String(passage.text || "");
  const passageNorm = normalizeForMatch(passageText);
  if (!passageNorm) return { ...base, reason: DOWNGRADE_CODES.QUOTE_NOT_FOUND_IN_PASSAGE };
  const exact = passageNorm.includes(quoteNorm);
  const similarity = exact ? 1 : ngramSimilarity(rawQuote, passageText);
  const matched = exact || similarity >= NGRAM_SIMILARITY_THRESHOLD;
  const rounded = Math.round(similarity * 1000) / 1000;
  if (!matched) return { ...base, similarity: rounded, reason: DOWNGRADE_CODES.QUOTE_NOT_FOUND_IN_PASSAGE };
  const loc = locateQuoteInText(passageText, rawQuote);
  const charStart = loc ? loc.start : 0;
  const charEnd = loc ? loc.end : passageText.length;
  return {
    valid: true,
    quoteLengthOk: true,
    reason: null,
    matchType: exact ? "exact" : "ngram",
    similarity: rounded,
    charStart,
    charEnd,
  };
}

/**
 * Persist every fetched snippet/chunk as a Passage with deterministic IDs.
 * Returns [{ passageId, sourceId, url, domain, text, charStart, charEnd }].
 */
export function buildPassageStore(sources) {
  const passages = [];
  const seen = new Set();
  (sources || []).forEach((s, i) => {
    if (!s || !s.url) return;
    const text = String(s.snippet || s.text || "").trim();
    if (!text) return;
    const key = `${s.url}::${text}`;
    if (seen.has(key)) return;
    seen.add(key);
    const url = String(s.url);
    passages.push({
      passageId: `P${passages.length + 1}`,
      sourceId: String(s.sourceId || `S${i + 1}`),
      url,
      domain: String(s.domain || simpleRootDomain(url)),
      text,
      charStart: 0,
      charEnd: text.length,
    });
  });
  return passages;
}

function buildClusterIndex(lineage) {
  const map = new Map();
  const clusters = lineage?.lineageClusters || lineage?.clusters || [];
  clusters.forEach((c, i) => {
    const info = { key: `cluster_${i}`, index: i, cluster: c };
    if (c?.rootUrl) map.set(canonicalUrl(c.rootUrl), info);
    (c?.sources || []).forEach((s) => {
      if (s?.url) map.set(canonicalUrl(s.url), info);
    });
  });
  return map;
}

function publicCluster(c, index) {
  return {
    clusterId: `cluster_${index}`,
    clusterIndex: index,
    rootUrl: c?.rootUrl || "",
    rootTitle: c?.rootTitle || c?.rootClaimOrSource || c?.rootUrl || "",
    rootDomain: c?.rootDomain || "",
    rootOrigin: true,
    rootRole: "root",
    rootHasPrimaryEvidence: Boolean(c?.rootHasPrimaryEvidence),
    independent: Boolean(c?.independent),
    sources: (c?.sources || []).map((s) => ({
      title: s?.title || s?.url || "",
      url: s?.url || "",
      domain: s?.domain || s?.rootDomain || "",
      role: "derivative",
      rootOrigin: false,
    })),
  };
}

function pct(n) {
  return `${Math.round((Number(n) || 0) * 100)}%`;
}

function pushUnique(list, code) {
  if (code && !list.includes(code)) list.push(code);
}

// ─── Bridge / scope / modality heuristics ────────────────────
const TERM = {
  permanence: /\b(permanent(?:ly)?|indefinite(?:ly)?|forever|always|never|long[- ]term|inevitably|persist(?:s|ed)? indefinitely)\b/i,
  certainty: /\b(will|does|prove[sd]?|definitely|certainly|conclusively|clearly shows?)\b/i,
  causal: /\b(cause[sd]?|causing|leads? to|led to|results? in|drives?|driven by|dictates?|produces?|reduces?|creates?|cures?|cured|eliminates?|eliminated|treats?)\b/i,
  animal: /\b(mice|mouse|rats?|animals?|in vitro|cells?|zebrafish)\b/i,
  hedge: /\b(may|might|could|can|suggest(?:s|ed)?|associated|correlated|linked|related|some|many|several|surveyed|sample|small|early|preliminary|potential(?:ly)?|possible|likely|appears?|seems?|among|common|remained|observed)\b/i,
  quantifierWeak: /\b(some|several|many|most|minority|subset|proportion|common|(?:one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+(?:of|out of)\s+(?:one|two|three|four|five|six|seven|eight|nine|ten|\d+)|\d+%|percent)\b/i,
  quantifierStrong: /\b(all|every|everyone|always|never|prove[sd]?|proof|conclusively|definitely|certainly)\b/i,
  strongRule: /\b(permanent(?:ly)?|indefinite(?:ly)?|forever|always|never|dictate[sd]?|prove[sd]?|therefore|must|will persist|inevitably)\b/i,
};

export function normalizeInferenceBridge(rawBridge) {
  if (rawBridge && typeof rawBridge === "object") {
    const premiseIds = Array.isArray(rawBridge.premiseIds) ? rawBridge.premiseIds.map(String) : [];
    const premisePassageIds = Array.isArray(rawBridge.premisePassageIds)
      ? rawBridge.premisePassageIds.map(String)
      : [];
    const bridgeAssumption = String(rawBridge.bridgeAssumption || rawBridge.assumption || "").trim();
    const conclusion = String(rawBridge.conclusion || "").trim();
    const assumptionGrounded = rawBridge.assumptionGrounded === true;
    return {
      isObject: true,
      premiseIds,
      premisePassageIds,
      bridgeAssumption,
      assumptionGrounded,
      conclusion,
      text: [bridgeAssumption, conclusion].filter(Boolean).join(" ").trim(),
    };
  }
  const text = String(rawBridge || "").trim();
  return {
    isObject: false,
    premiseIds: [],
    premisePassageIds: [],
    bridgeAssumption: text,
    assumptionGrounded: null,
    conclusion: "",
    text,
  };
}

export function formatInferenceBridge(bridge) {
  if (!bridge) return "";
  if (typeof bridge === "string") return bridge;
  const parts = [];
  if (bridge.bridgeAssumption) parts.push(`Assumption: ${bridge.bridgeAssumption}`);
  if (bridge.conclusion) parts.push(`Conclusion: ${bridge.conclusion}`);
  if (Array.isArray(bridge.premiseIds) && bridge.premiseIds.length) {
    parts.push(`Premises: ${bridge.premiseIds.join(", ")}`);
  }
  return parts.join(" | ");
}

// ─── Sample representativeness / selection bias heuristics ───
const SAMPLE_CUES = /\b(sample|survey|cohort|participants|respondents|volunteers|recruited|opt-in|self-selected|convenience sample|subset|single (clinic|city|site|hospital|region)|one (city|region|clinic|hospital|metropolitan area)|among surveyed|panel)\b/i;
const SELECTION_CUES = /\b(self-selected|self-selection|opt-in|volunteers|convenience sample|non-response|recruited through|panel)\b/i;
const POPULATION_CLAIM_CUES = /\b(all|every|nationwide|countrywide|globally|universally|the public|the population|permanently|always)\b/i;

function detectSampleBiasIssues(claimText, passagesText) {
  const reasons = [];
  const passageText = passagesText.join(" ");
  const claim = String(claimText || "");
  if (SAMPLE_CUES.test(passageText) && POPULATION_CLAIM_CUES.test(claim)) {
    pushUnique(reasons, DOWNGRADE_CODES.SAMPLE_REPRESENTATIVENESS_LEAP);
    pushUnique(reasons, DOWNGRADE_CODES.EXTERNAL_VALIDITY_UPGRADE);
  }
  if (SELECTION_CUES.test(passageText) && POPULATION_CLAIM_CUES.test(claim)) {
    pushUnique(reasons, DOWNGRADE_CODES.SELECTION_BIAS_UNACKNOWLEDGED);
  }
  return reasons;
}

function detectScopeUpgrades(claimText, bridgeText, passagesText) {
  const reasons = [];
  const claimNorm = normalizeForMatch(`${claimText} ${bridgeText}`);
  const passageNorm = normalizeForMatch(passagesText.join(" "));
  const passageHedge = TERM.hedge.test(passageNorm);
  if (
    (TERM.permanence.test(claimNorm) && !TERM.permanence.test(passageNorm) && passageHedge) ||
    (TERM.certainty.test(claimNorm) && !TERM.certainty.test(passageNorm) && passageHedge)
  ) {
    pushUnique(reasons, DOWNGRADE_CODES.SCOPE_OR_MODALITY_UPGRADE);
  }
  const passagesCausal = TERM.causal.test(passageNorm);
  const claimCausal = TERM.causal.test(claimNorm);
  if (claimCausal && !passagesCausal) {
    pushUnique(reasons, DOWNGRADE_CODES.UNGROUNDED_CAUSAL_LEAP);
  }
  if (
    TERM.animal.test(passageNorm) &&
    !TERM.animal.test(claimNorm) &&
    /\b(humans?|people|patients|general population|adults?|everyone)\b/i.test(claimNorm)
  ) {
    pushUnique(reasons, DOWNGRADE_CODES.SCOPE_OR_MODALITY_UPGRADE);
  }
  if (
    TERM.quantifierWeak.test(passageNorm) &&
    TERM.quantifierStrong.test(claimNorm) &&
    !TERM.quantifierStrong.test(passageNorm)
  ) {
    pushUnique(reasons, DOWNGRADE_CODES.QUANTIFIER_UPGRADE);
  }
  return reasons;
}

function detectBridgeIssues(bridge, claimText, validEntries, distinctValid) {
  const reasons = [];
  const passagesText = validEntries.map((p) => p.passageText || "");
  const passageNorm = normalizeForMatch(passagesText.join(" "));
  const bridgeNorm = normalizeForMatch(bridge.text);
  const strongRule = TERM.strongRule.test(bridgeNorm);
  const passageHasStrongRule = TERM.strongRule.test(passageNorm);
  let hidden = false;

  if (bridge.isObject) {
    if (bridge.assumptionGrounded === false) hidden = true;
    const badPremiseIds = bridge.premiseIds.filter((id) => !distinctValid.has(id));
    if (badPremiseIds.length) hidden = true;
  }
  if (strongRule && !passageHasStrongRule) hidden = true;
  if (hidden) {
    pushUnique(reasons, DOWNGRADE_CODES.BRIDGE_HIDDEN_PREMISE);
    pushUnique(reasons, DOWNGRADE_CODES.BRIDGE_ASSUMPTION_UNGROUNDED);
  }

  const claimNorm = normalizeForMatch(claimText);
  const causalBridge = TERM.causal.test(bridgeNorm);
  const causalClaim = TERM.causal.test(claimNorm);
  const passagesCausal = TERM.causal.test(passageNorm);
  // Non-sequitur: a "therefore" + causal/strong rule bridge with no causal evidence.
  if (bridgeNorm && (/\btherefore\b/i.test(bridgeNorm) || causalBridge) && (causalBridge || causalClaim || strongRule) && !passagesCausal) {
    pushUnique(reasons, DOWNGRADE_CODES.BRIDGE_NON_SEQUITUR);
  }
  return { reasons, hidden, assumptionGrounded: !hidden && bridge.assumptionGrounded !== false };
}

export function isNonTrivialProbeText(value) {
  const text = String(value ?? "").trim();
  if (!text) return false;
  if (/^(none|n\/a|na|nil|null|true|false|unknown|not applicable|no counterexample)\.?$/i.test(text)) return false;
  const normalized = normalizeForMatch(text);
  return tokenize(normalized).length >= 6 && normalized.length >= 25;
}

export function normalizeCounterexampleProbe(rawProbe) {
  if (!rawProbe || typeof rawProbe !== "object") return null;
  const found = rawProbe.found === true || rawProbe.counterexampleFound === true;
  return {
    found,
    counterexampleWorld: String(rawProbe.counterexampleWorld ?? rawProbe.description ?? rawProbe.explanation ?? "").trim(),
    whyPremisesHold: String(rawProbe.whyPremisesHold ?? "").trim(),
    whyConclusionFails: String(rawProbe.whyConclusionFails ?? "").trim(),
  };
}

// Evaluate a counterexample probe result. A probe that cannot give a non-trivial
// whyConclusionFails explanation must not clear an unstated bridge premise.
export function evaluateCounterexampleProbe(rawProbe, existingReasons = [], bridge = null) {
  const probe = normalizeCounterexampleProbe(rawProbe);
  if (!probe) return null;
  const reasonsToAdd = [];
  const bridgeStillHidden =
    existingReasons.includes(DOWNGRADE_CODES.BRIDGE_HIDDEN_PREMISE) ||
    existingReasons.includes(DOWNGRADE_CODES.BRIDGE_ASSUMPTION_UNGROUNDED) ||
    bridge?.assumptionGrounded === false;
  let rationale = "";
  let insufficient = false;
  if (probe.found) {
    pushUnique(reasonsToAdd, DOWNGRADE_CODES.COUNTEREXAMPLE_FOUND);
    pushUnique(reasonsToAdd, DOWNGRADE_CODES.BRIDGE_NON_SEQUITUR);
    rationale =
      probe.counterexampleWorld ||
      probe.whyConclusionFails ||
      "Counterexample check found a plausible world where the premises hold but the claim is false.";
  } else {
    insufficient = !isNonTrivialProbeText(probe.whyConclusionFails);
    if (insufficient || bridgeStillHidden) {
      pushUnique(reasonsToAdd, DOWNGRADE_CODES.BRIDGE_HIDDEN_PREMISE);
      rationale = insufficient
        ? "Counterexample probe returned found=false but gave no non-trivial whyConclusionFails explanation; hidden premise flag remains."
        : "Counterexample probe returned found=false, but the bridge still hides an unstated rule; hidden premise flag remains.";
    }
  }
  return { probe, reasonsToAdd, rationale, insufficient, bridgeStillHidden };
}

const PROBE_CATEGORIES = new Set([
  "sampling",
  "confounding",
  "measurement",
  "temporal",
  "scope",
  "definitional",
  "none",
]);

/** Normalize one isolated probe run into the public audit shape. */
export function normalizeProbeRun(rawRun) {
  if (!rawRun || typeof rawRun !== "object") return null;
  const found =
    rawRun.foundCounterexample === true || rawRun.found === true || rawRun.counterexampleFound === true;
  const rawCategory = String(rawRun.counterexampleCategory || "").trim().toLowerCase();
  const category = PROBE_CATEGORIES.has(rawCategory) ? rawCategory : !found ? "none" : "";
  return {
    model: String(rawRun.model || "").trim(),
    foundCounterexample: found,
    counterexampleCategory: category,
    counterexampleWorld: String(
      rawRun.counterexampleWorld ?? rawRun.description ?? rawRun.explanation ?? ""
    ).trim(),
    whyConclusionFails: String(rawRun.whyConclusionFails ?? "").trim(),
  };
}

/** Build the two-run probe audit. Agreement is recomputed deterministically. */
export function buildProbeAudit(runs = [], opts = {}) {
  const normalized = (Array.isArray(runs) ? runs : []).map(normalizeProbeRun).filter(Boolean);
  const agreed =
    normalized.length >= 2 &&
    normalized.every((r) => r.foundCounterexample === normalized[0].foundCounterexample);
  const distinctModels = new Set(normalized.map((r) => r.model).filter(Boolean));
  const agreementScope =
    opts.agreementScope === "cross-model" || opts.agreementScope === "same-model"
      ? opts.agreementScope
      : distinctModels.size > 1
        ? "cross-model"
        : "same-model";
  return { runs: normalized, agreed, agreementScope };
}

/** Evaluate a two-run counterexample probe audit. Disagreement is a first-class audit state. */
export function evaluateCounterexampleAudit(rawAudit, existingReasons = [], bridge = null) {
  const audit =
    rawAudit && Array.isArray(rawAudit.runs)
      ? buildProbeAudit(rawAudit.runs, { agreementScope: rawAudit.agreementScope })
      : buildProbeAudit(Array.isArray(rawAudit) ? rawAudit : []);
  const reasonsToAdd = [];
  let rationale = "";
  audit.runs.forEach((run) => {
    const ev = evaluateCounterexampleProbe(
      {
        found: run.foundCounterexample,
        counterexampleWorld: run.counterexampleWorld,
        whyConclusionFails: run.whyConclusionFails,
        whyPremisesHold: "",
      },
      existingReasons,
      bridge
    );
    if (!ev) return;
    ev.reasonsToAdd.forEach((code) => pushUnique(reasonsToAdd, code));
    if (!rationale && ev.rationale) rationale = ev.rationale;
  });
  const anyFound = audit.runs.some((run) => run.foundCounterexample);
  if (anyFound) {
    pushUnique(reasonsToAdd, DOWNGRADE_CODES.COUNTEREXAMPLE_FOUND);
    pushUnique(reasonsToAdd, DOWNGRADE_CODES.BRIDGE_NON_SEQUITUR);
  }
  const needsHumanReview = audit.agreed === false;
  if (needsHumanReview) {
    pushUnique(reasonsToAdd, DOWNGRADE_CODES.PROBE_DISAGREEMENT);
    const disagreeNote = "Counterexample probe runs disagreed; flagged for human review.";
    rationale = rationale ? `${disagreeNote} ${rationale}` : disagreeNote;
  }
  const firstRun = audit.runs[0];
  const counterexampleProbe = firstRun
    ? {
        found: firstRun.foundCounterexample,
        counterexampleWorld: firstRun.counterexampleWorld,
        whyPremisesHold: "",
        whyConclusionFails: firstRun.whyConclusionFails,
      }
    : null;
  return {
    reasonsToAdd,
    probeAudit: audit,
    counterexampleProbe,
    needsHumanReview,
    reviewReason: needsHumanReview ? DOWNGRADE_CODES.PROBE_DISAGREEMENT : "",
    rationale,
    capPartial: anyFound || needsHumanReview,
  };
}

/** Apply a counterexample probe result (single probe or two-run audit) to a grounded claim. */
export function applyCounterexampleProbe(target, rawProbe) {
  if (!target || !rawProbe) return target;
  const reasons = Array.isArray(target.downgradeReasons) ? target.downgradeReasons : [];
  const isAudit = Array.isArray(rawProbe) || (rawProbe && Array.isArray(rawProbe.runs));
  if (isAudit) {
    const auditResult = evaluateCounterexampleAudit(rawProbe, reasons, target.inferenceBridge || null);
    auditResult.reasonsToAdd.forEach((code) => pushUnique(reasons, code));
    target.downgradeReasons = reasons;
    target.probeAudit = auditResult.probeAudit;
    target.counterexampleProbe = auditResult.counterexampleProbe;
    target.needsHumanReview = auditResult.needsHumanReview;
    target.reviewReason = auditResult.reviewReason;
    if (auditResult.capPartial && target.verification !== "UNVERIFIED") {
      target.verification = "PARTIAL";
      target.verificationStatus = target.verification;
      target.provenanceCapped = true;
    }
    if (auditResult.rationale) {
      const note = auditResult.rationale.slice(0, 300);
      target.auditNote = `${target.auditNote ? `${target.auditNote} ` : ""}${note}`;
    }
    return target;
  }
  const evalResult = evaluateCounterexampleProbe(rawProbe, reasons, target.inferenceBridge || null);
  if (!evalResult) return target;
  evalResult.reasonsToAdd.forEach((code) => pushUnique(reasons, code));
  target.downgradeReasons = reasons;
  target.counterexampleProbe = { ...evalResult.probe };
  if (evalResult.probe.found) {
    if (target.verification !== "UNVERIFIED") target.verification = "PARTIAL";
    target.verificationStatus = target.verification;
    target.provenanceCapped = true;
  }
  if (evalResult.rationale) {
    const note = evalResult.rationale.slice(0, 300);
    target.auditNote = `${target.auditNote ? `${target.auditNote} ` : ""}${note}`;
  }
  return target;
}

function buildAuditNote(reasons, supportType, verifierNote, extra) {
  const parts = [];
  if (reasons.includes(DOWNGRADE_CODES.BRIDGE_HIDDEN_PREMISE) || reasons.includes(DOWNGRADE_CODES.BRIDGE_ASSUMPTION_UNGROUNDED)) {
    parts.push("Bridge assumes a premise not stated in the cited passages.");
  }
  if (reasons.includes(DOWNGRADE_CODES.BRIDGE_NON_SEQUITUR)) {
    parts.push("Bridge does not follow logically from the premises.");
  }
  if (reasons.includes(DOWNGRADE_CODES.SCOPE_OR_MODALITY_UPGRADE)) {
    parts.push("Claim or bridge upgrades scope/modality beyond the cited passages.");
  }
  if (reasons.includes(DOWNGRADE_CODES.QUANTIFIER_UPGRADE)) {
    parts.push("Quantifier upgraded beyond the cited evidence.");
  }
  if (reasons.includes(DOWNGRADE_CODES.UNGROUNDED_CAUSAL_LEAP)) {
    parts.push("Causal claim is not grounded in causal evidence in the passages.");
  }
  if (reasons.includes(DOWNGRADE_CODES.COUNTEREXAMPLE_FOUND)) {
    parts.push("Counterexample check found a plausible world where the premises hold but the claim is false.");
  }
  if (reasons.includes(DOWNGRADE_CODES.PROBE_DISAGREEMENT)) {
    parts.push("Counterexample probe runs disagreed; human review recommended.");
  }
  if (
    reasons.includes(DOWNGRADE_CODES.SAMPLE_REPRESENTATIVENESS_LEAP) ||
    reasons.includes(DOWNGRADE_CODES.EXTERNAL_VALIDITY_UPGRADE)
  ) {
    parts.push("A limited sample is treated as representative of a wider population.");
  }
  if (reasons.includes(DOWNGRADE_CODES.SELECTION_BIAS_UNACKNOWLEDGED)) {
    parts.push("Selection or self-selection bias in the sample is not acknowledged.");
  }
  if (!parts.length && supportType === "INFERENCE") {
    parts.push("Premises matched. Inference is capped at PARTIAL and never independently VERIFIED.");
  }
  if (!parts.length && (reasons.includes(DOWNGRADE_CODES.SINGLE_SOURCE_CLUSTER) || reasons.includes(DOWNGRADE_CODES.LOW_SOURCE_DIVERSITY) || reasons.includes(DOWNGRADE_CODES.UNVERIFIED_ROOT_SOURCE))) {
    parts.push("Quotes matched, but provenance limits cap the verdict at PARTIAL.");
  }
  if (!parts.length && verifierNote) parts.push(verifierNote);
  if (extra) parts.push(extra);
  return parts.join(" ");
}

function groundOneClaim(raw, index, passageMap, clusterIndex, lineage) {
  const claimId = String(raw?.claimId || `C${index + 1}`);
  const claimText = String(raw?.claimText || raw?.claim || raw?.text || "").trim();
  const requested = String(raw?.supportType || "").trim().toUpperCase();
  const confidence = Number.isFinite(Number(raw?.confidence)) ? Math.max(0, Math.min(1, Number(raw.confidence))) : 0;
  const rawBridge = raw?.inferenceBridge;
  const bridge = normalizeInferenceBridge(rawBridge);

  const cited = Array.isArray(raw?.passages) ? raw.passages : [];
  const reasons = [];
  const checked = cited.map((c) => {
    const passageId = String(c?.passageId || "");
    const exactQuote = String(c?.exactQuote || "").trim();
    const passage = passageId ? passageMap.get(passageId) : null;
    if (!passage) {
      let reason = DOWNGRADE_CODES.PASSAGE_ID_MISSING;
      if (!exactQuote) reason = DOWNGRADE_CODES.EMPTY_QUOTE;
      else {
        const tokenCount = tokenize(normalizeForMatch(exactQuote)).length;
        if (tokenCount < MIN_QUOTE_WORDS && normalizeForMatch(exactQuote).length < MIN_QUOTE_CHARS) {
          reason = DOWNGRADE_CODES.QUOTE_TOO_SHORT;
        }
      }
      pushUnique(reasons, reason);
      return {
        passageId,
        exactQuote,
        sourceId: "",
        url: "",
        sourceUrl: "",
        domain: "",
        matched: false,
        matchScore: 0,
        matchType: "missing_passage",
        similarity: 0,
        charStart: 0,
        charEnd: 0,
        matchedSpan: null,
        passageText: "",
        cluster: "",
        reason,
      };
    }
    const m = verifyPassageMatch(exactQuote, passage);
    if (!m.valid) pushUnique(reasons, m.reason);
    const url = passage.url || "";
    const info = clusterIndex.get(canonicalUrl(url));
    return {
      passageId,
      exactQuote,
      sourceId: passage.sourceId || "",
      url,
      sourceUrl: url,
      domain: passage.domain || simpleRootDomain(url),
      matched: m.valid,
      matchScore: m.similarity,
      matchType: m.matchType,
      similarity: m.similarity,
      charStart: m.charStart,
      charEnd: m.charEnd,
      matchedSpan: m.valid ? { start: m.charStart, end: m.charEnd } : null,
      passageText: passage.text || "",
      cluster: info?.key || `domain:${simpleRootDomain(passage.domain || url)}`,
      clusterIndex: info?.index ?? null,
      reason: m.reason,
    };
  });

  const valid = checked.filter((p) => p.matched);
  const distinctValid = new Set(valid.map((p) => p.passageId));
  const validPremiseCount = distinctValid.size;

  let supportType = "UNSUPPORTED";
  let grounded = false;
  let flagged = false;
  let flag = "";
  let verifierNote = "";

  if (requested === "DIRECT") {
    if (valid.length >= 1) {
      supportType = "DIRECT";
      grounded = true;
    } else {
      supportType = "UNSUPPORTED";
      flagged = true;
      flag = "No supporting passage";
      verifierNote = checked.length
        ? "Cited quote does not match any retrieved passage"
        : "No passage cited";
      if (!checked.length) pushUnique(reasons, DOWNGRADE_CODES.EMPTY_QUOTE);
    }
  } else if (requested === "INFERENCE") {
    const bridgePremiseIds = bridge.premiseIds;
    const bridgeValidPremises = bridgePremiseIds.length
      ? bridgePremiseIds.filter((id) => distinctValid.has(id)).length
      : validPremiseCount;
    const missingBridge = bridge.text.length < 10;
    if (validPremiseCount >= 2 && bridgeValidPremises >= 2 && !missingBridge) {
      supportType = "INFERENCE";
      grounded = true;
    } else {
      supportType = "UNSUPPORTED";
      flagged = true;
      if (validPremiseCount < 2 || bridgeValidPremises < 2) {
        pushUnique(reasons, DOWNGRADE_CODES.INSUFFICIENT_PREMISES_FOR_INFERENCE);
      }
      if (missingBridge) pushUnique(reasons, DOWNGRADE_CODES.MISSING_INFERENCE_BRIDGE);
      if (valid.length === 0) {
        flag = "No supporting passage";
        verifierNote = "Inference premises do not match any retrieved passage";
      } else if (validPremiseCount < 2 || bridgeValidPremises < 2) {
        flag = "Inference needs 2 grounded premise passages";
        verifierNote = `Only ${Math.min(validPremiseCount, bridgeValidPremises)} premise passage verified`;
      } else {
        flag = "Inference needs an explicit inferenceBridge";
        verifierNote = "Missing inferenceBridge";
      }
    }
  } else {
    supportType = "UNSUPPORTED";
    flagged = true;
    flag = valid.length === 0 ? "No supporting passage" : "Marked unsupported by synthesizer";
    verifierNote = "Claim marked UNSUPPORTED";
  }

  // Bridge / scope / modality checks for inference (and scope checks for direct claims).
  let bridgeAssumptionGrounded = bridge.isObject ? bridge.assumptionGrounded : true;
  if (requested === "INFERENCE") {
    if (bridge.text || bridge.isObject) {
      const issues = detectBridgeIssues(bridge, claimText, valid, distinctValid);
      issues.reasons.forEach((r) => pushUnique(reasons, r));
      bridgeAssumptionGrounded = issues.assumptionGrounded;
      if (bridge.isObject && bridge.assumptionGrounded === false) bridgeAssumptionGrounded = false;
    }
    if (valid.length) {
      detectScopeUpgrades(
        claimText,
        bridge.text,
        valid.map((p) => p.passageText || "")
      ).forEach((r) => pushUnique(reasons, r));
      detectSampleBiasIssues(claimText, valid.map((p) => p.passageText || "")).forEach((r) =>
        pushUnique(reasons, r)
      );
    }
  } else if (supportType === "DIRECT" && valid.length) {
    detectScopeUpgrades(
      claimText,
      "",
      valid.map((p) => p.passageText || "")
    ).forEach((r) => pushUnique(reasons, r));
    detectSampleBiasIssues(claimText, valid.map((p) => p.passageText || "")).forEach((r) =>
      pushUnique(reasons, r)
    );
  }

  // Provenance clusters used by the valid passages.
  const usedClusterIndexes = [];
  const usedClusters = [];
  const usedKeys = new Set();
  const clusterSource = lineage?.lineageClusters || lineage?.clusters || [];
  for (const p of valid) {
    if (p.clusterIndex != null && !usedClusterIndexes.includes(p.clusterIndex)) {
      const c = clusterSource[p.clusterIndex];
      if (c) {
        usedClusterIndexes.push(p.clusterIndex);
        usedClusters.push(publicCluster(c, p.clusterIndex));
      }
    }
    if (p.cluster && !usedKeys.has(p.cluster)) usedKeys.add(p.cluster);
  }
  // Fallback provenance clusters when lineage data is absent: group by passage cluster key.
  if (!usedClusters.length && valid.length) {
    const fallbackKeys = [...new Set(valid.map((p) => p.cluster).filter(Boolean))];
    fallbackKeys.forEach((key, i) => {
      const members = valid.filter((p) => p.cluster === key);
      usedClusters.push({
        clusterId: key,
        clusterIndex: i,
        rootUrl: members[0]?.url || "",
        rootTitle: members[0]?.url || "",
        rootDomain: members[0]?.domain || "",
        rootOrigin: true,
        rootRole: "root",
        rootHasPrimaryEvidence: false,
        independent: false,
        sources: members.slice(1).map((p) => ({
          title: p.url || "",
          url: p.url || "",
          domain: p.domain || "",
          role: "derivative",
          rootOrigin: false,
        })),
      });
    });
  }

  const distinctClusters = new Set(valid.map((p) => p.cluster).filter(Boolean));
  const globalSingleSource = Boolean(
    lineage && (lineage.singleSourceEcho || lineage.singleSourceDependency) && Number(lineage.independentRootSources ?? 0) <= 1
  );
  const lineageLowDiversity = Boolean(
    lineage &&
      (lineage.singleSourceEcho ||
        lineage.singleSourceDependency ||
        Number(lineage.dependencyRatio || 0) >= 0.5 ||
        (Number(lineage.totalSources || 0) > 0 && Number(lineage.distinctDomains || 0) <= 1))
  );
  const independentRootSources = usedClusters.filter((c) => c.independent).length;
  const singleCluster = supportType !== "UNSUPPORTED" && (distinctClusters.size < 2 || globalSingleSource);

  let verification = "UNVERIFIED";
  let provenanceCapped = false;
  let provenanceNote = "";
  if (supportType === "UNSUPPORTED") {
    verification = "UNVERIFIED";
  } else if (supportType === "INFERENCE") {
    // A claim inferred across passages is never independently VERIFIED.
    verification = "PARTIAL";
    provenanceCapped = true;
    provenanceNote = "Inference across premises — never VERIFIED";
  } else if (distinctClusters.size >= 2 && !globalSingleSource && !lineageLowDiversity) {
    verification = "VERIFIED";
  } else {
    verification = "PARTIAL";
    provenanceCapped = true;
    provenanceNote = globalSingleSource
      ? lineage?.dependencyWarning || "Single-Source Echo: all passages trace to one origin — capped at PARTIAL"
      : "Direct passage comes from 1 root cluster — capped at PARTIAL";
  }

  if (singleCluster) {
    pushUnique(reasons, DOWNGRADE_CODES.SINGLE_SOURCE_CLUSTER);
    provenanceCapped = true;
  }
  if (supportType !== "UNSUPPORTED" && lineageLowDiversity) {
    pushUnique(reasons, DOWNGRADE_CODES.LOW_SOURCE_DIVERSITY);
  }
  if (
    supportType !== "UNSUPPORTED" &&
    usedClusters.length > 0 &&
    usedClusters.every((c) => c.rootHasPrimaryEvidence === false)
  ) {
    pushUnique(reasons, DOWNGRADE_CODES.UNVERIFIED_ROOT_SOURCE);
  }

  const validPremiseIds = [...new Set(valid.map((p) => p.passageId))];
  let probeEval = null;
  let probeAuditOut = null;
  let needsHumanReview = false;
  let reviewReason = "";
  const rawProbeInput = raw?.probeAudit || raw?.counterexampleProbe;
  if (requested === "INFERENCE" && rawProbeInput) {
    const isAudit = Array.isArray(rawProbeInput) || (rawProbeInput && Array.isArray(rawProbeInput.runs));
    if (isAudit) {
      const auditEval = evaluateCounterexampleAudit(rawProbeInput, reasons, bridge);
      auditEval.reasonsToAdd.forEach((code) => pushUnique(reasons, code));
      if (auditEval.capPartial) {
        if (verification !== "UNVERIFIED") verification = "PARTIAL";
        provenanceCapped = true;
      }
      probeAuditOut = auditEval.probeAudit;
      needsHumanReview = auditEval.needsHumanReview;
      reviewReason = auditEval.reviewReason;
      probeEval = { probe: auditEval.counterexampleProbe, rationale: auditEval.rationale };
    } else {
      const singleEval = evaluateCounterexampleProbe(rawProbeInput, reasons, bridge);
      if (singleEval) {
        singleEval.reasonsToAdd.forEach((code) => pushUnique(reasons, code));
        if (singleEval.probe.found) {
          if (verification !== "UNVERIFIED") verification = "PARTIAL";
          provenanceCapped = true;
        }
        probeEval = { probe: singleEval.probe, rationale: singleEval.rationale };
      }
    }
  }

  if (
    verification === "VERIFIED" &&
    (reasons.includes(DOWNGRADE_CODES.SAMPLE_REPRESENTATIVENESS_LEAP) ||
      reasons.includes(DOWNGRADE_CODES.SELECTION_BIAS_UNACKNOWLEDGED) ||
      reasons.includes(DOWNGRADE_CODES.EXTERNAL_VALIDITY_UPGRADE))
  ) {
    verification = "PARTIAL";
    provenanceCapped = true;
  }

  const inferenceBridgeOut =
    requested === "INFERENCE" || supportType === "INFERENCE"
      ? {
          premiseIds: bridge.isObject && bridge.premiseIds.length ? bridge.premiseIds : validPremiseIds,
          premisePassageIds:
            bridge.isObject && bridge.premisePassageIds.length ? bridge.premisePassageIds : validPremiseIds,
          bridgeAssumption: bridge.isObject ? bridge.bridgeAssumption : bridge.text,
          assumptionGrounded: Boolean(bridgeAssumptionGrounded),
          conclusion: bridge.isObject && bridge.conclusion ? bridge.conclusion : claimText,
        }
      : rawBridge ?? null;
  const auditNote = buildAuditNote(reasons, supportType, verifierNote, probeEval?.rationale || "");

  const bestScore = valid.length ? Math.max(...valid.map((p) => Number(p.similarity) || 0)) : 0;
  const matchTypes = [...new Set(valid.map((p) => p.matchType))];
  const verifierDetail =
    supportType === "UNSUPPORTED"
      ? `${verifierNote || "No supporting passage"} · match ${pct(bestScore)}`
      : supportType === "INFERENCE"
        ? `${validPremiseCount} premises verified · match ${pct(bestScore)}${bridge.text ? " · bridge present" : ""}`
        : `${matchTypes.includes("exact") ? "exact match" : "n-gram match"} · match ${pct(bestScore)} · ${distinctClusters.size} root cluster(s)`;

  return {
    claimId,
    claimText,
    supportType,
    requestedSupportType: requested || "UNSUPPORTED",
    badge: SUPPORT_BADGES[supportType],
    grounded,
    flagged,
    flag,
    verification,
    verificationStatus: verification,
    downgradeReasons: reasons,
    provenanceCapped,
    provenanceNote,
    provenanceClusters: usedClusters,
    independentRootSources,
    verifierScore: Math.round(bestScore * 1000) / 1000,
    verifierStatus:
      supportType === "UNSUPPORTED"
        ? "UNMATCHED"
        : supportType === "INFERENCE"
          ? "2 PREMISES"
          : matchTypes.includes("exact")
            ? "EXACT"
            : "N-GRAM",
    verifierDetail,
    inferenceBridge: inferenceBridgeOut,
    counterexampleProbe: probeEval?.probe ? { ...probeEval.probe } : raw?.counterexampleProbe || null,
    probeAudit: probeAuditOut || raw?.probeAudit || null,
    needsHumanReview,
    reviewReason,
    auditNote,
    confidence,
    premiseCount: cited.length,
    validPremiseCount,
    passages: checked,
  };
}

/**
 * Deterministic verifier after synthesis.
 * Populates verification + downgradeReasons. Never trusts the LLM for verdicts.
 * Integrates with provenance/single-source-echo rules via `lineage` (from analyzeSourceLineage).
 */
export function verifyGroundedClaims({ claims = [], passages = [], lineage = null } = {}) {
  const passageMap = new Map();
  for (const p of passages || []) if (p?.passageId) passageMap.set(p.passageId, p);
  const clusterIndex = buildClusterIndex(lineage);
  const results = (Array.isArray(claims) ? claims : []).map((raw, i) =>
    groundOneClaim(raw, i, passageMap, clusterIndex, lineage)
  );
  const reasonBreakdown = {};
  results.forEach((c) => {
    (c.downgradeReasons || []).forEach((code) => {
      reasonBreakdown[code] = (reasonBreakdown[code] || 0) + 1;
    });
  });
  const summary = {
    total: results.length,
    direct: results.filter((c) => c.supportType === "DIRECT").length,
    inference: results.filter((c) => c.supportType === "INFERENCE").length,
    unsupported: results.filter((c) => c.supportType === "UNSUPPORTED").length,
    flagged: results.filter((c) => c.flagged).length,
    verified: results.filter((c) => c.verification === "VERIFIED").length,
    partial: results.filter((c) => c.verification === "PARTIAL").length,
    unverified: results.filter((c) => c.verification === "UNVERIFIED").length,
    downgraded: results.filter((c) => (c.downgradeReasons || []).length > 0).length,
    reasonBreakdown,
  };
  return { claims: results, summary, passages: passages || [] };
}

/** Flat export rows: claim -> passageId -> exactQuote -> source URL -> supportType (+ audit fields). */
export function claimGroundingRows(claims = []) {
  const rows = [];
  for (const c of claims || []) {
    const cited = Array.isArray(c?.passages) ? c.passages : [];
    const base = {
      claimId: c.claimId || "",
      claimText: c.claimText || "",
      supportType: c.supportType || "UNSUPPORTED",
      verification: c.verification || c.verificationStatus || "UNVERIFIED",
      badge: c.badge || SUPPORT_BADGES.UNSUPPORTED,
      downgradeReasons: Array.isArray(c.downgradeReasons) ? c.downgradeReasons : [],
      downgradeReasonText: (Array.isArray(c.downgradeReasons) ? c.downgradeReasons : []).join(", "),
      independentRootSources: Number(c.independentRootSources) || 0,
      inferenceBridge: formatInferenceBridge(c.inferenceBridge),
      auditNote: c.auditNote || "",
      verifierStatus: c.verifierDetail || c.verifierStatus || "",
      flag: c.flag || "",
      needsHumanReview: Boolean(c.needsHumanReview),
      reviewReason: c.reviewReason || "",
      probeAudit: c.probeAudit || null,
      probeAgreement: c.probeAudit ? (c.probeAudit.agreed ? "AGREED" : "DISAGREED") : "",
      probeAgreementScope: c.probeAudit?.agreementScope || "",
      probeRunAModel: c.probeAudit?.runs?.[0]?.model || "",
      probeRunAFound: c.probeAudit?.runs?.[0]
        ? c.probeAudit.runs[0].foundCounterexample
          ? "YES"
          : "NO"
        : "",
      probeRunBModel: c.probeAudit?.runs?.[1]?.model || "",
      probeRunBFound: c.probeAudit?.runs?.[1]
        ? c.probeAudit.runs[1].foundCounterexample
          ? "YES"
          : "NO"
        : "",
    };
    if (!cited.length) {
      rows.push({
        ...base,
        passageId: "",
        exactQuote: "",
        sourceUrl: "",
        matchScore: Number(c.verifierScore) || 0,
        flag: c.flag || "No supporting passage",
      });
      continue;
    }
    for (const p of cited) {
      rows.push({
        ...base,
        passageId: p.passageId || "",
        exactQuote: p.exactQuote || "",
        sourceUrl: p.sourceUrl || p.url || "",
        matchScore: p.matched ? Number(p.matchScore ?? p.similarity) || 0 : 0,
        flag: p.matched ? c.flag || "" : c.flag || "No supporting passage",
      });
    }
  }
  return rows;
}
