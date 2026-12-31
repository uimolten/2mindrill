import type { Attributes, BallCarrierSlot, Defense, DefenderPos, DraftState, GameState, PlayHow, PlayOutcome, Player } from '@/types/game';
import { attrs } from '@/lib/attributes';
import { DEFENSE, OFFENSE, formation } from '@/lib/playAnimation';
import { PlayDef, Skill } from '@/lib/playbook';
import { Rng, mulberry32 } from '@/lib/rng';
import { DefId, DefenseCall, DefenseRatings, chooseDefense, defenseAlignment, defenseRatings } from './defenseCall';
import { GRAVITY, Pt, ThrowKind, ThrowPlan, ballAt, planThrow, scatter } from './throw';

/**
 * One live snap, simulated in real time: the player moves the QB (or whoever has the
 * ball) and aims every throw; the other 21 players run the play. Linemen block and
 * rush, receivers run the called routes, the defense plays its call (blitz or not,
 * man or zone) and reacts to the ball, and tackles, sacks and catches are rolled
 * from each player's ratings that season.
 *
 * It knows nothing about rendering. Feed it input every frame with step(); read the
 * actors and the ball to draw them. When the whistle blows, `outcome` is set.
 *
 * Coordinates: yards, x downfield (the end zone starts at 100), y lateral (sidelines at
 * +-26.67), z height.
 */

export type ActorId = (typeof OFFENSE)[number] | DefId;
export type Position = 'OL' | 'QB' | 'RB' | 'WR' | 'TE' | 'DL' | 'LB' | 'CB' | 'S';
export type Action =
  | 'stance'
  | 'idle'
  | 'hips'
  | 'run'
  | 'backpedal'
  | 'pass_set'
  | 'block'
  | 'qb_hold'
  | 'throw'
  | 'catch'
  | 'dive'
  | 'tackle'
  | 'fall'
  | 'celebrate';

/** How much a receiver wins his matchup: 0 under 80 overall, about 0.67 at 90, 1.27 at 99. */
function separation(r: Actor): number {
  return clamp((r.r.ovr - 80) / 15, 0, 1.3);
}

/**
 * Chance a receiver who gets level with a deep defender runs right past him for good.
 * Rare for most receivers; the 90s do it sometimes and the 95+ more often, and a step of
 * speed on the defender helps.
 */
export function burnChance(r: Actor, d: Actor): number {
  const ovr = r.r.ovr;
  const base = ovr >= 95 ? 0.3 : ovr >= 90 ? 0.17 : ovr >= 85 ? 0.07 : 0.025;
  return clamp(base + (r.top - d.top) * 0.06, 0.01, 0.45);
}

export const SIDELINE = 26.67;
const END_LINE = 110;
/** How far (yards) a receiver's path can pass from the aim point and still be the man the QB threw to. */
export const INTENDED_RADIUS = 8;
/** The intended receiver goes after any ball he can get within this many yards of. */
export const ATTEMPT_RADIUS = 5;
/** With no intended receiver in reach, the one who can get within this of a loose ball goes for it. */
export const LOOSE_BALL_RADIUS = 3.5;
/** A target arriving late stretches out for it: his catch reach at the ball, yards. */
const DIVE_REACH = 2.6;
const DT = 1 / 60;
/** How far short of a ball no receiver can reach a defender may end up and still chase it, yards. */
const FREE_BALL_RADIUS = 5;
/** A receiver arriving in stride can still get there this much after the ball does, seconds. */
const CATCH_WINDOW = 0.25;
/** Height of a ball lying on the turf. */
const BALL_REST = 0.12;
/** Lateral distance to the stadium wall. */
const WALL_Y = 34.5;
const MAX_PLAY = 25;
/** Seconds after the release before the QB's arm comes through (the clip's release frame). */
export const WINDUP = 0.26;

export interface Actor {
  id: ActorId;
  offense: boolean;
  pos: Position;
  x: number;
  y: number;
  /** Position at the previous tick, so a renderer can draw between ticks (see `alpha`). */
  px: number;
  py: number;
  vx: number;
  vy: number;
  /** Direction faced, radians in field coordinates (0 = downfield, +pi/2 = +y). */
  facing: number;
  action: Action;
  /** Play time the current action started. */
  actionAt: number;
  carry: boolean;
  top: number;
  accel: number;
  /** Ratings this actor plays with, 0-99. */
  /** ovr: the card's 50-99 overall, which decides how often a receiver wins his matchup. */
  r: { block: number; rush: number; cover: number; tackle: number; catching: number; elusiveness: number; power: number; route: number; mobility: number; ovr: number };
  route: Pt[] | null;
  routeIdx: number;
  settles: boolean;
  engaged: ActorId | null;
  shedAt: number;
  /** Can't engage this blocker again until then (after shedding him). */
  freeOf: { id: ActorId; until: number } | null;
  stunUntil: number;
  slowUntil: number;
  nextTackleTry: number;
  down: boolean;
  /** A defender who dove and missed gets back up at this time. */
  upAt: number;
  /** Man coverage: perceived velocity of the man he's covering (reacts with a lag). */
  pv: Pt;
  /** Deep coverage: the receiver he turned and ran with once he got level (sticky). */
  carrying: ActorId | null;
  /** The receiver who beat him deep: he can't run that man down, and can't play his ball. */
  burnedBy: ActorId | null;
  /** Ball in the air: where this player is going to make a play on it. */
  ballSpot: Pt | null;
  /**
   * Ball in the air: a receiver keeps running his route until he picks up its flight;
   * a defender breaks on it from this time.
   */
  trackAt: number;
  /** Yards he has to come off his line to get to the ball: the farther, the harder the catch. */
  adjust: number;
  reactAt: number;
}

export interface BallState {
  mode: 'snap' | 'held' | 'air' | 'loose' | 'dead';
  holder: ActorId | null;
  x: number;
  y: number;
  z: number;
  /** Position at the previous tick. */
  px: number;
  py: number;
  pz: number;
  /** Velocity while it's loose, yards per second. */
  vx: number;
  vy: number;
  vz: number;
  /** Knocked out of its spiral (tipped, dropped or bounced). */
  tumbling: boolean;
  plan: ThrowPlan | null;
  releasedAt: number;
}

export interface LiveInput {
  /** Desired direction in field coordinates (length 0 to 1); null or zero for no input. */
  move?: Pt | null;
  /** Aim point on the field. */
  aim?: Pt | null;
  /** True on the frame the player clicks to throw. */
  throw?: boolean;
  /** With `throw`: a bullet (held the button) rather than a lob. */
  bullet?: boolean;
}

export type LiveEventType = 'snap' | 'handoff' | 'throw' | 'catch' | 'drop' | 'breakup' | 'interception' | 'incomplete' | 'sack' | 'hit' | 'escape' | 'tackle' | 'broken_tackle' | 'touchdown' | 'out_of_bounds' | 'pressure' | 'scramble';
export interface LiveEvent {
  type: LiveEventType;
  t: number;
  actor?: ActorId;
  at?: Pt;
}

const SLOT: Partial<Record<ActorId, BallCarrierSlot>> = { qb: 'QB', rb: 'RB', wr1: 'WR1', wr2: 'WR2', te: 'TE' };
const POS: Record<ActorId, Position> = {
  lt: 'OL', lg: 'OL', c: 'OL', rg: 'OL', rt: 'OL', te: 'TE', wr1: 'WR', wr2: 'WR', qb: 'QB', rb: 'RB',
  de1: 'DL', dt1: 'DL', dt2: 'DL', de2: 'DL', lb1: 'LB', lb2: 'LB', lb3: 'LB', cb1: 'CB', cb2: 'CB', s1: 'S', s2: 'S',
};
const defenderPos = (d: { id: ActorId }): DefenderPos => (d.id.startsWith('de') ? 'DE' : d.id.startsWith('dt') ? 'DT' : d.id.startsWith('lb') ? 'LB' : d.id.startsWith('cb') ? 'CB' : 'S');
const OL: ActorId[] = ['lt', 'lg', 'c', 'rg', 'rt'];
const DL_BLOCKER: Partial<Record<DefId, ActorId>> = { de1: 'lt', dt1: 'lg', dt2: 'rg', de2: 'rt' };
const SKILLS: Skill[] = ['wr1', 'wr2', 'te', 'rb'];

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const len = (x: number, y: number) => Math.hypot(x, y);
/** Top speed off a speed rating, yards per second: 56 (a pocket passer) is 7.0, 80 is 9.0, 97 is 10.4. */
const topSpeed = (spd: number) => 2.2 + spd * 0.085;
/** How fast he gets up to speed and changes direction, yards per second squared. */
const acceleration = (spd: number, agility: number) => 3.5 + spd * 0.06 + agility * 0.03;
/**
 * Players stop and cut harder than they build speed: a change of velocity that works
 * against the way he's moving (braking, planting to cut) gets up to 1.8x the force.
 */
function cutBoost(vx: number, vy: number, dvx: number, dvy: number): number {
  const v = Math.hypot(vx, vy);
  const d = Math.hypot(dvx, dvy);
  if (v < 0.5 || d < 1e-6) return 1;
  const against = -(vx * dvx + vy * dvy) / (v * d);
  return 1 + 0.8 * Math.max(0, against) + 0.4 * (1 - Math.abs(against));
}

/**
 * Extra bite for the man the player is steering, so he answers the keys at once: most of it
 * in the first steps and in cuts, gone by top speed. How fast he can run is unchanged, and
 * it multiplies his own acceleration, so a shifty back still out-cuts a pocket passer.
 */
function userBoost(v: number, top: number): number {
  return 1.35 + 0.95 * (1 - Math.min(1, v / top));
}
/** Letting go of the keys plants him instead of coasting to a stop. */
const RELEASE_BRAKE = 1.7;

export interface LivePlayOptions {
  draft: DraftState;
  play: PlayDef;
  state: Pick<GameState, 'fieldPosition' | 'down' | 'distance' | 'clockSeconds'>;
  seed: number;
}

