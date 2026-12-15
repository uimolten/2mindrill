import type { Attributes, BallCarrierSlot, Defense, DraftState, GameState, PlayOutcome, Player } from '@/types/game';
import { attrs } from '@/lib/attributes';
import { DEFENSE, OFFENSE, formation } from '@/lib/playAnimation';
import { PlayDef, Skill } from '@/lib/playbook';
import { Rng, mulberry32 } from '@/lib/rng';
import { DefId, DefenseCall, DefenseRatings, chooseDefense, defenseAlignment, defenseRatings } from './defenseCall';
import { CATCH_HEIGHT, Pt, ThrowPlan, ballAt, planThrow, scatter } from './throw';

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

export const SIDELINE = 26.67;
const END_LINE = 110;
const DT = 1 / 60;
const MAX_PLAY = 25;
/** A receiver within this many yards of the ball when it arrives can catch it in stride... */
const CATCH_REACH = 1.25;
/** ...and out to here only with a dive. */
const DIVE_REACH = 2.1;
/** Yards short of where the receiver was headed for a ball to count as underthrown. */
const UNDERTHROWN = 3;
/** A receiver running his route under a ball thrown to where he's going adjusts to it in the last this-many seconds. */
const ROUTE_ADJUST = 0.6;
/** Seconds after the release before the QB's arm comes through (the clip's release frame). */
export const WINDUP = 0.26;

export interface Actor {
  id: ActorId;
  offense: boolean;
  pos: Position;
  x: number;
  y: number;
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
  r: { block: number; rush: number; cover: number; tackle: number; catching: number; elusiveness: number; power: number; route: number; mobility: number };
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
  /** Ball in the air: where this player is going to make a play on it. */
  ballSpot: Pt | null;
  reactAt: number;
}

