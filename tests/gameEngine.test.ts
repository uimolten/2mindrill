import { describe, expect, it } from 'vitest';
import {
  completionProbability, downAndDistance, formatClock, generateGaussianRandom, processPlay, yardLineLabel, yards,
} from '@/lib/gameEngine';
import { mulberry32 } from '@/lib/rng';
import { defense, draft, live, seq } from './fixtures';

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

describe('processPlay', () => {
  it('is reproducible with a seeded rng', () => {
    const a = processPlay(live(), draft(), 'PASS', 'WR1', mulberry32(99));
    const b = processPlay(live(), draft(), 'PASS', 'WR1', mulberry32(99));
    expect(a).toEqual(b);
  });

  it('stops the clock 5 seconds on an incompletion and adds a down', () => {
    // roll 0.99 * 100 = 99 > completion probability -> incomplete
    const { updatedState, lastPlay } = processPlay(live(), draft(), 'PASS', 'TE', seq(0.99));
    expect(lastPlay.isComplete).toBe(false);
    expect(updatedState.clockSeconds).toBe(115);
    expect(updatedState.down).toBe(2);
    expect(updatedState.distance).toBe(10);
    expect(updatedState.fieldPosition).toBe(25);
  });

  it('awards a first down and resets the chains', () => {
    // complete (roll 0), gaussian with u1 tiny -> big positive gain
    const { updatedState, lastPlay } = processPlay(live(), draft(), 'PASS', 'WR1', seq(0, 0.05, 0.0001, 0.5));
    expect(lastPlay.isComplete).toBe(true);
    expect(lastPlay.yardsGained).toBeGreaterThanOrEqual(10);
    expect(updatedState.down).toBe(1);
    expect(updatedState.distance).toBe(Math.min(10, 100 - updatedState.fieldPosition));
  });

  it('ends the game on a touchdown', () => {
    const { updatedState, lastPlay } = processPlay(live({ fieldPosition: 98, distance: 2, lineOfGain: 100 }), draft(), 'RUN', undefined, seq(0.9, 0.0001, 0.5));
    expect(lastPlay.isTouchdown).toBe(true);
    expect(updatedState.gameStatus).toBe('WON');
    expect(updatedState.endReason).toBe('TOUCHDOWN');
    expect(updatedState.fieldPosition).toBe(100);
  });

  it('turns it over on downs after a failed 4th down', () => {
    const { updatedState } = processPlay(live({ down: 4, distance: 8 }), draft(), 'PASS', 'WR2', seq(0.99));
    expect(updatedState.gameStatus).toBe('LOST');
    expect(updatedState.endReason).toBe('TURNOVER_ON_DOWNS');
  });

  it('loses when time expires', () => {
    const { updatedState } = processPlay(live({ clockSeconds: 10 }), draft(), 'RUN', undefined, seq(0.5));
    expect(updatedState.clockSeconds).toBe(0);
    expect(updatedState.gameStatus).toBe('LOST');
    expect(updatedState.endReason).toBe('TIME_EXPIRED');
  });

  it('caps run losses at 4 yards', () => {
    for (let s = 0; s < 200; s++) {
      const { lastPlay } = processPlay(live(), draft(), 'RUN', undefined, mulberry32(s));
      expect(lastPlay.yardsGained).toBeGreaterThanOrEqual(-4);
    }
  });

  it('throws if the draft is incomplete', () => {
    expect(() => processPlay(live(), draft({ qb: null }), 'RUN')).toThrow();
  });
});

describe('completionProbability', () => {
  it('averages QB and receiver and scales by the defense', () => {
    const d = draft();
    expect(completionProbability(d.qb!, d.wr1!, defense())).toBe(68);
    expect(completionProbability(d.qb!, d.wr1!, defense({ passDefRating: 0.5 }))).toBe(34);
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

describe('situational completion odds', () => {
  it('penalizes deep shots and long Hail Marys', async () => {
    const { situationalCompletionProbability, DESPERATION_COMPLETION_FACTOR, hailMaryCompletionFactor } = await import('@/lib/gameEngine');
    const d = draft();
    const base = situationalCompletionProbability(d.qb!, d.wr1!, d.defense!, { clockSeconds: 90, fieldPosition: 25 });
    expect(situationalCompletionProbability(d.qb!, d.wr1!, d.defense!, { clockSeconds: 25, fieldPosition: 40 })).toBeCloseTo(base * DESPERATION_COMPLETION_FACTOR);
    expect(hailMaryCompletionFactor(75)).toBeLessThan(hailMaryCompletionFactor(30));
    expect(situationalCompletionProbability(d.qb!, d.wr1!, d.defense!, { clockSeconds: 4, fieldPosition: 25 })).toBeLessThan(base * 0.2);
  });
});
