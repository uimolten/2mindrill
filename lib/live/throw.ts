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

/**
 * Horizontal ball speed off a QB's arm rating, yards per second: a weak arm (70) about
 * 20.8, an average one (80) 23.3, a cannon (92) 26.3.
 */
export const throwSpeed = (arm: number) => 22 + (arm - 75) * 0.25;

/** Farthest a QB can throw it in the air, yards: arm 70 about 52, 80 about 61, 92 about 72. */
export const maxThrow = (arm: number) => Math.max(40, 52 + (arm - 70) * 0.9);

/**
 * Seconds in the air for a throw of `dist` yards: long balls get more loft, and a throw
 * near the edge of his range has to be lofted even more (it floats, giving the defense
 * time to get under it).
 */
export const flightTime = (dist: number, arm: number) => {
  const strain = Math.max(0, dist / maxThrow(arm) - 0.8) * 1.2;
  return 0.2 + (dist / throwSpeed(arm)) * (1 + dist / 140) * (1 + strain);
};

export interface ThrowPlan {
  from: Pt;
  to: Pt;
  /** Seconds from release to arrival at catch height. */
  T: number;
  /** Initial vertical speed. */
  vz: number;
  /** True when the aim point was out of the QB's range and the ball falls short of it. */
  short: boolean;
}

/** Plans a throw from the QB to an aim point, limited by his arm. */
export function planThrow(from: Pt, aim: Pt, arm: number): ThrowPlan {
  let dx = aim.x - from.x;
  let dy = aim.y - from.y;
  let dist = Math.hypot(dx, dy);
  const max = maxThrow(arm);
  const short = dist > max;
  if (short) {
    dx *= max / dist;
    dy *= max / dist;
    dist = max;
  }
  // Past his range it comes up short and flutters
  const T = flightTime(dist, arm) * (short ? 1.12 : 1);
  // z(T) = CATCH_HEIGHT: RELEASE_HEIGHT + vz T - g T^2 / 2
  const vz = (CATCH_HEIGHT - RELEASE_HEIGHT + 0.5 * GRAVITY * T * T) / T;
  return { from: { ...from }, to: { x: from.x + dx, y: from.y + dy }, T, vz, short };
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
  /** A rusher is in his face. */
  pressured: boolean;
  /** How close the nearest rusher is, 0 (nobody near) to 1 (on top of him); overrides `pressured`. */
  pressure?: number;
  /** He's hit as he throws. */
  hit: boolean;
  /** His arm rating: a throw near the limit of his range sprays more. */
  arm?: number;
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
  let sigma = 0.3 + dist * ((100 - acc) / 900) + Math.max(0, dist - 25) * 0.025;
  sigma *= 1 + Math.min(1.2, c.moving / 6);
  sigma *= 1 + 0.8 * (c.pressure ?? (c.pressured ? 1 : 0));
  if (c.arm !== undefined) sigma *= 1 + Math.max(0, dist / maxThrow(c.arm) - 0.85) * 2.5;
  if (c.hit) sigma *= 3;
  return sigma;
}
