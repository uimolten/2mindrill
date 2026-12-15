import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { M_TO_YD, PlayerLook } from './player';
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
const ONE_SHOT = new Set<ClipName>(['throw', 'dive', 'tackle', 'fall']);
/**
 * Running is one layered state rather than separate clips: the legs blend jog into
 * sprint by ground speed on a shared stride phase, and the upper body blends the arm
 * swing with the ball tuck (run_carry) and the catch, which play over running legs.
 */
const GAIT = new Set<ClipName>(['jog', 'run', 'run_carry', 'catch']);
const UPPER_BONES = new Set(['spine', 'chest', 'neck', 'head', 'shL', 'elL', 'wrL', 'shR', 'elR', 'wrR']);

/** Seconds into the throw clip when the ball leaves the hand. */
export const THROW_RELEASE = 0.45;

interface GaitClips {
  legs: { jog: THREE.AnimationClip; run: THREE.AnimationClip };
  upper: { jog: THREE.AnimationClip; run: THREE.AnimationClip; carry: THREE.AnimationClip; catch: THREE.AnimationClip };
  /** Ground covered per stride cycle in model meters, from the Blender rig. */
  strides: { jog: number; run: number };
  /** Seconds into the catch clip when the ball reaches the hands. */
  catchArrive: number;
}

export interface PlayerAsset {
  scene: THREE.Object3D;
  clips: Map<ClipName, THREE.AnimationClip>;
  gait: GaitClips;
}

function split(clip: THREE.AnimationClip, upper: boolean): THREE.AnimationClip {
  const tracks = clip.tracks.filter((t) => UPPER_BONES.has(t.name.split('.')[0]) === upper);
  return new THREE.AnimationClip(`${clip.name}:${upper ? 'upper' : 'legs'}`, clip.duration, tracks);
}

function gaitClips(scene: THREE.Object3D, clips: Map<ClipName, THREE.AnimationClip>): GaitClips {
  let extras: Record<string, unknown> = {};
  scene.traverse((o) => {
    if (o.userData?.strides) extras = o.userData;
  });
  let strides = { jog: 1.54, run: 3.14 };
  try {
    if (typeof extras.strides === 'string') strides = { ...strides, ...JSON.parse(extras.strides) };
  } catch {
    // keep the defaults
  }
  const get = (n: ClipName) => clips.get(n)!;
  return {
    legs: { jog: split(get('jog'), false), run: split(get('run'), false) },
    upper: { jog: split(get('jog'), true), run: split(get('run'), true), carry: split(get('run_carry'), true), catch: split(get('catch'), true) },
    strides,
    catchArrive: typeof extras.catchArrive === 'number' ? extras.catchArrive : 0.4,
  };
}

let pending: Promise<PlayerAsset | null> | null = null;

