import { describe, expect, it } from 'vitest';
import { DEFENSE, OFFENSE, PlayScript, buildPlayScript, sampleTrack } from '@/lib/playAnimation';
import { processPlay } from '@/lib/gameEngine';
import { PLAY_IDS } from '@/lib/playbook';
import type { PlayResult } from '@/types/game';
import { mulberry32 } from '@/lib/rng';
import { draft, live } from './fixtures';

describe('buildPlayScript', () => {
  it('animates all 22 players plus the ball with sorted keyframes', () => {
    const { lastPlay } = processPlay(live(), draft(), 'dagger', mulberry32(3));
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
      const { lastPlay, updatedState } = processPlay(live(), draft(), s % 2 ? 'inside_zone' : 'post_dig', mulberry32(s));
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

const play = (over: Partial<PlayResult>): PlayResult => ({
  playType: 'PASS',
  targetSlot: 'WR1',
  startFieldPosition: 30,
  targetPlayerName: 'Test',
  yardsGained: 12,
  isComplete: true,
  timeElapsedSeconds: 6,
  isTouchdown: false,
  isFirstDown: true,
  isTurnoverOnDowns: false,
  description: '',
  callIntensity: 'MEDIUM',
  ...over,
});

const track = (s: PlayScript, id: string) => s.tracks.find((t) => t.id === id)!;
const at = (s: PlayScript, id: string, t: number) => sampleTrack(track(s, id), t);
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

/** Fastest speed (yd/s) between consecutive keyframes of a track. */
const topSpeed = (s: PlayScript, id: string) => {
  const tr = track(s, id);
  let m = 0;
  for (let i = 1; i < tr.times.length; i++) {
    const dt = (tr.times[i] - tr.times[i - 1]) * s.duration;
    if (dt > 1e-9) m = Math.max(m, Math.hypot(tr.xs[i] - tr.xs[i - 1], tr.ys[i] - tr.ys[i - 1]) / dt);
  }
  return m;
};

/** A spread of engine plays: runs and passes to every slot from all over the field. */
const enginePlays = () => {
  return Array.from({ length: 270 }, (_, s) => processPlay(live({ fieldPosition: 20 + (s % 60) }), draft(), PLAY_IDS[s % PLAY_IDS.length], mulberry32(s)).lastPlay);
};
const fixtures = [
  play({ playType: 'RUN', targetSlot: 'RB', yardsGained: 4 }),
  play({ playType: 'RUN', targetSlot: 'RB', yardsGained: -3 }),
  play({ playType: 'RUN', targetSlot: 'RB', yardsGained: 40 }),
  play({ playType: 'RUN', targetSlot: 'RB', startFieldPosition: 80, isTouchdown: true, yardsGained: 20 }),
  play({}),
  play({ targetSlot: 'WR2', yardsGained: 35 }),
  play({ targetSlot: 'TE', yardsGained: 8 }),
  play({ isComplete: false, yardsGained: 0 }),
  play({ isHailMary: true, startFieldPosition: 50, isTouchdown: true, yardsGained: 50 }),
];
const CAP: Record<string, number> = { DL: 6.5, LB: 7.5, DB: 8.5 };
const ROLES: Record<string, 'DL' | 'LB' | 'DB'> = { de1: 'DL', dt1: 'DL', dt2: 'DL', de2: 'DL', lb1: 'LB', lb2: 'LB', lb3: 'LB', cb1: 'DB', cb2: 'DB', s1: 'DB', s2: 'DB' };
/** The defender closest to the ball carrier at the tackle. */
function pickTackler(s: PlayScript): string | null {
  const tT = s.events.tackleT;
  if (tT === undefined || !s.carrierId) return null;
  const c = at(s, s.carrierId, tT);
  let best: string | null = null;
  let bd = Infinity;
  for (const id of DEFENSE) {
    const d = dist(at(s, id, tT), c);
    if (d < bd) {
      bd = d;
      best = id;
    }
  }
  return best;
}

describe('defensive pursuit', () => {
  const scripts = [...enginePlays(), ...fixtures].map(buildPlayScript);

  it('never moves a defender faster than a real player can run', () => {
    for (const s of scripts) {
      const over = DEFENSE.filter((id) => topSpeed(s, id) > CAP[ROLES[id]] + 0.05);
      DEFENSE.forEach((id) => expect(topSpeed(s, id)).toBeLessThan(9.5));
      // Only the man making the tackle may find a little extra in his last strides
      expect(over.length).toBeLessThanOrEqual(1);
    }
  });

  it('never moves the ball carrier faster than ~9.5 yd/s', () => {
    for (const s of scripts) if (s.carrierId && s.duration < 8) expect(topSpeed(s, s.carrierId)).toBeLessThan(9.5);
  });

  it('puts the tackler on the ball carrier at the tackle', () => {
    let tackles = 0;
    for (const s of scripts) {
      const id = pickTackler(s);
      if (!id) continue;
      tackles++;
      expect(dist(at(s, id, s.events.tackleT!), at(s, s.carrierId!, s.events.tackleT!))).toBeLessThan(1.5);
    }
    expect(tackles).toBeGreaterThan(50);
  });

  it('leaves most of the defense trailing on a long run or a touchdown', () => {
    for (const p of [play({ playType: 'RUN', targetSlot: 'RB', yardsGained: 40 }), play({ isTouchdown: true, yardsGained: 70 }), fixtures[3]]) {
      const s = buildPlayScript(p);
      const c = at(s, s.carrierId!, 1);
      const d = DEFENSE.map((id) => dist(at(s, id, 1), c));
      expect(d.filter((x) => x < 3).length).toBeLessThanOrEqual(3);
      expect(d.filter((x) => x > 10).length).toBeGreaterThanOrEqual(3);
    }
  });

  it('keeps everyone in their assignment until the ball is thrown', () => {
    const s = buildPlayScript(play({}));
    const S = 30;
    const t = s.events.releaseT!;
    (['de1', 'dt1', 'dt2', 'de2'] as const).forEach((id) => {
      // Engaged with the line: a yard or two of push, nowhere near the QB
      expect(at(s, id, t).x).toBeGreaterThan(S - 3);
      expect(at(s, id, t).x).toBeLessThan(S + 1.5);
    });
    (['lb1', 'lb2', 'lb3'] as const).forEach((id) => expect(at(s, id, t).x).toBeGreaterThan(S + 4));
    (['s1', 's2'] as const).forEach((id) => expect(at(s, id, t).x).toBeGreaterThan(S + 12));
    expect(dist(at(s, 'cb1', t), at(s, 'wr1', t))).toBeLessThan(5);
    expect(dist(at(s, 'cb2', t), at(s, 'wr2', t))).toBeLessThan(5);
  });
});

describe('play timing', () => {
  it('keeps the classic timing on short plays', () => {
    expect(buildPlayScript(play({ playType: 'RUN', targetSlot: 'RB', yardsGained: 4 })).duration).toBeCloseTo(2.3);
    expect(buildPlayScript(play({ targetSlot: 'TE', yardsGained: 8 })).duration).toBeCloseTo(2.7);
  });

  it('stretches long plays instead of speeding up the ball carrier', () => {
    const run = buildPlayScript(play({ playType: 'RUN', targetSlot: 'RB', yardsGained: 40 }));
    expect(run.duration).toBeGreaterThan(5);
    expect(run.duration).toBeLessThanOrEqual(8);
    // The handoff still happens at the same moment after the snap
    expect(run.events.handoffT! * run.duration).toBeCloseTo(0.16 * 2.3, 1);
    const deep = buildPlayScript(play({ yardsGained: 35 }));
    expect(deep.events.releaseT! * deep.duration).toBeGreaterThan(1.1);
    expect(deep.events.catchT! * deep.duration - deep.events.releaseT! * deep.duration).toBeGreaterThan(0.8);
    for (const p of [play({ isTouchdown: true, yardsGained: 99, startFieldPosition: 5, playType: 'RUN', targetSlot: 'RB' })]) {
      expect(buildPlayScript(p).duration).toBeLessThanOrEqual(8);
    }
  });
});
