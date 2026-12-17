import { describe, expect, it } from 'vitest';
import { DEAD_ZONE, stickOutput, stickToField, thumbOffset } from '@/lib/touchStick';
import { LivePlay } from '@/lib/live/livePlay';
import { playById } from '@/lib/playbook';
import { draft, live } from './fixtures';

describe('touch stick', () => {
  const R = 58;

  it('does nothing inside the dead zone', () => {
    expect(stickOutput(0, 0, R)).toEqual({ x: 0, y: 0 });
    const v = stickOutput(R * DEAD_ZONE * 0.99, 0, R);
    expect(Math.hypot(v.x, v.y)).toBe(0);
  });

  it('ramps from the dead zone to full and clamps past the rim', () => {
    const half = stickOutput(0, -R * (DEAD_ZONE + (1 - DEAD_ZONE) / 2), R);
    expect(half.x).toBeCloseTo(0, 9);
    expect(half.y).toBeCloseTo(0.5, 6);
    expect(stickOutput(0, -R, R).y).toBeCloseTo(1, 9);
    const past = stickOutput(-3 * R, 0, R);
    expect(past.x).toBeCloseTo(-1, 9);
    expect(Math.hypot(past.x, past.y)).toBeLessThanOrEqual(1 + 1e-9);
  });

  it('keeps diagonals unit length, not root two', () => {
    const d = stickOutput(R, -R, R);
    expect(Math.hypot(d.x, d.y)).toBeCloseTo(1, 9);
  });

  it('keeps the thumb on the base', () => {
    const t = thumbOffset(200, 0, R);
    expect(t).toEqual({ x: R, y: 0 });
    expect(thumbOffset(10, 5, R)).toEqual({ x: 10, y: 5 });
  });

  it('maps screen up to where the camera looks and screen right to its right', () => {
    const downfield = { x: 1, y: 0 };
    expect(stickToField({ x: 0, y: 1 }, downfield)).toEqual({ x: 1, y: 0 });
    const right = stickToField({ x: 1, y: 0 }, downfield);
    expect(right.x).toBeCloseTo(0, 9);
    expect(right.y).toBeCloseTo(1, 9);
    // A camera looking across the field toward +y: up is +y, right is back toward the own goal line
    const across = stickToField({ x: 1, y: 0 }, { x: 0, y: 1 });
    expect(across.x).toBeCloseTo(-1, 9);
  });

  it('moves the QB and throws in the same frame (stick and receiver button at once)', () => {
    const p = new LivePlay({ draft: draft(), play: playById('dagger'), state: live(), seed: 7 });
    p.snap();
    for (let f = 0; f < 90; f++) p.step(1 / 60, {});
    expect(p.canThrow()).toBe(true);
    const y0 = p.qb.y;
    const move = stickToField(stickOutput(R, 0, R), { x: 1, y: 0 });
    for (let f = 0; f < 12; f++) p.step(1 / 60, { move });
    expect(p.qb.y).toBeGreaterThan(y0 + 0.2);
    // Still holding the stick, the receiver button throws
    const r = p.actors.get('wr1')!;
    p.step(1 / 60, { move, aim: { x: r.x + 3, y: r.y }, throw: true });
    for (let f = 0; f < 30; f++) p.step(1 / 60, { move });
    expect(p.canThrow()).toBe(false);
    expect(p.ball.mode === 'air' || p.ball.holder !== 'qb').toBe(true);
  });
});
