/**
 * Ball physics and throw accuracy for the live game. Pure functions: the simulation
 * uses them to fly the ball, and the 3D field uses them to draw the aiming arc.
 *
 * Units are yards and seconds; x is downfield, y is lateral, z is height.
 */

export const GRAVITY = 10.72; // 9.8 m/s^2 in yards
export const RELEASE_HEIGHT = 2.0;
export const CATCH_HEIGHT = 1.35;

export interface Pt {
  x: number;
  y: number;
}

/** Horizontal ball speed off a QB's arm rating, yards per second (arm 75 is 24, arm 99 is 27.8). */
export const throwSpeed = (arm: number) => 12 + arm * 0.16;

/**
 * Farthest a QB can throw it in the air, yards. Arm ratings run from about 75 (the
 * weakest starters) to 96 (Mahomes, Stafford): the weakest arm gets 45 yards, the
 * strongest 75, and everyone else in between. A weak arm can't reach the end zone on a
 * Hail Mary from midfield.
 */
export const maxThrow = (arm: number) => Math.min(76, Math.max(38, 45 + (arm - 75) * (30 / 21)));

/**
 * A lob (a tap) floats it with air under it; a bullet (hold the button, then let go) is a
 * flat line drive: there sooner, but low enough for a defender in the lane to get a hand
 * on it, harder to catch, and it can't go as far.
 */
export type ThrowKind = 'lob' | 'bullet';
/** Seconds the button is held for a bullet. */
export const BULLET_HOLD = 0.5;
const BULLET_SPEED = 1.4;
const BULLET_RANGE = 0.75;

/** Seconds in the air for a throw of `dist` yards: long lobs get more loft. */
export const flightTime = (dist: number, arm: number, kind: ThrowKind = 'lob') =>
  kind === 'bullet' ? 0.12 + (dist / (throwSpeed(arm) * BULLET_SPEED)) * (1 + dist / 400) : 0.2 + (dist / throwSpeed(arm)) * (1 + dist / 140);

/** Farthest a throw of this kind can go. */
export const rangeOf = (arm: number, kind: ThrowKind = 'lob') => maxThrow(arm) * (kind === 'bullet' ? BULLET_RANGE : 1);

export interface ThrowPlan {
  from: Pt;
  to: Pt;
  /** Seconds from release to arrival at catch height. */
  T: number;
  /** Initial vertical speed. */
  vz: number;
  /** True when the aim point was out of the QB's range and the ball falls short of it. */
  short: boolean;
  kind: ThrowKind;
}

/** Plans a throw from the QB to an aim point, limited by his arm. */
export function planThrow(from: Pt, aim: Pt, arm: number, kind: ThrowKind = 'lob'): ThrowPlan {
  let dx = aim.x - from.x;
  let dy = aim.y - from.y;
  let dist = Math.hypot(dx, dy);
  const max = rangeOf(arm, kind);
  const short = dist > max;
  if (short) {
    dx *= max / dist;
    dy *= max / dist;
    dist = max;
  }
  const T = flightTime(dist, arm, kind);
  // z(T) = CATCH_HEIGHT: RELEASE_HEIGHT + vz T - g T^2 / 2
  const vz = (CATCH_HEIGHT - RELEASE_HEIGHT + 0.5 * GRAVITY * T * T) / T;
  return { from: { ...from }, to: { x: from.x + dx, y: from.y + dy }, T, vz, short, kind };
}

/** Ball position `t` seconds after release; keeps flying past the target if nobody catches it. */
export function ballAt(plan: ThrowPlan, t: number): { x: number; y: number; z: number } {
  const k = t / plan.T;
  return {
    x: plan.from.x + (plan.to.x - plan.from.x) * k,
    y: plan.from.y + (plan.to.y - plan.from.y) * k,
    z: RELEASE_HEIGHT + plan.vz * t - 0.5 * GRAVITY * t * t,
  };
}

/** Highest point of the throw, yards. */
export const apexOf = (plan: ThrowPlan) => RELEASE_HEIGHT + (plan.vz * plan.vz) / (2 * GRAVITY);

export interface ThrowConditions {
  /** QB's short and deep accuracy ratings that season (0-99). */
  accuracy: number;
  deepAccuracy: number;
  /** QB's speed when he lets it go, yards per second. */
  moving: number;
  /** A rusher is in his face (within 2 yards). */
  pressured: boolean;
  /** He's hit as he throws. */
  hit: boolean;
}

/**
 * Standard deviation of where the ball lands around the aim point, yards. Grows with
 * distance, faster for a less accurate QB (short accuracy blends into deep accuracy
 * past 15 yards), and multiplies when he throws on the run, under pressure, or while
 * getting hit.
 */
export function scatter(dist: number, c: ThrowConditions): number {
  const deepShare = Math.min(1, Math.max(0, (dist - 15) / 20));
  const acc = c.accuracy * (1 - deepShare) + c.deepAccuracy * deepShare;
  let sigma = 0.3 + dist * ((100 - acc) / 900) + Math.max(0, dist - 20) * 0.04;
  sigma *= 1 + Math.min(1.2, c.moving / 6);
  if (c.pressured) sigma *= 1.35;
  if (c.hit) sigma *= 3;
  return sigma;
}
