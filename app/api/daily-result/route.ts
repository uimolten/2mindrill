import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { driveScore, isCurrentDay, percentile } from '@/lib/daily';
import { clientKey, createRateLimiter } from '@/lib/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const limit = createRateLimiter({ capacity: 10, refillPerSecond: 0.1 });

const Body = z.object({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  player: z.string().regex(/^[0-9a-f]{32}$/),
  won: z.boolean(),
  clockSeconds: z.number().int().min(0).max(119),
  fieldPosition: z.number().int().min(0).max(100),
});

const store = () => {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url, token } : null;
};

/** Runs Redis commands in order through the store's REST pipeline. */
async function redis(s: { url: string; token: string }, commands: (string | number)[][]): Promise<unknown[]> {
  const res = await fetch(`${s.url.replace(/\/$/, '')}/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${s.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(commands),
    cache: 'no-store',
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) throw new Error(`Store answered ${res.status}`);
  return ((await res.json()) as { result?: unknown; error?: string }[]).map((r) => {
    if (r.error) throw new Error(r.error);
    return r.result;
  });
}

/**
 * Records a daily drill result and ranks it against everyone else's that day. Only a
 * player's first score counts; sending it again just returns the current ranking.
 */
export async function POST(request: NextRequest) {
  const rl = limit(clientKey(request.headers));
  if (!rl.ok) return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } });
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success || !isCurrentDay(parsed.data.day)) return NextResponse.json({ error: 'Invalid result' }, { status: 400 });
  const s = store();
  if (!s) return NextResponse.json({ available: false });

  const { day, player, ...drive } = parsed.data;
  const key = `daily:${day}`;
  try {
    const [, , saved] = await redis(s, [['ZADD', key, 'NX', driveScore(drive), player], ['EXPIRE', key, 40 * 86400], ['ZSCORE', key, player]]);
    const score = Number(saved);
    const [below, same, total] = (await redis(s, [['ZCOUNT', key, '-inf', `(${score}`], ['ZCOUNT', key, score, score], ['ZCARD', key]])).map(Number);
    const others = total - 1;
    return NextResponse.json({ available: true, others, percentile: percentile(below, same - 1, others) });
  } catch (err) {
    console.error('Daily result store failed', err);
    return NextResponse.json({ available: false });
  }
}
