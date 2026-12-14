import type { JointName, Pose } from './player';
import { JOINTS } from './player';

/**
 * Joint-angle poses and procedural gait cycles for the player rig.
 *
 * Conventions (character faces +z): hip.x < 0 swings the thigh forward, knee.x > 0
 * bends the knee, spine.x > 0 leans forward, shoulder.x < 0 raises the arm forward,
 * shL.z > 0 / shR.z < 0 lifts the arm out to the side, elbow.x < 0 bends the elbow.
 */

type V = [number, number, number];
const v = (x = 0, y = 0, z = 0): V => [x, y, z];

export const UPPER: JointName[] = ['spine', 'chest', 'neck', 'head', 'shL', 'elL', 'wrL', 'shR', 'elR', 'wrR'];
export const ARMS: JointName[] = ['shL', 'elL', 'wrL', 'shR', 'elR', 'wrR'];
export const RIGHT_ARM: JointName[] = ['shR', 'elR', 'wrR'];
export const LEFT_ARM: JointName[] = ['shL', 'elL', 'wrL'];

export function blend(a: Pose, b: Pose, t: number, only?: readonly JointName[]): Pose {
  if (t <= 0) return a;
  const out: Pose = { ...a };
  for (const j of only ?? JOINTS) {
    const pa = a[j] ?? v();
    const pb = b[j] ?? v();
    if (t >= 1) out[j] = pb;
    else out[j] = [pa[0] + (pb[0] - pa[0]) * t, pa[1] + (pb[1] - pa[1]) * t, pa[2] + (pb[2] - pa[2]) * t];
  }
  return out;
}

/** Keeps the feet flat on the turf whatever the hips and knees do. */
export function flatFeet(p: Pose, amount = 1): Pose {
  const pel = p.pelvis?.[0] ?? 0;
  for (const s of ['L', 'R'] as const) {
    const hip = p[`hip${s}`]?.[0] ?? 0;
    const knee = p[`kn${s}`]?.[0] ?? 0;
    const cur = p[`an${s}`] ?? v();
    p[`an${s}`] = [cur[0] - (pel + hip + knee) * amount, cur[1], cur[2]];
  }
  return p;
}

export const STAND: Pose = flatFeet({
  spine: v(0.04), neck: v(-0.02),
  shL: v(0.05, 0, 0.14), elL: v(-0.25), shR: v(0.05, 0, -0.14), elR: v(-0.25),
  hipL: v(-0.03, 0, 0.04), knL: v(0.06), hipR: v(0.02, 0, -0.04), knR: v(0.05),
});

export const HANDS_ON_HIPS: Pose = {
  ...STAND,
  shL: v(0.25, 0, 0.75), elL: v(-1.75, -0.6, 0), wrL: v(0, 0, 0.4),
  shR: v(0.25, 0, -0.75), elR: v(-1.75, 0.6, 0), wrR: v(0, 0, -0.4),
};

/** Three-point stance: right hand down, back flat, eyes up. */
export const STANCE_3PT: Pose = flatFeet({
  spine: v(1.42), chest: v(0.06), neck: v(-0.95), head: v(-0.45),
  hipL: v(-0.9, 0, 0.14), knL: v(1.15), hipR: v(-0.62, 0, -0.14), knR: v(1.0),
  shL: v(-1.05, 0, 0.15), elL: v(-0.75), shR: v(-1.5, 0, -0.04), elR: v(-0.05),
});

/** Center over the ball, both hands down. */
export const STANCE_CENTER: Pose = {
  ...STANCE_3PT,
  shL: v(-1.5, 0, 0.05), elL: v(-0.05), shR: v(-1.5, 0, -0.05), elR: v(-0.05),
};

/** Two-point stance for receivers, linebackers and defensive backs. */
export function stance2(lean = 0.42): Pose {
  return flatFeet({
    spine: v(lean), neck: v(-lean * 0.8), head: v(-0.1),
    hipL: v(-0.62, 0, 0.1), knL: v(0.95), hipR: v(-0.25, 0, -0.08), knR: v(0.75),
    shL: v(-0.25, 0, 0.18), elL: v(-1.0), shR: v(0.2, 0, -0.18), elR: v(-1.1),
  });
}

