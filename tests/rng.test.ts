import { describe, expect, it } from 'vitest';
import { hashString, mulberry32 } from '@/lib/rng';

describe('mulberry32', () => {
  it('is deterministic for a seed', () => {
    const a = mulberry32(42), b = mulberry32(42);
    expect(Array.from({ length: 5 }, a)).toEqual(Array.from({ length: 5 }, b));
  });

  it('stays in [0, 1) and is roughly uniform', () => {
    const r = mulberry32(7);
    let sum = 0;
    for (let i = 0; i < 20000; i++) {
      const v = r();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
      sum += v;
    }
    expect(sum / 20000).toBeCloseTo(0.5, 1);
  });
});

describe('hashString', () => {
  it('is stable and spreads nearby inputs', () => {
    expect(hashString('2026-12-12')).toBe(hashString('2026-12-12'));
    expect(hashString('2026-12-12')).not.toBe(hashString('2026-12-13'));
  });
});
