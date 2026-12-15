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

/** Marks a keyframe that belongs at the very end of the play, however long it runs. */
const END = Number.POSITIVE_INFINITY;
/** Top planning speeds in yards/second: ball carriers and route runners never move faster. */
const CARRIER_SPEED = 8.8;
const ROUTE_SPEED = 8.6;
/** Average downfield speed of a thrown ball, used to time long passes. */
const BALL_SPEED = 30;
/** Plays never animate longer than this; longer timelines are played back a little faster. */
const MAX_DURATION = 8;

interface Leg { x: number; y: number; min: number }

/**
 * Times a run of legs (in seconds) so nobody covers a leg faster than `speed`, and no
 * leg finishes earlier than its `min` second (the classic, short-play timing).
 */
function pace(from: Waypoint, legs: Leg[], speed: number): Waypoint[] {
  const out: Waypoint[] = [];
  let prev = from;
  legs.forEach((l) => {
    const w = { t: Math.max(l.min, prev.t + Math.hypot(l.x - prev.x, l.y - prev.y) / speed), x: l.x, y: l.y };
    out.push(w);
    prev = w;
  });
  return out;
}

export function buildPlayScript(play: PlayResult): PlayScript {
  const S = play.startFieldPosition;
  const G = play.yardsGained;
  const F = play.isTouchdown ? 104 : clampEnd(S + G);
  const seed = S * 31 + G * 7 + play.timeElapsedSeconds;
  const f = formation(S);
  // The classic fixed duration; short plays keep exactly this timing, longer ones stretch.
  const deep = play.playType === 'PASS' && Math.abs(F - S) > 20;
  const base = play.isHailMary ? 3.4 : play.playType === 'RUN' ? 2.3 : deep ? 3.1 : 2.7;
  const at = (k: number) => k * base; // classic normalized time -> seconds

  // Offensive keyframes are written in seconds (END = last frame) and normalized at the end.
  const wps: Record<string, Waypoint[]> = {};
  OFFENSE.forEach((id) => (wps[id] = [{ t: 0, x: f[id].x, y: f[id].y }]));
  const push = (id: string, ...w: Waypoint[]) => wps[id].push(...w);
  let carrierId: string | null = null;
  let ball: Waypoint[] = [{ t: 0, x: S, y: 0, z: 0.2 }];
  let tackleAt: { x: number; y: number; t: number } = { x: F, y: 0, t: base };
  let total = base;
  const sec: { handoff?: number; release?: number; catch?: number } = {};
  let ballY = 0;
  let cover: DefId | null = null;
  const events: PlayEvents = { playType: play.playType, complete: play.playType === 'RUN' || play.isComplete, touchdown: play.isTouchdown };

  // Offensive line: fire out (or get driven back on a loss)
  (['lt', 'lg', 'c', 'rg', 'rt'] as const).forEach((id, i) => {
    const p = f[id];
    const push1 = G < 0 ? -1.2 : play.playType === 'RUN' ? 1.8 : -1.5;
    push(id, { t: at(0.3), x: p.x + push1, y: p.y + jitter(seed, i, 0.4) }, { t: END, x: p.x + push1 * 1.3, y: p.y + jitter(seed, i + 9, 0.6) });
  });

  if (play.targetSlot === 'QB') {
    // Sack or scramble: the QB keeps it. A sack drags him down in the pocket; a scramble escapes outside
    carrierId = 'qb';
    const q0 = { t: 0, ...f.qb };
    const route: Leg[] = play.isSack
      ? [{ x: S - 7.5, y: 0, min: at(0.3) }, { x: S - 7.6, y: 0.4, min: at(0.8) }, { x: F, y: 0.8, min: at(1.05) }]
      : [{ x: S - 7.5, y: 0, min: at(0.3) }, { x: S - 6.5, y: -4.5, min: at(0.5) }, { x: F, y: -8, min: base }];
    const legs = pace(q0, route, CARRIER_SPEED);
    push('qb', ...legs);
    const last = legs[legs.length - 1];
    tackleAt = { x: F, y: last.y, t: last.t };
    total = last.t + (play.isSack ? at(0.15) : 0);
    ballY = last.y;
    ball = [{ t: 0, x: S, y: 0, z: 0.2 }, { t: at(0.06), x: S - 5, y: 0, z: 1.4 }, ...legs.map((w) => ({ ...w, z: 1.2 }))];
    push('rb', { t: at(0.35), x: S - 5, y: 2.5 }, { t: END, x: S - 4.5, y: 2 });
    push('te', { t: at(0.6), x: S + 8, y: 7 }, { t: END, x: S + 11, y: 8 });
    push('wr1', { t: at(0.6), x: S + 10, y: -19 }, { t: END, x: S + 14, y: -17 });
    push('wr2', { t: at(0.6), x: S + 10, y: 16 }, { t: END, x: S + 14, y: 14 });
  } else if (play.playType === 'RUN') {
    carrierId = 'rb';
    const handoff = at(0.16);
    sec.handoff = handoff;
    const cutY = jitter(seed, 1, 3);
    push('qb', { t: handoff, x: S - 5.4, y: 0.7 }, { t: at(0.4), x: S - 6.5, y: -1.5 }, { t: END, x: S - 6.5, y: -1.5 });
    const rb0 = { t: 0, ...f.rb };
    if (G < 0) {
      const legs = pace(rb0, [{ x: S - 5.2, y: 0.8, min: handoff }, { x: S - 2.2, y: 0.4, min: at(0.45) }, { x: F, y: 0.8, min: at(0.85) }], CARRIER_SPEED);
      push('rb', ...legs, { t: END, x: F, y: 0.8 });
      const hit = legs[legs.length - 1].t;
      tackleAt = { x: F, y: 0.8, t: hit };
      total = Math.max(base, hit + at(0.15));
    } else {
      const legs = pace(rb0, [{ x: S - 5.2, y: 0.8, min: handoff }, { x: S - 1.2, y: -0.4, min: at(0.38) }, { x: S + G * 0.45, y: cutY, min: at(0.62) }, { x: F, y: cutY * 1.4, min: base }], CARRIER_SPEED);
      push('rb', ...legs);
      total = legs[legs.length - 1].t;
      tackleAt = { x: F, y: cutY * 1.4, t: total };
    }
    ballY = cutY;
    ball = [{ t: 0, x: S, y: 0, z: 0.2 }, { t: at(0.07), x: S - 5, y: 0, z: 1.2 }, ...wps.rb.slice(1).map((w) => ({ ...w, z: 1 }))];
    push('te', { t: at(0.4), x: S + 1.5, y: 6.8 }, { t: END, x: S + 2.5, y: 7 });
    push('wr1', { t: at(0.5), x: S + 6, y: -19 }, { t: END, x: S + 8, y: -18 });
    push('wr2', { t: at(0.5), x: S + 6, y: 16 }, { t: END, x: S + 8, y: 15 });
  } else {
    const slot = (play.targetSlot === 'RB' ? 'WR1' : play.targetSlot).toLowerCase() as 'wr1' | 'wr2' | 'te';
    const intended = play.isHailMary ? 100 - S + 4 : play.isComplete ? Math.max(3, G <= 5 ? G : Math.round(G * 0.6)) : 11 + Math.round(jitter(seed, 2, 4));
    const catchX = Math.min(S + intended, 108);
    const relBase = at(0.42);
    const catchBase = at(play.isHailMary ? 0.72 : 0.66);
    const after = base - catchBase; // classic time from the catch to the whistle
    const routes: Record<'wr1' | 'wr2' | 'te', (depth: number, catchMin: number) => { legs: Leg[]; catchY: number }> = {
      wr1: (d, m) => ({ legs: [{ x: S + Math.max(2, d - 5), y: -20, min: at(0.4) }, { x: S + d, y: -14, min: m }], catchY: -14 }),
      wr2: (d, m) => ({ legs: [{ x: S + d, y: 17, min: at(0.45) }, { x: S + d + 0.5, y: 21, min: m }], catchY: 21 }),
      te: (d, m) => ({ legs: [{ x: S + 2, y: 7, min: at(0.3) }, { x: S + d, y: 5.5, min: m }], catchY: 5.5 }),
    };
    // Time the throw off the target's route: the QB holds it until the receiver can get there.
    const target = routes[slot](catchX - S, catchBase);
    const catchY = target.catchY;
    const release = { x: S - 7, y: 0.3, z: 2 };
    const run = pace({ t: 0, ...f[slot] }, target.legs, ROUTE_SPEED);
    const flight = Math.max(catchBase - relBase, Math.hypot(catchX - release.x, catchY - release.y) / BALL_SPEED);
    const catchS = Math.max(run[run.length - 1].t, relBase + flight);
    const releaseS = catchS - flight;
    run[run.length - 1].t = catchS;
    push(slot, ...run);
    (['wr1', 'wr2', 'te'] as const).forEach((id) => {
      if (id === slot) return;
      const r = routes[id](id === 'te' ? 7 : 13, catchS);
      const legs = pace({ t: 0, ...f[id] }, r.legs, ROUTE_SPEED);
      push(id, ...legs, { t: END, x: legs[legs.length - 1].x + 2, y: r.catchY * 0.95 });
    });
    sec.release = releaseS;
    sec.catch = catchS;
    events.targetId = slot;
    ballY = catchY;
    cover = slot === 'wr1' ? 'cb1' : slot === 'wr2' ? 'cb2' : 'lb3';
    push('qb', { t: at(0.28), x: S - 7.5, y: 0 }, { t: releaseS, x: S - 7, y: 0.3 }, { t: END, x: S - 6.6, y: 0.6 });
    push('rb', { t: at(0.35), x: S - 5, y: 4.5 }, { t: END, x: S - 3, y: 6 });
    const dist = Math.hypot(catchX - release.x, catchY - release.y);
    const arc = Math.min(22, Math.max(3, dist * 0.32));
    const mid = { t: (releaseS + catchS) / 2, x: (release.x + catchX) / 2, y: (release.y + catchY) / 2, z: 2 + arc };
    ball = [{ t: 0, x: S, y: 0, z: 0.2 }, { t: at(0.06), x: S - 5, y: 0, z: 1.4 }, { t: at(0.28), x: S - 7.5, y: 0, z: 1.6 }, { t: releaseS, ...release }, mid];

    if (play.isComplete) {
      carrierId = slot;
      ball.push({ t: catchS, x: catchX, y: catchY, z: 1.4 });
      const endY = catchY * 0.8 + jitter(seed, 3, 2);
      const yac = pace({ t: catchS, x: catchX, y: catchY }, [{ x: F, y: endY, min: catchS + after }], CARRIER_SPEED)[0];
      push(slot, yac);
      ball.push({ ...yac, z: 1 });
      total = yac.t;
      tackleAt = { x: F, y: endY, t: total };
    } else {
      // Ball sails past the receiver, skips off the turf
      ball.push(
        { t: catchS, x: catchX + 1.5, y: catchY, z: 1 },
        { t: catchS + at(0.08), x: catchX + 4, y: catchY + 0.5, z: 0 },
        { t: catchS + at(0.16), x: catchX + 6, y: catchY + 0.8, z: 0.9 },
        { t: catchS + at(0.24), x: catchX + 7.5, y: catchY + 1, z: 0 },
      );
      push(slot, { t: catchS + at(0.1), x: catchX + 1.5, y: catchY + 1.2 }, { t: END, x: catchX + 2, y: catchY + 1.4 });
      tackleAt = { x: catchX + 1, y: catchY, t: catchS };
      total = catchS + after;
    }
  }

  // Normalize: the whole timeline maps onto t in [0, 1]; very long plays play back faster.
  const duration = Math.min(MAX_DURATION, total);
  const norm = (t: number) => (t === END ? 1 : Math.min(1, t / total));
  const normalize = (list: Waypoint[]) => list.map((w) => ({ ...w, t: norm(w.t) }));
  const offense = OFFENSE.map((id) => toTrack(id, 'off', normalize(wps[id])));
  if (sec.handoff !== undefined) events.handoffT = norm(sec.handoff);
  if (sec.release !== undefined) events.releaseT = norm(sec.release);
  if (sec.catch !== undefined) events.catchT = norm(sec.catch);
  if (carrierId && !play.isTouchdown) events.tackleT = norm(tackleAt.t);

  const byId = (id: string) => offense.find((t) => t.id === id)!;
  const toSec = (t: number) => norm(t) * duration;
  const chaseId = carrierId ?? events.targetId ?? 'qb';
  const defense = defenseTracks({
    S,
    D: duration,
    seed,
    run: play.playType === 'RUN' || carrierId === 'qb',
    track: byId,
    chase: byId(chaseId),
    possession: carrierId ? toSec(carrierId === 'qb' ? 0 : play.playType === 'RUN' ? sec.handoff! : sec.catch!) : Infinity,
    readBase: toSec(sec.handoff ?? sec.release ?? at(0.3)),
    ballY,
    cover,
    mode: play.isTouchdown ? 'td' : carrierId ? 'tackle' : 'incomplete',
    end: { x: tackleAt.x, y: tackleAt.y, t: toSec(tackleAt.t) },
  });

  return {
    duration,
    tracks: [...offense, ...defense, toTrack('ball', 'ball', normalize(ball))],
    carrierId,
    cameraFrom: S,
    cameraTo: play.isComplete || play.playType === 'RUN' || carrierId === 'qb' ? F : S,
    events,
  };
}

