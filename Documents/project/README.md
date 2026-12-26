# ResearchSwarm

ResearchSwarm is a research pipeline. It splits one question into three sub-tasks, searches the web, checks claims against their cited sources, and writes a Markdown report in a React dashboard. Progress streams live over server-sent events (SSE).

## Architecture

```mermaid
graph LR
    A[User Question] --> B[Planner]
    B --> C[Researcher 1]
    B --> D[Researcher 2]
    B --> E[Researcher 3]
    C --> F[Synthesizer]
    D --> F
    E --> F
    F --> G[Report + Verification + Recommendations]
```

The frontend calls one Netlify Function, `netlify/functions/step.mjs`, with three actions:
- `plan`: the planner agent returns 3 sub-tasks and 6 angles.
- `research`: one researcher searches two angles in parallel, then writes findings.
- `synthesize`: merges findings, checks claims, builds recommendations, and emits the report and metrics.

Each action is a separate request, so no single request runs the whole pipeline.

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | React 18, Vite 8, React Flow 11, Framer Motion 11 |
| Backend | Netlify Functions (Node, ESM) |
| LLM | NVIDIA NIM (`nvidia/nemotron-3.5-lightning-30b-a3b` by default, set `NVIDIA_MODEL` to change), streamed with usage reporting |
| Search | Tavily, Brave, Wikipedia REST + pageimages, Openverse, DuckDuckGo HTML (last resort) |
| Tests | Node built-in test runner (`node --test`) |

## Features

- React Flow DAG with live agent status.
- Planner builds 3 mainstream and 3 counter angles in 3 sub-tasks.
- Three researchers run in parallel. Each searches its two angles in parallel. Results are capped at 3 links and 2 images per researcher.
- Search fallback chain: Tavily (if `TAVILY_API_KEY`), else Brave (if `BRAVE_API_KEY`), else Wikipedia + Openverse, with DuckDuckGo HTML as the last resort (4 s timeout).
- Every search attempt emits a trace line with provider, status code, result count, and error text.
- Collapsible Agent Trace with jump-to-top and jump-to-bottom buttons.
- Claim-level verification: each finding line is checked against the source it cites. A claim is `VERIFIED` when 2 or more cited domains support it, `PARTIAL` when 1 cited source supports it, and `UNVERIFIED` when no source is cited or the cited source does not support it.
- Trust score, source diversity meter, and echo chamber warning.
- Recommendations list generated from failed sub-tasks, unverified claims, partial claims, and low source diversity.
- Real token counts and total run time from the model usage data.
- Metrics pop-up panel that opens for 20 seconds when metrics arrive and can be reopened with the `METRICS` button.
- Export as Markdown, TXT, JSON, XML, HTML, CSV, or print to PDF.
- Request protection in `step.mjs`: body size cap (16 KB), per-IP rate limit (20 requests per minute), optional `ACCESS_TOKEN` header check, optional `ALLOWED_ORIGINS` check.

## Environment Variables

Copy `.env.example` to `.env` and fill the values you need.

| Variable | Required | Purpose |
|----------|----------|---------|
| `NVIDIA_API_KEY` | Yes | NVIDIA NIM chat completions |
| `NVIDIA_MODEL` | No | Model ID on NVIDIA NIM. Default: `nvidia/nemotron-3.5-lightning-30b-a3b`. Slow models like `qwen/qwen4-35b-a3b` can take 60-80 s per call and hit the Netlify function time limit. |
| `TAVILY_API_KEY` | No | Tavily search (tried first) |
| `BRAVE_API_KEY` | No | Brave search (tried second) |
| `ACCESS_TOKEN` | No | If set, requests must send `x-access-token` |
| `ALLOWED_ORIGINS` | No | Comma-separated browser origins allowed to call the API |

`step.mjs` logs which search provider keys are present on cold start. It never prints the key values.

## Local Development

Node.js 22 or newer is recommended (Vite 8 needs Node 20.19+ or 22.12+).

```bash
npm install
```

Start the local API server (serves `POST /api/step` on port 8888 and loads `.env`):

```bash
node dev-api.mjs
```

Start the Vite dev server (port 5173, proxies `/api` to port 8888):

```bash
npm run dev
```

Open `http://localhost:5173`.

## Tests and Build

```bash
npm test
npm run build
```

The test suite covers the search fallback chain, claim verification, recommendations, request protection, and the full plan → research → synthesize flow.

## Project Layout

| Path | Purpose |
|------|---------|
| `App.jsx` | Main dashboard page |
| `main.jsx` | React entry point |
| `src/hooks/useSwarmOrchestrator.ts` | Runs the plan → research → synthesize flow |
| `src/components/` | DAG view, trace panel, metrics panel |
| `src/lib/exporters.js` | Report export formats |
| `netlify/functions/step.mjs` | API function used by the frontend |
| `server.mjs` | Production Node server for Render: serves `dist/` and `/api/step` |
| `dev-api.mjs` | Local HTTP wrapper for `step.mjs` |
| `../../render.yaml` | Render Blueprint for the Node web service |
| `tests/` | Node test files |
| `.github/workflows/ci.yml` | Runs tests and build on push and pull request |
| `DEPLOYMENT.md` | Deployment steps |

## API

`POST /api/step` with a JSON body:

```json
{ "action": "plan", "payload": { "question": "Your question" } }
```

Actions: `plan`, `research`, `synthesize`. The response is an SSE stream of events such as `trace`, `agent_status`, `token`, `search_results`, `research_result`, `verification`, `document`, `metrics`, and `done` (`final: true` only for synthesize).

Errors:
- `400` missing or unknown action
- `401` missing or wrong `x-access-token` when `ACCESS_TOKEN` is set
- `403` origin not in `ALLOWED_ORIGINS`
- `413` body larger than 16 KB
- `429` more than 20 requests per minute from one IP

## License

MIT License.
