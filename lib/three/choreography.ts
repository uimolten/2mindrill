import * as THREE from 'three';
import { DEFENSE, PlayScript, SpriteId, sampleTrack } from '@/lib/playAnimation';

/**
 * Pure helpers that turn a PlayScript into who-does-what over time: who holds the
 * ball, where a pass is in the air, who makes the tackle. Kept free of rendering
 * so they can be unit tested.
 */

type Id = Exclude<SpriteId, 'ball'>;
export type Role = 'OL' | 'C' | 'QB' | 'RB' | 'WR' | 'TE' | 'DL' | 'LB' | 'DB';

export const ROLES: Record<Id, Role> = {
  lt: 'OL', lg: 'OL', c: 'C', rg: 'OL', rt: 'OL', te: 'TE', wr1: 'WR', wr2: 'WR', qb: 'QB', rb: 'RB',
  de1: 'DL', dt1: 'DL', dt2: 'DL', de2: 'DL', lb1: 'LB', lb2: 'LB', lb3: 'LB', cb1: 'DB', cb2: 'DB', s1: 'DB', s2: 'DB',
};

/** Normalized time the snap reaches the QB in the shotgun, on a play of the shortest length. */
export const SNAP_END = 0.065;
/** Seconds the snap takes to reach the QB. */
const SNAP_SECS = 0.15;

/**
 * Who has the ball at normalized time t: a player id, 'flight' for a pass in the
 * air, or 'track' when the ball follows its own keyframes (the snap, or bouncing
 * after an incompletion).
 */
export function ballHolder(script: PlayScript, t: number): Id | 'flight' | 'track' {
  const e = script.events;
  if (t < Math.min(SNAP_END, SNAP_SECS / script.duration)) return 'track';
  if (e.playType === 'RUN') return t < (e.handoffT ?? 0.16) ? 'qb' : 'rb';
  if (e.releaseT === undefined || e.catchT === undefined || !e.targetId) return 'qb';
  if (t < e.releaseT) return 'qb';
  if (t < e.catchT) return 'flight';
  return e.complete ? (e.targetId as Id) : 'track';
}

/** Point along a pass from release to catch at u in [0, 1], on a parabolic arc. */
export function flightPoint(from: THREE.Vector3, to: THREE.Vector3, u: number, out = new THREE.Vector3()): THREE.Vector3 {
  const k = Math.min(1, Math.max(0, u));
  const dist = Math.hypot(to.x - from.x, to.z - from.z);
  const apex = Math.min(16, Math.max(1.2, dist * 0.2));
  out.lerpVectors(from, to, k);
  out.y += 4 * apex * k * (1 - k);
  return out;
}

/** Eased 0..1 progress of a fall that started `secs` seconds ago. */
export function fallProgress(secs: number, length = 0.5): number {
  if (secs <= 0) return 0;
  const k = Math.min(1, secs / length);
  return k * k * (3 - 2 * k);
}

/** The defender closest to the ball carrier at the moment of the tackle. */
export function pickTackler(script: PlayScript): Id | null {
  const e = script.events;
  if (e.tackleT === undefined || !script.carrierId) return null;
  const carrier = script.tracks.find((t) => t.id === script.carrierId);
  if (!carrier) return null;
  const c = sampleTrack(carrier, e.tackleT);
  let best: Id | null = null;
  let bestD = Infinity;
  for (const id of DEFENSE) {
    const tr = script.tracks.find((t) => t.id === id);
    if (!tr) continue;
    const p = sampleTrack(tr, e.tackleT);
    const d = Math.hypot(p.x - c.x, p.y - c.y);
    if (d < bestD) {
      bestD = d;
      best = id;
    }
  }
  return best;
}
