export class WindowLimiter {
  private active = 0;
  private timestamps: number[] = [];

  constructor(
    private maxConcurrent = 2,
    private minGapMs = 500,
    private maxPerMin = 25
  ) {}

  async run<T>(fn: () => Promise<T>): Promise<T> {
    while (this.active >= this.maxConcurrent) {
      await new Promise((r) => setTimeout(r, 80));
    }
    const now = Date.now();
    this.timestamps = this.timestamps.filter((t) => now - t < 60_000);
    if (this.timestamps.length >= this.maxPerMin) {
      const wait = 60_000 - (now - this.timestamps[0]) + 100;
      await new Promise((r) => setTimeout(r, wait));
    }
    this.active++;
    this.timestamps.push(Date.now());
    try {
      return await fn();
    } finally {
      this.active--;
      await new Promise((r) => setTimeout(r, this.minGapMs));
    }
  }
}

export async function fetchWithRetry(
  url: string,
  init: RequestInit,
  { maxRetries = 4, baseDelay = 1500, maxDelay = 30000 } = {}
) {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const res = await fetch(url, init);
    if (res.ok) return res;
    if (![420, 429, 500, 502, 503, 504].includes(res.status) || attempt === maxRetries) {
      return res;
    }
    const retryAfter = res.headers.get("retry-after");
    const exp = Math.min(maxDelay, baseDelay * 2 ** attempt);
    const jitter = Math.floor(Math.random() * 800);
    const delay = retryAfter ? Number(retryAfter) * 1000 : exp + jitter;
    await new Promise((r) => setTimeout(r, delay));
  }
  throw new Error("Unreachable");
}