/* ------------------------------------------------------------------------------------------
 * Defense: a small kinematic simulation (speed and acceleration caps per position) sampled
 * into keyframes. Linemen fight blockers, linebackers read then flow, corners mirror their
 * man, safeties keep depth; after the read everyone takes a pursuit angle at capped speed.
 * Only the engine's tackler (and maybe one helper) is steered onto the ball carrier.
 * ---------------------------------------------------------------------------------------- */

type DefId = (typeof DEFENSE)[number];
type DefRole = 'DL' | 'LB' | 'CB' | 'S';
interface Pt { x: number; y: number }

const DEF_ROLE: Record<DefId, DefRole> = {
  de1: 'DL', dt1: 'DL', dt2: 'DL', de2: 'DL', lb1: 'LB', lb2: 'LB', lb3: 'LB', cb1: 'CB', cb2: 'CB', s1: 'S', s2: 'S',
};
/** Top speed (yd/s) and acceleration (yd/s^2) by position group. */
const CAPS: Record<DefRole, { v: number; a: number }> = {
  DL: { v: 6.5, a: 8 },
  LB: { v: 7.5, a: 9 },
  CB: { v: 8.5, a: 10 },
  S: { v: 8.5, a: 10 },
};
/**
 * The tackler may run up to this much faster than his position's top speed in his final
 * strides, only when needed to meet the engine's tackle spot; never above HARD_CAP.
 */
