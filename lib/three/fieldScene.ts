import * as THREE from 'three';
import type { Defense, DraftState, Player, PlayOutcome } from '@/types/game';
import { DEFENSE, OFFENSE, formation } from '@/lib/playAnimation';
import type { Actor as SimActor, ActorId, LiveEvent, LivePlay } from '@/lib/live/livePlay';
import { WINDUP } from '@/lib/live/livePlay';
import { BULLET_HOLD, ballAt } from '@/lib/live/throw';
import { RenderPipeline, stadiumEnvironment } from './render';
import { keysToMove } from '../keyMove';
import { shouldDraw } from './pacing';
import type { Pt } from '@/lib/live/throw';
import { PlayerLook, PlayerModel, Pose } from './player';
import { ClipName, GltfPlayer, THROW_RELEASE, UpperClip, isOneShot, loadPlayerAsset } from './gltfPlayer';
import * as P from './poses';
import { Stadium, W } from './stadium';
import { HOUSE_UNIFORM, roadUniform, uniformFor } from './uniforms';
import { nameTagTexture } from './textures';
import { RouteArt } from './routeArt';
import { fixturesEnabled } from '@/lib/devFixtures';
import { Features, readFeatures } from './features';
import { previewRoutes } from '@/lib/live/routePreview';
import type { Skill } from '@/lib/playbook';
import { Vec, stickToField } from '@/lib/touchStick';

/** What the touch controls need to know, sent when it changes. */
export interface HudState {
  /** A live snap the player is moving someone in: the stick is awake. */
  live: boolean;
  /** Receivers the QB can throw to right now (empty when he can't throw). */
  receivers: { id: Id; number: number | null; name: string }[];
}

type Id = ActorId;
export type Role = 'OL' | 'C' | 'QB' | 'RB' | 'WR' | 'TE' | 'DL' | 'LB' | 'DB';

export const ROLES: Record<Id, Role> = {
  lt: 'OL', lg: 'OL', c: 'C', rg: 'OL', rt: 'OL', te: 'TE', wr1: 'WR', wr2: 'WR', qb: 'QB', rb: 'RB',
  de1: 'DL', dt1: 'DL', dt2: 'DL', de2: 'DL', lb1: 'LB', lb2: 'LB', lb3: 'LB', cb1: 'DB', cb2: 'DB', s1: 'DB', s2: 'DB',
};

interface Actor {
  id: Id;
  role: Role;
  offense: boolean;
  /** What the player looks like: the procedural model, or the Blender model once it loads. */
  model: PlayerModel | GltfPlayer;
  /** Set when the Blender model is in use; it plays clips instead of procedural poses. */
  gltf: GltfPlayer | null;
  look: PlayerLook;
  pos: THREE.Vector2;
  yaw: number;
  phase: number;
  pose: Pose;
  seed: number;
  tag?: THREE.Sprite;
  /** The looping clip on screen, and a newer one asked for (it has to hold a beat before it shows). */
  shownClip: ClipName | null;
  wantClip: ClipName | null;
  wantSince: number;
  /** Stride rate, eased so the legs don't jitter with every tick's speed. */
  rate: number;
}

/** What the live play tells the page. */
export interface FieldHooks {
  onSnap?: () => void;
  onEvent?: (e: LiveEvent) => void;
  /** Once the whistle has blown and the tableau has held for a beat. */
  onOutcome?: (o: PlayOutcome) => void;
}

/** Colors from the broadcast palette. */
const FD = new THREE.Color('#FFD400');
const PYLON = new THREE.Color('#FF6A13');
const CHALK = new THREE.Color('#F2F0E6');

const SKILL: Partial<Record<Id, keyof DraftState>> = { qb: 'qb', rb: 'rb', wr1: 'wr1', wr2: 'wr2', te: 'te' };
const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
const angleLerp = (a: number, b: number, t: number) => {
  let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
};
/** Field facing (0 = downfield) to model yaw (the model faces +Z at yaw 0). */
const yawOf = (facing: number) => Math.PI - facing;
/** Seconds the tableau holds after the whistle before the page hears about it. */
const HOLD_AFTER_WHISTLE = 1.15;

