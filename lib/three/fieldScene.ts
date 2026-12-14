import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { Defense, DraftState, Player } from '@/types/game';
import { DEFENSE, OFFENSE, PlayScript, SpriteId, Track, formation, sampleTrack } from '@/lib/playAnimation';
import { PlayerLook, PlayerModel, Pose } from './player';
import { CATCH_REACH, ClipName, GltfPlayer, THROW_RELEASE, loadPlayerAsset } from './gltfPlayer';
import * as P from './poses';
import { Stadium, W } from './stadium';
import { HOUSE_UNIFORM, roadUniform, uniformFor } from './uniforms';
import { nameTagTexture } from './textures';
import { ROLES, Role, ballHolder, flightPoint, fallProgress, pickTackler } from './choreography';

type Id = Exclude<SpriteId, 'ball'>;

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
  vel: THREE.Vector2;
  yaw: number;
  phase: number;
  pose: Pose;
  seed: number;
  tag?: THREE.Sprite;
}

export interface FieldState {
  los: number;
  lineToGain: number | null;
  script: PlayScript | null;
  playKey: number;
}

type Mode = 'pre' | 'play' | 'post';

const SKILL: Partial<Record<Id, keyof DraftState>> = { qb: 'qb', rb: 'rb', wr1: 'wr1', wr2: 'wr2', te: 'te' };
const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
const angleLerp = (a: number, b: number, t: number) => {
  let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
};