/**
 * A route's waypoints on the field: each [downfield, lateral] offset from the
 * receiver's spot at the snap, held inside the sidelines and short of the end line.
 * The simulation runs these, and the pre-snap route art draws them.
 */
export function resolveRoute(spot: Pt, pts: [number, number][]): Pt[] {
  return pts.map(([dx, dy]) => ({ x: Math.min(spot.x + dx, END_LINE - 2), y: clamp(spot.y + dy, -SIDELINE + 1.2, SIDELINE - 1.2) }));
}

/** The RB's designed run path on the field (run plays). */
export function resolveRunPath(los: number, path: [number, number][]): Pt[] {
  return path.map(([dx, dy]) => ({ x: los + dx, y: dy }));
}

export class LivePlay {
  readonly los: number;
  readonly play: PlayDef;
  readonly call: DefenseCall;
  readonly actors = new Map<ActorId, Actor>();
  readonly ball: BallState;
  phase: 'pre' | 'live' | 'dead' = 'pre';
  time = 0;
  outcome: PlayOutcome | null = null;
  /** Play time of the whistle. */
  whistleAt = 0;
  /** Where the player is aiming, so the QB looks there while he holds the ball. */
  aimFacing: Pt | null = null;
  private readonly rng: Rng;
  private readonly def: DefenseRatings;
  private readonly qbA: Attributes;
  private readonly clock: number;
  private events: LiveEvent[] = [];
  private acc = 0;
  /** The player has moved someone himself this play. */
  private steered = false;
  private dropDone = false;
  private throwAt: number | null = null;
  private throwAim: Pt | null = null;
  private throwKind: ThrowKind = 'lob';
  /** Defenders who already had their chance to get a hand on the ball in flight. */
  private tipTried = new Set<ActorId>();
  private hitOnThrow = false;
  /** How the pass came out and the defender involved, for the play result. */
  private how: PlayHow | undefined;
  private by: DefenderPos | undefined;
  private handedOff = false;
  private caughtBy: ActorId | null = null;
  private scrambling = false;
  private brokenTackles = 0;
  private ballRead = Infinity;
  private target: ActorId | null = null;
  private airYards: number | undefined;
  /** Where the QB is looking (the aim), and the receiver he has been staring at and for how long. */
  private eyes: Pt | null = null;
  private stareAt: ActorId | null = null;
  private stareFor = 0;
  /** Who each free blocker goes after this tick (nearest pairs first, so two don't pick the same man). */
  private blockPlan: Map<ActorId, Actor> | null = null;
  /** Deep defender / receiver pairs already rolled for a burn. */
  private readonly burnRolled = new Set<string>();

  constructor(opts: LivePlayOptions) {
    const { draft, play, state, seed } = opts;
    this.los = state.fieldPosition;
    this.play = play;
    this.clock = state.clockSeconds;
    this.rng = mulberry32(seed);
    const defense = draft.defense as Defense;
    this.def = defenseRatings(defense);
    this.call = chooseDefense(defense, state, this.rng);
    this.qbA = attrs(draft.qb as Player);
    this.ball = { mode: 'held', holder: null, x: this.los + 0.15, y: 0, z: 0.11, px: this.los + 0.15, py: 0, pz: 0.11, vx: 0, vy: 0, vz: 0, tumbling: false, plan: null, releasedAt: 0 };

    const f = formation(this.los);
    const dAlign = defenseAlignment(this.call, this.los);
    const players: Partial<Record<ActorId, Player | null>> = { qb: draft.qb, rb: draft.rb, wr1: draft.wr1, wr2: draft.wr2, te: draft.te };
    for (const id of [...OFFENSE, ...DEFENSE] as ActorId[]) {
      const offense = (OFFENSE as readonly string[]).includes(id);
      const p = offense ? f[id] : dAlign[id as DefId];
      const a = this.ratingsFor(id, players[id] ?? null);
      const actor: Actor = {
        id,
        offense,
        pos: POS[id],
        x: p.x,
        y: p.y,
        px: p.x,
        py: p.y,
        vx: 0,
        vy: 0,
        facing: offense ? 0 : Math.PI,
        action: 'stance',
        actionAt: 0,
        carry: false,
        top: topSpeed(a.speed),
        accel: acceleration(a.speed, offense && a.r.elusiveness ? a.r.elusiveness : 60),
        r: a.r,
        route: null,
        routeIdx: 0,
        settles: false,
        engaged: null,
        shedAt: Infinity,
        freeOf: null,
        stunUntil: -1,
        slowUntil: -1,
        nextTackleTry: 0,
        down: false,
        upAt: Infinity,
        pv: { x: 0, y: 0 },
        carrying: null,
        burnedBy: null,
        ballSpot: null,
        trackAt: 0,
        adjust: 0,
        reactAt: Infinity,
      };
      const route = (play.routes as Partial<Record<ActorId, { pts: [number, number][]; settles?: boolean }>>)[id];
      if (route) {
        actor.route = resolveRoute(p, route.pts);
        actor.settles = Boolean(route.settles);
      }
      this.actors.set(id, actor);
    }
  }

  private ratingsFor(id: ActorId, p: Player | null): { speed: number; r: Actor['r'] } {
    const d = this.def;
    const base = { block: 60, rush: 50, cover: 50, tackle: 60, catching: 50, elusiveness: 55, power: 60, route: 50, mobility: 50, ovr: 70 };
    if (p) {
      const a = attrs(p);
      return { speed: a.speed, r: { ...base, ovr: p.ovr ?? 75, catching: a.catching, elusiveness: a.elusiveness, power: a.power, route: a.routeRunning, mobility: a.mobility, block: POS[id] === 'TE' ? 70 : POS[id] === 'RB' ? 62 : 50 } };
    }
    switch (POS[id]) {
      case 'OL':
        return { speed: 50, r: { ...base, block: 74, power: 80 } };
      case 'DL':
        return { speed: id.startsWith('de') ? 77 + (d.passRush - 70) * 0.3 : 64, r: { ...base, rush: d.passRush, tackle: d.runStop, power: 80 } };
      case 'LB':
        return { speed: 80 + (d.runStop - 75) * 0.2, r: { ...base, rush: d.passRush - 6, tackle: d.runStop + 3, cover: d.coverage - 8 } };
      case 'CB':
        return { speed: 91 + (d.coverage - 75) * 0.25, r: { ...base, cover: d.coverage, tackle: d.runStop - 8, catching: 60 } };
      case 'S':
        return { speed: 88 + (d.coverage - 75) * 0.2, r: { ...base, cover: d.coverage - 3, tackle: d.runStop, catching: 62, rush: d.passRush - 10 } };
      default:
        return { speed: 70, r: base };
    }
  }

  // ---------------------------------------------------------------- public API

  get qb(): Actor {
    return this.actors.get('qb')!;
  }

  /** The player the keyboard moves: the QB until he hands off or throws, then the ball carrier. */
  controlled(): Actor | null {
    if (this.phase === 'dead') return null;
    if (this.ball.mode === 'held' && this.ball.holder) {
      const h = this.actors.get(this.ball.holder)!;
      return h.offense ? h : null;
    }
    if (this.ball.mode === 'snap' || this.phase === 'pre') return this.qb;
    return null;
  }

  canThrow(): boolean {
    return (
      this.phase === 'live' &&
      this.play.type === 'PASS' &&
      this.ball.mode === 'held' &&
      this.ball.holder === 'qb' &&
      this.throwAt === null &&
      !this.scrambling &&
      !this.qb.down
    );
  }

  /** The aim point the QB would actually throw at, clamped to where a ball can go. */
  clampAim(aim: Pt): Pt {
    return { x: clamp(aim.x, this.los - 12, END_LINE + 1), y: clamp(aim.y, -SIDELINE - 2, SIDELINE + 2) };
  }

  /** The throw the QB would make to `aim` right now (for the aiming arc). */
  previewThrow(aim: Pt, kind: ThrowKind = 'lob'): ThrowPlan {
    return planThrow({ x: this.qb.x, y: this.qb.y }, this.clampAim(aim), this.qbA.arm, kind);
  }

  /** Yards between a receiver and the nearest defender who could play the ball. */
  separation(id: ActorId): number {
    const a = this.actors.get(id)!;
    let best = Infinity;
    this.actors.forEach((d) => {
      if (d.offense || d.engaged || d.down) return;
      best = Math.min(best, len(d.x - a.x, d.y - a.y));
    });
    return best;
  }

  /** Eligible receivers still running routes (who the aim can go to). */
  receivers(): Actor[] {
    return SKILLS.map((s) => this.actors.get(s)!).filter((a) => a.route && !a.engaged);
  }

  /**
   * How far the clock is between the last tick and the next (0-1). The simulation runs
   * at a fixed 60 ticks a second; drawing each player at prev + (now - prev) * alpha
   * keeps motion smooth at any frame rate.
   */
  get alpha(): number {
    return this.phase === 'pre' ? 1 : clamp(this.acc / DT, 0, 1);
  }

  /** Where to draw a player this frame, between his last two ticks. */
  drawPos(a: Actor): Pt {
    const k = this.alpha;
    return { x: a.px + (a.x - a.px) * k, y: a.py + (a.y - a.py) * k };
  }

  /** Where to draw the ball this frame. */
  drawBall(): { x: number; y: number; z: number } {
    const b = this.ball;
    const k = this.alpha;
    return { x: b.px + (b.x - b.px) * k, y: b.py + (b.y - b.py) * k, z: b.pz + (b.z - b.pz) * k };
  }

  drainEvents(): LiveEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  snap() {
    if (this.phase !== 'pre') return;
    this.phase = 'live';
    this.ball.mode = 'snap';
    this.ball.holder = null;
    this.emit('snap');
    this.actors.forEach((a) => this.setAction(a, 'stance'));
    // Pass protection: each lineman takes his man; blitzers start unblocked
    if (this.play.type === 'PASS') {
      for (const d of this.call.rushers) {
        const b = DL_BLOCKER[d];
        if (b) this.actors.get(d)!.shedAt = this.shedTime(this.actors.get(b)!, this.actors.get(d)!, true);
      }
    }
    this.actors.forEach((a) => {
      if (!a.offense) a.reactAt = this.play.type === 'RUN' ? 0.45 + this.rng() * 0.2 : Infinity;
    });
  }