export interface BallState {
  mode: 'snap' | 'held' | 'air' | 'loose' | 'dead';
  holder: ActorId | null;
  x: number;
  y: number;
  z: number;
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
const OL: ActorId[] = ['lt', 'lg', 'c', 'rg', 'rt'];
const DL_BLOCKER: Partial<Record<DefId, ActorId>> = { de1: 'lt', dt1: 'lg', dt2: 'rg', de2: 'rt' };
const SKILLS: Skill[] = ['wr1', 'wr2', 'te', 'rb'];

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const len = (x: number, y: number) => Math.hypot(x, y);
/**
 * Top speed in yards per second from a 0-99 speed rating, by position. Skill players and
 * defensive backs: a 78 possession receiver runs 7.6, an 87 about 8.5, a 96+ burner 9.4.
 * Tight ends 7.3 to 8.4. Quarterbacks: a pocket passer (56) 6.3, a runner like Josh Allen
 * (76-87) 7.8 to 8.6, nobody past 9. Linemen keep the old linear scale (OL 6.6, DE 8.3).
 */
export function topSpeed(pos: Position, spd: number): number {
  switch (pos) {
    case 'QB':
      return clamp(6.3 + (spd - 56) * 0.075, 5.9, 9);
    case 'TE':
      return clamp(7.3 + (spd - 73) * 0.085, 6.9, 8.7);
    case 'OL':
    case 'DL':
      return 3 + spd * 0.072;
    default:
      return clamp(7.6 + (spd - 78) * 0.1, 7, 9.7);
  }
}

/** Acceleration, yards per second squared: about 6.7 for a statue in the pocket, 9.5 for an average back, 11.6 for a burner. */
export const accelOf = (spd: number) => clamp(6 + (spd - 50) * 0.12, 5.5, 12);

export interface LivePlayOptions {
  draft: DraftState;
  play: PlayDef;
  state: Pick<GameState, 'fieldPosition' | 'down' | 'distance' | 'clockSeconds'>;
  seed: number;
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
  private dropDone = false;
  private throwAt: number | null = null;
  private throwAim: Pt | null = null;
  private hitOnThrow = false;
  private handedOff = false;
  private caughtBy: ActorId | null = null;
  private scrambling = false;
  private brokenTackles = 0;
  private ballRead = Infinity;
  private target: ActorId | null = null;
  private airYards: number | undefined;
  /** Who each free blocker goes after this tick (nearest pairs first, so two don't pick the same man). */
  private blockPlan: Map<ActorId, Actor> | null = null;
  /** This tick's top speed for actors running faster or slower than their rating allows (a cover man closing on his receiver). */
  private readonly speedCap = new Map<ActorId, number>();
  /** The receiver going after the ball in the air may have to leave his feet for it. */
  private diveFor: ActorId | null = null;
  /** The ball came down well short of where the receiver was going: he has to come back for it, and the defense can undercut it. */
  private underthrown = false;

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
    this.ball = { mode: 'held', holder: null, x: this.los + 0.15, y: 0, z: 0.11, plan: null, releasedAt: 0 };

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
        vx: 0,
        vy: 0,
        facing: offense ? 0 : Math.PI,
        action: 'stance',
        actionAt: 0,
        carry: false,
        top: topSpeed(POS[id], a.speed),
        accel: accelOf(a.speed),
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
        ballSpot: null,
        reactAt: Infinity,
      };
      const route = (play.routes as Partial<Record<ActorId, { pts: [number, number][]; settles?: boolean }>>)[id];
      if (route) {
        actor.route = route.pts.map(([dx, dy]) => ({ x: Math.min(p.x + dx, END_LINE - 2), y: clamp(p.y + dy, -SIDELINE + 1.2, SIDELINE - 1.2) }));
        actor.settles = Boolean(route.settles);
      }
      this.actors.set(id, actor);
    }
  }

  private ratingsFor(id: ActorId, p: Player | null): { speed: number; r: Actor['r'] } {
    const d = this.def;
    const base = { block: 60, rush: 50, cover: 50, tackle: 60, catching: 50, elusiveness: 55, power: 60, route: 50, mobility: 50 };
    if (p) {
      const a = attrs(p);
      return { speed: a.speed, r: { ...base, catching: a.catching, elusiveness: a.elusiveness, power: a.power, route: a.routeRunning, mobility: a.mobility, block: POS[id] === 'TE' ? 70 : POS[id] === 'RB' ? 62 : 50 } };
    }
    switch (POS[id]) {
      case 'OL':
        return { speed: 50, r: { ...base, block: 76, power: 80 } };
      case 'DL':
        return { speed: id.startsWith('de') ? 74 + (d.passRush - 70) * 0.3 : 62, r: { ...base, rush: d.passRush, tackle: d.runStop, power: 80 } };
      case 'LB':
        return { speed: 78 + (d.runStop - 75) * 0.2, r: { ...base, rush: d.passRush - 6, tackle: d.runStop + 3, cover: d.coverage - 8 } };
      case 'CB':
        return { speed: 89 + (d.coverage - 75) * 0.2, r: { ...base, cover: d.coverage, tackle: d.runStop - 8, catching: 60 } };
      case 'S':
        return { speed: 86 + (d.coverage - 75) * 0.2, r: { ...base, cover: d.coverage - 3, tackle: d.runStop, catching: 62, rush: d.passRush - 10 } };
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
  previewThrow(aim: Pt): ThrowPlan {
    return planThrow({ x: this.qb.x, y: this.qb.y }, this.clampAim(aim), this.qbA.arm);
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
      // A cover man whose man stays in to block either rushes after him (a "hug" blitz the back
      // has to pick up) or sinks into the short middle; he doesn't just stand in the backfield
      const call = this.call;
      for (const [d, m] of Object.entries(call.marks) as [DefId, ActorId][]) {
        if (this.actors.get(m)!.route) continue;
        delete call.marks[d];
        if (this.rng() < 0.5) call.rushers.push(d);
        else call.zones[d] = [5, clamp(this.actors.get(d)!.y * 0.4, -4, 4)];
      }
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
    if (input.throw && input.aim && this.canThrow()) {
      this.throwAt = this.time;
      this.throwAim = this.clampAim(input.aim);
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

  /**
   * When a rusher beats his blocker. Pass rush: an average rusher (70) against an average
   * tackle (76) wins in about 3.2 s, a great one (90) in about 2.35 s, a weak one (55) in
   * about 4.4 s; each rep varies by about a quarter of that.
   */
  private shedTime(blocker: Actor, rusher: Actor, pass: boolean): number {
    if (pass) {
      const mean = 2.6 * (blocker.r.block / rusher.r.rush) ** 1.4;
      // Already past one man and picked up by the next: a quick fight
      if (rusher.freeOf !== null) return this.time + Math.max(0.25, mean * 0.3 * (1 + 0.35 * this.gauss()));
      // A back or tight end picking up a blitzer stalls him rather than stonewalls him
      if (blocker.pos === 'RB' || blocker.pos === 'TE') return this.time + Math.max(0.6, mean * 0.85 * (1 + 0.3 * this.gauss()));
      return this.time + 0.3 + Math.max(0.9, mean * (1 + 0.25 * this.gauss()));
    }
    const mean = 2.8 * (blocker.r.block / rusher.r.tackle) ** 1.3;
    return this.time + Math.max(0.5, mean * (1 + 0.35 * this.gauss()));
  }

  private holder(): Actor | null {
    return this.ball.mode === 'held' && this.ball.holder ? this.actors.get(this.ball.holder)! : null;
  }

  private tick(input: LiveInput) {
    this.time += DT;
    const t = this.time;

    if (this.ball.mode === 'snap' && t >= 0.15) {
      this.ball.mode = 'held';
      this.ball.holder = 'qb';
    }
    // The throw comes out at the end of the windup (sooner if he's hit)
    if (this.throwAt !== null && this.ball.holder === 'qb' && this.ball.mode === 'held' && t >= this.throwAt + WINDUP) this.release();

    const want = new Map<ActorId, Pt>();
    this.blockPlan = null;
    this.speedCap.clear();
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
    const user = this.controlled() === a && Boolean(input.move && len(input.move.x, input.move.y) > 0.1);
    let top = (this.speedCap.get(a.id) ?? a.top) * (a.carry ? (a.pos === 'RB' ? 0.97 : 0.92) : 1) * (this.time < a.slowUntil ? 0.6 : 1);
    if (a.action === 'backpedal' || a.action === 'pass_set') top *= 0.78;
    const m = len(w.x, w.y);
    if (m > top) {
      w = { x: (w.x / m) * top, y: (w.y / m) * top };
    }
    let dvx = w.x - a.vx;
    let dvy = w.y - a.vy;
    const dv = len(dvx, dvy);
    // The keys get a little extra burst, but not a QB in the pocket: he can't outrun the rush by twitching
    const pocket = a.id === 'qb' && this.ball.holder === 'qb' && !this.scrambling;
    const maxDv = a.accel * (user ? (pocket ? 1.1 : 1.35) : 1) * DT;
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

  /** A receiver attacking the ball: beat the defender to the spot, easing off only when he'd be well early. */
  private timedSeek(a: Actor, p: Pt): Pt {
    const plan = this.ball.plan;
    const left = plan ? Math.max(0.05, this.ball.releasedAt + plan.T - this.time) : 0.05;
    const d = len(p.x - a.x, p.y - a.y);
    const speed = clamp(d / left + 3, a.top * 0.5, a.top);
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
      const path = this.play.runPath!.map(([dx, dy]) => ({ x: this.los + dx, y: dy }));
      if (!this.handedOff) {
        const mesh = path[0];
        if (t > 0.45 && len(this.qb.x - a.x, this.qb.y - a.y) < 1.9) this.handoff();
        return this.seek(a, mesh, a.top * 0.85, 0.4);
      }
      return this.autoRun(a);
    }

    if (a.pos === 'OL' || !a.route) return this.blockerWant(a);

    // Route runner: once he picks up the flight (a beat after the release) he goes to the ball
    if (a.ballSpot && this.ball.mode === 'air' && this.time >= a.reactAt) return this.timedSeek(a, a.ballSpot);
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
      // Each lineman has his man; a lineman without one (and a back) leaves those to them
      // and looks for whoever comes free: a blitzer, or a rusher who has beaten his man
      const mine = (Object.keys(DL_BLOCKER) as DefId[]).find((d) => DL_BLOCKER[d] === a.id);
      const covered = (d: Actor) => {
        const b = DL_BLOCKER[d.id as DefId];
        if (!b || b === a.id || d.freeOf) return false;
        const o = this.actors.get(b)!;
        return o.engaged === d.id || (!o.engaged && t >= o.stunUntil);
      };
      const threat = this.nearestFree(
        a,
        (d) => this.call.rushers.includes(d.id as DefId) && len(d.x - a.x, d.y - a.y) < (a.pos === 'OL' ? 4 : 5) && (d.id === mine || !covered(d)),
      );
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
      const path = this.play.runPath!.map(([dx, dy]) => ({ x: this.los + dx, y: dy }));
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
    if (this.ball.mode === 'air' && t >= this.ballRead + this.reaction(a) && !this.call.rushers.includes(id)) {
      const mark = this.call.marks[id];
      const man = mark && this.target === mark ? this.actors.get(mark)! : null;
      // A cover man trailing his receiver runs with him all the way to the ball
      if (man) this.speedCap.set(a.id, Math.max(a.top, man.top * clamp(0.99 + (a.r.cover - man.r.route) / 500, 0.94, 1.04)));
      if (a.ballSpot) return this.ballChase(a, a.ballSpot, man);
      if (man) return this.pursue(a, man);
      // Everyone else rallies to where it's coming down, to tackle whoever catches it
      if (this.ball.plan) return this.seek(a, this.ball.plan.to, a.top, 2);
    }

    // Someone besides the pocket QB has it: everybody pursues
    if (carrier && (carrier !== qb || this.scrambling) && t >= a.reactAt) return this.pursue(a, carrier);

    if (this.play.type === 'RUN' && !this.handedOff && t >= a.reactAt) return this.pursue(a, this.actors.get('rb')!);

    // Rushers go after the QB
    if (this.call.rushers.includes(id)) {
      // Linemen fire off the ball; a blitzer times his run so he doesn't tip it
      if (t < (a.pos === 'DL' ? 0.12 : 0.3)) return { x: 0, y: 0 };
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

  /**
   * Seconds this defender takes to break on the ball once it's thrown: about 0.2 s for an
   * elite cover man, 0.33 s for an average one, a touch more for linebackers.
   */
  private reaction(a: Actor): number {
    return clamp(0.15 + (99 - a.r.cover) / 140, 0.15, 0.45) + (a.id.charCodeAt(1) % 3) * 0.02;
  }

  /** A defender playing the ball: get there as early as he can and pull up on the spot instead of overrunning it. */
  private ballChase(a: Actor, p: Pt, man: Actor | null = null): Pt {
    const d = len(p.x - a.x, p.y - a.y);
    if (d < 0.05) return { x: 0, y: 0 };
    // Behind his man he can't afford to pull up: he plays through the receiver's hands
    const trailing = man !== null && len(p.x - man.x, p.y - man.y) < d;
    const cap = this.speedCap.get(a.id) ?? a.top;
    const s = trailing ? cap : Math.min(cap, Math.sqrt(2 * a.accel * 0.7 * d));
    return { x: ((p.x - a.x) / d) * s, y: ((p.y - a.y) / d) * s };
  }

  private manCover(a: Actor, m: Actor): Pt {
    // He sees the receiver's moves a beat late: better cover men read them sooner
    const lag = clamp(0.15 + (m.r.route - a.r.cover) / 250, 0.06, 0.3);
    const k = 1 - Math.exp(-DT / lag);
    a.pv.x += (m.vx - a.pv.x) * k;
    a.pv.y += (m.vy - a.pv.y) * k;
    // Trail in phase: on top of him deep, a step inside, playing to where he's going
    const deep = m.x > this.los + 10 ? 1 : 0.35;
    const inside = -Math.sign(m.y) * 0.5;
    const target = { x: m.x + 0.9 * deep + a.pv.x * 0.25, y: m.y + inside + a.pv.y * 0.25 };
    // Keep a cushion that grows as he gets going: the corner never steps up into the
    // backfield to meet him, and opens his hips to run with a vertical release instead of
    // getting run past from a standing start
    target.x = Math.max(target.x, m.x + 2.4 + Math.max(0, a.pv.x) * 0.15);
    // A beaten cover man runs to catch up: he can match the receiver's speed, give or take
    // what the receiver wins with his routes against the defender's coverage rating
    const behind = len(target.x - a.x, target.y - a.y);
    if (behind > 0.8) this.speedCap.set(a.id, Math.max(a.top, m.top * clamp(0.99 + (a.r.cover - m.r.route) / 500, 0.94, 1.04)));
    const cap = this.speedCap.get(a.id) ?? a.top;
    const w = this.seek(a, target, cap, 0.35);
    return { x: w.x + a.pv.x * 0.7, y: w.y + a.pv.y * 0.7 };
  }

  private zoneCover(a: Actor, z: [number, number]): Pt {
    const land = { x: Math.min(this.los + z[0], END_LINE - 3), y: z[1] };
    const deepZone = z[0] >= 14;
    // The most dangerous receiver in his area
    let threat: Actor | null = null;
    let score = Infinity;
    for (const r of this.receivers()) {
      const d = len(r.x - land.x, r.y - land.y);
      const radius = deepZone ? 13 : 8;
      if (d > radius) continue;
      if (deepZone && r.x < this.los + 8) continue;
      if (d < score) {
        score = d;
        threat = r;
      }
    }
    if (!threat) return this.seek(a, land, a.top * 0.85, 1.5);
    if (deepZone) {
      // Stay on top: deeper than the receiver, shaded to him, with a cushion that grows with
      // how fast he's coming so a vertical can't run past a flat-footed defender
      const cushion = 2 + Math.max(0, threat.vx) * 0.55 + (threat.top - a.top) * 0.8;
      return this.seek(a, { x: Math.max(land.x - 3, threat.x + cushion), y: land.y * 0.4 + threat.y * 0.6 }, a.top, 0.6);
    }
    return this.seek(a, { x: land.x * 0.35 + threat.x * 0.65, y: land.y * 0.3 + threat.y * 0.7 }, a.top, 0.5);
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
      const drive = pass ? 0.5 + clamp((d.r.rush - b.r.block) / 40, -0.3, 0.6) : clamp((d.r.tackle - b.r.block) / 45, -0.7, 0.6);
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
    // A rusher in his face makes the throw spray: full effect when one is on him, none
    // once the nearest is five yards away. A rusher still tied up with a blocker counts half.
    let pressure = 0;
    this.actors.forEach((d) => {
      if (d.offense || d.down) return;
      const dist = len(d.x - qb.x, d.y - qb.y);
      const p = clamp((5 - dist) / 3.8, 0, 1) * (d.engaged ? 0.45 : 1);
      pressure = Math.max(pressure, p);
    });
    const from = { x: qb.x, y: qb.y };
    const dist = len(aim.x - from.x, aim.y - from.y);
    const sigma = scatter(dist, {
      accuracy: this.qbA.accuracy,
      deepAccuracy: this.qbA.deepAccuracy,
      moving: len(qb.vx, qb.vy),
      pressured: pressure > 0.5,
      pressure,
      hit: this.hitOnThrow,
      arm: this.qbA.arm,
    });
    const err = { x: this.gauss() * sigma * 1.15, y: this.gauss() * sigma };
    let to = { x: aim.x + err.x, y: aim.y + err.y };
    if (this.hitOnThrow) to = { x: from.x + (to.x - from.x) * 0.7, y: from.y + (to.y - from.y) * 0.7 };
    const plan = planThrow(from, to, this.qbA.arm);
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
   * How close `a` can get to `to` within `t` seconds if he keeps going the way he's going
   * for `react` seconds, then turns for it: he has to kill his sideways momentum, and he
   * speeds up no faster than his acceleration allows, to no more than `top`.
   */
  private reach(a: Actor, to: Pt, t: number, react: number, top = a.top): number {
    const r = Math.min(react, t);
    const px = a.x + a.vx * r;
    const py = a.y + a.vy * r;
    const d = len(to.x - px, to.y - py);
    let left = t - r;
    if (left <= 0 || d < 1e-3) return d;
    const ux = (to.x - px) / d;
    const uy = (to.y - py) / d;
    const along = a.vx * ux + a.vy * uy;
    const across = Math.abs(a.vx * uy - a.vy * ux);
    left -= (across / a.accel) * 0.6;
    if (left <= 0) return d;
    const tAcc = Math.max(0, (top - along) / a.accel);
    const run = left <= tAcc ? along * left + 0.5 * a.accel * left * left : along * tAcc + 0.5 * a.accel * tAcc * tAcc + top * (left - tAcc);
    return Math.max(0, d - run);
  }

  /** Where a receiver will be (and how fast he'll be going) after running his route for `t` more seconds. */
  private ghostRoute(r: Actor, t: number): Actor {
    const g: Actor = { ...r };
    for (let s = 0; s < t; s += DT) {
      let w = this.runRoute(g);
      const m = len(w.x, w.y);
      if (m > g.top) w = { x: (w.x / m) * g.top, y: (w.y / m) * g.top };
      let dvx = w.x - g.vx;
      let dvy = w.y - g.vy;
      const dv = len(dvx, dvy);
      const maxDv = g.accel * DT;
      if (dv > maxDv) {
        dvx *= maxDv / dv;
        dvy *= maxDv / dv;
      }
      g.vx += dvx;
      g.vy += dvy;
      g.x += g.vx * DT;
      g.y += g.vy * DT;
    }
    return g;
  }

  /** Seconds a receiver takes to pick up the flight and adjust: 0.15 s for a crisp route runner, 0.25 s for a sloppy one. */
  private receiverReaction(r: Actor): number {
    return clamp(0.15 + (90 - r.r.route) / 300, 0.15, 0.25);
  }

  /**
   * Decides who makes a play on the ball. A receiver only adjusts to it if he can actually
   * get there (with his real speed and acceleration, after reading it); a ball he can only
   * get a fingertip on makes him dive. Defenders who can reach the spot break on it.
   */
  private assignBallPlays(plan: ThrowPlan) {
    const L = plan.to;
    const T = plan.T;
    let best: Actor | null = null;
    let bestMiss = Infinity;
    let bestTurn = 0;
    for (const r of this.receivers()) {
      // Either he breaks off his route for the ball once he reads it (a quick throw he sees
      // all the way out of the QB's hand), or, on a ball thrown to where his route takes
      // him, he keeps running it and adjusts in the last moments
      const react = Math.min(this.receiverReaction(r), 0.1 + T * 0.15);
      const cut = this.reach(r, L, T, react);
      const late = Math.max(react, T - ROUTE_ADJUST);
      const onRoute = this.reach(this.ghostRoute(r, late), L, T - late, 0);
      const miss = Math.min(cut, onRoute);
      if (miss < bestMiss) {
        bestMiss = miss;
        best = r;
        bestTurn = onRoute <= cut ? late : react;
      }
    }
    this.diveFor = null;
    this.underthrown = false;
    if (best) {
      const g = this.ghostRoute(best, T);
      const v = len(g.vx, g.vy);
      if (v > 2) this.underthrown = ((L.x - g.x) * g.vx + (L.y - g.y) * g.vy) / v < -UNDERTHROWN;
    }
    if (best && bestMiss < DIVE_REACH) {
      best.ballSpot = { ...L };
      best.reactAt = this.time + bestTurn;
      this.target = best.id;
      if (bestMiss > CATCH_REACH) this.diveFor = best.id;
    }
    this.actors.forEach((d) => {
      if (d.offense || d.engaged || this.call.rushers.includes(d.id as DefId)) return;
      const miss = this.reach(d, L, T, this.reaction(d), this.speedCap.get(d.id) ?? d.top);
      // A ball hanging in the air draws defenders from farther away
      if (miss > 3 + Math.max(0, T - 2) * 1.5) return;
      // He reads the flight a little wrong: more so on long balls and for weaker cover men
      const err = (0.12 + (100 - d.r.cover) / 160) * Math.min(1.4, 0.4 + T * 0.35);
      d.ballSpot = { x: L.x + this.gauss() * err, y: L.y + this.gauss() * err };
    });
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
    if ((b.mode === 'air' || b.mode === 'loose') && b.plan) {
      const s = t - b.releasedAt;
      const p = ballAt(b.plan, s);
      if (b.mode === 'air' && s >= b.plan.T) {
        b.x = p.x;
        b.y = p.y;
        b.z = CATCH_HEIGHT;
        this.resolveCatch();
        return;
      }
      if (b.mode === 'loose') {
        if (p.z <= 0.12) {
          b.mode = 'dead';
          b.z = 0.12;
          return;
        }
      }
      b.x = p.x;
      b.y = p.y;
      b.z = p.z;
    }
  }

  private resolveCatch() {
    const L = { x: this.ball.x, y: this.ball.y };
    const plan = this.ball.plan!;
    const inBounds = Math.abs(L.y) <= SIDELINE - 0.3 && L.x <= END_LINE - 0.3;
    const cover = (a: Actor) => !a.offense && !a.down && !a.engaged && !this.call.rushers.includes(a.id as DefId);
    const near = (offense: boolean, reach: number) => {
      let best: Actor | null = null;
      let bd = Infinity;
      this.actors.forEach((a) => {
        if (offense ? !a.offense || a.down || a.engaged || a.id === 'qb' : !cover(a)) return;
        const d = len(a.x - L.x, a.y - L.y);
        if (d < reach && d < bd) {
          bd = d;
          best = a;
        }
      });
      return { a: best as Actor | null, d: bd };
    };
    const rec = near(true, DIVE_REACH);
    const dfn = near(false, 1.5);
    if (!inBounds) return this.incomplete('incomplete');
    const skills = Math.sqrt(this.def.ballSkills);

    // A defender who beats the receiver to it (or has it to himself) picks it or knocks it down
    if (dfn.a && (!rec.a || dfn.d < rec.d - 0.3)) {
      const d = dfn.a;
      let pInt = (1.5 - dfn.d) * 0.32 * (d.r.catching / 62) * skills;
      // Alone with it he picks it more often; with the receiver fighting for it, less
      if (!rec.a) pInt *= 1.25;
      else if (rec.d < CATCH_REACH) pInt *= 0.55;
      // A ball that hangs (a heave, or one past the QB's range) is easier to run under and pick
      pInt = clamp(pInt * (1 + clamp(plan.T - 2.2, 0, 1.5) * 0.15) * (plan.short || this.underthrown ? 1.5 : 1), 0, 0.55);
      if (this.rng() < pInt) return this.intercept(d);
      if (!rec.a || this.rng() < 0.6) return this.incomplete('breakup', d.id);
    }
    if (rec.a) {
      const r = rec.a;
      const dive = rec.d > CATCH_REACH;
      let p = clamp(0.93 + (r.r.catching - 75) / 300, 0.8, 0.98);
      // In stride it's his ball; the farther he has to reach, the less often he hangs on
      p *= dive ? 0.42 - (rec.d - CATCH_REACH) * 0.3 : 1 - Math.max(0, rec.d - 0.6) * 0.45;
      // Over the shoulder on a long ball is harder
      p *= 1 - clamp(plan.T - 2, 0, 1.5) * 0.14;
      // Contested: a cover man at the catch point gets a hand in more often than not
      let tight = Infinity;
      let who: Actor | null = null;
      this.actors.forEach((d) => {
        if (!cover(d)) return;
        const dd = Math.min(len(d.x - L.x, d.y - L.y), len(d.x - r.x, d.y - r.y) + 0.3);
        if (dd < tight) {
          tight = dd;
          who = d;
        }
      });
      const coverMan = who as Actor | null;
      // Coming back for an underthrown ball, he's fighting a defender who can see it all the way
      if (this.underthrown) p *= 0.85;
      if (coverMan && tight < 1.6) p *= clamp(0.56 + (0.44 * (tight - 0.3)) / 1.3 - (coverMan.r.cover - 75) / 300, 0.45, 1);
      if (this.hitOnThrow) p *= 0.85;
      if (this.rng() < p) {
        this.catchBy(r);
        // A diving catch ends on the ground
        if (dive && !this.outcome) this.whistle('tackle', r);
        return;
      }
      if (dive) {
        r.down = true;
        r.upAt = this.time + 1.1;
        this.setAction(r, 'dive');
      }
      // A ball batted around in a crowd sometimes ends up with the defense
      if (coverMan && tight < 1.2 && this.rng() < (this.underthrown || plan.short ? 0.16 : 0.08) * this.def.ballSkills) return this.intercept(coverMan);
      if (coverMan && tight < 1.6) return this.incomplete('breakup', coverMan.id);
      return this.incomplete(dive ? 'incomplete' : 'drop', r.id);
    }
    return this.incomplete('incomplete');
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

  private intercept(d: Actor) {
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

  private incomplete(kind: 'incomplete' | 'drop' | 'breakup', actor?: ActorId) {
    this.ball.mode = 'loose';
    this.actors.forEach((a) => (a.ballSpot = null));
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
      if (qbInPocket) p = 0.84 - (h.r.mobility - 70) / 130;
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
          this.emit('sack', d.id, { x: h.x, y: h.y });
          this.whistle('sack', h);
        } else {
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
        this.setAction(a, a.id === this.diveFor ? 'dive' : 'catch');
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
