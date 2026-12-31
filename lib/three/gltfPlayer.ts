import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { M_TO_YD, PlayerLook } from './player';
import { setPrepass } from './render';
import { gltfJerseyTexture } from './textures';

/**
 * The Blender-built player (scripts/blender/build_player.py): one skinned mesh and
 * its animation clips, loaded once and cloned for all 22 players. Each clone gets
 * its team colors by material name and plays clips through its own AnimationMixer.
 * If the file is missing or broken, loadPlayerAsset resolves to null and the field
 * keeps the procedural PlayerModel.
 */

export const PLAYER_MODEL_URL = '/models/player.glb';

export const CLIPS = [
  'idle', 'hands_on_hips', 'stance_3pt', 'stance_center', 'stance_2pt', 'stance_rb', 'qb_shotgun', 'qb_hold',
  'jog', 'run', 'run_carry', 'backpedal', 'pass_set', 'block', 'throw', 'catch', 'dive', 'tackle', 'fall', 'celebrate',
] as const;
export type ClipName = (typeof CLIPS)[number];

/** Clips that play once and hold their last frame. */
const ONE_SHOT = new Set<ClipName>(['throw', 'catch', 'dive', 'tackle', 'fall']);
/** Stride cycles: switching between them keeps the stride phase. */
const GAITS = new Set<ClipName>(['jog', 'run', 'run_carry', 'backpedal', 'pass_set']);

/** Seconds into the throw clip when the ball leaves the hand. */
export const THROW_RELEASE = 0.45;
/** Seconds into the catch clip when the hands are up for the ball. */
export const CATCH_REACH = 0.2;

/** Clips that can play on the upper body alone, over running legs (catching or throwing on the move). */
export type UpperClip = 'catch' | 'throw';
const UPPER_BONES = new Set(['spine', 'chest', 'neck', 'head', 'shL', 'elL', 'wrL', 'shR', 'elR', 'wrR']);
const LEG_GAITS: ClipName[] = ['jog', 'run', 'run_carry'];

export interface PlayerAsset {
  scene: THREE.Object3D;
  /** The authored clips, plus derived ones: `<upper>_upper` and `<gait>_legs`. */
  clips: Map<string, THREE.AnimationClip>;
  /** Ground covered per jog and run cycle in model meters, exported from the Blender rig. */
  strides: { jog: number; run: number };
  /** Merged body for the shadow and depth passes, made with the first player. */
  body?: THREE.BufferGeometry | null;
}

function readStrides(scene: THREE.Object3D) {
  let strides = { jog: 1.54, run: 3.14 };
  scene.traverse((o) => {
    if (typeof o.userData?.strides !== 'string') return;
    try {
      strides = { ...strides, ...JSON.parse(o.userData.strides) };
    } catch {
      // keep the defaults
    }
  });
  return strides;
}

export const isOneShot = (name: ClipName) => ONE_SHOT.has(name);

const boneOf = (track: THREE.KeyframeTrack) => track.name.split('.')[0];

/**
 * Evens out a looping gait clip with circular smoothing, so the loop seam and any
 * per-frame kinks in the sampled poses don't show, and scales the pelvis bob by `bob`.
 * The Blender rig already authors a runner's bob, so the gaits keep it (bob = 1).
 */
