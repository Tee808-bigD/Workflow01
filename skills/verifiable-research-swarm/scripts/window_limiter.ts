// Standalone concurrency + gap + per-minute limiter with retry/backoff helpers.
// Defaults match the ResearchSwarm client: 2 concurrent, 500 ms gap, 25/min.

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(resolve, ms);
    if (signal) {
      signal.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          reject(new DOMException("Aborted", "AbortError"));
        },
        { once: true }
      );
    }
  });
}

export class WindowLimiter {
  private active = 0;
  private lastStart = 0;
  private timestamps: number[] = [];

  constructor(
    private maxConcurrent = 2,
    private minGapMs = 500,
    private maxPerMinute = 25
  ) {}

  async acquire(signal?: AbortSignal): Promise<() => void> {
    while (true) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const now = Date.now();
      this.timestamps = this.timestamps.filter((t) => now - t < 60_000);
      const gapOk = now - this.lastStart >= this.minGapMs;
      if (
        this.active < this.maxConcurrent &&
        this.timestamps.length < this.maxPerMinute &&
        gapOk
      ) {
        this.active += 1;
        this.lastStart = now;
        this.timestamps.push(now);
        return () => {
          this.active = Math.max(0, this.active - 1);
        };
      }
      await sleep(50, signal);
    }
  }
}

export type RetryOptions = {
  maxAttempts?: number;
  baseDelayMs?: number;
  signal?: AbortSignal;
  onRetry?: (info: { attempt: number; status: number; waitMs: number }) => void;
};

const RETRYABLE = new Set([420, 429, 500, 502, 503, 504]);

/** Retry only before a stream starts; adds 0-150 ms jitter to every wait. */
export async function retryFetch(
  input: RequestInfo | URL,
  init: RequestInit = {},
  opts: RetryOptions = {}
): Promise<Response> {
  const maxAttempts = opts.maxAttempts ?? 4;
  const baseDelayMs = opts.baseDelayMs ?? 700;
  let lastError: unknown;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (opts.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    try {
      const res = await fetch(input, { ...init, signal: opts.signal });
      if (!RETRYABLE.has(res.status) || attempt === maxAttempts - 1) return res;

      const retryAfter = Number(res.headers.get("Retry-After") || 0) * 1000;
      const waitMs =
        (retryAfter > 0 ? retryAfter : baseDelayMs * 2 ** attempt) +
        Math.floor(Math.random() * 150);
      opts.onRetry?.({ attempt: attempt + 1, status: res.status, waitMs });
      await sleep(waitMs, opts.signal);
    } catch (err) {
      lastError = err;
      if ((err as Error)?.name === "AbortError") throw err;
      if (attempt === maxAttempts - 1) throw err;
      const waitMs = baseDelayMs * 2 ** attempt + Math.floor(Math.random() * 150);
      await sleep(waitMs, opts.signal);
    }
  }
  throw lastError ?? new Error("retryFetch failed");
}
