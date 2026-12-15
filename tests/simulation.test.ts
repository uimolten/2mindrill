import { describe, expect, it } from 'vitest';
import { CALL_IDS, evaluateCalls, simulateDrive, toEstimate, winProbability } from '@/lib/simulation';
import { mulberry32 } from '@/lib/rng';
import { defense, draft, live } from './fixtures';

describe('toEstimate', () => {
  it('computes the binomial standard error', () => {
    const e = toEstimate(250, 1000);
    expect(e.wp).toBe(0.25);
    expect(e.se).toBeCloseTo(Math.sqrt((0.25 * 0.75) / 1000), 10);
  });
});

describe('simulateDrive', () => {
  it('always terminates', () => {
    for (let s = 0; s < 300; s++) {
      expect(typeof simulateDrive(live(), draft(), mulberry32(s)).won).toBe('boolean');
    }
  });
});

describe('winProbability', () => {
  it('returns certainty for finished games', () => {
    expect(winProbability(live({ gameStatus: 'WON' }), draft()).wp).toBe(1);
    expect(winProbability(live({ gameStatus: 'LOST' }), draft()).wp).toBe(0);
  });

  it('is deterministic for the same situation and seed', () => {
    const a = winProbability(live(), draft(), { trials: 300, seed: 5 });
    const b = winProbability(live(), draft(), { trials: 300, seed: 5 });
    expect(a).toEqual(b);
  });

  it('is higher closer to the end zone', () => {
    const far = winProbability(live({ fieldPosition: 25 }), draft(), { trials: 800, seed: 1 });
    const near = winProbability(live({ fieldPosition: 90, lineOfGain: 100 }), draft(), { trials: 800, seed: 1 });
    expect(near.wp).toBeGreaterThan(far.wp);
  });

  it('is lower against a tougher defense', () => {
    const soft = winProbability(live(), draft({ defense: defense({ passDefRating: 1.15, runDefRating: 1.15 }) }), { trials: 1500, seed: 3 });
    const elite = winProbability(live(), draft({ defense: defense({ passDefRating: 0.82, runDefRating: 0.85 }) }), { trials: 1500, seed: 3 });
    expect(soft.wp).toBeGreaterThan(elite.wp);
  });

  // Regression test for a balance bug the model found: deep shots and Hail Marys
  // used to be so strong that stalling to 0:05 beat playing the drive.
  it('never rewards running out the clock', () => {
    const at = (clockSeconds: number) => winProbability(live({ clockSeconds }), draft(), { trials: 3000, seed: 2 }).wp;
    expect(at(120)).toBeGreaterThan(at(20));
    expect(at(120)).toBeGreaterThan(at(5));
  });
});

describe('evaluateCalls', () => {
  it('scores every call and picks the max', () => {
    const ev = evaluateCalls(live(), draft(), { trials: 300, seed: 9 });
    expect(ev.calls.map((c) => c.call)).toEqual(CALL_IDS);
    const max = Math.max(...ev.calls.map((c) => c.wp));
    expect(ev.calls.find((c) => c.call === ev.best)!.wp).toBe(max);
    for (const c of ev.calls) {
      expect(c.wp).toBeGreaterThanOrEqual(0);
      expect(c.wp).toBeLessThanOrEqual(1);
      expect(c.n).toBe(300);
    }
  });

  it('prefers passing when there is no time to run', () => {
    // 8 seconds left at the 20: a run that stays in bounds burns the hurry-up time and ends the game
    const ev = evaluateCalls(live({ clockSeconds: 8, fieldPosition: 80, lineOfGain: 90 }), draft(), { trials: 400, seed: 4 });
    const wp = (id: string) => ev.calls.find((c) => c.call === id)!.wp;
    expect(wp('inside_zone')).toBeLessThan(wp('dagger'));
    expect(ev.best).not.toBe('inside_zone');
  });

  it('can be limited to a subset of calls', () => {
    const ev = evaluateCalls(live(), draft(), { trials: 100, calls: ['slants'] });
    expect(ev.calls).toHaveLength(1);
    expect(ev.best).toBe('slants');
  });
});
