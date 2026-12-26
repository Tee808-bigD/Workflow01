# Architecture: Chunked Client-Orchestrated Swarm

## Monolithic vs Chunked
Never keep Brainstorm + Plan + 3 Researchers + Search + Synthesizer inside one serverless invocation (10–60s timeouts, rate-limit bursts).

## Steps (`/api/step`)
1. `plan`: 1 Qwen/LLM call (`enable_thinking: false`, `max_tokens: 300`, `stream: true`) -> 6 angles (3 mainstream + 3 counter) + 3 researcher assignments (each 1 mainstream + 1 counter).
2. `research`: fetch web sources/images first via fallback chain:
   - Tavily (if `TAVILY_API_KEY`) -> Brave (if `BRAVE_API_KEY`) -> Wikipedia/Openverse no-key fallback -> DuckDuckGo HTML last resort.
   - Then 1 LLM call per researcher (`max_tokens: 350`, `enable_thinking: false`) summarizing compact snippets/passages.
   - Always emit `research_result` (sources/images/fallback summary) + `agent_status` even on LLM failure.
3. `synthesize`: 1 streamed LLM call (`max_tokens: 1000`) -> structured `OfficeDocumentPackage` JSON + validation.

## Frontend State Machine
- `WindowLimiter(2–3 concurrent, 350–500ms stagger, <= 25–30 RPM)`.
- `AbortController` cancels active fetches on `CANCEL RUN` and resets nodes.
- Memoize React Flow nodes/edges separately from streamed synthesis tokens to avoid full DAG re-render per token.