function smoothLoop(clip: THREE.AnimationClip, passes: number, bob: number) {
  for (const track of clip.tracks) {
    const size = track.getValueSize();
    const v = track.values;
    const n = track.times.length - 1; // the last key repeats the first
    if (n < 4) continue;
    const quat = track instanceof THREE.QuaternionKeyframeTrack;
    if (quat) {
      // Keep neighbouring quaternions in the same hemisphere before averaging
      for (let i = 1; i <= n; i++) {
        let dot = 0;
        for (let c = 0; c < 4; c++) dot += v[i * 4 + c] * v[(i - 1) * 4 + c];
        if (dot < 0) for (let c = 0; c < 4; c++) v[i * 4 + c] *= -1;
      }
    }
    for (let pass = 0; pass < passes; pass++) {
      const src = Array.from(v);
      for (let i = 0; i < n; i++) {
        const a = (i - 1 + n) % n;
        const b = (i + 1) % n;
        let len = 0;
        for (let c = 0; c < size; c++) {
          let pa = src[a * size + c];
          let pb = src[b * size + c];
          if (quat) {
            // Wrap-around neighbours may sit in the other hemisphere
            let da = 0;
            let db = 0;
            for (let k = 0; k < 4; k++) {
              da += src[a * 4 + k] * src[i * 4 + k];
              db += src[b * 4 + k] * src[i * 4 + k];
            }
            if (da < 0) pa = -pa;
            if (db < 0) pb = -pb;
          }
          const val = 0.25 * pa + 0.5 * src[i * size + c] + 0.25 * pb;
          v[i * size + c] = val;
          len += val * val;
        }
        if (quat) {
          len = Math.sqrt(len) || 1;
          for (let c = 0; c < 4; c++) v[i * 4 + c] /= len;
        }
      }
      for (let c = 0; c < size; c++) v[n * size + c] = v[c];
    }
    if (boneOf(track) === 'pelvis' && track instanceof THREE.VectorKeyframeTrack) {
      // Height (y) bob around its mean
      let mean = 0;
      for (let i = 0; i < n; i++) mean += v[i * 3 + 1];
      mean /= n;
      for (let i = 0; i <= n; i++) v[i * 3 + 1] = mean + (v[i * 3 + 1] - mean) * bob;
    }
  }
}

/** A copy of a clip with only some bones' tracks. */
const subClip = (clip: THREE.AnimationClip, name: string, keep: (bone: string) => boolean) =>
  new THREE.AnimationClip(name, clip.duration, clip.tracks.filter((t) => keep(boneOf(t))).map((t) => t.clone()));

function refineClips(clips: Map<string, THREE.AnimationClip>) {
  for (const g of ['jog', 'run', 'run_carry', 'backpedal', 'pass_set']) {
    const c = clips.get(g);
    if (c) smoothLoop(c, 1, 1);
  }
  for (const u of ['catch', 'throw'] as UpperClip[]) {
    const c = clips.get(u);
    if (c) clips.set(`${u}_upper`, subClip(c, `${u}_upper`, (b) => UPPER_BONES.has(b)));
  }
  for (const g of LEG_GAITS) {
    const c = clips.get(g);
    if (c) clips.set(`${g}_legs`, subClip(c, `${g}_legs`, (b) => !UPPER_BONES.has(b)));
  }
}

let pending: Promise<PlayerAsset | null> | null = null;

/** Loads the shared player model once; null when it cannot be used. */
export function loadPlayerAsset(url = PLAYER_MODEL_URL): Promise<PlayerAsset | null> {
  if (!pending) {
    pending = new GLTFLoader()
      .loadAsync(url)
      .then((gltf) => {
        const clips = new Map<string, THREE.AnimationClip>();
        for (const c of gltf.animations) clips.set(c.name, c);
        const missing = CLIPS.filter((n) => !clips.has(n));
        let skinned = false;
        gltf.scene.traverse((o) => (skinned ||= (o as THREE.SkinnedMesh).isSkinnedMesh === true));
        if (!skinned || missing.length) throw new Error(`player model is missing ${skinned ? `clips: ${missing.join(', ')}` : 'its skinned mesh'}`);
        refineClips(clips);
        return { scene: gltf.scene, clips, strides: readStrides(gltf.scene) };
      })
      .catch((err) => {
        console.warn('Player model failed to load, keeping the procedural players', err);
        pending = null;
        return null;
      });
  }
  return pending;
}

const matCache = new Map<string, THREE.Material>();
function cached(key: string, make: () => THREE.Material): THREE.Material {
  let m = matCache.get(key);
  if (!m) {
    m = make();
    matCache.set(key, m);
  }
  return m;
}
let knit: THREE.DataTexture | null = null;
/** Tiny mesh-knit normal map: rows of raised stitches, tiled over jerseys and pants. */
function knitNormal(): THREE.DataTexture {
  if (knit) return knit;
  const N = 32;
  const h = (x: number, y: number) => {
    // Offset rows of rounded stitches
    const row = Math.floor(y / 4);
    const u = ((x + (row % 2) * 2) % 4) / 4 - 0.5;
    const v = (y % 4) / 4 - 0.5;
    return Math.max(0, 1 - (u * u + v * v) * 3.2);
  };
  const data = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const dx = (h((x + 1) % N, y) - h((x + N - 1) % N, y)) * 1.5;
      const dy = (h(x, (y + 1) % N) - h(x, (y + N - 1) % N)) * 1.5;
      const l = Math.hypot(dx, dy, 1);
      const i = (y * N + x) * 4;
      data[i] = ((-dx / l) * 0.5 + 0.5) * 255;
      data[i + 1] = ((dy / l) * 0.5 + 0.5) * 255;
      data[i + 2] = ((1 / l) * 0.5 + 0.5) * 255;
      data[i + 3] = 255;
    }
  }
  knit = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  knit.wrapS = knit.wrapT = THREE.RepeatWrapping;
  knit.repeat.set(40, 20);
  knit.generateMipmaps = true;
  knit.minFilter = THREE.LinearMipmapLinearFilter;
  knit.magFilter = THREE.LinearFilter;
  knit.needsUpdate = true;
  return knit;
}

