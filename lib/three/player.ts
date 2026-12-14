import * as THREE from 'three';
import type { Uniform } from './uniforms';
import { jerseyTexture, numberDecalTexture, sleeveTexture } from './textures';

/**
 * A procedurally modeled football player: helmet with facemask, shoulder pads, numbered
 * jersey, pants, socks and cleats, on a joint hierarchy that the animation code poses
 * each frame. Modeled in meters, then scaled to yards (the field's unit) and to the
 * player's listed height and weight.
 */

export const M_TO_YD = 1 / 0.9144;

// Segment lengths for a 6'2" player, in meters
const THIGH = 0.45;
const SHIN = 0.44;
const ANKLE_H = 0.085;
const UPPER_ARM = 0.3;
const FOREARM = 0.27;
export const STAND_HIP = THIGH + SHIN + ANKLE_H;

export const JOINTS = [
  'pelvis', 'spine', 'chest', 'neck', 'head',
  'shL', 'elL', 'wrL', 'shR', 'elR', 'wrR',
  'hipL', 'knL', 'anL', 'hipR', 'knR', 'anR',
] as const;
export type JointName = (typeof JOINTS)[number];
export type Pose = Partial<Record<JointName, [number, number, number]>>;

export interface PlayerLook {
  uniform: Uniform;
  number?: number;
  name?: string;
  heightIn?: number;
  weightLb?: number;
  /** Lineman build: wider and thicker. */
  big?: boolean;
  seed: number;
}

/** Shared materials per uniform; jerseys get their own because the numbers differ. */
const matCache = new Map<string, THREE.Material>();
function mat(key: string, make: () => THREE.Material): THREE.Material {
  let m = matCache.get(key);
  if (!m) {
    m = make();
    matCache.set(key, m);
  }
  return m;
}
const std = (color: string, roughness = 0.7, metalness = 0) => mat(`std:${color}:${roughness}:${metalness}`, () => new THREE.MeshStandardMaterial({ color, roughness, metalness }));
const glossy = (color: string) =>
  mat(`gloss:${color}`, () => new THREE.MeshPhysicalMaterial({ color, roughness: 0.28, metalness: 0.15, clearcoat: 1, clearcoatRoughness: 0.08 }));

/** Lathe from (radius, height) pairs listed bottom to top; ends are closed. */
function lathe(profile: [number, number][], segments = 18, phiStart = 0): THREE.LatheGeometry {
  const pts = profile.map(([r, y]) => new THREE.Vector2(Math.max(r, 0.0001), y));
  return new THREE.LatheGeometry(pts, segments, phiStart);
}

/** A limb segment hanging down from its joint: radius r0 at the joint to r1 at length L. */
function limb(L: number, r0: number, rMid: number, r1: number): THREE.LatheGeometry {
  return lathe([
    [0, -L - r1 * 0.6],
    [r1 * 0.75, -L - r1 * 0.35],
    [r1, -L],
    [rMid, -L * 0.45],
    [r0, -L * 0.08],
    [r0 * 0.8, r0 * 0.45],
    [0, r0 * 0.75],
  ]);
}

const geoCache = new Map<string, THREE.BufferGeometry>();
function geo<T extends THREE.BufferGeometry>(key: string, make: () => T): T {
  let g = geoCache.get(key);
  if (!g) {
    g = make();
    g.name = key.replace(/[\d.]+$/, '');
    geoCache.set(key, g);
  }
  return g as T;
}

/** Small parts skip the shadow pass; their shadow is lost in the body's anyway. */
const NO_SHADOW = new Set(['belt', 'collar', 'wristband', 'thumb', 'stripe', 'sockStripe', 'sole', 'chin', 'facemask', 'hstripe', 'flare', 'face', 'visor', 'knee', 'decal']);

