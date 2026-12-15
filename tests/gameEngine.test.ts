import { describe, expect, it } from 'vitest';
import {
  completionProbability, downAndDistance, formatClock, generateGaussianRandom, hailMaryCompletionFactor, playCompletionChance, processPlay,
  resolvePlay, simulateOutcome, yardLineLabel, yards,
} from '@/lib/gameEngine';
import { playById } from '@/lib/playbook';
import { mulberry32 } from '@/lib/rng';
import type { PlayOutcome } from '@/types/game';
import { defense, draft, live } from './fixtures';

const outcome = (over: Partial<PlayOutcome>): PlayOutcome => ({ playId: 'dagger', kind: 'catch', carrier: 'WR1', yards: 5, playSeconds: 5, outOfBounds: false, ...over });
const fixed = () => 0; // hurry-up rolls its minimum, 12 seconds

describe('generateGaussianRandom (Box-Muller)', () => {
  it('matches the requested mean and standard deviation', () => {
    const r = mulberry32(1);
    const xs = Array.from({ length: 20000 }, () => generateGaussianRandom(5, 3, r));
    const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
    const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length);
    expect(mean).toBeCloseTo(5, 1);
    expect(sd).toBeCloseTo(3, 1);
  });
});

describe('resolvePlay', () => {
  it('stops the clock on an incompletion and adds a down', () => {
    const { updatedState, lastPlay } = resolvePlay(live(), draft(), outcome({ kind: 'incomplete', yards: 0 }), fixed);
    expect(lastPlay.isComplete).toBe(false);
    expect(updatedState.clockSeconds).toBe(115);
    expect(updatedState.down).toBe(2);
    expect(updatedState.distance).toBe(10);
    expect(updatedState.fieldPosition).toBe(25);
  });

  it('runs the hurry-up clock after a play in bounds, not after one out of bounds', () => {
    expect(resolvePlay(live(), draft(), outcome({ yards: 4 }), fixed).updatedState.clockSeconds).toBe(120 - 5 - 12);
    expect(resolvePlay(live(), draft(), outcome({ yards: 4, outOfBounds: true }), fixed).updatedState.clockSeconds).toBe(115);
  });

  it('awards a first down and resets the chains', () => {
    const { updatedState, lastPlay } = resolvePlay(live(), draft(), outcome({ yards: 14 }), fixed);
    expect(lastPlay.isFirstDown).toBe(true);
    expect(updatedState.down).toBe(1);
    expect(updatedState.fieldPosition).toBe(39);
    expect(updatedState.lineOfGain).toBe(49);
  });

  it('ends the game on a touchdown', () => {
    const { updatedState, lastPlay } = resolvePlay(live({ fieldPosition: 98, distance: 2, lineOfGain: 100 }), draft(), outcome({ playId: 'inside_zone', kind: 'run', carrier: 'RB', yards: 2 }));
    expect(lastPlay.isTouchdown).toBe(true);
    expect(updatedState.gameStatus).toBe('WON');
    expect(updatedState.endReason).toBe('TOUCHDOWN');
    expect(updatedState.fieldPosition).toBe(100);
  });

  it('loses on an interception, a safety, a failed 4th down or the clock', () => {
    expect(resolvePlay(live(), draft(), outcome({ kind: 'interception', yards: 0 })).updatedState.endReason).toBe('INTERCEPTION');
    expect(resolvePlay(live({ fieldPosition: 4 }), draft(), outcome({ kind: 'sack', carrier: 'QB', yards: -6 })).updatedState.endReason).toBe('SAFETY');
    expect(resolvePlay(live({ down: 4, distance: 8 }), draft(), outcome({ kind: 'incomplete', yards: 0 })).updatedState.endReason).toBe('TURNOVER_ON_DOWNS');
    const late = resolvePlay(live({ clockSeconds: 10 }), draft(), outcome({ playId: 'inside_zone', kind: 'run', carrier: 'RB', yards: 3 }));
    expect(late.updatedState.clockSeconds).toBe(0);
    expect(late.updatedState.endReason).toBe('TIME_EXPIRED');
  });

  it('names the sack and the play in the description', () => {
    const sack = resolvePlay(live(), draft(), outcome({ kind: 'sack', carrier: 'QB', yards: -7 }));
    expect(sack.lastPlay.isSack).toBe(true);
    expect(sack.lastPlay.yardsGained).toBe(-7);
    expect(sack.lastPlay.description).toMatch(/SACKED/);
    expect(resolvePlay(live(), draft(), outcome({ yards: 6 })).lastPlay.description).toContain('Dagger');
  });
});

