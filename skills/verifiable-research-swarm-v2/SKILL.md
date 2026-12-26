---
name: verifiable-research-swarm
description: Build or run a transparent multi-agent research pipeline with answer-first UX, provenance/single-source-echo detection, deterministic claim-to-passage verification, serverless-safe chunking, and professional Office/PDF document exports.
version: 2.0.0
author: Thando Mzobe (@Tee808-bigD)
requirements:
  - Node.js 18+
  - NVIDIA NIM API key (or OpenAI, Groq, Anthropic, OpenRouter, or custom OpenAI-compatible endpoint)
  - Optional: Tavily or Brave Search API key (free Wikipedia/Openverse fallback included)
permissions:
  tools:
    - Terminal / Shell
    - Read Files
    - Write Files
    - Network Access
    - Environment Variables
  services:
    - GitHub
  domains:
    - api.github.com
    - integrate.api.nvidia.com
    - api.tavily.com
    - api.search.brave.com
    - api.groq.com
    - api.openai.com
    - api.anthropic.com
    - openrouter.ai
    - en.wikipedia.org
    - api.openverse.org
---

# Verifiable Research Swarm Skill

A battle-tested architecture and implementation playbook for building research agents that prioritize **auditability over confident prose**. Instead of hiding weak sourcing behind a fluent summary, the system surfaces verdicts (`VERIFIED / PARTIAL / UNVERIFIED`), exact supporting quotes, provenance clusters, and explicit downgrade reasons on every claim.

## Core Design Rules

1. **Answer-First, Process-on-Demand**
   - Render the direct answer, verdict badges, source diversity, and claim cards above the fold.
   - Put the live React Flow DAG (`Planner → Researcher ×3 → Synthesizer`), Agent Trace, and Planner chain-of-thought behind a collapsible `Inspect Process` panel.
   - During a run, show only a compact live pipeline strip until findings stream in.

2. **Deterministic Verification — Never Trust the LLM for Verdicts**
   - Store retrieved snippets in an immutable `Passage` table (`passageId`, `sourceId`, `url`, `text`).
   - Synthesizer outputs strict JSON claims: `supportType` (`DIRECT | INFERENCE | UNSUPPORTED`) + `passages[{ passageId, exactQuote }]`.
   - A deterministic post-verifier checks normalized `exactQuote` against `passage.text` (substring or ≥90% n-gram match).
   - Empty or fabricated quotes auto-downgrade the claim to `UNSUPPORTED`.
   - `INFERENCE` requires ≥2 matched premise passages + structured `inferenceBridge`, and is **capped at `PARTIAL` — never `VERIFIED`**.
   - Flag hidden premises, non-sequiturs, correlation→causation leaps, and scope/modality upgrades (`some→all`, `may→will`, `permanently`).
   - Run the counterexample probe as a separate pass with a forced schema (`found`, `counterexampleWorld`, `whyPremisesHold`, `whyConclusionFails`). `found: false` with an empty/trivial `whyConclusionFails` cannot clear `BRIDGE_HIDDEN_PREMISE`.

3. **Provenance Clustering & Single-Source Echo Detection**
   - Domain diversity alone is gameable by 5 outlets rewriting 1 report.
   - Cluster sources by shared origin: canonical URL, identical quotes/n-grams, same named report/press release, earliest timestamp.
   - Track `Total Sources`, `Distinct Domains`, `Independent Root Sources`, `Dependency Ratio`.
   - If `independentRootSources <= 1`, cap verdict at `PARTIAL` (or `UNVERIFIED` if root is unverified) with visible `SINGLE_SOURCE_CLUSTER` chip.

4. **Inline Downgrade Reasons (Audit Survives the UI)**
   - Every claim card displays `downgradeReasons[]` as visible chips (not hover-only):
     `EMPTY_QUOTE`, `QUOTE_NOT_FOUND_IN_PASSAGE`, `SINGLE_SOURCE_CLUSTER`, `BRIDGE_HIDDEN_PREMISE`, `BRIDGE_NON_SEQUITUR`, `UNGROUNDED_CAUSAL_LEAP`, `SCOPE_OR_MODALITY_UPGRADE`, `SAMPLE_REPRESENTATIVENESS_LEAP`, `SELECTION_BIAS_UNACKNOWLEDGED`, `EXTERNAL_VALIDITY_UPGRADE`, `PROBE_DISAGREEMENT`, `INSUFFICIENT_PREMISES_FOR_INFERENCE`, `MISSING_INFERENCE_BRIDGE`.
   - Clicking a chip opens the Evidence drawer with the matched span highlighted or explains the mismatch.
   - Exports (JSON/Markdown/Word/Excel) carry the exact same `downgradeReasons` and `matchScore`.

5. **Serverless-Safe Chunked Orchestration**
   - Do not run Brainstorm + Plan + 3 Researchers + Search + Synthesizer in one monolithic function.
   - Client owns the DAG state machine; call a thin `/api/step` endpoint per action.
   - Combine Brainstorm + Planner into 1 JSON call (`enable_thinking: false`).
   - Limit concurrency: max 2–3 LLM calls in flight, stagger researchers by 350–500ms, enforce ~25–30 RPM window, exponential backoff + jitter on `420/429/5xx`.
   - Always wire `AbortController` so `CANCEL RUN` aborts upstream requests and resets nodes.
   - Support BYOK multi-provider via proxy headers (`X-Provider`, `X-Model`, `X-API-Key`, `X-Base-URL`, `X-Deep-Think`); default to server-side `NVIDIA_API_KEY`. Never expose keys to Vite frontend (`VITE_*`).

6. **Deterministic Office & Document Exports**
   - Model outputs a validated `OfficeDocumentPackage` JSON (Zod schema).
   - Client compiles into `.xlsx` (ExcelJS), `.docx` (docx), `.pptx` (PptxGenJS), print-to-PDF, `.md`, `.json`, `.xml`, `.csv`.
   - Never ask the LLM to generate raw OOXML or binary files.
   - Include Claim → Passage → URL audit mapping, provenance clusters, risk register, and recommendations in exports.

## Workflows

### Deep Research Mode
- 6 brainstorm angles (3 mainstream + 3 counter-narrative)
- 3 Researchers (each covers 1 mainstream + 1 counter angle; fetch web links/images first, then summarize with grounded snippets)
- Provenance clustering + claim-to-passage verification
- Synthesizer streams structured report + OfficeDocumentPackage
- Exports: PDF, Markdown, JSON, XML, Excel, Word, PowerPoint

### Claim Check Mode (Newsroom Pre-Publish)
- Input: single headline / claim / short paragraph
- Fast targeted flow (1–2 researchers or claim verifier + diversity check)
- Output header: Verdict badge + Publish Guidance (`READY` / `HOLD — NEEDS SECOND SOURCE` / `DO NOT PUBLISH`), Source Diversity Score, Independent Root Sources, downgrade chips
- One-page Pre-Publish Fact-Check PDF export

## References
Read these files when implementing or modifying the system:
- `references/architecture.md`
- `references/verification-and-provenance.md`
- `references/rate-limits-and-providers.md`
- `references/office-exports.md`
- `references/ux-observability.md`

## Golden Test Fixtures
- `examples/claim-check-gates-who.json`
- `examples/inference-bridge-adversarial.json`
- `examples/bridge-first-adversarial.json`
