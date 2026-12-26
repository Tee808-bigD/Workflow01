# Rate Limits & Multi-Provider BYOK

## NVIDIA NIM Default
- Endpoint: `https://integrate.api.nvidia.com/v1/chat/completions`
- Model: `qwen/qwen4-35b-a3b` (1M context)
- Rate limits are account-level (around 40 RPM free tier); `420` = `Too Many Requests`.
- Default fast settings: `enable_thinking: false`, conservative `max_tokens`, `stream: true`, max 2 concurrent, stagger 500ms, exponential backoff `1.5s -> 3s -> 6s` + jitter, honor `Retry-After`.

## BYOK via Proxy Headers
Frontend sends same-origin `/api/step` headers:
`X-Provider`, `X-Model`, `X-API-Key`, `X-Base-URL` (custom https only), `X-Deep-Think`.
Server falls back to `process.env.NVIDIA_API_KEY` if no `X-API-Key`. Never log keys; default client storage `sessionStorage` unless user opts in to `localStorage`.

## Provider Adapters
- OpenAI-compatible (NVIDIA, Groq, OpenAI, OpenRouter, Custom): `Authorization: Bearer <key>`, `/chat/completions`.
- Anthropic: `x-api-key` + `anthropic-version: 2023-06-01`, `/messages`, parse `content_block_delta`.