/** Fabric: soft sheen at grazing angles (the jersey's shine under the lights) and a knit. */
const fabric = (color: string, roughness: number) =>
  cached(`fabric:${color}:${roughness}`, () => new THREE.MeshPhysicalMaterial({ color, roughness, sheen: 0.6, sheenRoughness: 0.45, sheenColor: new THREE.Color('#ffffff').lerp(new THREE.Color(color), 0.5), normalMap: knitNormal(), normalScale: new THREE.Vector2(0.25, 0.25) }));

const std = (color: string, roughness: number, metalness = 0) =>
  cached(`std:${color}:${roughness}:${metalness}`, () => new THREE.MeshStandardMaterial({ color, roughness, metalness }));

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

/** In the model's own space (meters), feet at the origin. */
const POSE_BOUNDS = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 3.5);
/** The helmet shell is drawn from both sides, everything else from outside. */
const BODY_MATERIALS = [new THREE.MeshBasicMaterial(), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })];

/**
 * Cloning gives every part of the player its own copy of the same skeleton, each with its
 * matrices worked out and uploaded every frame. Puts them all on one.
 */
function shareSkeleton(model: THREE.Object3D): THREE.Skeleton | null {
  let shared: THREE.Skeleton | null = null;
  model.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (!m.isSkinnedMesh) return;
    if (!shared) shared = m.skeleton;
    else if (m.skeleton.bones.length === shared.bones.length && m.skeleton.bones.every((b, i) => b === shared!.bones[i])) m.skeleton = shared;
  });
  return shared;
}

/** The parts that cast shadows as one geometry in two groups; null if they don't fit together. */
function mergeBody(parts: THREE.SkinnedMesh[]): THREE.BufferGeometry | null {
  if (parts.some((p) => p.skeleton !== parts[0].skeleton || !p.matrix.equals(parts[0].matrix) || !p.bindMatrix.equals(parts[0].bindMatrix))) return null;
  const solid = parts.filter((p) => p.castShadow);
  const twoSided = (p: THREE.SkinnedMesh) => (p.material as THREE.Material).side === THREE.DoubleSide;
  const sorted = [...solid.filter((p) => !twoSided(p)), ...solid.filter(twoSided)];
  const slim = sorted.map((p) => {
    const g = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'skinIndex', 'skinWeight']) g.setAttribute(name, p.geometry.getAttribute(name));
    g.setIndex(p.geometry.index);
    return g;
  });
  const merged = mergeGeometries(slim);
  if (!merged) return null;
  const count = (list: THREE.SkinnedMesh[]) => list.reduce((n, p) => n + (p.geometry.index?.count ?? p.geometry.getAttribute('position').count), 0);
  const front = count(solid.filter((p) => !twoSided(p)));
  merged.addGroup(0, front, 0);
  merged.addGroup(front, count(solid) - front, 1);
  return merged;
}

export class GltfPlayer {
  readonly root = new THREE.Group();
  readonly body = new THREE.Group();
  readonly tuckSocket = new THREE.Object3D();
  readonly handSocket = new THREE.Object3D();
  readonly scale: number;
  /** Yards covered per cycle of the jog and run clips at this player's size. */
  readonly stride: { jog: number; run: number };
  private readonly mixer: THREE.AnimationMixer;
  private readonly actions = new Map<string, THREE.AnimationAction>();
  private readonly jersey: THREE.MeshPhysicalMaterial;
  private readonly skeleton: THREE.Skeleton | null;
  private current: ClipName | null = null;
  /** The clip actually playing on the base layer: a gait's legs-only copy while an upper clip runs. */
  private base: string | null = null;
  private upper: UpperClip | null = null;
  private lastOpts: { cyclesPerSecond?: number; fade?: number; speed?: number } = {};

