import { PlayResult } from '@/types/game';

/**
 * Turns an engine PlayResult into keyframe tracks for every player and the ball.
 *
 * Coordinates are in yards: x is distance from your own goal line (0-100, end zone
 * beyond), y is lateral offset from the middle of the field (negative = far side),
 * z is height off the turf. The renderer maps yards to pixels.
 *
 * The engine decides *what* happened (yards, completion); this module only decides
 * how it looks, so it is fully deterministic for a given play.
 */

export type Kind = 'off' | 'def' | 'ball';
export interface Waypoint { t: number; x: number; y: number; z?: number }
export interface Track {
  id: string;
  kind: Kind;
  label?: string;
  times: number[];
  xs: number[];
  ys: number[];
  zs: number[];
}
export interface PlayScript {
  duration: number; // seconds
  tracks: Track[];
  carrierId: string | null; // who has the ball at the end
  cameraFrom: number; // yard line the camera starts on
  cameraTo: number; // yard line the camera ends on
  /** Normalized times of the moments the 3D field animates (snap is t = 0). */
  events: PlayEvents;
}

export interface PlayEvents {
  playType: 'RUN' | 'PASS';
  /** QB hands the ball to the RB. */
  handoffT?: number;
  /** QB releases the pass. */
  releaseT?: number;
  /** Ball reaches the target (caught or not). */
  catchT?: number;
  /** Receiver the pass was thrown to. */
  targetId?: string;
  complete: boolean;
  /** Ball carrier is brought down; absent on touchdowns and incompletions. */
  tackleT?: number;
  touchdown: boolean;
}

export const OFFENSE = ['lt', 'lg', 'c', 'rg', 'rt', 'te', 'wr1', 'wr2', 'qb', 'rb'] as const;
export const DEFENSE = ['de1', 'dt1', 'dt2', 'de2', 'lb1', 'lb2', 'lb3', 'cb1', 'cb2', 's1', 's2'] as const;
export type SpriteId = (typeof OFFENSE)[number] | (typeof DEFENSE)[number] | 'ball';

export const LABELS: Partial<Record<SpriteId, string>> = { qb: 'QB', rb: 'RB', wr1: '1', wr2: '2', te: 'TE' };

/** Pre-snap alignment relative to the line of scrimmage: [dx, dy]. */
const ALIGN: Record<Exclude<SpriteId, 'ball'>, [number, number]> = {
  lt: [-0.8, -4], lg: [-0.8, -2], c: [-0.6, 0], rg: [-0.8, 2], rt: [-0.8, 4],
  te: [-0.9, 6.5], wr1: [-0.9, -20], wr2: [-1.6, 17], qb: [-5, 0], rb: [-5.5, 2.5],
  de1: [1.2, -5], dt1: [1.1, -1.5], dt2: [1.1, 1.5], de2: [1.2, 5],
  lb1: [5, -6], lb2: [5.5, 0], lb3: [5, 6],
  cb1: [6, -20], cb2: [6, 17], s1: [13, -8], s2: [13, 8],
};

export function formation(los: number): Record<Exclude<SpriteId, 'ball'>, { x: number; y: number }> {
  const out = {} as Record<Exclude<SpriteId, 'ball'>, { x: number; y: number }>;
  (Object.keys(ALIGN) as Exclude<SpriteId, 'ball'>[]).forEach((id) => {
    const [dx, dy] = ALIGN[id];
    out[id] = { x: los + dx, y: dy };
  });
  return out;
}

/** Small deterministic jitter so repeated plays don't look identical. */
function jitter(seed: number, i: number, amp: number): number {
  const v = Math.sin(seed * 12.9898 + i * 78.233) * 43758.5453;
  return (v - Math.floor(v) - 0.5) * 2 * amp;
}

function toTrack(id: string, kind: Kind, wps: Waypoint[]): Track {
  const sorted = [...wps].sort((a, b) => a.t - b.t);
  if (sorted[0].t !== 0) sorted.unshift({ ...sorted[0], t: 0 });
  if (sorted[sorted.length - 1].t !== 1) sorted.push({ ...sorted[sorted.length - 1], t: 1 });
  return {
    id,
    kind,
    label: LABELS[id as SpriteId],
    times: sorted.map((w) => w.t),
    xs: sorted.map((w) => w.x),
    ys: sorted.map((w) => w.y),
    zs: sorted.map((w) => w.z ?? 0),
  };
}

