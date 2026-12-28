import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { driveScore, isCurrentDay, ordinal, percentile, rankIn, simulatedField } from '@/lib/daily';
import { loadDaily, playerId, restoreDaily, saveDaily, todayKey, updateDaily } from '@/lib/dailyStore';
import { HISTORICAL_DEFENSES } from '@/lib/data/historicalData';
import { DefenseSchema } from '@/lib/ai/schemas';
import { KNOWN_TEAMS } from '@/lib/three/uniforms';
import { POST } from '@/app/api/daily-result/route';
import { draft, live } from './fixtures';

describe('daily score and rank', () => {
  it('puts any touchdown above any drive that came up short', () => {
    expect(driveScore({ won: true, clockSeconds: 0, fieldPosition: 100 })).toBeGreaterThan(driveScore({ won: false, clockSeconds: 90, fieldPosition: 99 }));
    expect(driveScore({ won: false, clockSeconds: 0, fieldPosition: 10 })).toBe(0);
  });
  it('counts ties as half', () => {
    expect(percentile(3, 2, 8)).toBe(50);
    expect(rankIn([0, 100, 200, 300], 1000)).toBe(100);
    expect([1, 2, 3, 11, 12, 13, 21, 82, 100].map(ordinal)).toEqual(['1st', '2nd', '3rd', '11th', '12th', '13th', '21st', '82nd', '100th']);
  });
  it('gives everyone the same simulated field on the same day', () => {
    expect(simulatedField(draft(), '2026-01-05', 50)).toEqual(simulatedField(draft(), '2026-01-05', 50));
  });
  it('accepts today anywhere in the world and nothing else', () => {
    const now = Date.parse('2026-06-10T12:00:00Z');
    expect(['2026-06-08', '2026-06-10', '2026-06-12', 'nope'].map((d) => isCurrentDay(d, now))).toEqual([false, true, false, false]);
    expect(isCurrentDay('2026-06-11', Date.parse('2026-06-10T10:30:00Z'))).toBe(true);
    expect(isCurrentDay('2026-06-09', Date.parse('2026-06-10T11:30:00Z'))).toBe(true);
  });
});

describe('one try a day', () => {
  beforeEach(() => {
    const m = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) });
  });
  afterEach(() => vi.unstubAllGlobals());
  const start = (over = {}) => saveDaily({ day: '2026-01-05', draft: draft(), game: live(over), snap: null });

  it('resumes the same day and starts over the next', () => {
    start();
    expect(restoreDaily('2026-01-05')!.game.down).toBe(1);
    expect(loadDaily('2026-01-06')).toBeNull();
    expect(todayKey(new Date(2026, 0, 5))).toBe('2026-01-05');
    expect(playerId()).toBe(playerId());
  });
  it('charges a down for leaving mid-play, once, and keeps an interception', () => {
    start();
    updateDaily('2026-01-05', { snap: { playId: 'dagger', picked: false } });
    expect(restoreDaily('2026-01-05')!.game.down).toBe(2);
    expect(restoreDaily('2026-01-05')!.game.down).toBe(2);
    updateDaily('2026-01-05', { snap: { playId: 'dagger', picked: true } });
    expect(restoreDaily('2026-01-05')!.game.endReason).toBe('INTERCEPTION');
    updateDaily('2026-01-05', { game: live() });
    expect(loadDaily('2026-01-05')!.game.gameStatus).toBe('LOST');
  });
});

describe('daily result API', () => {
  const day = new Date().toISOString().slice(0, 10);
  const post = (n: number, fieldPosition: number, ip = `${n}`) =>
    POST(new NextRequest('http://x/api/daily-result', { method: 'POST', headers: { 'x-real-ip': ip }, body: JSON.stringify({ day, player: n.toString(16).padStart(32, '0'), won: false, clockSeconds: 0, fieldPosition }) })).then((r) => r.json());
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('says so when no store is connected', async () => {
    vi.stubEnv('KV_REST_API_URL', '');
    vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
    expect(await post(1, 50)).toEqual({ available: false });
  });
  it('keeps the first score and ranks against the others', async () => {
    vi.stubEnv('KV_REST_API_URL', 'https://store.test');
    vi.stubEnv('KV_REST_API_TOKEN', 't');
    const set = new Map<string, number>();
    const run = ([c, , ...a]: string[]) => {
      if (c === 'ZADD') return set.has(a[2]) ? 0 : (set.set(a[2], Number(a[1])), 1);
      if (c === 'ZSCORE') return String(set.get(a[0]));
      if (c === 'ZCARD') return set.size;
      if (c === 'ZCOUNT') return [...Array.from(set.values())].filter((v) => (a[0] === '-inf' ? v < Number(a[1].slice(1)) : v === Number(a[0]))).length;
      return 1;
    };
    vi.stubGlobal('fetch', async (_: string, init: RequestInit) => Response.json((JSON.parse(init.body as string) as string[][]).map((c) => ({ result: run(c) }))));
    await post(1, 30);
    await post(2, 40);
    await post(3, 60);
    expect(await post(4, 50)).toEqual({ available: true, others: 3, percentile: 67 });
    expect(await post(4, 99)).toEqual({ available: true, others: 3, percentile: 67 });
  });
});

describe('historic defenses', () => {
  it('are all complete, distinct and dressed', () => {
    expect(HISTORICAL_DEFENSES.length).toBe(20);
    expect(new Set(HISTORICAL_DEFENSES.map((d) => d.id)).size).toBe(20);
    for (const d of HISTORICAL_DEFENSES) {
      expect(DefenseSchema.safeParse(d).success, d.id).toBe(true);
      expect(KNOWN_TEAMS).toContain(d.abbr);
      const c = d.scheme!.coverage;
      expect(c.man + c.cover2 + c.cover3).toBeCloseTo(1);
    }
  });
});
