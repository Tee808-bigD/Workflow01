# ResearchSwarm — AI Agent Orchestration

ResearchSwarm is a research pipeline that splits a question into parts, runs web searches, checks sources, and writes a report. It streams progress live to a React dashboard.

## Architecture

```mermaid
graph LR
    A[User Query] --> B[Brainstorm x2]
    B --> C[Plan]
    C --> D[Researcher 1]
    C --> E[Researcher 2]
    C --> F[Researcher 3]
    D --> G[Synthesizer]
    E --> G
    F --> G
    G --> H[Final Report]
```

Steps run as small server calls so one long request does not time out.

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | React 18 + Vite + React Flow + Framer Motion |
| Backend | Netlify Functions (Node) |
| LLM | NVIDIA NIM (Qwen) |
| Search | Bing + Wikipedia + Openverse |

## Features

- React Flow DAG with live node status
- Two brainstorm chunks (mainstream + counter)
- Three researchers, each covers two angles
- Source verification badges (VERIFIED / PARTIAL / UNVERIFIED)
- Trust score and source diversity meter
- Retry with backoff on rate limits
- Cancel run with AbortController
- Export report as Markdown, JSON, XML, HTML, CSV, TXT, or PDF

## How to Run

### Frontend

```bash
npm install
npm run dev
```

Open `http://localhost:5173`.

### Backend

The backend runs as Netlify Functions. For local dev with functions:

```bash
npx netlify dev
```

Set `NVIDIA_API_KEY` in `.env`.

## Rate Limits

NVIDIA NIM free tier allows about 40 requests per minute per account. The app limits to 2 concurrent requests and retries with exponential backoff and jitter.

## License

MIT License.