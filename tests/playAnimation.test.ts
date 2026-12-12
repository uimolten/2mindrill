import { describe, expect, it } from 'vitest';
import { DEFENSE, OFFENSE, buildPlayScript, sampleTrack } from '@/lib/playAnimation';
import { processPlay } from '@/lib/gameEngine';
import { mulberry32 } from '@/lib/rng';
import { draft, live } from './fixtures';

describe('buildPlayScript', () => {
  it('animates all 22 players plus the ball with sorted keyframes', () => {
    const { lastPlay } = processPlay(live(), draft(), 'PASS', 'WR1', mulberry32(3));
    const script = buildPlayScript(lastPlay);
    expect(script.tracks).toHaveLength(OFFENSE.length + DEFENSE.length + 1);
    for (const t of script.tracks) {
      expect(t.times.length).toBe(t.xs.length);
      for (let i = 1; i < t.times.length; i++) expect(t.times[i]).toBeGreaterThanOrEqual(t.times[i - 1]);
    }
    expect(script.duration).toBeGreaterThan(1);
  });

  it('ends the ball carrier at the spot the engine reported', () => {
    for (let s = 0; s < 40; s++) {
      const { lastPlay, updatedState } = processPlay(live(), draft(), s % 2 ? 'RUN' : 'PASS', 'TE', mulberry32(s));
      if (lastPlay.playType === 'PASS' && !lastPlay.isComplete) continue;
      const script = buildPlayScript(lastPlay);
      const carrier = script.tracks.find((t) => t.id === script.carrierId)!;
      expect(sampleTrack(carrier, 1).x).toBeCloseTo(updatedState.fieldPosition, 0);
    }
  });
});

describe('sampleTrack', () => {
  it('interpolates linearly and clamps outside the range', () => {
    const track = { id: 'x', kind: 'off' as const, times: [0, 1], xs: [0, 10], ys: [0, 20], zs: [0, 0] };
    expect(sampleTrack(track, 0.5)).toEqual({ x: 5, y: 10, z: 0 });
    expect(sampleTrack(track, -1).x).toBe(0);
    expect(sampleTrack(track, 2).x).toBe(10);
  });
});