  constructor(
    private readonly asset: PlayerAsset,
    look: PlayerLook,
  ) {
    const u = look.uniform;
    const height = (look.heightIn ?? (look.big ? 77 : 73)) / 74;
    const weight = look.weightLb ?? (look.big ? 312 : 215);
    const bulk = Math.min(1.4, Math.max(0.88, (weight / 215) ** 0.62 / height ** 0.5));
    // The model is built for a 215 lb player; linemen get wider, receivers leaner
    const girth = 1 + (bulk - 1) * 0.55;
    this.scale = height * M_TO_YD;
    this.stride = { jog: asset.strides.jog * this.scale, run: asset.strides.run * this.scale };
    this.root.scale.set(this.scale * girth, this.scale, this.scale * (1 + (girth - 1) * 0.7));
    this.root.add(this.body);

    const model = cloneSkinned(asset.scene);
    const rnd = mulberry(look.seed);
    this.jersey = new THREE.MeshPhysicalMaterial({
      map: gltfJerseyTexture(u, look.number, look.name?.split(' ').slice(-1)[0]),
      roughness: 0.68,
      sheen: 0.65,
      sheenRoughness: 0.45,
      sheenColor: new THREE.Color('#ffffff').lerp(new THREE.Color(u.jersey), 0.5),
      normalMap: knitNormal(),
      normalScale: new THREE.Vector2(0.3, 0.3),
    });
    const skin = std(['#7A5236', '#5A3A26', '#A0714F', '#C4926D'][Math.floor(rnd() * 4)], 0.5);
    const glove = std(rnd() < 0.5 ? '#151515' : rnd() < 0.5 ? '#EDEDED' : u.trim, 0.5);
    const cleat = std(rnd() < 0.55 ? '#F4F4F4' : '#111111', 0.45);
    const byName: Record<string, THREE.Material> = {
      helmet: cached(`helmet:${u.helmet}`, () => new THREE.MeshPhysicalMaterial({ color: u.helmet, roughness: 0.28, metalness: 0.15, clearcoat: 1, clearcoatRoughness: 0.08, side: THREE.DoubleSide })),
      mask: std(u.mask, 0.3, 0.85),
      jersey: this.jersey,
      pants: fabric(u.pants, 0.5),
      socks: fabric(u.socks, 0.78),
      trim: std(u.trim, 0.6),
      skin,
      glove,
      cleat,
      tape: std('#F2F2F2', 0.8),
      dark: std('#161616', 0.85),
    };
    model.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (!m.isMesh) return;
      const name = (m.material as THREE.Material).name;
      if (byName[name]) m.material = byName[name];
      m.castShadow = name !== 'mask' && name !== 'tape';
      // Self-shadowing: the helmet shades the face, pads the arms
      m.receiveShadow = true;
      // Bounds with room for any pose: the bind pose's don't cover a player lying on the turf
      m.boundingSphere = POSE_BOUNDS;
    });

    this.skeleton = shareSkeleton(model);
    this.addPrepassBody(model);

    // Ball sockets, placed in the bind pose relative to the chest and right wrist
    model.updateMatrixWorld(true);
    this.attach(model, 'chest', this.tuckSocket, new THREE.Vector3(-0.17, 0.12, 0.13), new THREE.Euler(-0.5, 0, 0));
    this.attach(model, 'wrR', this.handSocket, new THREE.Vector3(0, -0.08, 0.05), new THREE.Euler());
    this.body.add(model);
    this.mixer = new THREE.AnimationMixer(model);
  }

  /**
   * One merged copy of the body for the shadow and depth passes. Those don't need the
   * materials, so the parts are drawn as two pieces there rather than one per material.
   */
  private addPrepassBody(model: THREE.Object3D) {
    const parts: THREE.SkinnedMesh[] = [];
    model.traverse((o) => {
      if ((o as THREE.SkinnedMesh).isSkinnedMesh) parts.push(o as THREE.SkinnedMesh);
    });
    const body = (this.asset.body ??= mergeBody(parts));
    if (!body || !this.skeleton) return;
    const proxy = new THREE.SkinnedMesh(body, BODY_MATERIALS);
    proxy.castShadow = true;
    proxy.boundingSphere = POSE_BOUNDS;
    parts[0].parent!.add(proxy);
    proxy.bind(this.skeleton, parts[0].bindMatrix);
    setPrepass(proxy, 'only');
    parts.forEach((p) => setPrepass(p, 'skip'));
  }

  /** Puts `socket` under a bone at an offset given in model axes from the bone's rest position. */
  private attach(model: THREE.Object3D, boneName: string, socket: THREE.Object3D, offset: THREE.Vector3, rot: THREE.Euler) {
    const bone = model.getObjectByName(boneName);
    if (!bone) {
      model.add(socket);
      return;
    }
    const at = new THREE.Vector3().setFromMatrixPosition(bone.matrixWorld).add(offset);
    const want = new THREE.Matrix4().compose(at, new THREE.Quaternion().setFromEuler(rot), new THREE.Vector3(1, 1, 1));
    const local = new THREE.Matrix4().copy(bone.matrixWorld).invert().multiply(want);
    local.decompose(socket.position, socket.quaternion, socket.scale);
    bone.add(socket);
  }

  private action(name: string): THREE.AnimationAction {
    let a = this.actions.get(name);
    if (!a) {
      a = this.mixer.clipAction(this.asset.clips.get(name)!);
      if (ONE_SHOT.has(name as ClipName) || name.endsWith('_upper')) {
        a.setLoop(THREE.LoopOnce, 1);
        a.clampWhenFinished = true;
      }
      this.actions.set(name, a);
    }
    return a;
  }

  get clip(): ClipName | null {
    return this.current;
  }

  /**
   * Crossfades to a clip. `cyclesPerSecond` sets the playback rate of looping
   * clips (strides per second for gaits); one-shots play at their authored speed
   * unless `speed` scales them (to land a release frame on a given moment).
   */
  play(name: ClipName, opts: { cyclesPerSecond?: number; fade?: number; speed?: number } = {}) {
    this.lastOpts = opts;
    // While an upper-body clip runs, a gait plays on the legs only
    const actual = this.upper && LEG_GAITS.includes(name) && this.asset.clips.has(`${name}_legs`) ? `${name}_legs` : name;
    const next = this.action(actual);
    const clip = next.getClip();
    next.timeScale = ONE_SHOT.has(name) ? (opts.speed ?? 1) : opts.cyclesPerSecond !== undefined ? Math.min(3, opts.cyclesPerSecond * clip.duration) : 1;
    if (actual === this.base) return;
    const prev = this.base ? this.action(this.base) : null;
    const prevName = this.current;
    const bothGaits = prevName !== null && GAITS.has(name) && GAITS.has(prevName);
    const fade = opts.fade ?? (ONE_SHOT.has(name) ? 0.14 : bothGaits ? 0.3 : 0.24);
    next.reset();
    if (prev && bothGaits) {
      // Carry the stride phase over, so the feet don't skip
      next.time = (prev.time / prev.getClip().duration) * clip.duration;
    }
    next.setEffectiveWeight(1);
    if (prev && fade > 0) {
      next.play();
      prev.crossFadeTo(next, fade, false);
    } else {
      this.actions.forEach((a, k) => {
        if (!k.endsWith('_upper')) a.stop();
      });
      next.play();
    }
    this.current = name;
    this.base = actual;
  }

  /**
   * Plays a clip on the upper body only, over whatever the legs are doing (a catch or a
   * throw on the run); null hands the upper body back to the base clip.
   */
  playUpper(name: UpperClip | null, speed = 1) {
    if (name === this.upper) return;
    if (this.upper) this.action(`${this.upper}_upper`).fadeOut(0.2);
    this.upper = name;
    if (name && this.asset.clips.has(`${name}_upper`)) {
      const a = this.action(`${name}_upper`);
      a.reset();
      a.timeScale = speed;
      a.setEffectiveWeight(1);
      a.fadeIn(0.1);
      a.play();
    }
    // Swap the base gait between its full and legs-only copies
    if (this.current) this.play(this.current, { ...this.lastOpts, fade: 0.12 });
  }

  update(dt: number) {
    this.mixer.update(dt);
  }

  dispose() {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.mixer.getRoot());
    this.skeleton?.dispose();
    this.jersey.map?.dispose();
    this.jersey.dispose();
  }
}