function mesh(g: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D, pos?: [number, number, number], rot?: [number, number, number], scale?: [number, number, number]) {
  const o = new THREE.Mesh(g, m);
  o.castShadow = !NO_SHADOW.has(g.name);
  if (pos) o.position.set(...pos);
  if (rot) o.rotation.set(...rot);
  if (scale) o.scale.set(...scale);
  parent.add(o);
  return o;
}

function group(parent: THREE.Object3D, pos: [number, number, number] = [0, 0, 0]) {
  const g = new THREE.Group();
  g.position.set(...pos);
  parent.add(g);
  return g;
}

/** Facemask bars as tubes along curves in front of the face. */
function facemaskGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const arc = (y: number, r: number, span: number, z0: number) => {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 12; i++) {
      const a = -span / 2 + (span * i) / 12;
      pts.push(new THREE.Vector3(Math.sin(a) * r, y, Math.cos(a) * r + z0));
    }
    return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 16, 0.0075, 6, false);
  };
  parts.push(arc(0.0, 0.125, 2.3, 0.035), arc(-0.045, 0.118, 1.9, 0.04), arc(-0.09, 0.1, 1.5, 0.045));
  // Center bar and side struts
  const vert = (x: number, z: number) =>
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(x, 0.02, z), new THREE.Vector3(x, -0.05, z + 0.012), new THREE.Vector3(x * 0.8, -0.1, z)]), 6, 0.007, 6, false);
  parts.push(vert(0, 0.16), vert(0.055, 0.145), vert(-0.055, 0.145));
  return mergeGeometries(parts);
}

/** Minimal merge for non-indexed + indexed tube geometries (same attributes). */
function mergeGeometries(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const nonIndexed = list.map((g) => (g.index ? g.toNonIndexed() : g));
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal']) {
    const arrays = nonIndexed.map((g) => g.getAttribute(name).array as Float32Array);
    const total = arrays.reduce((n, a) => n + a.length, 0);
    const merged = new Float32Array(total);
    let o = 0;
    for (const a of arrays) {
      merged.set(a, o);
      o += a.length;
    }
    out.setAttribute(name, new THREE.BufferAttribute(merged, 3));
  }
  return out;
}

export class PlayerModel {
  readonly root = new THREE.Group();
  /** Body under the root: the root holds field position and heading, the body falls and leans. */
  readonly body = new THREE.Group();
  readonly joints = {} as Record<JointName, THREE.Group>;
  /** Where a carried ball sits: tucked under the right arm, or in the right hand. */
  readonly tuckSocket: THREE.Object3D;
  readonly handSocket: THREE.Object3D;
  readonly scale: number;
  private readonly legLen: number;