/** Loads the shared player model once; null when it cannot be used. */
export function loadPlayerAsset(url = PLAYER_MODEL_URL): Promise<PlayerAsset | null> {
  if (!pending) {
    pending = new GLTFLoader()
      .loadAsync(url)
      .then((gltf) => {
        const clips = new Map<ClipName, THREE.AnimationClip>();
        for (const c of gltf.animations) clips.set(c.name as ClipName, c);
        const missing = CLIPS.filter((n) => !clips.has(n));
        let skinned = false;
        gltf.scene.traverse((o) => (skinned ||= (o as THREE.SkinnedMesh).isSkinnedMesh === true));
        if (!skinned || missing.length) throw new Error(`player model is missing ${skinned ? `clips: ${missing.join(', ')}` : 'its skinned mesh'}`);
        return { scene: gltf.scene, clips, gait: gaitClips(gltf.scene, clips) };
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

export class GltfPlayer {
  readonly root = new THREE.Group();
  readonly body = new THREE.Group();
  readonly tuckSocket = new THREE.Object3D();
  readonly handSocket = new THREE.Object3D();
  readonly scale: number;
  private readonly mixer: THREE.AnimationMixer;
  private readonly actions = new Map<ClipName, THREE.AnimationAction>();
  private readonly jersey: THREE.MeshStandardMaterial;
  private current: ClipName | null = null;
  /** Weight of each base state ('gait' or a clip name), faded linearly and normalized. */
  private readonly weights = new Map<string, number>();
  private state = '';
  private fade = 0.2;
  private gaitActions: Record<'legsJog' | 'legsRun' | 'upJog' | 'upRun' | 'upCarry' | 'upCatch', THREE.AnimationAction> | null = null;
  private gait = { phase: 0, cycles: 0, blend: 0, blendTarget: 0, carry: 0, carrying: false, catchW: 0, catching: false, catchTime: 0, catchSince: undefined as number | undefined };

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
    this.root.scale.set(this.scale * girth, this.scale, this.scale * (1 + (girth - 1) * 0.7));
    this.root.add(this.body);

    const model = cloneSkinned(asset.scene);
    const rnd = mulberry(look.seed);
    this.jersey = new THREE.MeshStandardMaterial({ map: gltfJerseyTexture(u, look.number, look.name?.split(' ').slice(-1)[0]), roughness: 0.62 });
    const skin = std(['#7A5236', '#5A3A26', '#A0714F', '#C4926D'][Math.floor(rnd() * 4)], 0.6);
    const glove = std(rnd() < 0.5 ? '#151515' : rnd() < 0.5 ? '#EDEDED' : u.trim, 0.5);
    const cleat = std(rnd() < 0.55 ? '#F4F4F4' : '#111111', 0.45);
    const byName: Record<string, THREE.Material> = {
      helmet: cached(`helmet:${u.helmet}`, () => new THREE.MeshPhysicalMaterial({ color: u.helmet, roughness: 0.28, metalness: 0.15, clearcoat: 1, clearcoatRoughness: 0.08, side: THREE.DoubleSide })),
      mask: std(u.mask, 0.35, 0.6),
      jersey: this.jersey,
      pants: std(u.pants, 0.55),
      socks: std(u.socks, 0.75),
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
      m.receiveShadow = false;
      // The bind-pose bounds don't cover a player lying on the turf
      m.frustumCulled = false;
    });

    // Ball sockets, placed in the bind pose relative to the chest and right wrist
    model.updateMatrixWorld(true);
    this.attach(model, 'chest', this.tuckSocket, new THREE.Vector3(-0.17, 0.12, 0.13), new THREE.Euler(-0.5, 0, 0));
    this.attach(model, 'wrR', this.handSocket, new THREE.Vector3(0, -0.08, 0.05), new THREE.Euler());
    this.body.add(model);
    this.mixer = new THREE.AnimationMixer(model);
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

  private action(name: ClipName): THREE.AnimationAction {
    let a = this.actions.get(name);
    if (!a) {
      a = this.mixer.clipAction(this.asset.clips.get(name)!);
      if (ONE_SHOT.has(name)) {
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

  private gaitLayer() {
    if (!this.gaitActions) {
      const g = this.asset.gait;
      const make = (c: THREE.AnimationClip) => {
        const a = this.mixer.clipAction(c);
        a.timeScale = 0; // driven by the stride phase
        a.setEffectiveWeight(0);
        a.play();
        return a;
      };
      this.gaitActions = {
        legsJog: make(g.legs.jog),
        legsRun: make(g.legs.run),
        upJog: make(g.upper.jog),
        upRun: make(g.upper.run),
        upCarry: make(g.upper.carry),
        upCatch: make(g.upper.catch),
      };
    }
    return this.gaitActions;
  }

  /**
   * Moves toward a clip. Running clips (jog, run, run_carry, catch) share one layered
   * state driven by `groundSpeed` (yd/s), so speed changes, picking up the ball and
   * catching never restart the stride. Other loops play at `cyclesPerSecond`; one-shots
   * at their authored speed unless `speed` scales them (to land a release frame on a
   * given moment). `since` is how long the catch has been going.
   */
  play(name: ClipName, opts: { cyclesPerSecond?: number; fade?: number; speed?: number; groundSpeed?: number; since?: number } = {}) {
    if (GAIT.has(name)) {
      const g = this.gait;
      const ground = opts.groundSpeed ?? 0;
      // Jog below ~2.5 yd/s, full sprint mechanics from ~6 yd/s
      const k = Math.min(1, Math.max(0, (ground - 2.5) / 3.5));
      g.blendTarget = k * k * (3 - 2 * k);
      const strideYd = (this.asset.gait.strides.jog + (this.asset.gait.strides.run - this.asset.gait.strides.jog) * g.blend) * this.scale;
      g.cycles = opts.groundSpeed !== undefined ? ground / Math.max(0.3, strideYd) : (opts.cyclesPerSecond ?? 0);
      g.carrying = name === 'run_carry' || (name === 'catch' && g.carrying);
      if (name === 'catch' && !g.catching) g.catchTime = 0;
      g.catching = name === 'catch';
      g.catchSince = name === 'catch' ? opts.since : undefined;
      this.enter('gait', opts.fade);
    } else {
      const next = this.action(name);
      next.timeScale = ONE_SHOT.has(name) ? (opts.speed ?? 1) : opts.cyclesPerSecond !== undefined ? Math.min(3, opts.cyclesPerSecond * next.getClip().duration) : 1;
      if (this.state !== name) {
        next.reset();
        next.setEffectiveWeight(0);
        next.play();
      }
      this.enter(name, opts.fade ?? (ONE_SHOT.has(name) ? 0.15 : 0.22));
    }
    this.current = name;
  }

  private enter(state: string, fade = 0.22) {
    if (state === this.state) return;
    this.state = state;
    this.fade = fade;
    if (!this.weights.has(state)) this.weights.set(state, 0);
    if (fade <= 0) {
      this.weights.forEach((_, k) => this.weights.set(k, k === state ? 1 : 0));
    }
  }

  update(dt: number) {
    // Base states: linear fades, normalized so the blend never falls back to the bind pose
    const step = this.fade > 0 ? dt / this.fade : 1;
    let total = 0;
    this.weights.forEach((w, k) => {
      const v = k === this.state ? Math.min(1, w + step) : Math.max(0, w - step);
      this.weights.set(k, v);
      total += v;
    });
    if (total <= 0) {
      this.weights.set(this.state, 1);
      total = 1;
    }
    this.weights.forEach((w, k) => {
      const v = w / total;
      if (k === 'gait') return;
      const a = this.action(k as ClipName);
      if (v <= 0 && k !== this.state) {
        a.stop();
        this.weights.delete(k);
      } else a.setEffectiveWeight(v);
    });
    const wg = (this.weights.get('gait') ?? 0) / total;
    if (wg > 0 || this.state === 'gait') this.updateGait(dt, wg);
    else if (this.weights.has('gait')) this.weights.delete('gait');
    this.mixer.update(dt);
  }

  private updateGait(dt: number, wg: number) {
    const g = this.gait;
    const a = this.gaitLayer();
    const ease = (from: number, to: number, rate: number) => from + (to - from) * (1 - Math.exp(-rate * dt));
    const approach = (from: number, to: number, perSec: number) => (to > from ? Math.min(to, from + perSec * dt) : Math.max(to, from - perSec * dt));
    g.blend = ease(g.blend, g.blendTarget, 5);
    g.phase = (g.phase + g.cycles * dt) % 1;
    g.carry = approach(g.carry, g.carrying ? 1 : 0, 5);
    g.catchW = approach(g.catchW, g.catching ? 1 : 0, g.catching ? 8 : 3);
    g.catchTime = g.catching && g.catchSince !== undefined ? g.catchSince : g.catchTime + dt;
    const swing = (1 - g.carry) * (1 - g.catchW);
    a.legsJog.setEffectiveWeight(wg * (1 - g.blend));
    a.legsRun.setEffectiveWeight(wg * g.blend);
    a.upJog.setEffectiveWeight(wg * (1 - g.blend) * swing);
    a.upRun.setEffectiveWeight(wg * g.blend * swing);
    a.upCarry.setEffectiveWeight(wg * g.carry * (1 - g.catchW));
    a.upCatch.setEffectiveWeight(wg * g.catchW);
    for (const x of [a.legsJog, a.legsRun, a.upJog, a.upRun, a.upCarry]) x.time = g.phase * x.getClip().duration;
    a.upCatch.time = Math.min(a.upCatch.getClip().duration, Math.max(0, g.catchTime));
  }

  dispose() {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.mixer.getRoot());
    this.jersey.map?.dispose();
    this.jersey.dispose();
  }
}