describe('simulateOutcome', () => {
  it('is reproducible with a seeded rng', () => {
    expect(processPlay(live(), draft(), 'dagger', mulberry32(99))).toEqual(processPlay(live(), draft(), 'dagger', mulberry32(99)));
  });

  it('caps run losses at 4 yards and never passes the goal line', () => {
    for (let s = 0; s < 300; s++) {
      const o = simulateOutcome(live({ fieldPosition: 95 }), draft(), 'stretch', mulberry32(s));
      expect(o.yards).toBeGreaterThanOrEqual(-4);
      expect(o.yards).toBeLessThanOrEqual(5);
    }
  });

  it('takes sacks, and a mobile QB escapes more of them', () => {
    const count = (mobility: number) => {
      const d = draft();
      d.qb = { ...d.qb!, attrs: { speed: 80, accuracy: 80, deepAccuracy: 80, arm: 80, mobility, catching: 30, elusiveness: 80, power: 55, routeRunning: 50 } };
      let sacks = 0;
      let scrambles = 0;
      for (let s = 0; s < 4000; s++) {
        const o = simulateOutcome(live(), d, 'four_verts', mulberry32(s));
        if (o.kind === 'sack') sacks++;
        if (o.kind === 'scramble') scrambles++;
      }
      return { sacks, scrambles };
    };
    const pocket = count(55);
    const runner = count(95);
    expect(pocket.sacks).toBeGreaterThan(runner.sacks);
    expect(runner.scrambles).toBeGreaterThan(pocket.scrambles);
  });

  it('completes short passes more often than deep ones, which go farther', () => {
    const stats = (id: 'slants' | 'four_verts') => {
      let done = 0;
      let gained = 0;
      for (let s = 0; s < 3000; s++) {
        const o = simulateOutcome(live(), draft(), id, mulberry32(s));
        if (o.kind === 'catch') {
          done++;
          gained += o.yards;
        }
      }
      return { rate: done / 3000, avg: gained / done };
    };
    const short = stats('slants');
    const deep = stats('four_verts');
    expect(short.rate).toBeGreaterThan(deep.rate);
    expect(deep.avg).toBeGreaterThan(short.avg * 2);
  });

  it('throws if the draft is incomplete', () => {
    expect(() => processPlay(live(), draft({ qb: null }), 'inside_zone')).toThrow();
  });
});

describe('completion odds', () => {
  it('averages QB and receiver and scales by the defense', () => {
    const d = draft();
    expect(completionProbability(d.qb!, d.wr1!, defense())).toBe(68);
    expect(completionProbability(d.qb!, d.wr1!, defense({ passDefRating: 0.5 }))).toBe(34);
  });

  it('rewards the QB\'s accuracy that season, and makes long Hail Marys long shots', () => {
    const d = draft();
    const sharp = { ...d, qb: { ...d.qb!, attrs: { speed: 60, accuracy: 94, deepAccuracy: 90, arm: 85, mobility: 60, catching: 30, elusiveness: 60, power: 55, routeRunning: 50 } } };
    const wild = { ...d, qb: { ...d.qb!, attrs: { ...sharp.qb.attrs, accuracy: 62, deepAccuracy: 60 } } };
    const at = { fieldPosition: 25 };
    expect(playCompletionChance(sharp, playById('dagger'), 'WR1', at)).toBeGreaterThan(playCompletionChance(wild, playById('dagger'), 'WR1', at));
    expect(playCompletionChance(sharp, playById('post_dig'), 'WR1', at)).toBeGreaterThan(playCompletionChance(wild, playById('post_dig'), 'WR1', at));
    expect(hailMaryCompletionFactor(75)).toBeLessThan(hailMaryCompletionFactor(30));
    expect(playCompletionChance(d, playById('hail_mary'), 'WR1', at)).toBeLessThan(15);
  });
});

describe('display helpers', () => {
  it('formats clock, field position, downs and yards', () => {
    expect(formatClock(120)).toBe('2:00');
    expect(formatClock(7)).toBe('0:07');
    expect(yardLineLabel(25)).toBe('OWN 25');
    expect(yardLineLabel(62)).toBe('OPP 38');
    expect(yardLineLabel(50)).toBe('50');
    expect(downAndDistance({ down: 3, distance: 4, fieldPosition: 40, lineOfGain: 44 })).toBe('3rd & 4');
    expect(downAndDistance({ down: 1, distance: 6, fieldPosition: 94, lineOfGain: 100 })).toBe('1st & Goal');
    expect(yards(1)).toBe('1 yard');
    expect(yards(-1)).toBe('-1 yard');
    expect(yards(12)).toBe('12 yards');
  });
});