const CLOSING_BURST = 0.8;
const HARD_CAP = 9.3;
const BLOCKER: Partial<Record<DefId, string>> = { de1: 'lt', dt1: 'lg', dt2: 'rg', de2: 'rt' };
const MARK: Partial<Record<DefId, string>> = { cb1: 'wr1', cb2: 'wr2' };
const SIM_DT = 0.05; // integration step, seconds
const SAMPLE_EVERY = 2; // keyframe every 0.1 s
const LOOKAHEAD = 80; // pursuit looks up to 4 s ahead

interface DefenseCtx {
  S: number;
  /** Play length in seconds. */
  D: number;
  seed: number;
  run: boolean;
  track: (id: string) => Track;
  /** Whom the defense converges on: the ball carrier, or the intended receiver of an incompletion. */
  chase: Track;
  /** Second the chased player has the ball (Infinity on an incompletion). */
  possession: number;
  /** Second the defense can start reading the play: the handoff or the release. */
  readBase: number;
  /** Lateral side of the field the ball is going to. */
  ballY: number;
  /** Defender covering the intended receiver on a pass. */
  cover: DefId | null;
  mode: 'tackle' | 'td' | 'incomplete';
  /** Where and when (seconds) the play ends for the carrier: tackle spot, or the ball arriving. */
  end: Pt & { t: number };
}