  /** Advances the play by `dt` seconds of real time with this frame's input. */
  step(dt: number, input: LiveInput = {}) {
    if (this.phase === 'pre') return;
    if (input.aim) this.eyes = input.aim;
    if (input.throw && input.aim && this.canThrow()) {
      this.throwAt = this.time;
      this.throwAim = this.clampAim(input.aim);
      this.throwKind = input.bullet ? 'bullet' : 'lob';
      this.setAction(this.qb, 'throw');
    }
    this.acc += Math.min(dt, 0.1);
    while (this.acc >= DT) {
      this.acc -= DT;
      this.tick(input);
    }
  }

  // ---------------------------------------------------------------- simulation

  private emit(type: LiveEventType, actor?: ActorId, at?: Pt) {
    this.events.push({ type, t: this.time, actor, at });
  }

  private setAction(a: Actor, action: Action) {
    if (a.action !== action) {
      a.action = action;
      a.actionAt = this.time;
    }
  }

  private gauss(): number {
    let u = this.rng();
    while (u === 0) u = this.rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * this.rng());
  }

  /** Seconds after the snap a rusher beats his blocker. */
  private shedTime(blocker: Actor, rusher: Actor, pass: boolean): number {
    if (pass) {
      const mean = 2.3 * (blocker.r.block / rusher.r.rush) ** 1.5;
      return this.time + 0.3 + Math.max(0.9, mean * (1 + 0.3 * this.gauss()));
    }
    const mean = 2.8 * (blocker.r.block / rusher.r.tackle) ** 1.3;
    return this.time + Math.max(0.5, mean * (1 + 0.35 * this.gauss()));
  }

  private holder(): Actor | null {
    return this.ball.mode === 'held' && this.ball.holder ? this.actors.get(this.ball.holder)! : null;
  }

  private tick(input: LiveInput) {
    this.time += DT;
    this.actors.forEach((a) => {
      a.px = a.x;
      a.py = a.y;
    });
    this.ball.px = this.ball.x;
    this.ball.py = this.ball.y;
    this.ball.pz = this.ball.z;
    const t = this.time;

    if (this.ball.mode === 'snap' && t >= 0.15) {
      this.ball.mode = 'held';
      this.ball.holder = 'qb';
    }
    // The throw comes out at the end of the windup (sooner if he's hit)
    if (this.throwAt !== null && this.ball.holder === 'qb' && this.ball.mode === 'held' && t >= this.throwAt + WINDUP) this.release();

    this.trackStare();
    const want = new Map<ActorId, Pt>();
    this.blockPlan = null;
    this.actors.forEach((a) => want.set(a.id, this.phase === 'dead' ? this.afterWhistle(a) : this.think(a, input)));
    this.blocking();
    this.actors.forEach((a) => {
      if (a.engaged) return; // engaged pairs are moved by blocking()
      this.integrate(a, want.get(a.id)!, input);
    });
    this.updateBall();
    if (this.phase === 'live') {
      this.contact();
      this.boundaries();
      if (t > MAX_PLAY && this.phase === 'live') this.forceWhistle();
    }
    this.animate();
  }

  private integrate(a: Actor, w: Pt, input: LiveInput) {
    if (a.down) {
      a.vx *= 0.8;
      a.vy *= 0.8;
      a.x += a.vx * DT;
      a.y += a.vy * DT;
      return;
    }
    const mine = this.controlled() === a;
    const user = mine && Boolean(input.move && len(input.move.x, input.move.y) > 0.1);
    if (user) this.steered = true;
    let top = a.top * (a.carry ? (a.pos === 'RB' ? 0.97 : 0.92) : 1) * (this.time < a.slowUntil ? 0.6 : 1);
    if (a.action === 'backpedal' || a.action === 'pass_set') top *= 0.78;
    // Beaten deep: he can't run the man down while the ball is his to catch
    if (a.burnedBy && (this.ball.mode === 'held' ? this.ball.holder === 'qb' : this.ball.mode === 'air')) {
      top = Math.min(top, this.actors.get(a.burnedBy)!.top * 0.9);
    }
    const m = len(w.x, w.y);
    if (m > top) {
      w = { x: (w.x / m) * top, y: (w.y / m) * top };
    }
    let dvx = w.x - a.vx;
    let dvy = w.y - a.vy;
    const dv = len(dvx, dvy);
    let bite = 1;
    if (user) {
      // Speed that's already going the right way is all that counts as being up to speed
      const along = m > 0 ? Math.max(0, (a.vx * w.x + a.vy * w.y) / len(w.x, w.y)) : 0;
      bite = userBoost(along, top);
    } else if (mine && this.steered && m < 0.5) bite = RELEASE_BRAKE;
    const maxDv = a.accel * bite * cutBoost(a.vx, a.vy, dvx, dvy) * DT;
    if (dv > maxDv) {
      dvx *= maxDv / dv;
      dvy *= maxDv / dv;
    }
    a.vx += dvx;
    a.vy += dvy;
    a.x += a.vx * DT;
    a.y += a.vy * DT;
  }

  /** Desired velocity toward a point, slowing to arrive. */
  private seek(a: Actor, p: Pt, speed = a.top, arrive = 1.2): Pt {
    const dx = p.x - a.x;
    const dy = p.y - a.y;
    const d = len(dx, dy);
    if (d < 1e-4) return { x: 0, y: 0 };
    const s = Math.min(speed, (d / arrive) * speed);
    return { x: (dx / d) * s, y: (dy / d) * s };
  }

  /** Get to a spot as the ball does: ease off when early, run flat out when late. */
  private timedSeek(a: Actor, p: Pt): Pt {
    const plan = this.ball.plan;
    const left = plan ? Math.max(0.05, this.ball.releasedAt + plan.T - this.time) : 0.05;
    const d = len(p.x - a.x, p.y - a.y);
    // A receiver under a deep ball keeps running and adjusts late; easing off to meet it
    // would hand the trailing defender the yards he lost
    const floor = a.offense && plan && plan.T > 1.4 && p.x > a.x + 2 ? 0.85 : 0.3;
    const speed = clamp(d / left + 0.6, a.top * floor, a.top);
    return this.seek(a, p, speed, 0.25);
  }

  /** Pursuit angle: run at the spot where he can meet the target, or lead him if he can't. */
  private pursue(a: Actor, target: Actor): Pt {
    const px = target.x - a.x;
    const py = target.y - a.y;
    const d = len(px, py);
    const s = a.top;
    const qa = target.vx * target.vx + target.vy * target.vy - s * s;
    const qb = 2 * (px * target.vx + py * target.vy);
    const qc = px * px + py * py;
    let lead = clamp(d / s, 0, 1.1);
    if (Math.abs(qa) > 1e-6) {
      const disc = qb * qb - 4 * qa * qc;
      if (disc >= 0) {
        const r1 = (-qb - Math.sqrt(disc)) / (2 * qa);
        const r2 = (-qb + Math.sqrt(disc)) / (2 * qa);
        const tMeet = [r1, r2].filter((r) => r > 0).sort((x, y) => x - y)[0];
        if (tMeet !== undefined) lead = Math.min(tMeet, 3);
      }
    }
    return this.seek(a, { x: target.x + target.vx * lead, y: target.y + target.vy * lead }, s, 0.3);
  }

  private think(a: Actor, input: LiveInput): Pt {
    const t = this.time;
    if (a.down) return { x: 0, y: 0 };
    if (t < a.stunUntil) return { x: a.vx * 0.4, y: a.vy * 0.4 };
    const h = this.holder();

    // Whoever the player controls goes where the keys say
    if (this.controlled() === a && input.move && len(input.move.x, input.move.y) > 0.1) {
      const m = Math.min(1, len(input.move.x, input.move.y));
      const s = a.top * m;
      const k = len(input.move.x, input.move.y);
      if (a.id === 'qb' && this.throwAt !== null) return { x: 0, y: 0 };
      // Moving the QB before the handoff on a run is a keeper: he has the ball, and the defense knows it
      if (a.id === 'qb' && this.play.type === 'RUN' && !this.handedOff && !this.scrambling) this.keeper();
      return { x: (input.move.x / k) * s, y: (input.move.y / k) * s };
    }

    if (a.offense) return this.thinkOffense(a, h);
    return this.thinkDefense(a, h);
  }

  // ---------------------------------------------------------------- offense

  private thinkOffense(a: Actor, h: Actor | null): Pt {
    const t = this.time;
    const run = this.play.type === 'RUN';

    // Ball carrier without input: run to daylight
    if (h === a && (a.id !== 'qb' || this.scrambling)) return this.autoRun(a);

    if (a.id === 'qb') {
      if (run) {
        if (!this.handedOff) return this.seek(a, { x: this.los - 5.3, y: 0.2 }, 3, 0.5);
        return this.seek(a, { x: this.los - 7, y: -2.5 }, 4);
      }
      if (this.throwAt !== null) return { x: 0, y: 0 };
      if (!this.dropDone) {
        const spot = { x: this.los - 5 - this.play.drop, y: 0 };
        if (len(spot.x - a.x, spot.y - a.y) < 0.25 || t > 1.4) this.dropDone = true;
        return this.seek(a, spot, a.top * 0.75, 0.6);
      }
      return { x: 0, y: 0 };
    }

    if (a.id === 'rb' && run) {
      const path = resolveRunPath(this.los, this.play.runPath!);
      if (!this.handedOff) {
        const mesh = path[0];
        if (t > 0.45 && !this.scrambling && len(this.qb.x - a.x, this.qb.y - a.y) < 1.9) this.handoff();
        return this.seek(a, mesh, a.top * 0.85, 0.4);
      }
      return this.autoRun(a);
    }

    if (a.pos === 'OL' || !a.route) return this.blockerWant(a);

    // Route runner
    if (a.ballSpot && this.ball.mode === 'air') return this.time >= a.trackAt ? this.timedSeek(a, a.ballSpot) : this.runRoute(a);
    if (this.ball.mode !== 'air' && this.ball.mode !== 'snap' && h && h !== this.qb && h.offense) {
      // Someone else has it: block the nearest defender downfield
      return this.blockerWant(a);
    }
    return this.runRoute(a);
  }

  private runRoute(a: Actor): Pt {
    const route = a.route!;
    while (a.routeIdx < route.length - 1 && len(route[a.routeIdx].x - a.x, route[a.routeIdx].y - a.y) < 0.7) a.routeIdx++;
    const p = route[a.routeIdx];
    const last = a.routeIdx === route.length - 1;
    if (last && a.settles) {
      if (len(p.x - a.x, p.y - a.y) < 0.5) {
        // Sit in the hole facing the QB
        a.facing = Math.atan2(this.qb.y - a.y, this.qb.x - a.x);
        return { x: 0, y: 0 };
      }
      return this.seek(a, p, a.top, 0.8);
    }
    if (last) {
      // Keep going, but stay in bounds and don't run out of the back of the end zone
      const prev = route.length > 1 ? route[route.length - 2] : { x: a.x - 1, y: a.y };
      let dx = p.x - prev.x;
      let dy = p.y - prev.y;
      const d = len(dx, dy) || 1;
      dx /= d;
      dy /= d;
      if (Math.abs(a.y) > SIDELINE - 2 && Math.sign(dy) === Math.sign(a.y)) dy = 0;
      if (a.x > END_LINE - 3) return this.seek(a, { x: END_LINE - 3, y: a.y }, 2);
      return { x: dx * a.top, y: dy * a.top };
    }
    // Sharper route runners lose less speed at the break
    return this.seek(a, p, a.top, 0.25 + (100 - a.r.route) / 200);
  }

  private blockerWant(a: Actor): Pt {
    const t = this.time;
    if (t < a.stunUntil) return { x: 0, y: 0 };
    const pass = this.play.type === 'PASS' && (!this.holder() || this.holder() === this.qb) && !this.scrambling;
    if (pass) {
      // Pass set: drop to a spot between the rush and the QB, pick up the nearest free rusher
      const qb = this.qb;
      const threat = this.nearestFree(a, (d) => this.call.rushers.includes(d.id as DefId) && len(d.x - a.x, d.y - a.y) < (a.pos === 'OL' ? 3 : 5));
      if (threat) {
        const u = this.unit(qb.x - threat.x, qb.y - threat.y);
        if (len(threat.x - a.x, threat.y - a.y) < 1.15 && !(threat.freeOf?.id === a.id && t < threat.freeOf.until)) this.engage(a, threat, true);
        return this.seek(a, { x: threat.x + u.x * 1, y: threat.y + u.y * 1 }, a.top * 0.85, 0.4);
      }
      const home = formation(this.los)[a.id as keyof ReturnType<typeof formation>];
      const depth = a.pos === 'OL' ? 1.4 : 0.6;
      return this.seek(a, { x: Math.min(home.x - depth, qb.x + 4), y: a.id === 'rb' ? qb.y + 1.2 : home.y }, a.top * 0.7, 0.8);
    }
    // Run blocking (or blocking for a receiver after the catch): drive the nearest defender
    if (!this.blockPlan) this.blockPlan = this.planBlocks();
    const target = this.blockPlan.get(a.id);
    if (target) {
      if (len(target.x - a.x, target.y - a.y) < 1.15 && !(target.freeOf?.id === a.id && t < target.freeOf.until)) this.engage(a, target, false);
      return this.seek(a, target, a.top * 0.9, 0.3);
    }
    const h = this.holder();
    if (h && h !== a) return this.seek(a, { x: h.x + 4, y: a.y * 0.7 + h.y * 0.3 }, a.top * 0.7, 1);
    return this.seek(a, { x: a.x + 1.5, y: a.y }, 2.5, 1);
  }

  /**
   * Match free blockers to defenders, closest pairs first. A man at the line comes
   * before climbing to a linebacker, so nobody at the point of attack goes unblocked.
   */
  private planBlocks(): Map<ActorId, Actor> {
    const plan = new Map<ActorId, Actor>();
    const h = this.holder();
    const run = this.play.type === 'RUN';
    const pairs: { b: Actor; d: Actor; cost: number }[] = [];
    this.actors.forEach((b) => {
      if (!b.offense || b.engaged || b.down || b.id === 'qb' || b === h) return;
      if (b.pos !== 'OL' && b.route && !(h && h.offense && h !== this.qb)) return;
      const reach = b.pos === 'OL' ? (run ? 9 : 3.5) : 6;
      this.actors.forEach((d) => {
        if (d.offense || d.engaged || d.down || d.x < b.x - 1.5) return;
        const dist = len(d.x - b.x, d.y - b.y);
        if (dist < reach) pairs.push({ b, d, cost: dist + (dist > 3.5 ? 3 : 0) });
      });
    });
    pairs.sort((p, q) => p.cost - q.cost);
    const taken = new Set<ActorId>();
    for (const { b, d } of pairs) {
      if (plan.has(b.id) || taken.has(d.id)) continue;
      plan.set(b.id, d);
      taken.add(d.id);
    }
    return plan;
  }

  private unit(x: number, y: number): Pt {
    const d = len(x, y) || 1;
    return { x: x / d, y: y / d };
  }

  private nearestFree(a: Actor, ok: (d: Actor) => boolean): Actor | null {
    let best: Actor | null = null;
    let bd = Infinity;
    this.actors.forEach((d) => {
      if (d.offense === a.offense || d.engaged || d.down || !ok(d)) return;
      const dist = len(d.x - a.x, d.y - a.y);
      if (dist < bd) {
        bd = dist;
        best = d;
      }
    });
    return best;
  }

  /** Ball carrier AI: upfield, away from tacklers, to the sideline late in the half. */
  private autoRun(a: Actor): Pt {
    let dir = { x: 1, y: 0 };
    if (a.id === 'rb' && this.play.type === 'RUN') {
      const path = resolveRunPath(this.los, this.play.runPath!);
      const next = path.find((p) => p.x > a.x + 0.8);
      if (next) dir = this.unit(next.x - a.x, next.y - a.y);
    }
    // Late in the game, a carrier near the sideline gets out of bounds
    if (this.clock < 60 && Math.abs(a.y) > 17 && a.x > this.los + 2) dir = this.unit(0.6, Math.sign(a.y));
    // Shy away from defenders closing in front
    let ax = 0;
    let ay = 0;
    this.actors.forEach((d) => {
      if (d.offense || d.down) return;
      const dx = d.x - a.x;
      const dy = d.y - a.y;
      const dist = len(dx, dy);
      // Free defenders from five yards out; bodies tied up in blocks only when he's about to run into them
      const range = d.engaged ? 2.2 : 5;
      if (dist > range || dx < -1) return;
      const w = ((range - dist) / range) * (d.engaged ? 0.7 : 1);
      ax -= (dx / (dist || 1)) * w * 0.3;
      ay -= (dy / (dist || 1)) * w * 0.8;
    });
    const v = this.unit(dir.x + ax, dir.y + ay);
    if (Math.abs(a.y) > SIDELINE - 1.5 && Math.sign(v.y) === Math.sign(a.y) && !(this.clock < 60 && a.x > this.los + 2)) v.y = 0;
    const u = this.unit(Math.max(0.15, v.x), v.y);
    return { x: u.x * a.top, y: u.y * a.top };
  }

  /** The QB pulls the ball on a run: every defender switches to him once he sees it. */
  private keeper() {
    this.scrambling = true;
    this.emit('scramble', 'qb');
    this.actors.forEach((d) => {
      if (!d.offense) d.reactAt = Math.min(d.reactAt, this.time + 0.15 + this.rng() * 0.25);
    });
  }

  private handoff() {
    this.handedOff = true;
    this.ball.holder = 'rb';
    this.actors.get('rb')!.carry = true;
    this.emit('handoff', 'rb');
    this.actors.forEach((d) => {
      if (!d.offense) d.reactAt = Math.min(d.reactAt, this.time + 0.2 + this.rng() * 0.25);
    });
  }

  // ---------------------------------------------------------------- defense

  private thinkDefense(a: Actor, h: Actor | null): Pt {
    const t = this.time;
    const id = a.id as DefId;
    const carrier = h && h.offense ? h : null;
    const qb = this.qb;

    // A defender with the ball (interception) heads the other way
    if (h === a) return { x: -a.top, y: a.y > 0 ? -1 : 1 };

    // Ball in the air: break on it once he reads the throw
    if (this.ball.mode === 'air' && t >= a.trackAt) {
      if (a.ballSpot) return this.timedSeek(a, a.ballSpot);
      const mark = this.call.marks[id];
      if (mark && this.target === mark) return this.pursue(a, this.actors.get(mark)!);
    }

    // Someone besides the pocket QB has it: everybody pursues
    if (carrier && (carrier !== qb || this.scrambling) && t >= a.reactAt) return this.pursue(a, carrier);

    if (this.play.type === 'RUN' && !this.handedOff && !this.scrambling && t >= a.reactAt) return this.pursue(a, this.actors.get('rb')!);

    // Rushers go after the QB
    if (this.call.rushers.includes(id)) {
      if (t < 0.12) return { x: 0, y: 0 };
      if (this.play.type === 'RUN') return this.pursue(a, this.handedOff ? this.actors.get('rb')! : qb);
      // Rush around blockers rather than through them
      const w = this.pursue(a, qb);
      this.actors.forEach((o) => {
        if (!o.offense || o.pos !== 'OL' || o.engaged === a.id) return;
        const dx = a.x - o.x;
        const dy = a.y - o.y;
        const dist = len(dx, dy);
        if (dist < 1.4 && dist > 1e-3) {
          w.x += (dx / dist) * 2.5;
          w.y += (dy / dist) * 4;
        }
      });
      return w;
    }

    // Coverage (on runs, until the read)
    const mark = this.call.marks[id];
    if (mark) return this.manCover(a, this.actors.get(mark)!);
    const zone = this.call.zones[id];
    if (zone) return this.zoneCover(a, zone);
    return this.seek(a, { x: a.x - 0.5, y: a.y }, 2);
  }

  /** Seconds this defender takes to react to the ball being thrown. */
  private reaction(a: Actor): number {
    return 0.18 + (100 - a.r.cover) / 260 + (a.id.charCodeAt(1) % 3) * 0.03;
  }

  /**
   * A receiver getting level with a deep defender: rolled once per pair. Beaten, the
   * defender stays beaten (see integrate); otherwise he turns and runs with him.
   */
  private deepCheck(a: Actor, r: Actor) {
    const key = `${a.id}:${r.id}`;
    if (this.burnRolled.has(key)) return;
    if (r.x < this.los + 12 || r.x < a.x - 1.5 || r.vx < 3) return;
    this.burnRolled.add(key);
    if (!a.burnedBy && this.rng() < burnChance(r, a)) {
      a.burnedBy = r.id;
      // He bit on the stem: a stumble out of his turn
      a.slowUntil = this.time + 0.45;
    }
  }

  private manCover(a: Actor, m: Actor): Pt {
    this.deepCheck(a, m);
    // Beaten: he chases from behind and can't get back on top
    if (a.burnedBy === m.id) return this.seek(a, { x: m.x + 1, y: m.y }, a.top, 0.3);
    // He sees the receiver's moves a beat late: better cover men read them sooner
    // Coverage sticks to ordinary receivers; only the good ones (80+) start to win, and the
    // elite (90+) get real separation at the break
    const lag = clamp(0.025 + separation(m) * 0.24 + (m.r.route - a.r.cover) / 600, 0.02, 0.34);
    const k = 1 - Math.exp(-DT / lag);
    a.pv.x += (m.vx - a.pv.x) * k;
    a.pv.y += (m.vy - a.pv.y) * k;
    // Deep, he stays on top of the receiver; short, he sits on his hip. Better receivers
    // force a bigger cushion
    const sep = separation(m);
    const over = (m.x > this.los + 10 ? 0.7 : 0.2) + sep * 0.6;
    const inside = -Math.sign(m.y) * (0.4 + sep * 0.25);
    const target = { x: m.x + over + a.pv.x * 0.2, y: m.y + inside + a.pv.y * 0.2 };
    // Off the line he gives ground and opens his hips with the release, never stepping up
    // into a receiver who is running past him
    if (m.vx > 0.5 && a.x > m.x) target.x = Math.max(target.x, a.x + m.vx * 0.15);
    const w = this.seek(a, target, a.top, 0.35);
    const out = { x: w.x + a.pv.x * 0.8, y: w.y + a.pv.y * 0.8 };
    // On top of him, he matches the receiver's speed (plus whatever closes the gap to his
    // spot) instead of outrunning him, so he sinks with an ordinary receiver's break. A
    // great route runner sells the stem: the defender reads the break late and overruns it.
    if (a.x > m.x) {
      const matched = a.pv.x + (m.x + over - a.x) * 1.5;
      out.x = Math.min(out.x, Math.max(matched, -a.top));
    }
    return out;
  }

  private zoneCover(a: Actor, z: [number, number]): Pt {
    const land = { x: Math.min(this.los + z[0], END_LINE - 3), y: z[1] };
    const deepZone = z[0] >= 14;
    // The most dangerous receiver in his area
    let threat: Actor | null = null;
    let score = Infinity;
    // Receivers another deep man is already running with are his, not this one's
    const taken = new Set<ActorId>();
    this.actors.forEach((o) => {
      if (o !== a && o.carrying) taken.add(o.carrying);
    });
    for (const r of this.receivers()) {
      if (deepZone && taken.has(r.id)) continue;
      // A deep defender never lets anyone get behind him: past his spot, only the lateral distance counts
      const d = deepZone ? Math.abs(r.y - land.y) + Math.max(0, land.x - r.x) * 0.6 : len(r.x - land.x, r.y - land.y);
      const radius = deepZone ? 13 : 12;
      if (d > radius) continue;
      if (deepZone && r.x < this.los + 8) continue;
      if (d < score) {
        score = d;
        threat = r;
      }
    }
    // A QB who stares down one receiver pulls the zone defenders near him over to him
    const stared = this.stareFor > 0.45 && this.stareAt ? this.actors.get(this.stareAt)! : null;
    if (stared && len(stared.x - land.x, stared.y - land.y) < (deepZone ? 16 : 11)) threat = stared;
    if (deepZone) {
      // Once a vertical gets level with him he turns and carries that man up the field,
      // rather than handing him off to nobody
      const carried = a.carrying ? this.actors.get(a.carrying)! : null;
      if (carried && carried.route && !carried.engaged) return this.manCover(a, carried);
      if (threat && threat.x > this.los + 12 && threat.x > a.x - 3 && threat.vx > 3) {
        a.carrying = threat.id;
        a.pv = { x: threat.vx, y: threat.vy };
        return this.manCover(a, threat);
      }
    }
    if (!threat) return this.seek(a, land, a.top * 0.85, 1.5);
    if (deepZone) {
      // Stay on top: deeper than the receiver, shaded to him
      // Stay on top: a little deeper than the receiver and over him, more so for a great one
      const cushion = 1.3 + separation(threat) * 1.2;
      return this.seek(a, { x: Math.max(land.x - 3, threat.x + cushion), y: land.y * 0.2 + threat.y * 0.8 }, a.top, 0.6);
    }
    // Underneath, he sits on the receiver in his area: a step deeper and to the inside
    // Underneath, he sits on the receiver in his area, a step deeper and inside; good
    // receivers find the soft spot between zone defenders
    const k = 0.88 - separation(threat) * 0.3;
    return this.seek(a, { x: land.x * (1 - k) + (threat.x + 1) * k, y: land.y * (1 - k) + (threat.y - Math.sign(threat.y) * 0.6) * k }, a.top, 0.5);
  }

  // ---------------------------------------------------------------- blocking

  private engage(blocker: Actor, d: Actor, pass: boolean) {
    if (blocker.engaged || d.engaged) return;
    blocker.engaged = d.id;
    d.engaged = blocker.id;
    if (!(pass && d.shedAt > this.time && d.shedAt < Infinity && DL_BLOCKER[d.id as DefId] === blocker.id)) {
      d.shedAt = this.shedTime(blocker, d, pass);
    }
  }

  private release_(blocker: Actor, d: Actor) {
    blocker.engaged = null;
    d.engaged = null;
    d.shedAt = Infinity;
    d.freeOf = { id: blocker.id, until: this.time + 1.5 };
  }

  /** Moves engaged blocker-defender pairs and lets defenders shed. */
  private blocking() {
    const t = this.time;
    this.actors.forEach((b) => {
      if (!b.offense || !b.engaged) return;
      const d = this.actors.get(b.engaged)!;
      const h = this.holder();
      const pass = this.play.type === 'PASS' && (!h || h === this.qb) && !this.scrambling && this.ball.mode !== 'air';
      if (t >= d.shedAt || d.down || b.down) {
        this.release_(b, d);
        if (!d.down) {
          // Rip past him
          const side = this.rng() < 0.5 ? 1 : -1;
          d.y += side * 0.45;
          b.stunUntil = t + 0.45;
          if (pass && this.call.rushers.includes(d.id as DefId)) this.emit('pressure', d.id);
        }
        return;
      }
      // The pair moves together: the defender pushes toward his goal, the blocker gives or takes ground
      const goal = pass ? this.qb : h && h.offense ? h : { x: d.x - 3, y: d.y };
      const u = this.unit(goal.x - d.x, goal.y - d.y);
      const drive = pass ? 0.45 + clamp((d.r.rush - b.r.block) / 45, -0.25, 0.6) : clamp((d.r.tackle - b.r.block) / 45, -0.7, 0.6);
      const wobble = Math.sin(t * 5 + b.id.length) * 0.25;
      d.vx = u.x * drive - u.y * wobble;
      d.vy = u.y * drive + u.x * wobble;
      d.x += d.vx * DT;
      d.y += d.vy * DT;
      // The blocker stays square in front of him
      b.x = d.x + u.x * 0.95;
      b.y = d.y + u.y * 0.95;
      b.vx = d.vx;
      b.vy = d.vy;
      b.facing = Math.atan2(d.y - b.y, d.x - b.x);
      d.facing = Math.atan2(b.y - d.y, b.x - d.x);
    });
  }

  // ---------------------------------------------------------------- the ball

  private release() {
    const qb = this.qb;
    const aim = this.throwAim!;
    // In the face of a rusher or getting hit: the throw sprays
    let pressured = false;
    this.actors.forEach((d) => {
      if (!d.offense && !d.engaged && !d.down && len(d.x - qb.x, d.y - qb.y) < 2) pressured = true;
    });
    const from = { x: qb.x, y: qb.y };
    const dist = len(aim.x - from.x, aim.y - from.y);
    const sigma = scatter(dist, { accuracy: this.qbA.accuracy, deepAccuracy: this.qbA.deepAccuracy, moving: len(qb.vx, qb.vy), pressured, hit: this.hitOnThrow });
    const err = { x: this.gauss() * sigma * 1.15, y: this.gauss() * sigma };
    let to = { x: aim.x + err.x, y: aim.y + err.y };
    if (this.hitOnThrow) to = { x: from.x + (to.x - from.x) * 0.7, y: from.y + (to.y - from.y) * 0.7 };
    const plan = planThrow(from, to, this.qbA.arm, this.throwKind);
    this.ball.mode = 'air';
    this.ball.holder = null;
    this.ball.plan = plan;
    this.airYards = Math.round(plan.to.x - this.los);
    this.ball.releasedAt = this.time;
    this.ballRead = this.time;
    this.emit('throw', 'qb', plan.to);
    this.assignBallPlays(plan);
  }

  /**
   * Decides who makes a play on the ball. A receiver keeps running his route until he
   * picks up the flight, then has to turn and get there at his own speed: a ball thrown
   * well away from him is out of reach, not something he magically runs under. Defenders
   * break on it after their read, and anyone near enough rallies to it.
   */
  /**
   * When a defender breaks on a throw. One who is turned and running with his receiver,
   * back to the QB, only finds the ball late, off the receiver's eyes and hands.
   */
  private breakTime(d: Actor): number {
    const sp = len(d.vx, d.vy);
    const tx = this.qb.x - d.x;
    const ty = this.qb.y - d.y;
    const facing = sp > 2 ? (d.vx * tx + d.vy * ty) / (sp * (len(tx, ty) || 1)) : 1;
    return this.reaction(d) + (facing < -0.3 ? 0.32 : 0);
  }

  private assignBallPlays(plan: ThrowPlan) {
    const L = plan.to;
    const arrive = plan.T;
    const aim = this.throwAim ?? L;
    // The receiver the QB threw to: the one whose path, carried on to the ball's arrival,
    // comes closest to where he aimed (he leads a man, he doesn't throw at the landing spot)
    let intended: Actor | null = null;
    let intendedOff = INTENDED_RADIUS;
    // The receiver who can get closest to where it actually comes down
    let best: Actor | null = null;
    let bestMiss = Infinity;
    const reacts = new Map<ActorId, number>();
    for (const r of this.receivers()) {
      // He's looking for it on a short route; running straight away from the QB, he picks it up later
      const away = r.vx > 6 && Math.abs(r.vy) < 3 ? 0.3 : 0;
      const react = 0.1 + (100 - r.r.catching) / 500 + away;
      reacts.set(r.id, react);
      const off = this.reachMiss(r, aim, arrive, arrive);
      if (off < intendedOff) {
        intendedOff = off;
        intended = r;
      }
      const miss = this.reachMiss(r, L, arrive, react);
      if (miss < bestMiss) {
        bestMiss = miss;
        best = r;
      }
    }
    // The intended man attacks any ball he can get near; nobody else cuts in front of him.
    // Only if he can't get there does whoever can make a play on it go.
    let who: Actor | null = null;
    if (intended && this.reachMiss(intended, L, arrive, reacts.get(intended.id)!) < ATTEMPT_RADIUS) who = intended;
    else if (best && bestMiss < LOOSE_BALL_RADIUS) who = best;
    if (who) {
      who.trackAt = this.time + reacts.get(who.id)!;
      who.ballSpot = { ...L };
      who.adjust = this.offLine(who, L);
      this.target = who.id;
    }
    // A ball no receiver can get to is there for the taking: anyone close goes after it
    const free = !who || this.reachMiss(who, L, arrive, reacts.get(who.id)!) > 1.9;
    this.actors.forEach((d) => {
      if (d.offense) return;
      const react = this.breakTime(d);
      d.trackAt = this.ballRead + react;
      if (d.engaged || this.call.rushers.includes(d.id as DefId)) return;
      if (d.burnedBy && d.burnedBy === this.target) return;
      const miss = this.reachMiss(d, L, arrive, react);
      // Only a defender who can really get there rallies to the ball
      if (miss >= (free ? FREE_BALL_RADIUS : 1.6)) return;
      // He reads the flight a little wrong: more so on long balls and for weaker cover men
      const err = (0.15 + (100 - d.r.cover) / 130) * Math.min(1.5, 0.4 + arrive * 0.45);
      d.ballSpot = { x: L.x + this.gauss() * err, y: L.y + this.gauss() * err };
    });
  }

  /**
   * How far from a spot a player ends up when the ball gets there: he carries on as he
   * is for `react` seconds, then turns and runs at it within his speed and acceleration.
   */
  private reachMiss(a: Actor, L: Pt, arrive: number, react: number): number {
    const h = 1 / 30;
    let x = a.x;
    let y = a.y;
    let vx = a.vx;
    let vy = a.vy;
    for (let t = 0; t < arrive; t += h) {
      if (t >= react) {
        const dx = L.x - x;
        const dy = L.y - y;
        const d = len(dx, dy);
        if (d < 0.3) return 0;
        const s = Math.min(a.top, (d / 0.25) * a.top);
        let ax = (dx / d) * s - vx;
        let ay = (dy / d) * s - vy;
        const m = len(ax, ay);
        const lim = a.accel * cutBoost(vx, vy, ax, ay) * h;
        if (m > lim) {
          ax *= lim / m;
          ay *= lim / m;
        }
        vx += ax;
        vy += ay;
      }
      x += vx * h;
      y += vy * h;
    }
    return len(L.x - x, L.y - y);
  }

  /** Yards from a spot to the receiver's line: the rest of his route, its last leg carried on. */
  private offLine(r: Actor, L: Pt): number {
    const pts: Pt[] = [{ x: r.x, y: r.y }, ...(r.route ?? []).slice(r.routeIdx)];
    if (!r.settles && pts.length > 1) {
      const a = pts[pts.length - 2];
      const b = pts[pts.length - 1];
      const u = this.unit(b.x - a.x, b.y - a.y);
      pts.push({ x: b.x + u.x * 40, y: b.y + u.y * 40 });
    }
    let best = len(L.x - r.x, L.y - r.y);
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const l2 = dx * dx + dy * dy || 1;
      const k = clamp(((L.x - a.x) * dx + (L.y - a.y) * dy) / l2, 0, 1);
      best = Math.min(best, len(L.x - (a.x + dx * k), L.y - (a.y + dy * k)));
    }
    return best;
  }

  /** Who the QB's eyes are on: the receiver nearest the aim, and for how long. */
  private trackStare() {
    if (!this.eyes || !this.canThrow()) {
      this.stareFor = 0;
      this.stareAt = null;
      return;
    }
    let who: ActorId | null = null;
    let bd = 6;
    for (const r of this.receivers()) {
      const d = len(r.x - this.eyes.x, r.y - this.eyes.y);
      if (d < bd) {
        bd = d;
        who = r.id;
      }
    }
    if (who && who === this.stareAt) this.stareFor += DT;
    else {
      this.stareAt = who;
      this.stareFor = 0;
    }
  }

  private updateBall() {
    const b = this.ball;
    const t = this.time;
    if (b.mode === 'snap') {
      const k = clamp(t / 0.15, 0, 1);
      b.x = this.los + 0.15 + (this.qb.x - this.los - 0.15) * k;
      b.y = this.qb.y * k;
      b.z = 0.2 + 1.2 * Math.sin(k * Math.PI * 0.5);
      return;
    }
    if (b.mode === 'held' && b.holder) {
      const h = this.actors.get(b.holder)!;
      b.x = h.x;
      b.y = h.y;
      b.z = 1.2;
      return;
    }
    if (b.mode === 'air' && b.plan) {
      const s = t - b.releasedAt;
      const p = ballAt(b.plan, s);
      b.x = p.x;
      b.y = p.y;
      b.z = p.z;
      if (s >= b.plan.T) this.resolveCatch();
      else this.laneDefense(s);
    } else if (b.mode === 'loose') {
      this.looseBall();
    }
  }

  /**
   * An uncaught ball: it keeps the speed it had and falls under gravity, then takes a
   * few unpredictable hops off the turf and rolls to a stop.
   */
  private looseBall() {
    const b = this.ball;
    b.x += b.vx * DT;
    b.y += b.vy * DT;
    b.z += b.vz * DT - 0.5 * GRAVITY * DT * DT;
    b.vz -= GRAVITY * DT;
    // The padded walls around the field
    if (Math.abs(b.y) > WALL_Y && b.y * b.vy > 0) b.vy *= -0.3;
    if (b.z > BALL_REST) return;
    b.z = BALL_REST;
    b.tumbling = true;
    if (b.vz < -1.2) {
      // The points of the ball send it off in odd directions
      const kick = (this.rng() - 0.5) * 0.9;
      const c = Math.cos(kick);
      const n = Math.sin(kick);
      const keep = 0.5 + this.rng() * 0.2;
      [b.vx, b.vy] = [(b.vx * c - b.vy * n) * keep, (b.vx * n + b.vy * c) * keep];
      b.vz *= -(0.35 + this.rng() * 0.25);
    } else {
      b.vz = 0;
      const roll = Math.exp(-2.6 * DT);
      b.vx *= roll;
      b.vy *= roll;
      if (len(b.vx, b.vy) < 0.25) b.mode = 'dead';
    }
  }

  /**
   * A defender the ball passes within reach of, low enough to get a hand on, can tip or
   * pick it. A lob sails over the underneath defenders; a bullet stays in their reach.
   */
  private laneDefense(s: number) {
    const b = this.ball;
    if (!b.plan || s < 0.15 || s > b.plan.T - 0.12 || b.z > 2.7) return;
    this.actors.forEach((d) => {
      if (this.ball.mode !== 'air' || d.offense || d.down || d.engaged || this.tipTried.has(d.id)) return;
      if (len(d.x - b.x, d.y - b.y) > 0.85) return;
      this.tipTried.add(d.id);
      // He has to see it coming: a reaching hand at head height
      const pTip = clamp(0.4 + (d.r.cover - 75) / 200 - Math.max(0, b.z - 2.2), 0.1, 0.6);
      if (this.rng() > pTip) return;
      this.setAction(d, 'catch');
      // Thrown right at a man who has seen it: he can catch that, not just get a hand on it
      const atHim = this.time >= d.trackAt && len(d.x - b.x, d.y - b.y) < 0.5 && b.z < 2.3;
      if (this.rng() < (atHim ? 0.65 : 0.4) * Math.sqrt(this.def.ballSkills)) return this.intercept(d, 'jumped');
      this.incomplete('breakup', d.id, d.x < this.los + 3 ? 'batted' : 'tipped');
    });
  }

  /**
   * The ball is at catch height. The catch is decided now, while it's still on its true
   * flight path, but with everyone credited for the ground he'd cover in the next quarter
   * second: up to when the target gets there, if he does.
   */
  private resolveCatch() {
    const L = { x: this.ball.plan!.to.x, y: this.ball.plan!.to.y };
    /** Closest `a` comes to the landing spot within `w` seconds. */
    const closest = (a: Actor, w: number) => {
      const v2 = a.vx * a.vx + a.vy * a.vy;
      const k = v2 > 0 ? clamp(((L.x - a.x) * a.vx + (L.y - a.y) * a.vy) / v2, 0, w) : 0;
      return len(a.x + a.vx * k - L.x, a.y + a.vy * k - L.y);
    };
    const thrownTo = this.target ? this.actors.get(this.target)! : null;
    let wait = CATCH_WINDOW;
    if (thrownTo && !thrownTo.down) {
      for (let w = 0; w < CATCH_WINDOW; w += DT) {
        if (closest(thrownTo, w) < 0.9) {
          wait = w;
          break;
        }
      }
    }
    const inBounds = Math.abs(L.y) <= SIDELINE - 0.3 && L.x <= END_LINE - 0.3;
    const near = (offense: boolean, reach: number) => {
      let best: Actor | null = null;
      let bd = Infinity;
      this.actors.forEach((a) => {
        if (a.offense !== offense || a.down || a.engaged || a.id === 'qb' || (!offense && this.call.rushers.includes(a.id as DefId))) return;
        const d = closest(a, wait);
        if (d < reach && d < bd) {
          bd = d;
          best = a;
        }
      });
      return { a: best as Actor | null, d: bd };
    };
    let rec = near(true, 1.9);
    const dfn = near(false, 1.6);
    // The man it was thrown to, a step short, lays out for it
    const tgt = this.target ? this.actors.get(this.target) : null;
    if (!rec.a && tgt && tgt.offense && !tgt.down && !tgt.engaged) {
      const d = closest(tgt, wait);
      if (d < DIVE_REACH) {
        rec = { a: tgt, d };
        this.setAction(tgt, 'dive');
      }
    }

    // A defender in front of the receiver gets the first shot at it
    if (dfn.a && (!rec.a || dfn.d < rec.d - 0.6) && inBounds) {
      // Alone under it, a throw right to him is nearly always his; with the receiver a step behind, about half
      if (this.rng() < this.pickChance(dfn.a, dfn.d, rec.a ? 0.5 : 0.8)) return this.intercept(dfn.a, 'picked');
      if (!rec.a) return this.incomplete('breakup', dfn.a.id, 'broken_up');
    }
    if (rec.a && inBounds) {
      const r = rec.a;
      // An open receiver with the ball in his hands catches it 85-92% of the time, by his hands
      let p = 0.62 + r.r.catching / 300;
      // A bullet is on him sooner but comes in hot
      if (this.ball.plan?.kind === 'bullet') p *= 0.95;
      // Scooping one off his shoetops
      if (wait > 0.23) p *= 0.9;
      p *= 1 - Math.max(0, rec.d - 0.8) * 0.25;
      let tight = Infinity;
      let draped = 0;
      this.actors.forEach((d) => {
        if (d.offense || d.down || d.engaged || this.call.rushers.includes(d.id as DefId)) return;
        const dist = len(d.x - r.x, d.y - r.y);
        tight = Math.min(tight, dist);
        if (dist < 1.6) draped++;
      });
      // Contested: what's left depends on the receiver. Under 80 overall he rarely wins one,
      // in the 80s sometimes, and only the 90s go up and take it in a crowd. A defender with
      // time to track a deep ball plays it better than one closing on a quick throw.
      const deepBall = (this.ball.plan?.T ?? 0) > 1.6;
      const room = clamp((tight - 0.4) / (deepBall ? 2.6 : 2.0), 0, 1);
      const ovr = r.r.ovr;
      const wins = ovr < 80 ? 0.22 : ovr < 90 ? 0.22 + ((ovr - 80) / 10) * 0.3 : 0.52 + ((Math.min(99, ovr) - 90) / 9) * 0.28;
      p *= wins + (1 - wins) * room;
      // Double coverage
      if (draped >= 2) p *= ovr >= 90 ? 0.75 : 0.45;
      // Having to come well off his line for it (behind him, over his head, wide) makes it harder
      if (r.id === this.target) p *= 1 - clamp((r.adjust - 2) / 7, 0, 0.7);
      if (this.hitOnThrow) p *= 0.85;
      if (this.rng() < p) {
        this.how = tight < 1.3 ? 'contested_catch' : tight > 3.5 ? 'open_catch' : undefined;
        return this.catchBy(r);
      }
      // The receiver didn't come up with it. If it's in the defender's hands too, he often does:
      // more so when he's the one closer to it
      if (dfn.a && this.rng() < this.pickChance(dfn.a, dfn.d, dfn.d < rec.d ? 0.58 : 0.13)) return this.intercept(dfn.a, 'picked');
      // Only a ball that hit him in the hands counts as a drop; a fingertip stretch is just incomplete
      const reachable = rec.d < 1.1 && (r.id !== this.target || r.adjust < 3);
      if (dfn.a) return this.incomplete('breakup', dfn.a.id, 'broken_up');
      return reachable ? this.incomplete('drop', r.id, 'dropped') : this.incomplete('incomplete', r.id, 'out_of_reach');
    }
    // Nobody got there: a defender who chased it and came up a step short lays out for it
    const chaser = near(false, 3).a;
    if (!rec.a && inBounds && chaser?.ballSpot) this.setAction(chaser, 'dive');
    return this.incomplete('incomplete', undefined, inBounds ? this.missedBy(L, thrownTo) : 'out_of_bounds');
  }

  /**
   * Chance a defender `d` yards from the ball holds on to it. `base` is for one right at
   * him; it falls off to a fingertip at arm's length, and better cover men and defenses
   * that lived on interceptions do better.
   */
  private pickChance(a: Actor, d: number, base: number): number {
    const reach = clamp(1.45 - d * 0.95, 0.05, 1);
    return clamp(base * reach * (1 + (a.r.cover - 85) / 150) * this.def.ballSkills ** 0.3, 0, 0.92);
  }

  /** Where a ball nobody touched went, relative to the man it was thrown to. */
  private missedBy(L: Pt, to: Actor | null): PlayHow {
    if (this.ball.plan!.short) return 'underthrown';
    if (!to || len(L.x - to.x, L.y - to.y) > 12) return 'no_receiver';
    const from = this.ball.plan!.from;
    const u = this.unit(to.x - from.x, to.y - from.y);
    const along = (L.x - to.x) * u.x + (L.y - to.y) * u.y;
    const across = Math.abs((L.y - to.y) * u.x - (L.x - to.x) * u.y);
    if (across > Math.abs(along)) return 'wide';
    return along > 0 ? 'overthrown' : 'underthrown';
  }

  private catchBy(r: Actor) {
    this.ball.mode = 'held';
    this.ball.holder = r.id;
    this.ball.plan = null;
    r.carry = true;
    r.ballSpot = null;
    this.caughtBy = r.id;
    this.setAction(r, 'catch');
    // Securing the ball costs a step
    r.slowUntil = this.time + 0.35;
    this.emit('catch', r.id, { x: r.x, y: r.y });
    this.actors.forEach((a) => {
      a.ballSpot = null;
      if (!a.offense) a.reactAt = this.time + 0.1 + this.rng() * 0.2;
    });
    if (r.x >= 100) this.whistle('touchdown', r);
  }

  private intercept(d: Actor, how: PlayHow) {
    this.how = how;
    this.by = defenderPos(d);
    this.ball.mode = 'held';
    this.ball.holder = d.id;
    this.ball.plan = null;
    d.carry = true;
    this.setAction(d, 'catch');
    this.emit('interception', d.id, { x: d.x, y: d.y });
    this.outcome = this.makeOutcome('interception', this.target ?? 'wr1', this.los);
    this.whistleAt = this.time + 1.4;
    this.actors.forEach((a) => (a.ballSpot = null));
  }

  private incomplete(kind: 'incomplete' | 'drop' | 'breakup', actor: ActorId | undefined, how: PlayHow) {
    const b = this.ball;
    const plan = b.plan!;
    this.how = how;
    if (kind === 'breakup') this.by = defenderPos(this.actors.get(actor!)!);
    // Untouched, it carries on along the same arc
    b.mode = 'loose';
    b.vx = (plan.to.x - plan.from.x) / plan.T;
    b.vy = (plan.to.y - plan.from.y) / plan.T;
    b.vz = plan.vz - GRAVITY * (this.time - b.releasedAt);
    b.plan = null;
    const toucher = kind !== 'incomplete' && actor ? this.actors.get(actor)! : null;
    if (toucher && len(toucher.x - b.x, toucher.y - b.y) < 1.9) {
      // Off somebody's hands: most of the speed is gone and it pops up or gets knocked down
      b.tumbling = true;
      const keep = kind === 'drop' ? 0.2 : 0.3;
      const side = (this.rng() - 0.5) * (kind === 'drop' ? 3 : 8);
      const u = this.unit(b.vx, b.vy);
      b.vx = b.vx * keep - u.y * side;
      b.vy = b.vy * keep + u.x * side;
      b.vz = kind === 'drop' ? 1 + this.rng() * 1.5 : this.rng() < 0.5 ? 1.5 + this.rng() * 2.5 : -1 - this.rng() * 3;
    }
    this.actors.forEach((a) => {
      a.ballSpot = null;
      // Laid out for it and missed: he stays down a beat
      if (a.action === 'dive' && a.actionAt === this.time) {
        a.down = true;
        a.upAt = this.time + 0.9;
      }
    });
    this.emit(kind === 'incomplete' ? 'incomplete' : kind, actor, { x: this.ball.x, y: this.ball.y });
    this.whistle('incomplete', null);
  }

  // ---------------------------------------------------------------- contact

  private contact() {
    const t = this.time;
    const h = this.holder();
    if (!h || !h.offense) return;
    if (this.outcome) return;
    const qbInPocket = h.id === 'qb' && !this.scrambling;
    // Throwing motion: a rusher arriving now hits him as he throws
    if (qbInPocket && this.throwAt !== null) {
      this.actors.forEach((d) => {
        if (d.offense || d.engaged || d.down || t < d.stunUntil || this.hitOnThrow) return;
        if (len(d.x - h.x, d.y - h.y) < 1.15) {
          this.hitOnThrow = true;
          this.emit('hit', d.id);
          this.setAction(d, 'tackle');
          d.stunUntil = t + 1;
          this.release();
          h.down = true;
          this.setAction(h, 'fall');
        }
      });
      return;
    }
    this.actors.forEach((d) => {
      if (this.outcome || d.offense || d.down || t < d.stunUntil || t < d.nextTackleTry) return;
      const dist = len(d.x - h.x, d.y - h.y);
      // A defender still engaged with a blocker can only reach out for an arm tackle
      if (dist > (d.engaged ? 0.7 : 1.9)) return;
      // Beyond arm's length he has to leave his feet: a diving tackle works less often
      const lunge = !d.engaged && dist > 1.05;
      if (lunge) {
        // Only dive when he's losing ground; while he's still closing, keep running through
        const closing = ((h.x - d.x) * (d.vx - h.vx) + (h.y - d.y) * (d.vy - h.vy)) / dist;
        if (closing > 0.8 || this.rng() > 0.35) return;
      }
      d.nextTackleTry = t + 0.3;
      // Make-miss odds: tackler's skill against the carrier's elusiveness, power and speed
      const closing = Math.max(0, len(h.vx, h.vy) - 7) / 25;
      let p: number;
      if (qbInPocket) p = 0.9 - (h.r.mobility - 70) / 150;
      else p = 0.82 + (d.r.tackle - 75) / 150 - (h.r.elusiveness - 75) / 170 - (h.r.power - 75) / 300 - closing;
      // A receiver still securing the catch is easy to wrap up
      if (h.action === 'catch' && t - h.actionAt < 0.45) p += 0.1;
      if (d.engaged) p *= 0.3;
      if (lunge) p *= 0.6;
      if (this.rng() < clamp(p, d.engaged || lunge ? 0.1 : 0.3, 0.95)) {
        if (d.engaged) this.release_(this.actors.get(d.engaged)!, d);
        this.setAction(d, 'tackle');
        d.vx = (h.x - d.x) * 3;
        d.vy = (h.y - d.y) * 3;
        if (qbInPocket && h.x < this.los + 0.5) {
          this.by = defenderPos(d);
          this.emit('sack', d.id, { x: h.x, y: h.y });
          this.whistle('sack', h);
        } else {
          this.by = defenderPos(d);
          this.emit('tackle', d.id, { x: h.x, y: h.y });
          this.whistle('tackle', h);
        }
        d.down = true;
      } else {
        // Missed: the defender goes to the turf, the carrier stumbles but keeps going
        d.down = lunge || this.rng() < 0.35;
        d.stunUntil = t + (d.down ? 0.9 : 0.45);
        if (d.down) this.setAction(d, 'dive');
        h.slowUntil = t + 0.3;
        this.brokenTackles++;
        this.emit(qbInPocket ? 'escape' : 'broken_tackle', h.id);
        if (d.down) d.upAt = t + 1.1;
      }
    });
  }

  private boundaries() {
    const h = this.holder();
    if (!h || this.outcome) return;
    if (h.offense && h.id === 'qb' && !this.scrambling && h.x > this.los + 0.5) {
      this.scrambling = true;
      this.emit('scramble', 'qb');
      this.actors.forEach((d) => {
        if (!d.offense) d.reactAt = Math.min(d.reactAt, this.time + 0.25 + this.rng() * 0.3);
      });
    }
    if (h.offense && h.x >= 100 && Math.abs(h.y) < SIDELINE) return this.whistle('touchdown', h);
    if (Math.abs(h.y) > SIDELINE || h.x > END_LINE || h.x < -10) {
      this.emit('out_of_bounds', h.id, { x: h.x, y: h.y });
      return this.whistle('out_of_bounds', h);
    }
  }

  private forceWhistle() {
    const h = this.holder();
    if (h && h.offense) this.whistle('tackle', h);
    else this.whistle('incomplete', null);
  }

  // ---------------------------------------------------------------- whistle

  private makeOutcome(kind: PlayOutcome['kind'], carrier: ActorId, spotX: number, oob = false): PlayOutcome {
    const yards = kind === 'incomplete' || kind === 'interception' ? 0 : spotX >= 100 ? 100 - this.los : Math.round(spotX - this.los);
    const airYards = this.airYards;
    return {
      playId: this.play.id,
      kind,
      carrier: SLOT[carrier] ?? 'WR1',
      yards,
      playSeconds: Math.max(1, Math.round(this.time)),
      outOfBounds: oob,
      hitWhileThrowing: this.hitOnThrow || undefined,
      airYards,
      brokenTackles: this.brokenTackles,
      how: this.how,
      by: this.by,
    };
  }

  private whistle(reason: 'tackle' | 'sack' | 'touchdown' | 'out_of_bounds' | 'incomplete', carrier: Actor | null) {
    if (this.outcome) return;
    this.whistleAt = this.time;
    this.phase = 'dead';
    if (reason === 'incomplete' || !carrier) {
      this.outcome = this.makeOutcome('incomplete', this.target ?? (this.play.primary as ActorId), this.los);
      return;
    }
    const kind: PlayOutcome['kind'] =
      carrier.id === 'qb' ? (reason === 'sack' || (!this.scrambling && carrier.x < this.los) ? 'sack' : 'scramble') : this.caughtBy === carrier.id ? 'catch' : 'run';
    // Forward progress: a tackled runner falls forward a little
    const spot = reason === 'tackle' || reason === 'sack' ? carrier.x + Math.max(0, carrier.vx) * 0.08 : carrier.x;
    this.outcome = this.makeOutcome(kind, carrier.id, Math.min(100, spot), reason === 'out_of_bounds');
    if (reason === 'touchdown') {
      this.emit('touchdown', carrier.id);
      this.setAction(carrier, 'celebrate');
    } else if (reason === 'tackle' || reason === 'sack') {
      carrier.down = true;
      this.setAction(carrier, 'fall');
    }
  }

  /** Everyone eases up after the whistle; the carrier and tackler stay down. */
  private afterWhistle(a: Actor): Pt {
    if (a.down) return { x: 0, y: 0 };
    if (this.ball.holder === a.id && !a.offense && this.time < this.whistleAt) return { x: -a.top, y: 0 };
    if (a.action === 'celebrate') return { x: a.vx * 0.3, y: a.vy * 0.3 };
    return { x: a.vx * 0.85, y: a.vy * 0.85 };
  }

  // ---------------------------------------------------------------- animation state

  /** What each player is doing this frame, for the renderer. */
  private animate() {
    const t = this.time;
    const qb = this.qb;
    // Defenders only backpedal in coverage; once the ball is out or a runner is loose they turn and run
    const covering = this.ball.mode === 'held' && this.ball.holder === 'qb' && !this.scrambling && this.play.type === 'PASS';
    this.actors.forEach((a) => {
      // A diver gets back up after a beat
      if (a.down && t >= a.upAt) {
        a.down = false;
        a.upAt = Infinity;
      }
      const speed = len(a.vx, a.vy);
      if (speed > 0.8 && !a.engaged) {
        const moveDir = Math.atan2(a.vy, a.vx);
        const natural = a.offense ? 0 : Math.PI;
        const backward = Math.cos(moveDir - natural) < -0.35;
        if (!backward || a.carry || (!a.offense && !covering) || speed > 6.5) a.facing = turn(a.facing, moveDir, 0.25);
        else a.facing = turn(a.facing, natural, 0.2);
      }
      if (['fall', 'tackle', 'dive', 'celebrate'].includes(a.action) && (a.down || a.action === 'celebrate')) return;
      if (a.action === 'throw' && t - a.actionAt < 1.1) {
        if (this.throwAim) a.facing = turn(a.facing, Math.atan2(this.throwAim.y - a.y, this.throwAim.x - a.x), 0.3);
        return;
      }
      if (a.action === 'catch' && t - a.actionAt < 0.45) return;
      if (a.ballSpot && this.ball.mode === 'air' && this.ball.plan && t - this.ball.releasedAt > this.ball.plan.T - 0.4) {
        this.setAction(a, 'catch');
        return;
      }
      if (this.phase === 'pre' || (this.phase === 'live' && t < 0.1)) return this.setAction(a, 'stance');
      if (this.phase === 'dead' && speed < 1.5) return this.setAction(a, a.offense ? 'idle' : 'hips');
      if (a.engaged) return this.setAction(a, 'block');
      if (a.id === 'qb' && this.ball.holder === 'qb' && !this.scrambling) {
        if (speed < 1) {
          if (this.aimFacing) a.facing = turn(a.facing, Math.atan2(this.aimFacing.y - a.y, this.aimFacing.x - a.x), 0.15);
          return this.setAction(a, 'qb_hold');
        }
        return this.setAction(a, Math.cos(Math.atan2(a.vy, a.vx)) < -0.3 ? 'backpedal' : 'run');
      }
      if (a.pos === 'OL' && this.play.type === 'PASS' && !this.scrambling && speed < 3.5) return this.setAction(a, 'pass_set');
      if (speed < 0.6) return this.setAction(a, 'idle');
      const natural = a.offense ? 0 : Math.PI;
      if (covering && speed < 6.5 && Math.cos(Math.atan2(a.vy, a.vx) - natural) < -0.35 && (a.pos === 'CB' || a.pos === 'S' || a.pos === 'LB')) return this.setAction(a, 'backpedal');
      this.setAction(a, 'run');
    });
    if (this.ball.holder === 'qb' && this.ball.mode === 'held') qb.carry = this.scrambling;
  }

}

function turn(from: number, to: number, k: number): number {
  let d = ((to - from + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return from + d * k;
}
