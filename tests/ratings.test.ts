import { describe, expect, it } from 'vitest';
import { parseProduction, rateAll, tierFor } from '@/lib/ratings';
import { HISTORICAL_PLAYERS } from '@/lib/data/historicalData';

describe('parseProduction', () => {
  it('reads yards and touchdowns from accolades', () => {
    expect(parseProduction('72 Rec • 1,265 Yds • 9 TD')).toEqual({ yards: 1265, tds: 9 });
    expect(parseProduction('1,845 Rush Yds • 12 TD')).toEqual({ yards: 1845, tds: 12 });
    expect(parseProduction('')).toEqual({ yards: 0, tds: 0 });
  });
});

describe('tierFor', () => {
  it('maps OVR to tiers at the boundaries', () => {
    expect(tierFor(99)).toBe('LEGEND');
    expect(tierFor(93)).toBe('LEGEND');
    expect(tierFor(92)).toBe('GOLD');
    expect(tierFor(85)).toBe('GOLD');
    expect(tierFor(84)).toBe('SILVER');
    expect(tierFor(73)).toBe('BRONZE');
  });
});

describe('rateAll', () => {
  it('rates every player between 55 and 99', () => {
    const rated = rateAll(HISTORICAL_PLAYERS);
    expect(rated).toHaveLength(HISTORICAL_PLAYERS.length);
    for (const p of rated) {
      expect(p.ovr).toBeGreaterThanOrEqual(55);
      expect(p.ovr).toBeLessThanOrEqual(99);
      expect(p.tier).toBe(tierFor(p.ovr!));
    }
  });
});

describe('season attributes', () => {
  it('gives a cannon a stronger arm and a runner more speed than a pocket passer', async () => {
    const { withAttributes } = await import('@/lib/attributes');
    const data = (await import('@/lib/data/nflverse_players.json')).default as unknown as import('@/types/game').Player[];
    const all = withAttributes(data);
    const get = (name: string, year: number) => all.find((p) => p.name === name && p.year === year)!.attrs!;
    const allen = get('Josh Allen', 2021);
    const mac = get('Mac Jones', 2021);
    const manning = get('Peyton Manning', 2015);
    expect(allen.arm - mac.arm).toBeGreaterThanOrEqual(6);
    expect(allen.speed - manning.speed).toBeGreaterThanOrEqual(15);
    expect(manning.arm).toBeLessThan(get('Peyton Manning', 2004).arm);
  });
});