interface DefenseSim {
  N: number;
  dt: number;
  path: Pt[][];
  chase: Pt[];
}

const len = (x: number, y: number) => Math.hypot(x, y);
const smooth = (k: number) => (k <= 0 ? 0 : k >= 1 ? 1 : k * k * (3 - 2 * k));
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const rand01 = (seed: number, i: number) => (jitter(seed, i, 1) + 1) / 2;

/** Goals are offsets from the chased player's spot at the end of the play. */
function simulateDefense(ctx: DefenseCtx, goals: Partial<Record<DefId, Pt>>): DefenseSim {
  const { S, D, seed, run } = ctx;
  const T = ctx.end.t;
  const N = Math.max(4, Math.round(D / SIM_DT));
  const dt = D / N;
  const kT = Math.min(N, Math.round(T / dt));
  const at = (tr: Track, s: number) => sampleTrack(tr, clamp(s / D, 0, 1));
  const velAt = (tr: Track, s: number): Pt => {
    const a = at(tr, s - 0.05);
    const b = at(tr, s + 0.05);
    return { x: (b.x - a.x) / 0.1, y: (b.y - a.y) / 0.1 };
  };
  const chase: Pt[] = [];
  for (let k = 0; k <= N + LOOKAHEAD; k++) {
    const p = at(ctx.chase, k * dt);
    chase.push({ x: p.x, y: p.y });
  }
  const f = formation(S);
  const receivers = ['wr1', 'wr2', 'te'].map(ctx.track);

  const ids = DEFENSE as readonly DefId[];
  const role = ids.map((id) => DEF_ROLE[id]);
  const r = ids.map((_, i) => rand01(seed, i + 40));
  const r2 = ids.map((_, i) => rand01(seed, i + 70));
  const vmax = ids.map((_, i) => CAPS[role[i]].v * (0.94 + 0.06 * r2[i]));
  const acc = ids.map((_, i) => CAPS[role[i]].a);
  const ready = ids.map((id, i) => {
    if (!run) return ctx.readBase + (id === ctx.cover ? 0.25 : 0.25 + r[i] * 0.15);
    const shed = role[i] === 'DL' ? 0.3 + r2[i] * 0.6 : 0; // linemen must get off their block
    const deep = role[i] === 'S' ? 0.1 : 0;
    return ctx.readBase + 0.2 + r[i] * 0.15 + shed + deep;
  });
  const effort = ids.map((id, i) => {
    const e = id === ctx.cover ? 1 : role[i] === 'DL' ? (run ? 0.85 : 0.72) : role[i] === 'LB' ? (run ? 1 : 0.92) : 0.95;
    return e * (0.95 + 0.05 * r2[i]);
  });
  const goalStart = ids.map((id, i) => (goals[id] ? Math.max(ready[i], T - 1.8) : Infinity));

  const px = ids.map((id) => f[id].x);
  const py = ids.map((id) => f[id].y);
  const vx = ids.map(() => 0);
  const vy = ids.map(() => 0);
  const stumble = ids.map(() => -1);
  const path: Pt[][] = ids.map((_, i) => [{ x: px[i], y: py[i] }]);

  for (let k = 0; k < N; k++) {
    const s = k * dt;
    const c = chase[k];
    const cv = { x: (chase[k + 1].x - chase[Math.max(0, k - 1)].x) / ((k ? 2 : 1) * dt), y: (chase[k + 1].y - chase[Math.max(0, k - 1)].y) / ((k ? 2 : 1) * dt) };
    const hasBall = s >= ctx.possession;

    const desire = (i: number): Pt => {
      const id = ids[i];
      const me = { x: px[i], y: py[i] };
      const seek = (target: Pt, tv: Pt, gain: number, maxV: number): Pt => {
        const x = tv.x + (target.x - me.x) * gain;
        const y = tv.y + (target.y - me.y) * gain;
        const m = len(x, y);
        return m > maxV ? { x: (x / m) * maxV, y: (y / m) * maxV } : { x, y };
      };
      const toward = (target: Pt, speed: number): Pt => {
        const d = len(target.x - me.x, target.y - me.y);
        return d < 1e-6 ? { x: 0, y: 0 } : { x: ((target.x - me.x) / d) * speed, y: ((target.y - me.y) / d) * speed };
      };
      const still = { x: 0, y: 0 };
      const goal = goals[id];

      // Whistle (or the carrier is in the end zone): the tackler stays on the pile, everyone else
      // jogs in, or pulls up once the ball is dead
      const whistle = ctx.mode === 'td' ? hasBall && c.x >= 100 : s >= T && !(ctx.mode === 'incomplete' && s < T + 0.25);
      if (whistle) {
        if (goal) {
          const g = ctx.mode === 'tackle' ? chase[kT] : c;
          return seek({ x: g.x + goal.x, y: g.y + goal.y }, still, 2, 3);
        }
        const ring = role[i] === 'DL' ? 2 + r[i] * 3 : 2.5 + r[i] * (ctx.mode === 'tackle' ? 4 : 9) + (ctx.mode === 'td' ? 2 : 0);
        const d = len(c.x - me.x, c.y - me.y);
        return d > ring ? toward(c, Math.min(ctx.mode === 'tackle' ? 3.2 : 2, 0.8 * (d - ring))) : still;
      }

      // The engine's tackler: arrive at the tackle spot right on time
      if (goal && s >= goalStart[i]) {
        const g = { x: chase[kT].x + goal.x, y: chase[kT].y + goal.y };
        const d = len(g.x - me.x, g.y - me.y);
        return toward(g, Math.min(HARD_CAP, d / Math.max(0.15, T - s)));
      }

      if (s < stumble[i]) return { x: vx[i] * 0.5, y: vy[i] * 0.5 };

      if (s < ready[i]) {
        const a = f[id];
        if (role[i] === 'DL') {
          const bt = ctx.track(BLOCKER[id]!);
          const b = at(bt, s);
          const side = Math.sign(a.y);
          const edge = id.startsWith('de') ? 0.7 : -0.3;
          const wobble = Math.sin(s * 6 + i * 1.7) * 0.3;
          if (!run) {
            // Pass rush: hand-fight the blocker, collapse the pocket a yard or two
            const tx = Math.max(b.x + 0.8 - 0.5 * Math.min(1, s / 1.5), S - 2.6);
            return seek({ x: tx, y: b.y + side * edge + wobble }, velAt(bt, s), 3, vmax[i] * 0.8);
          }
          // Run: hold the point, lean toward the ball carrier's gap
          const lean = clamp(c.y - b.y, -1.2, 1.2) * clamp((s - ctx.readBase) / 0.8, 0, 1);
          return seek({ x: b.x + 0.85, y: b.y + side * edge * 0.5 + lean + wobble * 0.6 }, velAt(bt, s), 3, vmax[i] * 0.8);
        }
        if (role[i] === 'LB') {
          if (run) return seek({ x: a.x - 0.4, y: a.y }, still, 2, 2.5); // read step
          const zone = { x: S + 5.5 + r[i] * 2.5, y: a.y * 1.25 + (ctx.ballY - a.y) * 0.12 + jitter(seed, i + 60, 1) };
          return seek(zone, still, 2, 5.5);
        }
        if (role[i] === 'CB') {
          // Man coverage: mirror the receiver from a cushion, shading inside, a beat behind
          const mt = ctx.track(MARK[id]!);
          const m = at(mt, s - 0.12);
          const hold = a.x + Math.min(s, 1);
          const cushion = m.x + 1 + r2[i];
          const tv = cushion >= hold ? velAt(mt, s - 0.12) : still;
          return seek({ x: Math.max(cushion, hold), y: m.y - Math.sign(m.y) * 0.6 }, tv, 3, vmax[i]);
        }
        // Safeties: deep zone, stay over the top of everything, shade to the ball side
        if (run) return seek({ x: a.x + 0.6, y: a.y * 0.9 }, still, 2, 3);
        const deepest = Math.max(...receivers.map((tr) => at(tr, s).x));
        return seek({ x: Math.max(a.x + 1.5, deepest + 4), y: a.y * 0.85 + (ctx.ballY - a.y) * 0.25 }, still, 2, vmax[i] * 0.8);
      }

      // Contact with the ball carrier before the whistle: wrap up late in the play, else miss
      const dC = len(c.x - me.x, c.y - me.y);
      if (dC < 1.25 && (hasBall || ctx.mode === 'incomplete')) {
        const late = ctx.mode === 'incomplete' || (ctx.mode === 'tackle' && (s >= T - 0.6 || len(c.x - ctx.end.x, c.y - ctx.end.y) < 4));
        if (late) {
          const u = dC > 1e-3 ? { x: (me.x - c.x) / dC, y: (me.y - c.y) / dC } : { x: 1, y: 0 };
          return seek({ x: c.x + u.x * 1.15, y: c.y + u.y * 1.15 }, cv, 4, vmax[i]);
        }
        if (dC < 0.9) {
          stumble[i] = s + 0.45;
          return { x: vx[i] * 0.5, y: vy[i] * 0.5 };
        }
      }

      // Pursuit angle: run to the earliest point on the carrier's path you can reach in time
      const v = vmax[i] * effort[i];
      let aim = chase[k + LOOKAHEAD];
      for (let j = 0; j <= LOOKAHEAD; j += 2) {
        const q = chase[k + j];
        if (len(q.x - me.x, q.y - me.y) - 0.7 <= v * 0.92 * j * dt) {
          aim = q;
          break;
        }
      }
      const d = len(aim.x - me.x, aim.y - me.y);
      return toward(aim, Math.min(v, 2.5 * d + len(cv.x, cv.y)));
    };

    const want = ids.map((_, i) => desire(i));
    // Keep a little space between defenders so they don't stack on one spot
    ids.forEach((_, i) => {
      ids.forEach((__, j) => {
        if (i === j) return;
        const dx = px[i] - px[j];
        const dy = py[i] - py[j];
        const d = len(dx, dy);
        if (d < 1 && d > 1e-6) {
          want[i].x += (dx / d) * (1 - d) * 4;
          want[i].y += (dy / d) * (1 - d) * 4;
        }
      });
    });
    ids.forEach((_, i) => {
      const cap = s >= goalStart[i] ? CAPS[role[i]].v : vmax[i];
      let dvx = want[i].x - vx[i];
      let dvy = want[i].y - vy[i];
      const dv = len(dvx, dvy);
      const maxDv = acc[i] * dt;
      if (dv > maxDv) {
        dvx *= maxDv / dv;
        dvy *= maxDv / dv;
      }
      vx[i] += dvx;
      vy[i] += dvy;
      const sp = len(vx[i], vy[i]);
      if (sp > cap) {
        vx[i] *= cap / sp;
        vy[i] *= cap / sp;
      }
      px[i] += vx[i] * dt;
      py[i] += vy[i] * dt;
      path[i].push({ x: px[i], y: py[i] });
    });
  }
  return { N, dt, path, chase };
}

