/**
 * Token-bucket rate limiter, in memory and per client key (IP).
 * Good enough to stop one browser tab from burning API credits; a multi-instance
 * deployment would move the buckets to Redis or the platform's edge config.
 */
export function createRateLimiter({ capacity, refillPerSecond }: { capacity: number; refillPerSecond: number }) {
  const buckets = new Map<string, { tokens: number; updated: number }>();

  return function take(key: string, now = Date.now()): { ok: boolean; retryAfterSeconds: number } {
    const b = buckets.get(key) ?? { tokens: capacity, updated: now };
    b.tokens = Math.min(capacity, b.tokens + ((now - b.updated) / 1000) * refillPerSecond);
    b.updated = now;
    if (buckets.size > 5000) buckets.clear(); // crude memory cap
    if (b.tokens >= 1) {
      b.tokens -= 1;
      buckets.set(key, b);
      return { ok: true, retryAfterSeconds: 0 };
    }
    buckets.set(key, b);
    return { ok: false, retryAfterSeconds: Math.ceil((1 - b.tokens) / refillPerSecond) };
  };
}

/**
 * Client identity for rate limiting. Prefer headers the hosting platform sets
 * itself (Vercel overwrites these, so callers can't spoof them). The first
 * X-Forwarded-For entry is caller-controlled, so only the last hop, which our
 * own proxy appended, is used as a fallback.
 */
export function clientKey(headers: Headers): string {
  const trusted = headers.get('x-vercel-forwarded-for') || headers.get('x-real-ip');
  if (trusted) return trusted.split(',')[0].trim();
  const hops = headers.get('x-forwarded-for')?.split(',').map((h) => h.trim()).filter(Boolean);
  return hops?.length ? hops[hops.length - 1] : 'local';
}