/** Sample a track's position at normalized time t (linear between keyframes). */
export function sampleTrack(track: Track, t: number): { x: number; y: number; z: number } {
  const { times, xs, ys, zs } = track;
  if (t <= times[0]) return { x: xs[0], y: ys[0], z: zs[0] };
  for (let i = 1; i < times.length; i++) {
    if (t <= times[i]) {
      const k = (t - times[i - 1]) / (times[i] - times[i - 1] || 1);
      return { x: xs[i - 1] + (xs[i] - xs[i - 1]) * k, y: ys[i - 1] + (ys[i] - ys[i - 1]) * k, z: zs[i - 1] + (zs[i] - zs[i - 1]) * k };
    }
  }
  const n = times.length - 1;
  return { x: xs[n], y: ys[n], z: zs[n] };
}

const clampEnd = (x: number) => Math.min(x, 104); // touchdowns finish a few yards deep

export function buildPlayScript(play: PlayResult): PlayScript {
  const S = play.startFieldPosition;
  const G = play.yardsGained;
  const F = play.isTouchdown ? 104 : clampEnd(S + G);
  const seed = S * 31 + G * 7 + play.timeElapsedSeconds;
  const f = formation(S);
  const wps: Record<string, Waypoint[]> = {};
  Object.entries(f).forEach(([id, p]) => (wps[id] = [{ t: 0, x: p.x, y: p.y }]));
  const push = (id: string, ...w: Waypoint[]) => wps[id].push(...w);
  let carrierId: string | null = null;
  let ball: Waypoint[] = [{ t: 0, x: S, y: 0, z: 0.2 }];
  let tackleAt: { x: number; y: number; t: number } = { x: F, y: 0, t: 1 };
  const events: PlayEvents = { playType: play.playType, complete: play.playType === 'RUN' || play.isComplete, touchdown: play.isTouchdown };

  // Offensive line: fire out (or get driven back on a loss)
  (['lt', 'lg', 'c', 'rg', 'rt'] as const).forEach((id, i) => {
    const p = f[id];
    const push1 = G < 0 ? -1.2 : play.playType === 'RUN' ? 1.8 : -1.5;
    push(id, { t: 0.3, x: p.x + push1, y: p.y + jitter(seed, i, 0.4) }, { t: 1, x: p.x + push1 * 1.3, y: p.y + jitter(seed, i + 9, 0.6) });
  });

  if (play.playType === 'RUN') {
    carrierId = 'rb';
    events.handoffT = 0.16;
    const cutY = jitter(seed, 1, 3);
    push('qb', { t: 0.16, x: S - 5.4, y: 0.7 }, { t: 0.4, x: S - 6.5, y: -1.5 }, { t: 1, x: S - 6.5, y: -1.5 });
    if (G < 0) {
      push('rb', { t: 0.16, x: S - 5.2, y: 0.8 }, { t: 0.45, x: S - 2.2, y: 0.4 }, { t: 1, x: F, y: 0.8 });
      tackleAt = { x: F, y: 0.8, t: 0.85 };
    } else {
      push('rb', { t: 0.16, x: S - 5.2, y: 0.8 }, { t: 0.38, x: S - 1.2, y: -0.4 }, { t: 0.62, x: S + G * 0.45, y: cutY }, { t: 1, x: F, y: cutY * 1.4 });
      tackleAt = { x: F, y: cutY * 1.4, t: 1 };
    }
    ball = [{ t: 0, x: S, y: 0, z: 0.2 }, { t: 0.07, x: S - 5, y: 0, z: 1.2 }, ...wps.rb.slice(1).map((w) => ({ ...w, z: 1 }))];
    push('te', { t: 0.4, x: S + 1.5, y: 6.8 }, { t: 1, x: S + 2.5, y: 7 });
    push('wr1', { t: 0.5, x: S + 6, y: -19 }, { t: 1, x: S + 8, y: -18 });
    push('wr2', { t: 0.5, x: S + 6, y: 16 }, { t: 1, x: S + 8, y: 15 });
  } else {
    const slot = (play.targetSlot === 'RB' ? 'WR1' : play.targetSlot).toLowerCase() as 'wr1' | 'wr2' | 'te';
    const intended = play.isHailMary ? 100 - S + 4 : play.isComplete ? Math.max(3, G <= 5 ? G : Math.round(G * 0.6)) : 11 + Math.round(jitter(seed, 2, 4));
    const catchX = Math.min(S + intended, 108);
    const catchT = play.isHailMary ? 0.72 : 0.66;
    const routes: Record<'wr1' | 'wr2' | 'te', (depth: number) => { pts: Waypoint[]; catchY: number }> = {
      wr1: (d) => ({ pts: [{ t: 0.4, x: S + Math.max(2, d - 5), y: -20 }, { t: catchT, x: S + d, y: -14 }], catchY: -14 }),
      wr2: (d) => ({ pts: [{ t: 0.45, x: S + d, y: 17 }, { t: catchT, x: S + d + 0.5, y: 21 }], catchY: 21 }),
      te: (d) => ({ pts: [{ t: 0.3, x: S + 2, y: 7 }, { t: catchT, x: S + d, y: 5.5 }], catchY: 5.5 }),
    };
    (['wr1', 'wr2', 'te'] as const).forEach((id) => {
      const depth = id === slot ? catchX - S : id === 'te' ? 7 : 13;
      const r = routes[id](depth);
      push(id, ...r.pts);
      if (id !== slot) push(id, { t: 1, x: r.pts[r.pts.length - 1].x + 2, y: r.catchY * 0.95 });
    });
    const catchY = routes[slot](catchX - S).catchY;
    events.releaseT = 0.42;
    events.catchT = catchT;
    events.targetId = slot;
    push('qb', { t: 0.28, x: S - 7.5, y: 0 }, { t: 0.42, x: S - 7, y: 0.3 }, { t: 1, x: S - 6.6, y: 0.6 });
    push('rb', { t: 0.35, x: S - 5, y: 4.5 }, { t: 1, x: S - 3, y: 6 });
    const release = { t: 0.42, x: S - 7, y: 0.3, z: 2 };
    const dist = Math.hypot(catchX - release.x, catchY - release.y);
    const arc = Math.min(22, Math.max(3, dist * 0.32));
    const mid = { t: (release.t + catchT) / 2, x: (release.x + catchX) / 2, y: (release.y + catchY) / 2, z: 2 + arc };
    ball = [{ t: 0, x: S, y: 0, z: 0.2 }, { t: 0.06, x: S - 5, y: 0, z: 1.4 }, { t: 0.28, x: S - 7.5, y: 0, z: 1.6 }, release, mid];

    if (play.isComplete) {
      carrierId = slot;
      ball.push({ t: catchT, x: catchX, y: catchY, z: 1.4 });
      const endY = catchY * 0.8 + jitter(seed, 3, 2);
      push(slot, { t: 1, x: F, y: endY });
      ball.push({ t: 1, x: F, y: endY, z: 1 });
      tackleAt = { x: F, y: endY, t: 1 };
    } else {
      // Ball sails past the receiver, skips off the turf
      ball.push({ t: catchT, x: catchX + 1.5, y: catchY, z: 1 }, { t: catchT + 0.08, x: catchX + 4, y: catchY + 0.5, z: 0 }, { t: catchT + 0.16, x: catchX + 6, y: catchY + 0.8, z: 0.9 }, { t: catchT + 0.24, x: catchX + 7.5, y: catchY + 1, z: 0 });
      push(slot, { t: catchT + 0.1, x: catchX + 1.5, y: catchY + 1.2 }, { t: 1, x: catchX + 2, y: catchY + 1.4 });
      tackleAt = { x: catchX + 1, y: catchY, t: catchT };
    }
  }

  // Defense: rush, drop, then pursue the ball
  DEFENSE.forEach((id, i) => {
    const p = f[id];
    const isLine = i < 4;
    const near = i % 3 === 0 || id === 'cb1' || id === 'cb2';
    if (play.playType === 'PASS') {
      if (isLine) push(id, { t: 0.45, x: S - 4.5 - (i % 2), y: (i - 1.5) * 1.6 });
      else push(id, { t: 0.45, x: p.x + 2, y: p.y * 0.9 });
    } else {
      push(id, { t: 0.35, x: p.x - (isLine ? 0.4 : 1.5), y: p.y * 0.9 });
    }
    // Final pursuit: closest players arrive at the tackle, others trail
    const lag = near ? 0.8 : 3 + (i % 4) * 1.5;
    const side = jitter(seed, i + 20, 1) > 0 ? 1 : -1;
    const tdStop = play.isTouchdown ? Math.min(tackleAt.x, 99) - lag - 2 : tackleAt.x + lag * 0.3;
    push(id, { t: tackleAt.t, x: tdStop, y: tackleAt.y + side * (near ? 0.9 : lag) });
    if (tackleAt.t < 1) push(id, { t: 1, x: tdStop + 0.5, y: tackleAt.y + side * (near ? 1.2 : lag) });
  });

  const tracks: Track[] = [
    ...OFFENSE.map((id) => toTrack(id, 'off', wps[id])),
    ...DEFENSE.map((id) => toTrack(id, 'def', wps[id])),
    toTrack('ball', 'ball', ball),
  ];

  if (carrierId && !play.isTouchdown) events.tackleT = tackleAt.t;

  const deep = play.playType === 'PASS' && Math.abs(F - S) > 20;
  return {
    duration: play.isHailMary ? 3.4 : play.playType === 'RUN' ? 2.3 : deep ? 3.1 : 2.7,
    tracks,
    carrierId,
    cameraFrom: S,
    cameraTo: play.isComplete || play.playType === 'RUN' ? F : S,
    events,
  };
}