  constructor(look: PlayerLook) {
    const u = look.uniform;
    const height = (look.heightIn ?? (look.big ? 77 : 73)) / 74;
    const weight = look.weightLb ?? (look.big ? 312 : 215);
    // Bulk from weight relative to height: 0.9 (lean WR) to ~1.35 (lineman)
    const bulk = Math.min(1.4, Math.max(0.88, (weight / 215) ** 0.62 / height ** 0.5));
    this.scale = height * M_TO_YD;
    this.root.scale.setScalar(this.scale);
    this.root.add(this.body);
    this.legLen = STAND_HIP;

    const rnd = mulberry(look.seed);
    const jerseyMat = new THREE.MeshStandardMaterial({ map: jerseyTexture(u, look.number, look.name?.split(' ').slice(-1)[0]), roughness: 0.62 });
    const padMat = new THREE.MeshStandardMaterial({ map: sleeveTexture(u, look.number), roughness: 0.6 });
    const pants = std(u.pants, 0.55);
    const trim = std(u.trim, 0.6);
    const socks = std(u.socks, 0.75);
    // Most players wear arm sleeves and gloves; colors vary per player
    const sleeveColor = [u.jersey, '#111111', '#F2F2F2', u.trim][Math.floor(rnd() * 4)];
    const armMat = std(sleeveColor, 0.65);
    const glove = std(rnd() < 0.5 ? '#151515' : rnd() < 0.5 ? '#EDEDED' : u.trim, 0.5);
    const cleat = std(rnd() < 0.55 ? '#F4F4F4' : '#111111', 0.45);
    const skin = std(['#7A5236', '#5A3A26', '#A0714F', '#C4926D'][Math.floor(rnd() * 4)], 0.6);
    const helmet = glossy(u.helmet);
    const mask = std(u.mask, 0.35, 0.6);

    const w = Math.round(bulk * 20) / 20; // girth multiplier, quantized so geometry is shared
    const j = this.joints;

    j.pelvis = group(this.body, [0, STAND_HIP, 0]);
    // Hips and seat in pants color
    mesh(geo(`hips${w}`, () => lathe([[0, -0.13], [0.11 * w, -0.12], [0.165 * w, -0.04], [0.16 * w, 0.06], [0.15 * w, 0.12], [0, 0.13]], 20)), pants, j.pelvis, [0, 0, 0], undefined, [1.12, 1, 0.92]);
    mesh(geo('belt', () => new THREE.TorusGeometry(0.152, 0.012, 6, 24)), std('#111111', 0.5), j.pelvis, [0, 0.11, 0], [Math.PI / 2, 0, 0], [1.12 * w, 0.92 * w, 1]);

    j.spine = group(j.pelvis, [0, 0.1, 0]);
    // Torso: waist to collar, wider than deep. Seam on the right side so the numbers sit front and back.
    const torso = mesh(
      geo(`torso${w}`, () =>
        lathe([[0.13 * w, -0.02], [0.14 * w, 0.08], [0.16 * w, 0.19], [0.175 * w, 0.28], [0.17 * w, 0.34], [0.12 * w, 0.4], [0.06, 0.43], [0, 0.43]], 28, -Math.PI / 2)),
      jerseyMat,
      j.spine,
      [0, 0, 0.005],
      undefined,
      [1.32, 1, 0.86],
    );
    torso.name = 'torso';

    j.chest = group(j.spine, [0, 0.3, 0]);
    // Shoulder pads under the jersey: a dome that overhangs the shoulders, the
    // broad silhouette of a football player. Seam on the right side, like the torso.
    const pw = Math.min(w, 1.22);
    mesh(
      geo(`pads${pw}`, () => lathe([[0, -0.15], [0.165, -0.15], [0.19, -0.11], [0.205, -0.04], [0.21, 0.0], [0.19, 0.06], [0.15, 0.105], [0.1, 0.13], [0.07, 0.135], [0, 0.135]], 28, -Math.PI / 2)),
      padMat,
      j.chest,
      [0, 0.02, 0.0],
      undefined,
      [1.42 * pw, 0.9, 1.02 * pw],
    );
    // Front and back numbers as decals following the curve of the pads
    const lastName = look.name?.split(' ').slice(-1)[0];
    const decal = (back: boolean) => {
      const m = new THREE.MeshStandardMaterial({ map: numberDecalTexture(u, look.number, back ? lastName : undefined), transparent: true, alphaTest: 0.35, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2 });
      mesh(geo('decal', () => new THREE.CylinderGeometry(0.212, 0.212, 0.25, 14, 1, true, -0.62, 1.24)), m, j.chest, [0, -0.025, 0], [0, back ? Math.PI : 0, 0], [1.42 * pw, 1, 1.02 * pw]);
    };
    if (look.number !== undefined) {
      decal(false);
      decal(true);
    }
    // Collar
    mesh(geo('collar', () => new THREE.TorusGeometry(0.075, 0.014, 6, 20)), trim, j.chest, [0, 0.15, 0.012], [Math.PI / 2 - 0.2, 0, 0]);

    j.neck = group(j.chest, [0, 0.13, 0]);
    mesh(geo('neck', () => lathe([[0.06, -0.02], [0.058, 0.06], [0.055, 0.1]], 12)), skin, j.neck);

    j.head = group(j.neck, [0, 0.085, 0.015]);
    this.buildHelmet(j.head, helmet, mask, skin, std(u.trim, 0.4), rnd() < 0.25);

    const shoulderX = 0.235 * Math.min(w, 1.22);
    for (const side of ['L', 'R'] as const) {
      const s = side === 'L' ? 1 : -1;
      const sh = (j[`sh${side}`] = group(j.chest, [s * shoulderX, 0.03, 0]));
      // Jersey sleeve over the pad cap, then arm sleeve
      mesh(geo(`sleeve${w}`, () => limb(0.13, 0.085 * w, 0.08 * w, 0.072 * w)), padMat, sh);
      mesh(geo(`upper${w}`, () => limb(UPPER_ARM, 0.07 * w, 0.065 * w, 0.05 * w)), armMat, sh);
      const el = (j[`el${side}`] = group(sh, [0, -UPPER_ARM, 0]));
      mesh(geo(`fore${w}`, () => limb(FOREARM, 0.05 * w, 0.052 * w, 0.038 * w)), armMat, el);
      mesh(geo('wristband', () => new THREE.CylinderGeometry(0.044, 0.042, 0.05, 12)), std('#F4F4F4', 0.8), el, [0, -FOREARM + 0.03, 0]);
      const wr = (j[`wr${side}`] = group(el, [0, -FOREARM, 0]));
      // Gloved hand: palm plus fingers block
      mesh(geo('palm', () => new THREE.CapsuleGeometry(0.035, 0.06, 4, 8)), glove, wr, [0, -0.06, 0.005], undefined, [1.05, 1, 0.62]);
      mesh(geo('thumb', () => new THREE.CapsuleGeometry(0.014, 0.04, 3, 6)), glove, wr, [s * 0.032, -0.05, 0.022], [0.3, 0, s * 0.5]);
    }

    for (const side of ['L', 'R'] as const) {
      const s = side === 'L' ? 1 : -1;
      const hip = (j[`hip${side}`] = group(j.pelvis, [s * 0.1 * w, -0.04, 0]));
      mesh(geo(`thigh${w}`, () => limb(THIGH, 0.11 * w, 0.095 * w, 0.068 * w)), pants, hip);
      // Pants stripe down the outer thigh
      mesh(geo('stripe', () => new THREE.BoxGeometry(0.012, THIGH * 0.95, 0.03)), trim, hip, [s * 0.09 * w, -THIGH * 0.5, 0], [0, 0, -s * 0.075]);
      const kn = (j[`kn${side}`] = group(hip, [0, -THIGH, 0]));
      // Knee pad bulge in the pants, then socks to the ankle
      mesh(geo(`knee${w}`, () => new THREE.SphereGeometry(0.068 * w, 12, 10)), pants, kn, [0, 0, 0.012], undefined, [1, 1.05, 1]);
      mesh(geo(`shin${w}`, () => limb(SHIN, 0.062 * w, 0.06 * w, 0.042)), socks, kn);
      mesh(geo('sockStripe', () => new THREE.CylinderGeometry(0.069, 0.067, 0.03, 14)), trim, kn, [0, -0.08, 0], undefined, [w, 1, w]);
      const an = (j[`an${side}`] = group(kn, [0, -SHIN, 0]));
      // Cleat: toe forward (+z)
      mesh(geo('cleat', () => new THREE.CapsuleGeometry(0.048, 0.17, 4, 10)), cleat, an, [0, -0.045, 0.06], [Math.PI / 2, 0, 0], [1, 1, 0.75]);
      mesh(geo('sole', () => new THREE.BoxGeometry(0.085, 0.018, 0.25)), std('#1A1A1A', 0.9), an, [0, -0.08, 0.06]);
    }

    this.tuckSocket = new THREE.Object3D();
    this.tuckSocket.position.set(-0.17 * w, 0.12, 0.13);
    this.tuckSocket.rotation.set(-0.5, 0, 0);
    j.chest.add(this.tuckSocket);
    this.handSocket = new THREE.Object3D();
    this.handSocket.position.set(0, -0.08, 0.05);
    j.wrR.add(this.handSocket);
  }