/** Shotgun QB: athletic crouch, hands ready for the snap. */
export const STANCE_GUN: Pose = flatFeet({
  spine: v(0.32), neck: v(-0.28),
  hipL: v(-0.45, 0, 0.12), knL: v(0.65), hipR: v(-0.45, 0, -0.12), knR: v(0.65),
  shL: v(-0.75, 0, 0.12), elL: v(-0.9), shR: v(-0.75, 0, -0.12), elR: v(-0.9),
});

/** Running back in a two-point set behind the QB, hands on thighs. */
export const STANCE_RB: Pose = flatFeet({
  spine: v(0.62), neck: v(-0.55),
  hipL: v(-0.75, 0, 0.12), knL: v(0.95), hipR: v(-0.75, 0, -0.12), knR: v(0.95),
  shL: v(-0.55, 0, 0.1), elL: v(-0.4), shR: v(-0.55, 0, -0.1), elR: v(-0.4),
});

/**
 * Running gait. `phase` advances with distance covered; `k` is effort from 0 (walk)
 * to 1 (sprint). Arms swing opposite the legs, the torso leans with effort.
 */
export function runPose(phase: number, k: number, lean = 0): Pose {
  const s = Math.sin(phase);
  const c = Math.cos(phase);
  const legAmp = 0.35 + 0.62 * k;
  const armAmp = 0.35 + 0.65 * k;
  // Knee folds most during the swing (thigh moving forward)
  const kneeL = 0.2 + (0.25 + 1.45 * k) * Math.max(0, Math.cos(phase - 0.6)) ** 1.5;
  const kneeR = 0.2 + (0.25 + 1.45 * k) * Math.max(0, Math.cos(phase + Math.PI - 0.6)) ** 1.5;
  const p: Pose = {
    pelvis: v(0, -s * 0.12 * k),
    spine: v(0.14 + 0.36 * k + lean, s * 0.16 * k),
    neck: v(-0.08 - 0.22 * k - lean * 0.7),
    hipL: v(-s * legAmp - 0.12 * k, 0, 0.03), knL: v(kneeL),
    hipR: v(s * legAmp - 0.12 * k, 0, -0.03), knR: v(kneeR),
    shL: v(s * armAmp, 0, 0.12), elL: v(-1.25 - 0.3 * k + c * 0.2),
    shR: v(-s * armAmp, 0, -0.12), elR: v(-1.25 - 0.3 * k - c * 0.2),
  };
  flatFeet(p, 0.35);
  // Toe-off: point the trailing foot
  p.anL![0] += Math.max(0, s) * 0.5 * k;
  p.anR![0] += Math.max(0, -s) * 0.5 * k;
  return p;
}

/** Backpedal (defensive backs) and pass-set shuffle (offensive linemen): low, short, quick steps. */
export function backpedalPose(phase: number, k: number, low = 0.5): Pose {
  const s = Math.sin(phase);
  const p: Pose = {
    spine: v(0.35 + low * 0.3), neck: v(-0.3 - low * 0.25),
    hipL: v(-0.55 - low * 0.3 + s * 0.3 * k, 0, 0.12), knL: v(0.85 + low * 0.4 + Math.max(0, -s) * 0.4 * k),
    hipR: v(-0.55 - low * 0.3 - s * 0.3 * k, 0, -0.12), knR: v(0.85 + low * 0.4 + Math.max(0, s) * 0.4 * k),
    shL: v(-0.3 + s * 0.25, 0, 0.2), elL: v(-1.3), shR: v(-0.3 - s * 0.25, 0, -0.2), elR: v(-1.3),
  };
  return flatFeet(p);
}

/** Lineman engaged in a block: low, arms extended into the defender. */
export function blockPose(phase: number, push: number): Pose {
  const s = Math.sin(phase);
  return flatFeet({
    spine: v(0.62 + push * 0.15), neck: v(-0.5),
    hipL: v(-0.9 + s * 0.2, 0, 0.16), knL: v(1.05),
    hipR: v(-0.6 - s * 0.2, 0, -0.16), knR: v(0.95),
    shL: v(-1.25, 0, 0.12), elL: v(-0.55), shR: v(-1.25, 0, -0.12), elR: v(-0.55),
  });
}

