import { describe, expect, it } from 'vitest';
import players from '@/lib/data/nflverse_players.json';
import { withAttributes } from '@/lib/attributes';
import { rateAll } from '@/lib/ratings';
import { Position, accelOf, topSpeed } from '@/lib/live/livePlay';
import { flightTime, maxThrow, throwSpeed } from '@/lib/live/throw';
import type { Player } from '@/types/game';

const ALL = withAttributes(rateAll(players as unknown as Player[]));
const seasons = (name: string) => ALL.filter((p) => p.name === name);
const has = (...names: string[]) => names.every((n) => seasons(n).length > 0);
const posOf = (p: Player): Position => (p.position === 'QB' ? 'QB' : p.position === 'TE' ? 'TE' : p.position === 'RB' ? 'RB' : 'WR');
const top = (p: Player) => topSpeed(posOf(p), p.attrs!.speed);
const range = (p: Player) => maxThrow(p.attrs!.arm);
const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
const pct = (xs: number[], q: number) => [...xs].sort((a, b) => a - b)[Math.floor(q * (xs.length - 1))];

describe('physical ratings in the live game', () => {
  it.runIf(has('Josh Allen', 'Peyton Manning'))('moves Josh Allen faster than Peyton Manning in every season', () => {
    const allen = seasons('Josh Allen').map(top);
    const peyton = seasons('Peyton Manning').map(top);
    expect(Math.min(...allen)).toBeGreaterThan(Math.max(...peyton));
    expect(mean(peyton)).toBeLessThan(6.9);
    expect(mean(peyton)).toBeGreaterThan(6.1);
    expect(mean(allen)).toBeGreaterThan(7.7);
    expect(mean(allen)).toBeLessThan(8.7);
    // ...and he gets there sooner
    expect(accelOf(seasons('Josh Allen')[0].attrs!.speed)).toBeGreaterThan(accelOf(seasons('Peyton Manning')[0].attrs!.speed));
  });

  it.runIf(has('Josh Allen', 'Mac Jones'))('gives Josh Allen a longer, faster throw than Mac Jones', () => {
    const allen = seasons('Josh Allen');
    const mac = seasons('Mac Jones');
    expect(Math.min(...allen.map(range))).toBeGreaterThan(Math.max(...mac.map(range)));
    expect(mean(allen.map(range))).toBeGreaterThan(64);
    expect(mean(mac.map(range))).toBeLessThan(60);
    // The same 40-yard throw hangs longer off the weaker arm
    expect(flightTime(40, mac[0].attrs!.arm)).toBeGreaterThan(flightTime(40, allen[0].attrs!.arm));
  });

  it.runIf(has('Peyton Manning'))('takes some arm away late in a long career', () => {
    const peyton = seasons('Peyton Manning').sort((a, b) => a.year - b.year);
    expect(peyton[peyton.length - 1].attrs!.arm).toBeLessThan(peyton[0].attrs!.arm);
  });

  it('spreads speeds and arms across the whole pool', () => {
    const by = (pos: Position) => ALL.filter((p) => posOf(p) === pos);
    const qbs = by('QB');
    const qbTop = qbs.map(top);
    expect(pct(qbTop, 0.05)).toBeLessThan(6.6);
    expect(pct(qbTop, 0.95)).toBeGreaterThan(8);
    expect(Math.max(...qbTop)).toBeLessThanOrEqual(9);
    for (const pos of ['RB', 'WR'] as Position[]) {
      const s = by(pos).map(top);
      expect(pct(s, 0.02)).toBeLessThan(8);
      expect(pct(s, 0.98)).toBeGreaterThan(9);
      expect(Math.min(...s)).toBeGreaterThanOrEqual(7);
      expect(Math.max(...s)).toBeLessThanOrEqual(9.7);
    }
    const te = by('TE').map(top);
    expect(pct(te, 0.05)).toBeLessThan(7.5);
    expect(pct(te, 0.95)).toBeGreaterThan(8.2);
    const arms = qbs.map(range);
    expect(pct(arms, 0.05)).toBeLessThan(55);
    expect(pct(arms, 0.95)).toBeGreaterThan(67);
  });

  it('throws harder and farther with a stronger arm', () => {
    expect(maxThrow(70)).toBeGreaterThan(50);
    expect(maxThrow(70)).toBeLessThan(55);
    expect(maxThrow(92)).toBeGreaterThan(70);
    expect(throwSpeed(92)).toBeGreaterThan(throwSpeed(70) + 4);
    // A throw near the edge of his range is lofted: it hangs disproportionately long
    expect(flightTime(50, 70) / flightTime(25, 70)).toBeGreaterThan(flightTime(50, 92) / flightTime(25, 92));
  });
});