function defenseTracks(ctx: DefenseCtx): Track[] {
  const ids = DEFENSE as readonly DefId[];
  const first = simulateDefense(ctx, {});
  const goals: Partial<Record<DefId, Pt>> = {};
  let primary = -1;
  if (ctx.mode !== 'td') {
    // Whoever the simulation puts closest to the ball near the end makes the play
    const { N, dt, path, chase } = first;
    const kT = Math.min(N, Math.round(ctx.end.t / dt));
    const from = Math.max(0, kT - Math.round(0.4 / dt));
    const rank = ids
      .map((id, i) => {
        let best = Infinity;
        for (let k = from; k <= kT; k++) best = Math.min(best, len(path[i][k].x - chase[k].x, path[i][k].y - chase[k].y));
        return { i, best };
      })
      .sort((a, b) => a.best - b.best);
    const dirTo = (i: number): Pt => {
      const p = path[i][kT];
      const d = len(p.x - chase[kT].x, p.y - chase[kT].y);
      return d > 1e-3 ? { x: (p.x - chase[kT].x) / d, y: (p.y - chase[kT].y) / d } : { x: 1, y: 0 };
    };
    primary = rank[0].i;
    const u = dirTo(primary);
    const reach = ctx.mode === 'incomplete' ? 1 : 0.55;
    goals[ids[primary]] = { x: u.x * reach, y: u.y * reach };
    if (ctx.mode === 'tackle' && rank[1].best < 6) {
      // A second man arrives to finish the tackle from another angle
      let u2 = dirTo(rank[1].i);
      if (u2.x * u.x + u2.y * u.y > 0.7) u2 = { x: -u.y, y: u.x };
      goals[ids[rank[1].i]] = { x: u2.x * 1.5, y: u2.y * 1.5 };
    }
  }
  const sim = primary >= 0 ? simulateDefense(ctx, goals) : first;

  if (primary >= 0) {
    // Close any small gap the capped simulation left, blending it in over his last strides
    const { N, dt, path, chase } = sim;
    const kT = Math.min(N, Math.round(ctx.end.t / dt));
    const g = goals[ids[primary]]!;
    const p = path[primary];
    const ex = chase[kT].x + g.x - p[kT].x;
    const ey = chase[kT].y + g.y - p[kT].y;
    if (len(ex, ey) > 0.05) {
      const cap = CAPS[DEF_ROLE[ids[primary]]].v;
      // A tackle must happen; a pass breakup is only cosmetic, so it never speeds anyone up
      const limit = ctx.mode === 'tackle' ? Math.min(HARD_CAP, cap + CLOSING_BURST) : cap;
      const kStart = Math.max(0, Math.min(kT - 2, Math.round(0.3 / dt)));
      const fade = Math.round(0.6 / dt);
      const shifted = (W: number, share = 1) => {
        const out = p.slice();
        for (let k = Math.max(0, kT - W); k <= N; k++) {
          const w = share * (k <= kT ? smooth((k - (kT - W)) / W) : 1 - smooth((k - kT) / fade));
          out[k] = { x: p[k].x + ex * w, y: p[k].y + ey * w };
        }
        return out;
      };
      const topSpeed = (q: Pt[]) => {
        let m = 0;
        for (let k = 1; k <= N; k++) m = Math.max(m, len(q[k].x - q[k - 1].x, q[k].y - q[k - 1].y) / dt);
        return m;
      };
      let best = p;
      let bestW = kT - kStart;
      let bestTop = Infinity;
      for (let W = Math.min(6, kT - kStart); W <= kT - kStart; W += 2) {
        const q = shifted(W);
        const top = topSpeed(q);
        if (top < bestTop) {
          best = q;
          bestW = W;
          bestTop = top;
        }
        if (top <= limit) break;
      }
      if (bestTop > limit && ctx.mode === 'incomplete') {
        // Close only as much of the gap as his legs allow
        let lo = 0;
        let hi = 1;
        for (let n = 0; n < 12; n++) {
          const mid = (lo + hi) / 2;
          if (topSpeed(shifted(bestW, mid)) <= limit) lo = mid;
          else hi = mid;
        }
        best = shifted(bestW, lo);
      }
      path[primary] = best;
    }
  }

  const { N, path } = sim;
  return ids.map((id, i) => {
    const wps: Waypoint[] = [];
    for (let k = 0; k <= N; k++) if (k % SAMPLE_EVERY === 0 || k === N) wps.push({ t: k / N, x: path[i][k].x, y: path[i][k].y });
    return toTrack(id, 'def', wps);
  });
}
