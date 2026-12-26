# Architecture

## Reference Implementation Layout

The working app is in `Documents/project/`:

- `src/hooks/useSwarmOrchestrator.ts` - client state machine and SSE reader
- `src/App.jsx` - screen composition and tabs
- `src/components/` - `FindingsPanel`, `ClaimCheckPanel`, `TracePanel`, `ProcessPanel`,
  `AgentDAGView`, `MetricsPanel`, `SnowyMountainBackground`
- `netlify/functions/step.mjs` - thin step handler; also imported by `server.mjs`
- `server.mjs` - Render production server: serves `dist/` and `POST /api/step`
- `src/lib/officeSchema.js` - Zod BoardroomPackage contract
- `src/lib/officeExporters.ts` - Excel, Word, PowerPoint, CSV package builders
- `src/lib/exporters.js` - Markdown, Text, JSON, XML, HTML, CSV and claim exports
- `tests/` - Node tests (search, verification, handler, run flow, provenance)

## Actions

`POST /api/step` accepts `{ action, payload }` and one of:

1. `plan`
   - Input: `{ question, deepThinking }`
   - Output events: `angles`, `planner_subtasks`, `trace`, `agent_status`, `done`
   - High-quality mode raises planner tokens and requires richer angles.

2. `research`
   - Input: `{ question, subtask, angles, deepThinking }`
   - Runs two angle searches in parallel, collects sources/images, then streams a
     structured researcher summary.
   - Output events: `search_start`, `search_results`, `image_results`, `research_result`,
     `trace`, `agent_status`, `done`.

3. `synthesize`
   - Input: `{ question, research, partial, deepThinking, start, plannerUsage, plannerLatencyMs }`
   - Builds verification badges, claim checks, lineage, document architect extras, and
     the final research document.
   - Output events: `verification`, `document`, `office_doc`, `metrics`, `synthesis_token`,
     `done`.

4. `claim_check`
   - Input: `{ claim }`
   - Runs two targeted searches, verifies sources, clusters provenance, builds a verdict
     and a printable one-page fact-check.
   - Output events: `search_results`, `claim_result`, `office_doc`, `trace`, `done`.

## Sequential Client Flow

```text
User question
  -> POST /api/step { action: "plan" }
  -> for each subtask: POST /api/step { action: "research" }
       (stagger 500 ms, limiter max 2 concurrent, 25/min)
  -> POST /api/step { action: "synthesize" }
  -> answer-first UI + exports
```

Claim mode skips planning and research fan-out: it makes one `claim_check` call.

## SSE Event Contract

Responses are `text/event-stream`-like chunks of `event: <name>\ndata: <json>\n\n`, with a
final `data: [DONE]`. The client parses with `readSSE()` and forwards events to state.

| Event | Main payload |
| :--- | :--- |
| `trace` | `{ agent, text }` |
| `agent_status` | `{ agent, status, latencyMs, usage }` |
| `search_start` | `{ agent, query }` |
| `search_results` | `{ agent, results: Source[] }` |
| `image_results` | `{ agent, images: Image[] }` |
| `angles` | `{ chunk, angles }` |
| `planner_subtasks` | `{ subtasks, usage, latencyMs }` |
| `research_result` | `{ index, type, subtask, content, sources, images, usage, latencyMs }` |
| `verification` | badges, claims, diversity, lineage fields, clusters |
| `token` / `synthesis_token` | `{ agent, token }` or `{ token }` |
| `document` | full research document including lineage and sources |
| `claim_result` | full fact-check result |
| `office_doc` | validated BoardroomPackage |
| `metrics` | latency, tokens, trust score |
| `done` | `{ final, partial, trustScore }` |

## Serverless Safety

- Each call is small and stateless; no long-lived worker holds a full research run.
- Client owns orchestration, so Render free-plan/Netlify timeouts do not kill a long DAG.
- `/health` returns config presence without exposing secret values.
- `MAX_BODY_BYTES` is 16 KB in the step function and 32 KB in `server.mjs`.
- CORS is controlled by `ALLOWED_ORIGINS`; non-browser callers can use `x-access-token`
  when `ACCESS_TOKEN` is set.

## Provider Environment

- `NVIDIA_API_KEY` or NIM-compatible key for model calls (never commit it).
- Optional search keys: `TAVILY_API_KEY`, `BRAVE_API_KEY`.
- `NODE_VERSION` pinned on Render; service runs `npm run build` then `node server.mjs`.
- One Render web service serves both frontend (`dist/`) and API (`/api/step`).