export function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas');
    return Boolean(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

/**
 * The 3D broadcast view: stadium, 22 players and the ball, driven by the same
 * PlayScript keyframes as the 2D view. Each frame it samples every player's track,
 * derives speed and heading, and picks what each player is doing (stance, gait, block,
 * throw, catch, tackle). The Blender model (public/models/player.glb) plays the matching
 * animation clip; until it loads, or if it fails, the procedural rig eases toward a pose.
 */
export class FieldScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(44, 16 / 9, 0.3, 600);
  private readonly stadium: Stadium;
  private readonly key: THREE.DirectionalLight;
  private readonly actors = new Map<Id, Actor>();
  private readonly ball: THREE.Group;
  private readonly clock = new THREE.Clock();
  private readonly camPos = new THREE.Vector3();
  private readonly camLook = new THREE.Vector3();
  private raf = 0;
  private time = 0;
  private disposed = false;

  private mode: Mode = 'pre';
  private state: FieldState;
  private tracks = new Map<string, Track>();
  private playStart = 0;
  private releaseFrom: THREE.Vector3 | null = null;
  private tackler: Id | null = null;
  private resetAt: number | null = null;
  private fade = 0;
  private fadeTarget = 0;
  private pendingLos: number;
  private lastFocus = new THREE.Vector3();

  constructor(
    private readonly host: HTMLElement,
    private readonly fadeEl: HTMLElement | null,
    defense: Defense,
    draft: DraftState,
    initial: FieldState,
    autoplay = true,
  ) {
    this.state = initial;
    this.pendingLos = initial.los;
    const r = (this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' }));
    r.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 0.95;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.domElement.style.display = 'block';
    host.appendChild(r.domElement);

    const s = this.scene;
    s.background = new THREE.Color('#050916');
    s.fog = new THREE.Fog('#070C1F', 120, 260);
    const pm = new THREE.PMREMGenerator(r);
    s.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    s.environmentIntensity = 0.35;
    pm.dispose();

    s.add(new THREE.HemisphereLight('#AFC3FF', '#1B3A1B', 0.75));
    this.key = new THREE.DirectionalLight('#FFF4E2', 2.6);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(2048, 2048);
    const sc = this.key.shadow.camera;
    sc.left = -30;
    sc.right = 30;
    sc.top = 30;
    sc.bottom = -30;
    sc.near = 1;
    sc.far = 140;
    this.key.shadow.bias = -0.0004;
    this.key.shadow.normalBias = 0.02;
    s.add(this.key, this.key.target);
    const fill = new THREE.DirectionalLight('#B8C8FF', 0.7);
    fill.position.set(40, 30, -60);
    s.add(fill);

    const small = window.innerWidth < 768;
    this.stadium = new Stadium(defense, r.capabilities.maxTextureSize >= 4096 && !small ? 4096 : 2048, small);
    if (small) this.key.shadow.mapSize.set(1024, 1024);
    s.add(this.stadium.group);

    this.ball = this.buildBall();
    s.add(this.ball);

    this.buildTeams(defense, draft);
    this.placeFormation(initial.los);
    this.stadium.setLines(initial.los, initial.lineToGain);
    this.aimCamera(1, true);

    this.resize();
    if (autoplay) this.loop();
    void this.useModelFile();
  }

  /**
   * Swaps the procedural players for the Blender model once its file loads. Until
   * then, and for good if it fails, the procedural players stay on the field.
   */
  private async useModelFile() {
    const asset = await loadPlayerAsset();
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

  /** Advances the simulation by fixed steps and renders once (tests and tooling). */
  step(seconds: number, fps = 60) {
    for (let i = 0; i < Math.round(seconds * fps); i++) {
      this.time += 1 / fps;
      this.update(1 / fps);
    }
    this.renderer.render(this.scene, this.camera);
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
      const actor: Actor = { id, role, offense, model, gltf: null, look, pos: new THREE.Vector2(), vel: new THREE.Vector2(), yaw: offense ? Math.PI : 0, phase: seed, pose: P.STAND, seed };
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

  private placeFormation(los: number) {
    const f = formation(los);
    this.actors.forEach((a) => {
      a.pos.set(f[a.id].x, f[a.id].y);
      a.vel.set(0, 0);
      a.yaw = a.offense ? Math.PI : 0;
      a.pose = this.stance(a);
      a.model.body.rotation.set(0, 0, 0);
      a.gltf?.play(this.stanceClip(a), { fade: 0 });
    });
    this.tackler = null;
    this.releaseFrom = null;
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

  setState(next: FieldState) {
    const prev = this.state;
    this.state = next;
    if (next.script && next.playKey !== prev.playKey) {
      this.startPlay(next.script);
    } else if (!next.script && prev.script) {
      // Play over: hold the tableau, then cut to the next snap
      this.mode = 'post';
      this.pendingLos = next.los;
      this.resetAt = this.time + 1.1;
    } else if (!next.script && next.los !== prev.los && this.mode === 'pre') {
      this.pendingLos = next.los;
      this.resetAt = this.time;
    }
    if (this.mode === 'pre') this.stadium.setLines(next.los, next.lineToGain);
  }

  private startPlay(script: PlayScript) {
    // A play can arrive before the cut to the new formation finished
    if (this.resetAt !== null) {
      this.placeFormation(script.cameraFrom);
      this.resetAt = null;
      this.fadeTarget = 0;
    }
    this.mode = 'play';
    this.tracks = new Map(script.tracks.map((t) => [t.id, t]));
    this.playStart = this.time;
    this.releaseFrom = null;
    this.tackler = pickTackler(script);
    this.stadium.setLines(script.cameraFrom, this.state.lineToGain);
    this.stadium.setExcitement(0.3);
  }

  resize() {
    const w = this.host.clientWidth || 800;
    const h = this.host.clientHeight || 450;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.camera.aspect = w / h;
    // Narrow screens need a wider lens to keep the formation in frame
    this.camera.fov = this.camera.aspect < 1 ? 66 : this.camera.aspect < 1.5 ? 54 : 44;
    this.camera.updateProjectionMatrix();
  }

  private loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, this.clock.getDelta());
    this.time += dt;
    this.update(dt);
    this.renderer.render(this.scene, this.camera);
  };

  private update(dt: number) {
    const script = this.state.script;
    const t = this.mode === 'play' && script ? (this.time - this.playStart) / script.duration : this.mode === 'post' ? 1.6 : 0;

    // Cut between plays: fade out, re-spot the ball, fade in
    if (this.resetAt !== null && this.time >= this.resetAt) {
      this.fadeTarget = 1;
      if (this.fade > 0.97) {
        this.mode = 'pre';
        this.resetAt = null;
        this.placeFormation(this.pendingLos);
        this.stadium.setLines(this.state.los, this.state.lineToGain);
        this.stadium.setExcitement(0.15);
        this.aimCamera(1, true);
        this.fadeTarget = 0;
      }
    }
    this.fade += (this.fadeTarget - this.fade) * damp(this.fadeTarget ? 14 : 7, dt);
    if (this.fadeEl) this.fadeEl.style.opacity = this.fade.toFixed(3);

    const f = this.mode === 'pre' ? formation(this.state.los) : null;
    this.actors.forEach((a) => {
      const track = this.tracks.get(a.id);
      const target = this.mode === 'pre' ? f![a.id] : track ? sampleTrack(track, Math.min(t, 1)) : { x: a.pos.x, y: a.pos.y };
      const vx = (target.x - a.pos.x) / dt;
      const vy = (target.y - a.pos.y) / dt;
      if (this.mode === 'pre') a.vel.set(0, 0);
      else a.vel.lerp(new THREE.Vector2(vx, vy), damp(12, dt));
      a.pos.set(target.x, target.y);
      this.animateActor(a, t, dt);
    });

    this.updateBall(t, dt);
    if (script && this.mode === 'play') this.crowdFor(script, t);
    this.stadium.update(dt, this.time);
    this.aimCamera(dt, false);
  }

  private crowdFor(script: PlayScript, t: number) {
    const e = script.events;
    if (e.touchdown && t > 0.7) this.stadium.setExcitement(1);
    else if (e.playType === 'PASS' && e.releaseT && t > e.releaseT) this.stadium.setExcitement(0.6);
  }

  private animateActor(a: Actor, t: number, dt: number) {
    const script = this.state.script;
    const e = script?.events;
    const speed = a.vel.length();
    const natural = a.offense ? Math.PI : 0;
    const k = Math.min(1, Math.max(0, (speed - 1.5) / 6.5));
    const cycle = 1.5 + 0.27 * speed;
    a.phase += ((speed * dt) / cycle) * Math.PI * 2;

    // Heading: face where you run, except backpedaling or shuffling in a pass set
    const moveYaw = Math.atan2(a.vel.y, -a.vel.x);
    const facingDot = a.offense ? a.vel.x : -a.vel.x;
    const backpedal = this.mode === 'play' && speed > 0.6 && facingDot < -0.35 * speed && (a.role === 'DB' || a.role === 'LB' || a.role === 'OL' || a.role === 'C' || a.role === 'QB');
    let wantYaw = a.yaw;
    if (this.mode === 'pre') wantYaw = natural;
    else if (backpedal) wantYaw = natural;
    else if (speed > 1.2) wantYaw = moveYaw;

    let pose: Pose;
    let fall = 0;
    let crouch = 0;
    // Clip for the Blender model, chosen by the same logic as the procedural pose
    let clip: ClipName;
    let rate: number | undefined;
    const gaitRate = speed / cycle;
    // Timings below are in seconds: play length now grows with the yards covered
    const secs = (x: number) => (script ? x * script.duration : 0);
    const since = (x: number | undefined) => (x === undefined ? -1 : secs(t - x));
    const isCarrier = script && ballHolder(script, t) === a.id && secs(t) > 0.2;

    if (this.mode === 'pre') {
      clip = this.stanceClip(a);
      pose = this.stance(a);
      // Breathing and small shifts while set
      const b = Math.sin(this.time * 2.1 + a.seed) * 0.025;
      pose = { ...pose, spine: [(pose.spine?.[0] ?? 0) + b, 0, 0] };
    } else {
      const lineman = a.role === 'OL' || a.role === 'C' || a.role === 'DL';
      const engageFor = e?.playType === 'RUN' ? 1.3 : Math.max(2.2, secs(e?.releaseT ?? 0) + 0.3);
      const engaged = lineman && secs(t) < engageFor && this.nearestOpponent(a) < 1.6;
      if (secs(t) < 0.08 && a.id !== 'qb') {
        pose = this.stance(a);
        clip = this.stanceClip(a);
      } else if (engaged) {
        pose = P.blockPose(this.time * 9 + a.seed, a.offense === (e?.playType === 'RUN') ? 1 : 0.4);
        clip = 'block';
        rate = 9 / (Math.PI * 2);
      } else if (backpedal) {
        pose = P.backpedalPose(a.phase, Math.min(1, speed / 5), a.role === 'OL' || a.role === 'C' ? 0.8 : 0.5);
        clip = a.role === 'OL' || a.role === 'C' ? 'pass_set' : 'backpedal';
        rate = gaitRate;
      } else if (speed < 0.7) {
        pose = t > 1.05 ? (a.offense ? P.STAND : P.HANDS_ON_HIPS) : P.blend(P.STAND, P.stance2(0.3), 0.6);
        clip = t > 1.05 ? (a.offense ? 'idle' : 'hands_on_hips') : 'stance_2pt';
      } else {
        pose = P.runPose(a.phase, k);
        clip = k < 0.3 ? 'jog' : 'run';
        rate = gaitRate;
      }

      // Upper-body actions
      if (a.id === 'qb' && e) {
        if (e.playType === 'PASS' && e.releaseT !== undefined) {
          const u = (since(e.releaseT) + 0.27) / 0.38;
          pose = P.overlay(pose, u < 0 ? P.QB_HOLD : P.throwPose(Math.min(1, u * 0.8 + 0.05)), 1);
          // The clip's release frame lands on the release moment
          const throwFor = since(e.releaseT) + THROW_RELEASE;
          if (throwFor >= 0 && throwFor < 1.6) {
            clip = 'throw';
            rate = undefined;
          } else if (throwFor < 0 && speed < 0.7) clip = 'qb_hold';
          if (u >= 0 && u < 1.6) wantYaw = Math.atan2((this.targetPoint()?.y ?? 0) - a.pos.y, -((this.targetPoint()?.x ?? a.pos.x + 10) - a.pos.x));
        } else if (e.handoffT !== undefined) {
          const u = (since(e.handoffT) + 0.18) / 0.28;
          if (u < 1) {
            pose = P.overlay(pose, P.QB_HOLD, 1);
            if (speed < 0.7) clip = 'qb_hold';
          }
          else if (u < 1.8) pose = P.overlay(pose, { shL: [-1.2, 0, 0.6], elL: [-0.3, 0, 0] }, 1);
        }
      }
      if (isCarrier && a.id !== 'qb') {
        pose = P.overlay(pose, P.CARRY_TUCK, 1);
        if (clip === 'run' || clip === 'jog') clip = 'run_carry';
      }
      if (e?.targetId === a.id && e.catchT !== undefined && since(e.catchT) > -0.38 && since(e.catchT) < 0.14) pose = P.overlay(pose, P.CATCH_REACH, 1);
      if (e?.targetId === a.id && e.catchT !== undefined && since(e.catchT) > -CATCH_REACH && since(e.catchT) < 0.25) {
        clip = 'catch';
        rate = undefined;
      }
      if (e?.targetId === a.id && !e.complete && e.catchT !== undefined && since(e.catchT) > 0) {
        // Ball just out of reach: lay out for it
        fall = Math.min(1, since(e.catchT) / 0.45) * 0.85;
        if (fall > 0.2) pose = P.blend(pose, P.DIVE, Math.min(1, fall * 1.4));
        clip = 'dive';
      }
      if (a.role === 'DL' && e?.playType === 'PASS' && e.releaseT && t > e.releaseT - 0.06 && t < e.releaseT + 0.12) pose = P.overlay(pose, P.RUSH_HANDS, 1);

      // Tackle: carrier goes down, the tackler dives
      if (e?.tackleT !== undefined && script) {
        if (isCarrier || (t > 1 && a.id === script.carrierId)) {
          fall = fallProgress(since(e.tackleT) + 0.15);
          if (fall > 0) {
            pose = P.blend(pose, P.DOWN, Math.min(1, fall * 1.3));
            clip = 'fall';
          }
        } else if (a.id === this.tackler) {
          const dive = fallProgress(since(e.tackleT) + 0.22);
          if (dive > 0) {
            pose = P.blend(P.overlay(pose, P.TACKLE_WRAP, 1), P.DOWN, Math.min(1, dive * 1.1));
            fall = dive * 0.95;
            clip = 'tackle';
            const c = this.actors.get(script.carrierId as Id);
            if (c) wantYaw = Math.atan2(c.pos.y - a.pos.y, -(c.pos.x - a.pos.x));
          }
        }
      }
      // Touchdown: ball carrier celebrates in the end zone
      if (e?.touchdown && script && a.id === script.carrierId && a.pos.x >= 100.5) {
        pose = P.overlay(pose, P.CELEBRATE, 1);
        crouch = -Math.max(0, Math.sin(this.time * 9)) * 0.12;
        clip = 'celebrate';
        rate = 9 / (Math.PI * 2);
      }
    }

    a.yaw = angleLerp(a.yaw, wantYaw, damp(this.mode === 'pre' ? 30 : 9, dt));
    if (a.gltf) {
      // Clips carry the whole motion, falls included
      a.gltf.play(clip, { cyclesPerSecond: rate });
      a.gltf.update(dt);
    } else {
      a.pose = P.blend(a.pose, pose, damp(fall > 0 ? 9 : 15, dt));
      (a.model as PlayerModel).applyPose(a.pose, { crouch });
      a.model.body.rotation.x += (fall * 1.42 - a.model.body.rotation.x) * damp(10, dt);
    }
    a.model.root.position.copy(W(a.pos.x, a.pos.y, 0));
    a.model.root.rotation.y = a.yaw;

    if (a.tag) {
      const show = this.mode === 'pre' && this.fade < 0.5;
      const mat = a.tag.material as THREE.SpriteMaterial;
      mat.opacity += ((show ? 1 : 0) - mat.opacity) * damp(8, dt);
      a.tag.visible = mat.opacity > 0.02;
      a.tag.position.copy(W(a.pos.x, a.pos.y, a.model.scale * 2.1 + 0.3));
    }
  }

  private nearestOpponent(a: Actor): number {
    let best = Infinity;
    this.actors.forEach((b) => {
      if (b.offense === a.offense) return;
      const d = a.pos.distanceTo(b.pos);
      if (d < best) best = d;
    });
    return best;
  }

  private targetPoint(): { x: number; y: number } | null {
    const e = this.state.script?.events;
    if (!e?.targetId || e.catchT === undefined) return null;
    const tr = this.tracks.get(e.targetId);
    return tr ? sampleTrack(tr, e.catchT) : null;
  }

  private readonly tmp = new THREE.Vector3();
  private readonly tmpQ = new THREE.Quaternion();

  private updateBall(t: number, dt: number) {
    const script = this.state.script;
    const b = this.ball;
    if (this.mode === 'pre' || !script) {
      // On the turf under the center, laces up, pointing downfield
      b.position.copy(W(this.state.los + 0.15, 0, 0.11));
      b.rotation.set(0, 0, 0);
      return;
    }
    const holder = ballHolder(script, t);
    if (holder === 'track' || holder === 'flight') {
      let p: THREE.Vector3;
      if (holder === 'flight') {
        const e = script.events;
        if (!this.releaseFrom) this.releaseFrom = this.handPos('qb').clone();
        const tp = this.targetPoint()!;
        const u = (t - e.releaseT!) / (e.catchT! - e.releaseT!);
        const catchAt = W(tp.x, tp.y, e.complete ? 1.5 * this.actors.get(e.targetId as Id)!.model.scale : 1.1);
        p = flightPoint(this.releaseFrom, catchAt, u);
      } else {
        const s = sampleTrack(this.tracks.get('ball')!, Math.min(t, 1));
        p = W(s.x, s.y, Math.max(0.11, s.z));
      }
      const v = this.tmp.copy(p).sub(b.position);
      if (v.lengthSq() > 1e-6) {
        // Nose along the flight path, with a tight spiral
        this.tmpQ.setFromUnitVectors(new THREE.Vector3(0, 0, 1), v.normalize());
        b.quaternion.slerp(this.tmpQ, damp(20, dt));
        b.rotateZ(dt * 40);
      }
      b.position.copy(p);
      return;
    }
    const a = this.actors.get(holder as Id);
    if (!a) return;
    const socket = holder === 'qb' || (script.events.playType === 'PASS' && holder === script.events.targetId && t < (script.events.catchT ?? 0) + 0.06) ? a.model.handSocket : a.model.tuckSocket;
    socket.getWorldPosition(b.position);
    socket.getWorldQuaternion(b.quaternion);
  }

  private handPos(id: Id): THREE.Vector3 {
    const a = this.actors.get(id)!;
    return a.model.handSocket.getWorldPosition(new THREE.Vector3());
  }

  private aimCamera(dt: number, snap: boolean) {
    const portrait = this.camera.aspect < 1;
    const back = portrait ? 17 : this.camera.aspect < 1.5 ? 14.5 : 13;
    const height = portrait ? 9.5 : 6.6;
    let fx = this.state.los;
    let fy = 0;
    let fh = 0;
    if (this.mode !== 'pre' && this.state.script) {
      this.lastFocus.copy(this.ball.position);
      fx = -this.ball.position.z;
      fy = this.ball.position.x;
      fh = this.ball.position.y;
      fx = Math.max(fx, this.state.script.cameraFrom - 3);
    } else if (this.mode === 'pre' && this.resetAt === null) {
      fx = this.state.los;
    } else if (this.resetAt !== null) {
      fx = -this.lastFocus.z;
      fy = this.lastFocus.x;
    }
    fy = Math.max(-18, Math.min(18, fy));
    const ahead = this.mode === 'pre' ? 3.5 : 5;
    const post = this.mode === 'post' ? 2.5 : 0;
    const pos = W(fx - back + post, fy * 0.45, height + fh * 0.22 - post * 0.4);
    const look = W(fx + ahead, fy * 0.75, 0.6 + fh * 0.3);
    if (snap) {
      this.camPos.copy(pos);
      this.camLook.copy(look);
    } else {
      this.camPos.lerp(pos, damp(this.mode === 'play' ? 3.2 : 2, dt));
      this.camLook.lerp(look, damp(this.mode === 'play' ? 4.5 : 2.5, dt));
    }
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
    // Shadow-casting light follows the action
    const focus = this.camLook;
    this.key.position.set(focus.x - 22, 48, focus.z + 18);
    this.key.target.position.copy(focus);
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.actors.forEach((a) => {
      a.model.dispose();
      if (a.tag) {
        (a.tag.material as THREE.SpriteMaterial).map?.dispose();
        a.tag.material.dispose();
      }
    });
    this.stadium.dispose();
    this.scene.environment?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