export function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas');
    return Boolean(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

/**
 * The 3D broadcast view. Between plays it shows the formation at the line; once a
 * play is called it renders that LivePlay: the defense shows its look, the player
 * snaps it (Space or a click), moves whoever has the ball with WASD, aims with the
 * mouse and clicks to throw. Every frame it steps the simulation and maps each
 * simulated player's position, facing and action onto the Blender model's clips (or
 * the procedural rig until the model file loads).
 */
export class FieldScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(44, 16 / 9, 0.3, 600);
  private readonly stadium: Stadium;
  private readonly key: THREE.DirectionalLight;
  /** A second, weaker floodlight from the far side: night games throw more than one shadow. */
  private readonly key2: THREE.DirectionalLight;
  private readonly pipeline: RenderPipeline;
  private readonly actors = new Map<Id, Actor>();
  private readonly ball: THREE.Group;
  private readonly clock = new THREE.Clock();
  private readonly camPos = new THREE.Vector3();
  private readonly camLook = new THREE.Vector3();
  private raf = 0;
  private time = 0;
  private disposed = false;

  private los: number;
  private lineToGain: number | null;
  private live: LivePlay | null = null;
  private hooks: FieldHooks = {};
  private pending: { live: LivePlay | null; hooks: FieldHooks } | null = null;
  private outcomeSentFor: LivePlay | null = null;
  private whistleSeenAt: number | null = null;
  private resetAt: number | null = null;
  private fade = 0;
  private fadeTarget = 0;
  private fadeShown = '';
  private lastFocus = new THREE.Vector3();

  // Input
  private controls = true;
  private readonly keys = new Set<string>();
  private aim: Pt | null = null;
  private throwClick = false;
  private throwBullet = false;
  /** Scene time the throw button went down: hold it for a bullet, tap it for a lob. */
  private pressAt: number | null = null;
  private snapPress = false;
  /** On-screen stick, screen right/up, already through its dead zone (null: untouched). */
  private stick: Vec | null = null;
  private hudKey = '';
  private hudListener: ((h: HudState) => void) | null = null;
  private readonly raycaster = new THREE.Raycaster();
  private readonly ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  // Throw overlays
  private readonly reticle = new THREE.Group();
  private readonly reticleRing: THREE.Mesh;
  private readonly reticleBeam: THREE.Mesh;
  /** Closes in on the reticle while the button is held; when it lands, the throw is a bullet. */
  private readonly chargeRing: THREE.Mesh;
  private readonly arc: THREE.Line;
  private readonly landing: THREE.Mesh;
  private readonly runnerRing: THREE.Mesh;
  private readonly openRings = new Map<Id, THREE.Mesh>();
  private ballPrev = new THREE.Vector3();
  /** Pre-snap routes of the called play. */
  private readonly routeArt = new RouteArt();
  readonly features: Features;

  constructor(
    private readonly host: HTMLElement,
    private readonly fadeEl: HTMLElement | null,
    defense: Defense,
    draft: DraftState,
    initial: { los: number; lineToGain: number | null },
    autoplay = true,
  ) {
    this.los = initial.los;
    this.lineToGain = initial.lineToGain;
    this.features = readFeatures();
    const r = (this.renderer = new THREE.WebGLRenderer({
      // The pipeline multisamples the scene in its own target; the canvas only receives the finished image
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
    }));
    const small = window.innerWidth < 768;
    const lit = this.features.lighting;
    // Fill-rate is most of the frame: 1.5x on desktop, 1.25x on phones (the HUD is HTML, always native)
    r.setPixelRatio(Math.min(window.devicePixelRatio, lit ? (small ? 1.25 : 1.5) : 2));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.0;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.domElement.style.display = 'block';
    r.domElement.style.touchAction = 'none';
    host.appendChild(r.domElement);

    const s = this.scene;
    s.background = new THREE.Color('#050916');
    // Light haze in the bowl: the far stands fade into the glow of the lights
    s.fog = new THREE.Fog('#0C1430', 110, 290);
    s.environment = stadiumEnvironment(r);
    s.environmentIntensity = 0.85;

    s.add(new THREE.HemisphereLight('#9FB4E8', '#18301A', lit ? 0.42 : 0.3));
    const flood = (color: string, intensity: number, map: number) => {
      const l = new THREE.DirectionalLight(color, intensity);
      l.castShadow = true;
      l.shadow.mapSize.set(map, map);
      const sc = l.shadow.camera;
      sc.left = -32;
      sc.right = 32;
      sc.top = 32;
      sc.bottom = -32;
      sc.near = 1;
      sc.far = 160;
      l.shadow.bias = -0.00025;
      l.shadow.normalBias = 0.025;
      l.shadow.radius = 3;
      s.add(l, l.target);
      return l;
    };
    // One shadow-casting key, its shadow fitted to the players (fitShadow); the far-side light only fills
    this.key = flood('#FFF0DA', 3.1, lit ? (small ? 1024 : 2048) : small ? 1024 : 4096);
    this.key2 = flood('#E4ECFF', lit ? 0.95 : 1.15, small ? 512 : 2048);
    this.key2.castShadow = lit ? false : !small;
    if (lit) {
      this.key.shadow.radius = 4;
      this.key.shadow.bias = -0.0004;
      this.key.shadow.normalBias = 0.02;
    }

    this.stadium = new Stadium(defense, r.capabilities.maxTextureSize >= 4096 && !small ? 4096 : 2048, small);
    s.add(this.stadium.group);
    this.pipeline = new RenderPipeline(r, s, this.camera, small ? 'medium' : 'high');

    this.ball = this.buildBall();
    s.add(this.ball);

    // Aim reticle: a ring on the turf with a beam of light standing on it
    const flat = (inner: number, outer: number, color: THREE.Color, opacity: number) => {
      const m = new THREE.Mesh(
        new THREE.RingGeometry(inner, outer, 48),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }),
      );
      m.rotation.x = -Math.PI / 2;
      m.renderOrder = 5;
      return m;
    };
    this.reticleRing = flat(0.85, 1.12, FD, 0.95);
    const dot = flat(0, 0.18, FD, 0.95);
    this.reticleBeam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.05, 0.05, 5, 8, 1, true),
      new THREE.MeshBasicMaterial({ color: FD, transparent: true, opacity: 0.45, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }),
    );
    this.reticleBeam.position.y = 2.5;
    this.chargeRing = flat(1.2, 1.34, CHALK, 0.9);
    this.chargeRing.visible = false;
    this.reticle.add(this.reticleRing, dot, this.reticleBeam, this.chargeRing);
    this.reticle.position.y = 0.04;
    this.reticle.visible = false;
    s.add(this.reticle);

    this.arc = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(Array.from({ length: 40 }, () => new THREE.Vector3())),
      new THREE.LineDashedMaterial({ color: FD, dashSize: 0.7, gapSize: 0.45, transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false }),
    );
    this.arc.frustumCulled = false;
    this.arc.visible = false;
    s.add(this.arc);

    this.landing = flat(0.9, 1.25, FD, 0.85);
    this.landing.visible = false;
    s.add(this.landing);

    this.runnerRing = flat(0.55, 0.75, CHALK, 0.75);
    this.runnerRing.visible = false;
    s.add(this.runnerRing);

    for (const id of ['wr1', 'wr2', 'te', 'rb'] as Id[]) {
      const ring = flat(0.7, 0.95, FD, 0.8);
      ring.visible = false;
      this.openRings.set(id, ring);
      s.add(ring);
    }

    s.add(this.routeArt.mesh);
    this.buildTeams(defense, draft);
    this.placeFormation();
    this.stadium.setLines(this.los, this.lineToGain);
    this.aimCamera(1, true);

    this.resize();
    this.listen();
    if (autoplay) this.loop();
    void this.useModelFile();
    if (fixturesEnabled) this.devHooks();
  }

  /** Development only: hooks for scripts/capture.mjs (aim at a receiver, renderer counters). */
  private devHooks() {
    const w = window as unknown as Record<string, unknown>;
    w.__tmdAimAt = (id: Id) => {
      const r = this.live?.actors.get(id);
      if (!r) return null;
      const p = W(r.x + r.vx * 0.9, r.y + r.vy * 0.9, 0).project(this.camera);
      const rect = this.renderer.domElement.getBoundingClientRect();
      return { x: rect.left + ((p.x + 1) / 2) * rect.width, y: rect.top + ((1 - p.y) / 2) * rect.height };
    };
    w.__tmdState = () => ({ phase: this.live?.phase ?? null, qb: this.live ? { x: this.live.qb.x, y: this.live.qb.y } : null, routes: this.routeArt.shown });
    this.frameStats = { cpuMs: 0, calls: 0, triangles: 0 };
    this.renderer.info.autoReset = false;
    Object.defineProperty(w, '__tmdStats', {
      configurable: true,
      get: () => ({ ...this.frameStats, calls: this.frameStats!.calls, triangles: this.frameStats!.triangles, geometries: this.renderer.info.memory.geometries, textures: this.renderer.info.memory.textures, pixelRatio: this.renderer.getPixelRatio() }),
    });
  }

  // ------------------------------------------------------------------ public API

  /**
   * Shows a called play at the line (pre-snap) and runs it once snapped. Pass null to
   * end the current play: the scene holds the final tableau a moment, cuts to black
   * and comes back at the new line of scrimmage.
   */
  setPlay(live: LivePlay | null, hooks: FieldHooks = {}) {
    if (live === this.live) {
      this.hooks = hooks;
      return;
    }
    if (live === null) {
      this.routeArt.clear();
      if (this.live) this.cutTo({ live: null, hooks });
      return;
    }
    // A new call while the last play is still on the field waits for the cut
    if (this.resetAt !== null || (this.live && this.live.phase !== 'pre')) {
      this.cutTo({ live, hooks });
      return;
    }
    this.live = live;
    this.hooks = hooks;
    this.outcomeSentFor = null;
    this.whistleSeenAt = null;
    this.snapPress = false;
    this.stadium.setLines(live.los, this.lineToGain);
  }

  /** Line of scrimmage and line to gain for the next snap. */
  setLines(los: number, lineToGain: number | null) {
    const moved = los !== this.los;
    this.los = los;
    this.lineToGain = lineToGain;
    if (!this.live && this.resetAt === null) {
      if (moved) this.cutTo({ live: null, hooks: {} }, 0);
      else this.stadium.setLines(los, lineToGain);
    }
  }

  /** Turns the player's controls off (between plays, under a banner, while paused). */
  setControls(on: boolean) {
    this.controls = on;
    if (!on) {
      this.stick = null;
      this.keys.clear();
      this.throwClick = false;
      this.snapPress = false;
    }
  }

  /** The on-screen stick (touch screens). Null or zero lets go. */
  setStick(v: Vec | null) {
    this.stick = v && (v.x || v.y) ? v : null;
  }

  /**
   * Throws a lob to a receiver (the touch buttons): aims where he will be when the
   * ball comes down, through the same throw input a click makes.
   */
  throwTo(id: Id) {
    const live = this.live;
    if (!live || !this.controls || !live.canThrow()) return;
    const r = live.actors.get(id);
    if (!r) return;
    let aim: Pt = { x: r.x, y: r.y };
    for (let i = 0; i < 3; i++) {
      const T = live.previewThrow(aim, 'lob').T;
      aim = { x: r.x + r.vx * T, y: r.y + r.vy * T };
    }
    this.aim = aim;
    this.pressAt = null;
    this.throwClick = true;
    this.throwBullet = false;
  }

  /** Hears what the touch controls need (live or not, who can be thrown to). */
  onHud(cb: ((h: HudState) => void) | null) {
    this.hudListener = cb;
    this.hudKey = '';
  }

  /** Snaps the called play (the on-screen button does this too). */
  snap() {
    this.snapPress = true;
  }

  /** Advances by fixed steps and renders once (tests and tooling). */
  step(seconds: number, fps = 60) {
    for (let i = 0; i < Math.round(seconds * fps); i++) {
      this.time += 1 / fps;
      this.update(1 / fps);
    }
    this.pipeline.render();
  }

  resize() {
    const w = this.host.clientWidth || 800;
    const h = this.host.clientHeight || 450;
    this.renderer.setSize(w, h, false);
    this.pipeline.setSize(w, h);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.camera.aspect = w / h;
    // Narrow screens need a wider lens to keep the formation in frame
    this.camera.fov = this.camera.aspect < 1 ? 66 : this.camera.aspect < 1.5 ? 54 : 46;
    this.camera.updateProjectionMatrix();
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.unlisten();
    this.actors.forEach((a) => {
      a.model.dispose();
      if (a.tag) {
        (a.tag.material as THREE.SpriteMaterial).map?.dispose();
        a.tag.material.dispose();
      }
    });
    const overlays: (THREE.Mesh | THREE.Line)[] = [this.arc, this.landing, this.runnerRing, ...(this.reticle.children as THREE.Mesh[])];
    this.openRings.forEach((r) => overlays.push(r));
    overlays.forEach((o) => {
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    });
    this.routeArt.dispose();
    this.stadium.dispose();
    this.pipeline.dispose();
    this.scene.environment?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  // ------------------------------------------------------------------ input

  private readonly onKeyDown = (e: KeyboardEvent) => {
    if (!this.controls || !this.live || e.metaKey || e.ctrlKey || e.altKey) return;
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
    const k = e.code;
    if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(k)) {
      this.keys.add(k);
      e.preventDefault();
    } else if (k === 'Space') {
      e.preventDefault();
      // A call made during the cut to black is waiting in `pending`; the snap waits with it
      if (this.live.phase === 'pre' || this.pending?.live) this.snapPress = true;
    }
  };

  private readonly onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  private readonly onBlur = () => {
    this.keys.clear();
    this.stick = null;
  };

  private readonly onPointerMove = (e: PointerEvent) => {
    this.aim = this.fieldPoint(e);
  };

  private readonly onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 || !this.controls || !this.live) return;
    this.aim = this.fieldPoint(e);
    if (this.live.phase === 'pre' || this.pending?.live) this.snapPress = true;
    else if (this.live.canThrow()) this.pressAt = this.time;
  };

  /** Letting go before BULLET_HOLD throws a lob; holding that long throws a bullet on its own (see drive). */
  private readonly onPointerUp = (e: PointerEvent) => {
    if (this.pressAt === null) return;
    const held = this.time - this.pressAt;
    this.pressAt = null;
    if (!this.controls || !this.live?.canThrow()) return;
    if (e.type === 'pointerup' && this.renderer.domElement.contains(e.target as Node)) this.aim = this.fieldPoint(e);
    this.throwClick = true;
    this.throwBullet = held >= BULLET_HOLD;
  };

  private readonly onPointerLeave = (e: PointerEvent) => {
    // A mouse leaving the field hides the reticle; a touch keeps its last aim
    if (e.pointerType === 'mouse') this.aim = null;
  };

  private listen() {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    const c = this.renderer.domElement;
    c.addEventListener('pointermove', this.onPointerMove);
    c.addEventListener('pointerdown', this.onPointerDown);
    c.addEventListener('pointerleave', this.onPointerLeave);
    window.addEventListener('pointerup', this.onPointerUp);
  }

  private unlisten() {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    const c = this.renderer.domElement;
    c.removeEventListener('pointermove', this.onPointerMove);
    c.removeEventListener('pointerdown', this.onPointerDown);
    c.removeEventListener('pointerleave', this.onPointerLeave);
    window.removeEventListener('pointerup', this.onPointerUp);
  }

  /** Where on the turf the pointer is, in field yards. */
  private fieldPoint(e: PointerEvent): Pt | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const hit = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(this.ground, hit)) return null;
    return { x: -hit.z, y: hit.x };
  }

  /** WASD / arrows as a field direction: W is downfield, D toward the right sideline. */
  private moveInput(): Pt | null {
    return keysToMove(this.keys) ?? this.stickInput();
  }

  /** The on-screen stick through the camera: up on the screen is where the camera looks. */
  private stickInput(): Pt | null {
    if (!this.stick) return null;
    const fx = -(this.camLook.z - this.camPos.z);
    const fy = this.camLook.x - this.camPos.x;
    const l = Math.hypot(fx, fy) || 1;
    const v = stickToField(this.stick, { x: fx / l, y: fy / l });
    const m = Math.hypot(v.x, v.y);
    return m > 1 ? { x: v.x / m, y: v.y / m } : v;
  }

  /** Tells the touch controls when what they show changes. */
  private updateHud() {
    if (!this.hudListener) return;
    const live = this.resetAt === null ? this.live : null;
    const on = Boolean(live && this.controls && live.phase === 'live' && live.controlled());
    if (!on) this.stick = null;
    const can = on && live!.canThrow();
    const ids = can ? live!.receivers().map((r) => r.id) : [];
    const key = `${on}|${ids.join(',')}`;
    if (key === this.hudKey) return;
    this.hudKey = key;
    this.hudListener({
      live: on,
      receivers: ids.map((id) => {
        const a = this.actors.get(id);
        return { id, number: a?.look.number ?? null, name: a?.look.name?.split(' ').slice(-1)[0] ?? id.toUpperCase() };
      }),
    });
  }

  // ------------------------------------------------------------------ setup

  /**
   * Swaps the procedural players for the Blender model once its file loads. Until
   * then, and for good if it fails, the procedural players stay on the field.
   */
  private async useModelFile() {
    const asset = await loadPlayerAsset(this.features.players ? undefined : '/models/player-classic.glb');
    if (!asset || this.disposed) return;
    this.actors.forEach((a) => {
      let next: GltfPlayer;
      try {
        next = new GltfPlayer(asset, a.look);
      } catch (err) {
        console.warn('Player model could not be dressed, keeping the procedural player', err);
        return;
      }
      this.scene.remove(a.model.root);
      a.model.dispose();
      a.model = next;
      a.gltf = next;
      this.scene.add(next.root);
      next.play(this.stanceClip(a), { fade: 0 });
    });
  }

  private buildBall(): THREE.Group {
    const g = new THREE.Group();
    const leather = new THREE.MeshStandardMaterial({ color: '#6B3A1A', roughness: 0.55 });
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.095, 20, 14), leather);
    body.scale.set(1, 1, 1.65);
    body.castShadow = true;
    const laces = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.012, 0.09), new THREE.MeshStandardMaterial({ color: '#F4F4F4' }));
    laces.position.set(0, 0.095, 0);
    g.add(body, laces);
    return g;
  }

  private buildTeams(defense: Defense, draft: DraftState) {
    // Offense: each drafted player in his own team's colors that season; linemen take the QB's team
    const qbTeam = draft.qb ? uniformFor(draft.qb.team, draft.qb.year) : HOUSE_UNIFORM;
    const defUniform = roadUniform(uniformFor(defense.abbr, defense.year));
    let seed = 1;
    const lineNumbers = [71, 64, 60, 66, 77];
    const defNumbers: Record<string, number> = { de1: 94, dt1: 97, dt2: 92, de2: 91, lb1: 55, lb2: 54, lb3: 52, cb1: 24, cb2: 21, s1: 31, s2: 43 };
    for (const id of [...OFFENSE, ...DEFENSE] as Id[]) {
      const offense = (OFFENSE as readonly string[]).includes(id);
      const role = ROLES[id];
      const draftKey = SKILL[id];
      const player = draftKey ? (draft[draftKey] as Player | null) : null;
      const big = role === 'OL' || role === 'C' || role === 'DL';
      const uniform = offense ? (player ? uniformFor(player.team, player.year) : qbTeam) : defUniform;
      const look: PlayerLook = {
        uniform,
        number: player?.jerseyNumber ?? (offense ? lineNumbers[OFFENSE.indexOf(id as (typeof OFFENSE)[number])] : defNumbers[id]),
        name: player?.name,
        heightIn: player?.heightIn,
        weightLb: player?.weightLb,
        big,
        seed: seed++ * 7919,
      };
      const model = new PlayerModel(look);
      const actor: Actor = { id, role, offense, model, gltf: null, look, pos: new THREE.Vector2(), yaw: offense ? Math.PI : 0, phase: seed, pose: P.STAND, seed, shownClip: null, wantClip: null, wantSince: 0, rate: 0 };
      if (player) {
        const tex = nameTagTexture(player.name.split(' ').slice(-1)[0], player.jerseyNumber);
        const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true, toneMapped: false }));
        tag.scale.set(2.7, 0.5, 1);
        tag.renderOrder = 10;
        actor.tag = tag;
        this.scene.add(tag);
      }
      this.actors.set(id, actor);
      this.scene.add(model.root);
    }
  }

  /** Everyone to their spots: the live play's alignment if one is called, the base formation otherwise. */
  private placeFormation() {
    const f = formation(this.los);
    this.actors.forEach((a) => {
      const sim = this.live?.actors.get(a.id);
      a.pos.set(sim ? sim.x : f[a.id].x, sim ? sim.y : f[a.id].y);
      a.yaw = a.offense ? Math.PI : 0;
      a.pose = this.stance(a);
      a.model.body.rotation.set(0, 0, 0);
      a.gltf?.play(this.stanceClip(a), { fade: 0 });
    });
  }

  private stance(a: Actor): Pose {
    switch (a.role) {
      case 'OL':
      case 'DL':
      case 'TE':
        return P.STANCE_3PT;
      case 'C':
        return P.STANCE_CENTER;
      case 'QB':
        return P.STANCE_GUN;
      case 'RB':
        return P.STANCE_RB;
      case 'WR':
        return P.stance2(0.5);
      case 'LB':
        return P.stance2(0.36);
      default:
        return P.stance2(0.28);
    }
  }

  /** Pre-snap clip for the Blender model, matching stance(). */
  private stanceClip(a: Actor): ClipName {
    switch (a.role) {
      case 'OL':
      case 'DL':
      case 'TE':
        return 'stance_3pt';
      case 'C':
        return 'stance_center';
      case 'QB':
        return 'qb_shotgun';
      case 'RB':
        return 'stance_rb';
      default:
        return 'stance_2pt';
    }
  }

  // ------------------------------------------------------------------ frame

  private lastDraw = 0;
  private covered = false;
  private onScreen = true;

  /** Something opaque is over the whole field (the end screen): stop drawing until it's gone. */
  setCovered(on: boolean) {
    this.covered = on;
  }

  /** Whether any of the field is scrolled into view. A play in progress keeps going either way. */
  setOnScreen(on: boolean) {
    this.onScreen = on;
  }

  /** Between plays with nothing called and no cut under way. */
  private get idle() {
    return !this.live && this.resetAt === null && this.fade < 0.02;
  }

  private loop = (now: number = performance.now()) => {
    this.raf = requestAnimationFrame(this.loop);
    const idle = this.idle;
    if (this.covered || (idle && !this.onScreen)) return;
    if (!shouldDraw(now, this.lastDraw, { idle, uncapped: this.features.uncapped })) return;
    const gap = now - this.lastDraw;
    this.lastDraw = now;
    // Capped so a stall doesn't jump the play, but high enough that a slow device keeps real time
    const dt = Math.min(0.1, this.clock.getDelta());
    const t0 = this.frameStats ? performance.now() : 0;
    if (this.frameStats) this.renderer.info.reset();
    this.time += dt;
    this.update(dt);
    // Frames held back on purpose, or resuming after a pause, say nothing about how fast the device is
    this.pipeline.render(idle || gap > 250 ? undefined : dt * 1000);
    const fs = this.frameStats;
    if (fs) {
      fs.cpuMs = performance.now() - t0;
      fs.calls = this.renderer.info.render.calls;
      fs.triangles = this.renderer.info.render.triangles;
    }
  };

  /** Capture builds only: whole-frame counters (the composer's passes summed) and main-thread time. */
  private frameStats: { cpuMs: number; calls: number; triangles: number } | null = null;

  /** Hold the tableau, fade to black, then come back with `next` (or the base formation). */
  private cutTo(next: { live: LivePlay | null; hooks: FieldHooks }, hold = 0.35) {
    this.routeArt.clear();
    this.pending = next;
    if (this.resetAt === null) this.resetAt = this.time + hold;
  }

  private update(dt: number) {
    // Cut between plays: fade out, re-spot the ball, fade in
    if (this.resetAt !== null && this.time >= this.resetAt) {
      this.fadeTarget = 1;
      if (this.fade > 0.97) {
        const next = this.pending ?? { live: null, hooks: {} };
        this.pending = null;
        this.resetAt = null;
        this.live = next.live;
        this.hooks = next.hooks;
        this.outcomeSentFor = null;
        this.whistleSeenAt = null;
        this.placeFormation();
        this.stadium.setLines(this.live?.los ?? this.los, this.lineToGain);
        this.stadium.setExcitement(0.15);
        this.aimCamera(1, true);
        this.fadeTarget = 0;
      }
    }
    this.fade += (this.fadeTarget - this.fade) * damp(this.fadeTarget ? 14 : 7, dt);
    const shade = this.fade.toFixed(3);
    if (this.fadeEl && shade !== this.fadeShown) this.fadeEl.style.opacity = this.fadeShown = shade;

    const live = this.resetAt === null || this.fade < 0.5 ? this.live : null;
    if (live) this.drive(live, dt);

    const f = formation(this.los);
    this.actors.forEach((a) => {
      const sim = this.live?.actors.get(a.id);
      if (sim && this.live!.phase !== 'pre') {
        // Between the sim's 60 Hz ticks, so motion stays smooth at any frame rate
        const d = this.live!.drawPos(sim);
        a.pos.set(d.x, d.y);
      }
      else {
        // Pre-snap: slide into the called alignment (the defense shows its look)
        const to = sim ?? f[a.id];
        a.pos.lerp(new THREE.Vector2(to.x, to.y), damp(4, dt));
      }
      this.animateActor(a, sim ?? null, dt);
    });

    this.updateBall(dt);
    this.updateRoutes();
    this.updateOverlays(dt);
    this.updateHud();
    this.aimCamera(dt, false);
    this.stadium.update(dt, this.time, this.camera.position);
  }

  /** Feeds the player's input to the live play, steps it and reacts to what happened. */
  private drive(live: LivePlay, dt: number) {
    if (live.phase === 'pre') {
      if (this.snapPress && this.controls) {
        // Routes come off the field the moment the ball is snapped
        this.routeArt.clear();
        live.snap();
        this.hooks.onSnap?.();
        this.stadium.setExcitement(0.3);
      }
      this.snapPress = false;
      this.throwClick = false;
      for (const e of live.drainEvents()) this.hooks.onEvent?.(e);
      return;
    }
    if (!this.pending?.live) this.snapPress = false;
    const aim = this.aim ? live.clampAim(this.aim) : null;
    live.aimFacing = aim;
    // Held long enough: the bullet goes at once, wherever the mouse is
    if (this.pressAt !== null && aim && this.controls && live.canThrow() && this.time - this.pressAt >= BULLET_HOLD) {
      this.pressAt = null;
      this.throwClick = true;
      this.throwBullet = true;
    }
    const input = this.controls ? { move: this.moveInput(), aim, throw: this.throwClick && Boolean(aim), bullet: this.throwBullet } : {};
    this.throwClick = false;
    this.throwBullet = false;
    live.step(dt, input);
    for (const e of live.drainEvents()) {
      if (e.type === 'throw') this.stadium.setExcitement(0.6);
      else if (e.type === 'touchdown' || e.type === 'interception') this.stadium.setExcitement(1);
      else if (e.type === 'catch' || e.type === 'sack' || e.type === 'broken_tackle') this.stadium.setExcitement(0.8);
      this.hooks.onEvent?.(e);
    }
    if (live.outcome && this.outcomeSentFor !== live) {
      if (this.whistleSeenAt === null) this.whistleSeenAt = this.time;
      if (this.time - this.whistleSeenAt >= HOLD_AFTER_WHISTLE) {
        this.outcomeSentFor = live;
        this.hooks.onOutcome?.(live.outcome);
      }
    }
  }

  private animateActor(a: Actor, sim: SimActor | null, dt: number) {
    const live = this.live;
    const pre = !live || live.phase === 'pre' || !sim;
    const speed = sim && !pre ? Math.hypot(sim.vx, sim.vy) : 0;
    const k = Math.min(1, Math.max(0, (speed - 1.5) / 6.5));
    const cycle = 1.5 + 0.27 * speed;
    a.phase += ((speed * dt) / cycle) * Math.PI * 2;
    const gaitRate = speed / cycle;

    let pose: Pose;
    let clip: ClipName;
    let rate: number | undefined;
    let oneShotSpeed: number | undefined;
    let fall = 0;
    let crouch = 0;
    let upper: UpperClip | null = null;
    let upperSpeed = 1;
    let wantYaw = a.offense ? Math.PI : 0;

    if (pre) {
      clip = this.stanceClip(a);
      pose = this.stance(a);
      // Breathing and small shifts while set
      const b = Math.sin(this.time * 2.1 + a.seed) * 0.025;
      pose = { ...pose, spine: [(pose.spine?.[0] ?? 0) + b, 0, 0] };
      if (sim) wantYaw = yawOf(sim.facing);
    } else {
      wantYaw = yawOf(sim.facing);
      const since = live!.time - sim.actionAt;
      switch (sim.action) {
        case 'stance':
          clip = this.stanceClip(a);
          pose = this.stance(a);
          break;
        case 'idle':
          clip = 'idle';
          pose = P.STAND;
          break;
        case 'hips':
          clip = 'hands_on_hips';
          pose = P.HANDS_ON_HIPS;
          break;
        case 'backpedal':
          clip = 'backpedal';
          pose = P.backpedalPose(a.phase, Math.min(1, speed / 5), 0.5);
          rate = gaitRate;
          break;
        case 'pass_set':
          clip = 'pass_set';
          pose = P.backpedalPose(a.phase, Math.min(1, speed / 5), 0.8);
          rate = Math.max(0.6, gaitRate);
          break;
        case 'block':
          clip = 'block';
          pose = P.blockPose(this.time * 9 + a.seed, a.offense ? 1 : 0.6);
          rate = 9 / (Math.PI * 2);
          break;
        case 'qb_hold':
          clip = 'qb_hold';
          pose = P.overlay(P.STAND, P.QB_HOLD, 1);
          break;
        case 'throw':
          // The sim releases the ball WINDUP seconds in; speed the clip so its release frame lands there
          clip = 'throw';
          oneShotSpeed = THROW_RELEASE / WINDUP;
          pose = P.overlay(P.STAND, P.throwPose(Math.min(1, since / (WINDUP * 1.6))), 1);
          if (speed > 1.5) {
            // Throwing on the move: the arm throws, the legs keep running
            upper = 'throw';
            upperSpeed = oneShotSpeed;
            clip = this.gaitFor(a, k);
            rate = gaitRate;
          }
          break;
        case 'catch':
          clip = 'catch';
          pose = P.overlay(P.runPose(a.phase, k), P.CATCH_REACH, 1);
          if (speed > 2) {
            // Hands up for the ball without the legs freezing mid-stride
            upper = 'catch';
            clip = sim.carry ? 'run_carry' : this.gaitFor(a, k);
            rate = gaitRate;
          }
          break;
        case 'dive':
          clip = 'dive';
          fall = Math.min(1, since / 0.45) * 0.85;
          pose = P.blend(P.runPose(a.phase, k), P.DIVE, Math.min(1, fall * 1.4));
          break;
        case 'tackle':
          clip = 'tackle';
          fall = Math.min(1, since / 0.5) * 0.95;
          pose = P.blend(P.overlay(P.runPose(a.phase, k), P.TACKLE_WRAP, 1), P.DOWN, Math.min(1, fall * 1.1));
          break;
        case 'fall':
          clip = 'fall';
          fall = Math.min(1, since / 0.55);
          pose = P.blend(P.STAND, P.DOWN, Math.min(1, fall * 1.3));
          break;
        case 'celebrate':
          clip = 'celebrate';
          pose = P.overlay(P.STAND, P.CELEBRATE, 1);
          crouch = -Math.max(0, Math.sin(this.time * 9)) * 0.12;
          rate = 9 / (Math.PI * 2);
          break;
        default:
          clip = this.gaitFor(a, k);
          pose = P.runPose(a.phase, k);
          rate = gaitRate;
      }
      if (sim.carry && !upper && (clip === 'run' || clip === 'jog')) {
        clip = 'run_carry';
        pose = P.overlay(pose, P.CARRY_TUCK, 1);
      }
      if (a.role === 'DL' && sim.action === 'run' && live!.ball.mode === 'air' && live!.time - live!.ball.releasedAt < 0.2) pose = P.overlay(pose, P.RUSH_HANDS, 1);
    }

    a.yaw = angleLerp(a.yaw, wantYaw, damp(pre ? 12 : live!.controlled()?.id === a.id ? 28 : 18, dt));
    if (a.gltf) {
      // A looping clip has to be wanted for a beat before it shows: the sim's action can flick
      // between run, idle and backpedal from one tick to the next, and every switch is a crossfade
      if (!isOneShot(clip) && a.shownClip && !isOneShot(a.shownClip) && clip !== a.shownClip) {
        if (a.wantClip !== clip) {
          a.wantClip = clip;
          a.wantSince = this.time;
        }
        if (this.time - a.wantSince < 0.12) clip = a.shownClip;
      } else a.wantClip = null;
      a.shownClip = clip;
      // Jog and run cycles cover the stride the rig was built with, so the feet don't skate
      if (clip === 'jog' || clip === 'run' || clip === 'run_carry') rate = speed / Math.max(0.3, clip === 'jog' ? a.gltf.stride.jog : a.gltf.stride.run);
      if (rate !== undefined) {
        a.rate += (rate - a.rate) * damp(10, dt);
        rate = a.rate;
      }
      // Clips carry the whole motion, falls included
      a.gltf.playUpper(upper, upperSpeed);
      a.gltf.play(clip, { cyclesPerSecond: rate, speed: oneShotSpeed });
      a.gltf.update(dt);
    } else {
      a.pose = P.blend(a.pose, pose, damp(fall > 0 ? 9 : 15, dt));
      (a.model as PlayerModel).applyPose(a.pose, { crouch });
      a.model.body.rotation.x += (fall * 1.42 - a.model.body.rotation.x) * damp(10, dt);
    }
    a.model.root.position.copy(W(a.pos.x, a.pos.y, 0));
    a.model.root.rotation.y = a.yaw;

    if (a.tag) {
      const show = pre && this.fade < 0.5;
      const mat = a.tag.material as THREE.SpriteMaterial;
      mat.opacity += ((show ? 1 : 0) - mat.opacity) * damp(8, dt);
      a.tag.visible = mat.opacity > 0.02;
      a.tag.position.copy(W(a.pos.x, a.pos.y, a.model.scale * 2.1 + 0.3));
    }
  }

  /** Jog or run, with a margin either way so a player near the line doesn't flicker between them. */
  private gaitFor(a: Actor, k: number): ClipName {
    const was = a.shownClip === 'run' || a.shownClip === 'run_carry' ? 'run' : 'jog';
    return was === 'run' ? (k < 0.22 ? 'jog' : 'run') : k > 0.38 ? 'run' : 'jog';
  }

  private readonly tmp = new THREE.Vector3();
  private readonly tmpQ = new THREE.Quaternion();
  private readonly fwd = new THREE.Vector3(0, 0, 1);

  /** Eases the ball from where it was in flight into a player's hands, so it never jumps there. */
  private readonly catchFrom = new THREE.Vector3();
  private catchT = 1;
  private wasInAir = false;

  private updateBall(dt: number) {
    const live = this.live;
    const b = this.ball;
    if (!live || live.phase === 'pre') {
      // On the turf under the center, laces up, pointing downfield
      b.position.copy(W((live?.los ?? this.los) + 0.15, 0, 0.11));
      b.rotation.set(0, 0, 0);
      this.ballPrev.copy(b.position);
      return;
    }
    const s = live.ball;
    if (s.mode === 'held' && s.holder) {
      const a = this.actors.get(s.holder);
      const sim = live.actors.get(s.holder);
      if (a && sim) {
        const inHands = s.holder === 'qb' && !sim.carry ? true : sim.action === 'catch' && live.time - sim.actionAt < 0.3;
        const socket = inHands ? a.model.handSocket : a.model.tuckSocket;
        socket.getWorldPosition(b.position);
        socket.getWorldQuaternion(b.quaternion);
        if (this.wasInAir) {
          this.catchFrom.copy(this.ballPrev);
          this.catchT = 0;
          this.wasInAir = false;
        }
        if (this.catchT < 1) {
          this.catchT = Math.min(1, this.catchT + dt / 0.1);
          b.position.lerpVectors(this.catchFrom, b.position, this.catchT);
        }
        this.ballPrev.copy(b.position);
        return;
      }
    }
    const at = live.drawBall();
    const p = W(at.x, at.y, Math.max(0.11, at.z));
    if (s.mode === 'snap' && s.z < 0.5) p.y = Math.max(p.y, 0.2);
    this.wasInAir = s.mode === 'air';
    const v = this.tmp.copy(p).sub(this.ballPrev);
    if (s.mode === 'loose' && s.tumbling) {
      // End over end, about the axis square to where it's heading, slowing as it does
      const speed = v.length() / Math.max(dt, 1e-3);
      const axis = v.set(v.z, 0, -v.x);
      if (axis.lengthSq() > 1e-8) b.quaternion.premultiply(this.tmpQ.setFromAxisAngle(axis.normalize(), Math.min(16, speed * 2.2) * dt));
    } else if (v.lengthSq() > 1e-6 && s.mode !== 'dead') {
      // Nose along the flight path, with a tight spiral
      this.tmpQ.setFromUnitVectors(this.fwd, v.normalize());
      b.quaternion.slerp(this.tmpQ, damp(20, dt));
      if (s.mode === 'air' || s.mode === 'loose') b.rotateZ(dt * 40);
    }
    b.position.copy(p);
    this.ballPrev.copy(p);
  }

  /**
   * The called play's routes, from the players' spots at the line, until the snap. Built
   * once per call (cached on the play and the spot) and gone during live action.
   */
  private updateRoutes() {
    const live = this.live;
    const on = this.features.routes && live !== null && live.phase === 'pre' && this.resetAt === null && !this.pending && this.fade < 0.5;
    if (!on || !live) {
      if (this.routeArt.shown || live?.phase !== 'pre') this.routeArt.clear();
      return;
    }
    const spots: Partial<Record<Skill, Pt>> = {};
    for (const id of ['wr1', 'wr2', 'te', 'rb'] as Skill[]) {
      const a = live.actors.get(id);
      if (a) spots[id] = { x: a.x, y: a.y };
    }
    const phone = Math.min(this.host.clientWidth, this.host.clientHeight) < 500;
    this.routeArt.show(previewRoutes(live.play, spots, live.los), `${live.play.id}@${live.los}`, live.los, phone);
  }

  /** Reticle, throw arc, landing spot, open-receiver rings and the marker under whoever you control. */
  private updateOverlays(dt: number) {
    const live = this.resetAt === null ? this.live : null;
    const aiming = Boolean(live && this.controls && live.canThrow() && this.aim);
    if (!live || !live.canThrow()) this.pressAt = null;
    this.reticle.visible = aiming;
    this.arc.visible = aiming;
    if (aiming && live && this.aim) {
      // Holding the button: a ring closes in on the reticle, and when it lands the bullet is thrown
      const charge = this.pressAt === null ? 0 : Math.min(1, (this.time - this.pressAt) / BULLET_HOLD);
      const bullet = charge >= 1;
      this.chargeRing.visible = this.pressAt !== null && !bullet;
      this.chargeRing.scale.setScalar(2.4 - 1.4 * charge);
      const plan = live.previewThrow(this.aim, bullet ? 'bullet' : 'lob');
      const color = plan.short ? PYLON : bullet ? CHALK : FD;
      this.reticle.position.set(plan.to.y, 0.04, -plan.to.x);
      const pulse = 1 + Math.sin(this.time * 7) * 0.06;
      this.reticle.scale.setScalar(pulse);
      this.reticle.children.forEach((c) => ((c as THREE.Mesh).material as THREE.MeshBasicMaterial).color.copy(color));
      const attr = this.arc.geometry.getAttribute('position') as THREE.BufferAttribute;
      const qbHand = this.actors.get('qb')!.model.handSocket.getWorldPosition(new THREE.Vector3());
      for (let i = 0; i < attr.count; i++) {
        const u = i / (attr.count - 1);
        const q = ballAt(plan, u * plan.T);
        // Start from the QB's hand, settle onto the simulated flight
        const w = W(q.x, q.y, q.z);
        if (u < 0.15) w.lerp(qbHand, 1 - u / 0.15);
        attr.setXYZ(i, w.x, w.y, w.z);
      }
      attr.needsUpdate = true;
      this.arc.geometry.computeBoundingSphere();
      this.arc.computeLineDistances();
      (this.arc.material as THREE.LineDashedMaterial).color.copy(color);
    }

    // Where the ball in the air will come down
    const flight = live && live.ball.mode === 'air' && live.ball.plan;
    this.landing.visible = Boolean(flight);
    if (flight) {
      this.landing.position.set(flight.to.y, 0.05, -flight.to.x);
      this.landing.scale.setScalar(1 + Math.sin(this.time * 10) * 0.12);
    }

    // How open each receiver is while you hold the ball
    const reading = Boolean(live && live.phase === 'live' && live.ball.holder === 'qb' && live.ball.mode === 'held' && live.play.type === 'PASS');
    const routeRunners = new Set(reading && live ? live.receivers().map((r) => r.id) : []);
    this.openRings.forEach((ring, id) => {
      const on = routeRunners.has(id);
      ring.visible = on;
      if (!on || !live) return;
      const r = live.actors.get(id)!;
      const sep = live.separation(id);
      const mat = ring.material as THREE.MeshBasicMaterial;
      mat.color.copy(sep > 3 ? FD : sep > 1.6 ? CHALK : PYLON);
      mat.opacity = sep > 3 ? 0.9 : 0.55;
      ring.position.set(r.y, 0.05, -r.x);
    });

    // Whoever the keys move
    const me = live && this.controls && live.phase === 'live' ? live.controlled() : null;
    this.runnerRing.visible = Boolean(me);
    if (me) {
      const a = this.actors.get(me.id)!;
      this.runnerRing.position.set(a.pos.y, 0.05, -a.pos.x);
    }
    void dt;
  }

  private aimCamera(dt: number, snap: boolean) {
    const portrait = this.camera.aspect < 1;
    const live = this.live;
    let fx = live?.los ?? this.los;
    let fy = 0;
    let back = portrait ? 17 : this.camera.aspect < 1.5 ? 14.5 : 13;
    let height = portrait ? 9.5 : 6.6;
    let ahead = 3.5;
    let lookH = 0.6;
    let rate = 2;
    if (live && live.phase !== 'pre' && this.resetAt === null) {
      const s = live.ball;
      const holder = s.holder ? live.actors.get(s.holder) : null;
      rate = 3.2;
      if ((s.mode === 'held' || s.mode === 'snap') && (s.holder === 'qb' || s.mode === 'snap') && live.play.type === 'PASS' && !live.controlled()?.carry) {
        // Dropping back: high behind the QB, the whole field in front of him to aim at
        const qb = live.qb;
        fx = qb.x;
        fy = qb.y * 0.6;
        back = portrait ? 15 : 10.5;
        height = portrait ? 12 : 9;
        ahead = portrait ? 14 : 17;
        lookH = 0;
      } else if (s.mode === 'air' && s.plan) {
        // Follow the ball toward where it comes down
        const u = Math.min(1, (live.time - s.releasedAt) / s.plan.T);
        fx = s.plan.from.x + (s.plan.to.x - s.plan.from.x) * (0.35 + 0.65 * u);
        fy = s.plan.from.y + (s.plan.to.y - s.plan.from.y) * (0.35 + 0.65 * u);
        back = portrait ? 16 : 12;
        height = portrait ? 10 : 7.5;
        ahead = 7;
        rate = 2.6;
      } else if (holder) {
        fx = holder.x;
        fy = holder.y;
        back = portrait ? 15 : 11.5;
        height = portrait ? 9 : 6.4;
        ahead = 6;
      } else {
        fx = s.x;
        fy = s.y;
        ahead = 4;
      }
      if (live.phase === 'dead') {
        rate = 1.6;
        back += 2;
      }
      this.lastFocus.set(fx, fy, 0);
    } else if (this.resetAt !== null) {
      fx = this.lastFocus.x;
      fy = this.lastFocus.y;
    }
    fy = Math.max(-18, Math.min(18, fy));
    const pos = W(fx - back, fy * 0.45, height);
    const look = W(fx + ahead, fy * 0.75, lookH);
    if (snap) {
      this.camPos.copy(pos);
      this.camLook.copy(look);
    } else {
      this.camPos.lerp(pos, damp(rate, dt));
      this.camLook.lerp(look, damp(rate * 1.4, dt));
    }
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
    // Shadow-casting light follows the action
    const focus = this.camLook;
    this.key.position.set(focus.x - 22, 48, focus.z + 18);
    this.key.target.position.copy(focus);
    this.key2.position.set(focus.x + 30, 40, focus.z - 16);
    this.key2.target.position.copy(focus);
    if (this.features.lighting) this.fitShadow();
  }

  private shadowHalf = 0;
  private readonly lightView = new THREE.Matrix4();
  private readonly tmpV = new THREE.Vector3();

  /**
   * Fits the key light's shadow to the players on the field (in 4-yard steps so it
   * doesn't breathe) and snaps it to whole shadow texels so edges don't crawl as the
   * camera tracks.
   */
  private fitShadow() {
    const l = this.key;
    const focus = this.camLook;
    let reach = 10;
    this.actors.forEach((a) => {
      reach = Math.max(reach, Math.hypot(a.pos.y - focus.x, -a.pos.x - focus.z));
    });
    const half = Math.min(44, Math.ceil((reach + 4) / 4) * 4);
    const sc = l.shadow.camera;
    if (half !== this.shadowHalf) {
      this.shadowHalf = half;
      sc.left = -half;
      sc.right = half;
      sc.top = half;
      sc.bottom = -half;
      sc.updateProjectionMatrix();
    }
    // Snap the light's target to the texel grid in light space
    const texel = (2 * half) / l.shadow.mapSize.x;
    const dir = this.tmpV.copy(l.position).sub(l.target.position).normalize();
    this.lightView.lookAt(dir, new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 1, 0));
    const inv = this.lightView.clone().invert();
    const p = focus.clone().applyMatrix4(inv);
    p.x = Math.round(p.x / texel) * texel;
    p.y = Math.round(p.y / texel) * texel;
    p.applyMatrix4(this.lightView);
    l.target.position.copy(p);
    l.position.copy(p).addScaledVector(dir, 60);
  }
}
