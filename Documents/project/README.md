# ResearchSwarm — AI Agent Orchestration

<!-- GIF placeholder: record a 15-second GIF of the DAG pulsing as agents work and embed here -->
![Demo GIF](./assets/demo.gif)

> **Problem:** Complex research questions require decomposing, searching, and synthesizing across multiple sources — a task too large for a single LLM call.

ResearchSwarm is a 3-agent research pipeline that breaks a question into sub-tasks, runs parallel web searches, and synthesizes a comprehensive answer — all streamed live to a React dashboard.

## Architecture

```mermaid
graph LR
    A[User Query] --> B[Planner Agent]
    B --> C[Researcher 1]
    B --> D[Researcher 2]
    B --> E[Researcher 3]
    C --> F[Synthesizer Agent]
    D --> F
    E --> F
    F --> G[Final Report]
```

## Tech Stack

| Layer | Technology |
|-------|-----------|
| **Frontend** | React 18 + Vite + React Flow + Framer Motion |
| **Backend** | FastAPI + WebSockets |
| **Agent Framework** | AutoGen AgentChat 0.4 |
| **LLM** | OpenAI / Anthropic / Azure OpenAI / Groq |
| **Search** | Bing / Tavily / Serper / Brave |

## Features

- **React Flow DAG** — Visual pipeline with pulsing nodes as agents run
- **Human-in-the-Loop** — Edit sub-tasks after Planner, before Research starts
- **Live Trace Panel** — Glass-box view of every agent step and tool call
- **Evaluation Metrics** — Per-run latency (P95), tokens, and cost
- **Token Streaming** — Final answer streams token-by-token

## How to Run

### Backend

```bash
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
cp .env.example .env  # fill in API keys
uvicorn main:app --host 0.0.0.0 --port 8000
```

### Frontend

```bash
npm install
npm run dev
```

Open `http://localhost:5173` and ask a research question.

## Evaluation

[YOUR EVAL NUMBERS]

- Average latency: Xs
- Citation precision: X% on a Y-question golden set
- Cost per run: ~$0.0X

## License

Built for the Microsoft Build AI Hackathon. MIT License.
