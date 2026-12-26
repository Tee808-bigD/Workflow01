# Rate Limits, Search Providers, and Cache

## Client Limiter (`WindowLimiter`)

Defaults in `src/hooks/useSwarmOrchestrator.ts`:

- `maxConcurrent = 2`
- `minGapMs = 500`
- `maxPerMinute = 25`

A research run staggers subtask starts by `index * 500 ms` and then acquires a limiter
slot. This keeps browser and serverless backends under provider rate limits.

## Server Limits (`netlify/functions/step.mjs`)

- `RATE_LIMIT_MAX = 20` requests per client per 60 s.
- Client key comes from `x-forwarded-for` / socket address.
- Over limit -> HTTP `429` with `Retry-After` and `retryAfterSec`.
- `MAX_BODY_BYTES = 16 KB`; larger -> HTTP `413`.
- Method must be `POST`; others -> `405`.
- Origin allow list comes from `ALLOWED_ORIGINS` (comma-separated).
- If `ACCESS_TOKEN` is set, non-browser callers must send `x-access-token`.
- `server.mjs` mirrors CORS and body-size checks with `MAX_BODY_BYTES = 32 KB`.

## Retry and Backoff

- Retryable statuses: `420`, `429`, `500`, `502`, `503`, `504`.
- Rate limits (`420`/`429`) use `Retry-After` when present; otherwise exponential delay.
- Each retry adds random jitter `0-150 ms` to avoid synchronized bursts.
- On abort (`AbortSignal`), stop retrying and return an `AbortError`.
- Model calls stream tokens; retries only happen before a stream commits.

## Search Providers

Order in `searchWeb(query, opts)`:

1. If `TAVILY_API_KEY`: Tavily search (4 results + images).
2. Else if `BRAVE_API_KEY`: Brave web search (4 results + thumbnails).
3. If still below `maxLinks`, run in parallel:
   - **Bing News RSS**: `https://www.bing.com/news/search?q=...&format=rss`
     (decode `bing.com/news/apiclick?url=...` redirect to real publisher URL)
   - **Google News RSS**: `https://news.google.com/rss/search?q=...`
     (use `<source url>` publisher domain, keep link as redirect)
   - **Wire search** via Bing News RSS with `site:` for Reuters, AP, BBC,
     Bloomberg, FT, NYT, Guardian.
   - **Yahoo/AOL search** via Bing News RSS with `site:yahoo.com OR site:aol.com`.
   - **DuckDuckGo HTML** with short timeout as a last-resort general web provider.
4. Topic providers when query matches cues:
   - **PubMed** (esearch + esummary) for health/medical/science queries.
   - **arXiv** Atom API for science/research queries.
   - **Hacker News Algolia** for software/tech queries.
   - Primary studies get priority, at most 2 results per provider before news.
5. Wikipedia search and page images are supplemental fallbacks, not defaults.
6. Openverse supplies extra images when needed.

Every provider has an individual timeout via `runSearchProvider`; failure of one
provider produces a trace line and does not stop others.

## Search Cache

- In-memory `Map`, 15-minute TTL.
- Key: lowercase query + `maxLinks` + `maxImages`.
- Max 200 entries; oldest entry removed when exceeded.
- Cache hit emits `Search cache hit: "<query>" (N sources, M images)`.
- Cache is per process; use a shared cache (Redis/Upstash) if running multiple instances.

## Environment Variables

| Variable | Purpose |
| :--- | :--- |
| `NVIDIA_API_KEY` | Model API key (required for live runs) |
| `TAVILY_API_KEY` | Optional primary web search |
| `BRAVE_API_KEY` | Optional fallback search |
| `ALLOWED_ORIGINS` | Comma-separated browser origins |
| `ACCESS_TOKEN` | Optional token for non-browser API callers |
| `PORT` / `HOST` | Render server bind settings |

Never commit `.env` or paste keys in chat. Revoke any key that was exposed.

## Related Scripts

- `scripts/window_limiter.ts` - copy into a client or worker.
- `scripts/step_proxy.mjs` - thin reverse proxy for splitting UI and API origins.
