# Deployment Guide

ResearchSwarm deploys as a static Vite site plus one Netlify Function. There is no separate backend server.

## Render (frontend and API in one service)

The included `render.yaml` blueprint deploys one free Node web service. `server.mjs` serves the built frontend from `dist/` and the API at `POST /api/step` on the same URL. No separate frontend or backend service is needed.

1. In Render, open **New → Blueprint** and select the GitHub repository `Tee808-bigD/Workflow01` on branch `main`.
2. Keep the detected `render.yaml`. It sets the root directory to `Documents/project`, the build command to `npm ci && npm run build`, and the start command to `npm start`.
3. Enter `NVIDIA_API_KEY` when Render asks for it. The other keys are optional. Leave them empty if you do not use them.
4. Click **Apply**. Render builds the Vite app, starts `node server.mjs`, and checks `/health`.
5. Open `https://<service-name>.onrender.com` when the deploy is live. The old Python `main.py` service is not used by the app; delete it to avoid confusion.

Render free instances spin down when idle. The first request after a pause can take about 50 seconds.

Manual service settings (if you create a Web Service instead of a Blueprint):

| Setting | Value |
|---------|-------|
| Language / Runtime | Node |
| Root Directory | `Documents/project` |
| Build Command | `npm ci && npm run build` |
| Start Command | `npm start` |
| Health Check Path | `/health` |

Set `NODE_VERSION=22.12.0`, `NVIDIA_API_KEY`, and optional `NVIDIA_MODEL`, `TAVILY_API_KEY`, `BRAVE_API_KEY`, `ACCESS_TOKEN`, `ALLOWED_ORIGINS` in the Render Environment tab.

`npm start` runs the same server locally on port 8888 and loads `.env`.

## What Gets Deployed

| Item | Path |
|------|------|
| Static frontend | `dist/` (built from `App.jsx`, `main.jsx`, `src/`) |
| API function | `netlify/functions/step.mjs` |
| Netlify config | `netlify.toml` |

`netlify.toml` sets the build command (`npm run build`), the publish folder (`dist`), the functions folder (`netlify/functions`), and the redirect from `/api/step` to `/.netlify/functions/step`.

## Prerequisites

- A Netlify site connected to the GitHub repository.
- Node.js 22 (Vite 8 needs Node 20.19+ or 22.12+). Netlify reads the build environment from its settings.
- An NVIDIA NIM API key for `NVIDIA_API_KEY`.

## Environment Variables

Set these in Netlify: Site settings → Environment variables.

| Variable | Required | Notes |
|----------|----------|-------|
| `NVIDIA_API_KEY` | Yes | NVIDIA NIM chat completions key |
| `NVIDIA_MODEL` | No | NVIDIA NIM model ID. Default: `nvidia/nemotron-3.5-lightning-30b-a3b`. Do not use `qwen/qwen4-35b-a3b` on Netlify: each call can take 60-80 s and gets cut by the function time limit. |
| `TAVILY_API_KEY` | No | Search provider. Without it or Brave, the function uses Wikipedia/Openverse/DuckDuckGo. |
| `BRAVE_API_KEY` | No | Used only when `TAVILY_API_KEY` is not set |
| `ACCESS_TOKEN` | No | If set, callers must send `x-access-token` |
| `ALLOWED_ORIGINS` | No | Comma-separated origins, for example `https://researchswarm.netlify.app` |

Do not put secrets in frontend code. Only server-side Netlify environment variables hold keys.

After deploy, check the function log on cold start. It prints:
`[step.mjs] Search provider env: TAVILY_API_KEY=present/missing, BRAVE_API_KEY=present/missing`
It never prints the key values.

## Deploy Steps

1. Push to the connected branch (default `main`). Netlify runs `npm ci` and `npm run build`, then deploys `dist` and `netlify/functions`.
2. Confirm the build log shows `vite build` success.
3. Open the site and run one question.
4. Open the Agent Trace. Search trace lines look like `Search provider=wikipedia status=200 results=4 images=0`. If all providers fail, the trace shows `Search blocked/unconfigured: all providers empty` and each provider line shows its status code and error.

## Local Development

```bash
npm install
node dev-api.mjs   # API on http://localhost:8888, loads .env
npm run dev        # Vite on http://localhost:5173, proxies /api to 8888
```

`npx netlify dev` may fail if the installed Netlify CLI host and binary versions do not match. Use the two commands above instead.

## Tests and CI

```bash
npm test
npm run build
```

`.github/workflows/ci.yml` runs `npm ci`, `npm test`, and `npm run build` on every push to `main` and every pull request.

## Function Limits

- Each action (`plan`, `research`, `synthesize`) is one function call. The frontend runs the three researchers in parallel, with at most 2 research requests at once.
- Search fetches use short timeouts (8 s per provider, 4 s for DuckDuckGo) and LLM retries use short delays (400 ms and 900 ms).
- The function streams its response over SSE, but each function call still has a wall-clock limit (about 30-60 s). The default model finishes each step in about 5-15 s. A very slow model is cut off mid-stream before it emits any result, which shows up as `All researchers failed`.

## Request Protection

`step.mjs` applies these checks to every POST:
- Body size cap: 16 KB (`413` above the cap)
- Rate limit: 20 requests per minute per client IP (`429` with `Retry-After`)
- Origin check: only when `ALLOWED_ORIGINS` is set (`403`)
- Access token check: only when `ACCESS_TOKEN` is set (`401`)

The frontend reads an access token from `localStorage` key `rs_access_token` and sends it as `x-access-token`. Set it in the browser console when `ACCESS_TOKEN` is enabled:

```js
localStorage.setItem("rs_access_token", "your-token")
```

## Security Notes

- Keep `.env` out of git. It is listed in `.gitignore`.
- Rate limit counters are in memory per function instance. Netlify can start multiple instances, so the effective limit can be higher than 20 per minute.
- If the site is public, set `ACCESS_TOKEN` to stop unknown callers from spending your NVIDIA tokens.

## Troubleshooting

| Symptom | Cause | Fix |
|---------|-------|-----|
| Run error: `All researchers failed` with `Found 0 sources, 0 images` | Search providers blocked or unconfigured | Read the trace search lines. Add `TAVILY_API_KEY` or `BRAVE_API_KEY` in Netlify. |
| `429 Rate limit exceeded` | More than 20 requests per minute from one IP | Wait for `Retry-After` seconds, then retry. |
| `401 Unauthorized` | `ACCESS_TOKEN` is set but the request has no valid `x-access-token` | Set `rs_access_token` in `localStorage` in the browser console. |
| `413 Request body too large` | Question or payload over 16 KB | Send a shorter question. |
| Run stops before the report, or `All researchers failed` with sources found | The model is too slow and the Netlify function limit cuts the stream before `research_result` | Keep the default `NVIDIA_MODEL`, or set a faster model in Netlify. Check that the plan and research calls finish in under 30 s. |