  private buildHelmet(head: THREE.Group, shell: THREE.Material, maskMat: THREE.Material, skin: THREE.Material, stripe: THREE.Material, visor: boolean) {
    // Face inside the helmet, mostly in shadow
    mesh(geo('face', () => new THREE.SphereGeometry(0.1, 16, 12)), skin, head, [0, 0.03, 0.035], undefined, [0.82, 1.05, 0.95]);
    // Shell: crown plus sides, open at the face
    mesh(geo('crown', () => new THREE.SphereGeometry(0.15, 32, 16, 0, Math.PI * 2, 0, Math.PI * 0.56)), shell, head, [0, 0.04, 0], undefined, [0.94, 1.02, 1.1]);
    mesh(geo('jaw', () => new THREE.SphereGeometry(0.15, 32, 10, Math.PI * 0.32, Math.PI * 1.36, Math.PI * 0.5, Math.PI * 0.28)), shell, head, [0, 0.04, 0], undefined, [0.94, 1.02, 1.1]);
    // Back flare
    mesh(geo('flare', () => new THREE.TorusGeometry(0.13, 0.016, 6, 20, Math.PI)), shell, head, [0, -0.05, -0.02], [Math.PI / 2, 0, Math.PI], [1.04, 1.1, 1]);
    // Center stripe front to back
    mesh(geo('hstripe', () => new THREE.TorusGeometry(0.152, 0.012, 4, 24, Math.PI * 0.95)), stripe, head, [0, 0.04, 0], [0, Math.PI / 2, Math.PI * 0.03], [1, 1.02, 1.1]);
    mesh(geo('facemask', facemaskGeometry), maskMat, head, [0, 0.03, 0.012]);
    // Chin strap and ear pads
    mesh(geo('chin', () => new THREE.CapsuleGeometry(0.025, 0.03, 4, 8)), std('#F4F4F4', 0.6), head, [0, -0.07, 0.11], [0, 0, Math.PI / 2]);
    if (visor) {
      mesh(geo('visor', () => new THREE.SphereGeometry(0.152, 20, 6, -0.6, 1.2, Math.PI * 0.4, Math.PI * 0.14)), mat('visor', () => new THREE.MeshPhysicalMaterial({ color: '#0b0d12', roughness: 0.05, metalness: 0.4, clearcoat: 1 })), head, [0, 0.03, 0], undefined, [0.95, 1, 1.1]);
    }
  }