// Upper-body overlays

export const CARRY_TUCK: Pose = { shR: v(-0.15, 0, -0.08), elR: v(-1.95, 0.35, 0), wrR: v(0.2, 0, 0) };

export const QB_HOLD: Pose = { shL: v(-0.85, 0, 0.1), elL: v(-1.35), shR: v(-0.85, 0, -0.1), elR: v(-1.35) };

/** Throwing motion keyed by u: 0 = set, 0.6 = cocked, 0.8 = release, 1 = follow-through. */
export function throwPose(u: number): Pose {
  const keys: [number, Pose][] = [
    [0, { spine: v(0.15), shL: v(-0.85, 0, 0.1), elL: v(-1.35), shR: v(-0.85, 0, -0.1), elR: v(-1.35) }],
    [0.6, { spine: v(-0.05, 0.6), chest: v(0, 0.25), shL: v(-1.45, 0, 0.3), elL: v(-0.45), shR: v(0.35, 0, -1.5), elR: v(0, 0, -1.75), wrR: v(0.3) }],
    [0.8, { spine: v(0.2, -0.2), chest: v(0.05, -0.15), shL: v(-0.5, 0, 0.45), elL: v(-1.2), shR: v(-0.9, 0, -2.1), elR: v(0, 0, -0.45), wrR: v(-0.4) }],
    [1, { spine: v(0.5, -0.45), chest: v(0.1, -0.15), shL: v(0.1, 0, 0.35), elL: v(-1.3), shR: v(-1.1, 0, 0.25), elR: v(-0.5), wrR: v(-0.4) }],
  ];
  return keyed(keys, u);
}

/** Reaching for a pass: hands up and out in front, thumbs together. */
export const CATCH_REACH: Pose = { shL: v(-2.25, 0, -0.05), elL: v(-0.45), shR: v(-2.25, 0, 0.05), elR: v(-0.45), neck: v(-0.25), head: v(-0.2) };

/** Laid-out dive for a ball out of reach. */
export const DIVE: Pose = flatFeet({
  spine: v(0.15), neck: v(-0.6), shL: v(-2.9, 0, 0.1), elL: v(-0.1), shR: v(-2.9, 0, -0.1), elR: v(-0.1),
  hipL: v(0.2), knL: v(0.6), hipR: v(0.35), knR: v(0.3),
});

/** Arms spread to wrap the ball carrier. */
export const TACKLE_WRAP: Pose = { shL: v(-1.5, 0, 0.55), elL: v(-0.9), shR: v(-1.5, 0, -0.55), elR: v(-0.9), neck: v(-0.5) };

/** Lying face down after going to the turf. */
export const DOWN: Pose = flatFeet({
  spine: v(0.05), neck: v(-0.5), shL: v(-2.6, 0, 0.3), elL: v(-0.6), shR: v(-0.4, 0, -0.3), elR: v(-1.4),
  hipL: v(0.1, 0, 0.1), knL: v(0.4), hipR: v(-0.4, 0, -0.1), knR: v(0.9),
}, 0);

export const CELEBRATE: Pose = { shL: v(-2.9, 0, 0.35), elL: v(-0.25), shR: v(-2.9, 0, -0.35), elR: v(-0.25), neck: v(0.15), spine: v(-0.12) };

/** Pass rusher: hands up fighting through, or arms high to bat the ball. */
export const RUSH_HANDS: Pose = { shL: v(-1.6, 0, 0.25), elL: v(-0.9), shR: v(-1.1, 0, -0.25), elR: v(-1.2) };

function keyed(keys: [number, Pose][], u: number): Pose {
  if (u <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    if (u <= keys[i][0]) {
      const k = (u - keys[i - 1][0]) / (keys[i][0] - keys[i - 1][0]);
      const e = k * k * (3 - 2 * k);
      return blend(keys[i - 1][1], keys[i][1], e, UPPER);
    }
  }
  return keys[keys.length - 1][1];
}

/** Overlays only the joints present in `over` (e.g. arms) onto a base pose. */
export function overlay(base: Pose, over: Pose, t: number): Pose {
  const only = Object.keys(over) as JointName[];
  return blend(base, { ...base, ...over }, t, only);
}
