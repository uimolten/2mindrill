import { describe, expect, it } from 'vitest';
import { keysToMove } from '@/lib/keyMove';
import { shouldDraw } from '@/lib/three/pacing';
import { parseFeatures } from '@/lib/three/features';
import { LivePlay } from '@/lib/live/livePlay';
import { playById } from '@/lib/playbook';
import { draft, live } from './fixtures';

describe('movement keys', () => {
  it('lets the newer of two opposite keys win', () => {
    expect(keysToMove(['KeyA', 'KeyD'])).toEqual({ x: 0, y: 1 });
    expect(keysToMove(['KeyD', 'KeyA'])).toEqual({ x: 0, y: -1 });
    expect(keysToMove(['KeyW', 'ArrowDown'])).toEqual({ x: -1, y: 0 });
  });
  it('moves diagonals no faster and ignores other keys', () => {
    const d = keysToMove(['KeyW', 'KeyD'])!;
    expect(Math.hypot(d.x, d.y)).toBeCloseTo(1);
    expect(keysToMove(['Space'])).toBeNull();
  });
});

describe('steering', () => {
  const setUp = () => {
    const p = new LivePlay({ draft: draft(), play: playById('dagger'), state: live({ fieldPosition: 30 }), seed: 3 });
    p.snap();
    for (let i = 0; i < 50; i++) p.step(1 / 60, {});
    return p;
  };
  const until = (p: LivePlay, move: { x: number; y: number } | undefined, done: () => boolean) => {
    let n = 0;
    while (!done() && n < 200) {
      p.step(1 / 60, { move });
      n++;
    }
    return n / 60;
  };

  it('starts, reverses and stops quickly', () => {
    const p = setUp();
    const fast = p.qb.top * 0.78 * 0.8;
    expect(until(p, { x: 0, y: 1 }, () => p.qb.vy >= fast)).toBeLessThan(0.35);
    expect(until(p, { x: 0, y: -1 }, () => p.qb.vy <= -fast)).toBeLessThan(0.5);
    expect(until(p, undefined, () => Math.abs(p.qb.vy) < 0.3)).toBeLessThan(0.25);
  });
  it('never raises top speed', () => {
    const p = setUp();
    let best = 0;
    for (let i = 0; i < 90; i++) {
      p.step(1 / 60, { move: { x: 0, y: 1 } });
      best = Math.max(best, Math.hypot(p.qb.vx, p.qb.vy));
    }
    expect(best).toBeLessThanOrEqual(p.qb.top + 1e-6);
  });
});

describe('frame pacing', () => {
  /** Frames drawn per second on a screen of the given refresh rate, with a little timer jitter. */
  const drawn = (hz: number, idle = false, uncapped = false) => {
    let last = -1000;
    let n = 0;
    for (let i = 0; i < hz * 2; i++) {
      const now = (i * 1000) / hz + (i % 3) * 0.1;
      if (shouldDraw(now, last, { idle, uncapped })) {
        n++;
        last = now;
      }
    }
    return n / 2;
  };
  it('keeps every frame on ordinary screens and halves fast ones', () => {
    expect(drawn(60)).toBe(60);
    expect(drawn(75)).toBe(75);
    expect(drawn(120)).toBe(60);
    expect(drawn(144)).toBe(72);
    for (const hz of [165, 240]) expect(drawn(hz)).toBeLessThanOrEqual(83);
  });
  it('rests at 30 between plays, and can be turned off', () => {
    expect(drawn(60, true)).toBe(30);
    expect(drawn(120, true)).toBe(30);
    expect(drawn(144, false, parseFeatures('+uncapped').uncapped)).toBe(144);
    expect(parseFeatures('').uncapped).toBe(false);
  });
});