  /** Applies joint rotations and lifts the body so the lower foot touches the turf. */
  applyPose(p: Pose, extra: { crouch?: number } = {}) {
    for (const name of JOINTS) {
      const r = p[name];
      if (r) this.joints[name].rotation.set(r[0], r[1], r[2]);
      else this.joints[name].rotation.set(0, 0, 0);
    }
    // Vertical reach of each leg from its hip joint to the sole
    const reach = (hip: [number, number, number] | undefined, knee: [number, number, number] | undefined, pelvisPitch: number) => {
      const a1 = (hip?.[0] ?? 0) + pelvisPitch;
      const a2 = a1 + (knee?.[0] ?? 0);
      const tilt1 = Math.cos(hip?.[2] ?? 0);
      return THIGH * Math.cos(a1) * tilt1 + SHIN * Math.cos(a2) * tilt1 + ANKLE_H;
    };
    const pp = p.pelvis?.[0] ?? 0;
    const support = Math.max(reach(p.hipL, p.knL, pp), reach(p.hipR, p.knR, pp));
    this.joints.pelvis.position.y = support + 0.04 - (extra.crouch ?? 0);
    void this.legLen;
  }

  dispose() {
    this.root.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (m && m.map) {
        m.map.dispose();
        m.dispose();
      }
    });
  }
}

function mulberry(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
