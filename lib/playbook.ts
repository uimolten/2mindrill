/**
 * The playbook: nine full plays, two runs, two short passes, two medium, two deep and
 * a Hail Mary. Each one tells the live game where everybody goes (routes, protection,
 * the run path) and tells the statistical engine how the concept tends to turn out
 * (how often it connects, how far it goes, how often it ends out of bounds).
 *
 * Coordinates are yards. A route is a list of points relative to the receiver's spot
 * at the snap: [downfield, lateral], lateral positive toward the tight end's side
 * (+y on the field). The last leg keeps going unless the route `settles`.
 */

export type PlayId =
  | 'inside_zone'
  | 'stretch'
  | 'slants'
  | 'quick_outs'
  | 'dagger'
  | 'comebacks'
  | 'four_verts'
  | 'post_dig'
  | 'hail_mary';

export type PlayGroup = 'run' | 'short' | 'medium' | 'deep' | 'hail';
/** The four skill players besides the QB, by their field ids. */
export type Skill = 'wr1' | 'wr2' | 'te' | 'rb';

export interface Route {
  pts: [number, number][];
  /** Stops at the last point (hitches, curls, sticks) instead of running on. */
  settles?: boolean;
}

export interface PlayDef {
  id: PlayId;
  name: string;
  group: PlayGroup;
  type: 'RUN' | 'PASS';
  hotkey: string;
  /** One line for the play card. */
  summary: string;
  /** Pass routes; a skill player without a route blocks. */
  routes: Partial<Record<Skill, Route>>;
  /** QB drop: yards behind his shotgun spot before he sets his feet. */
  drop: number;
  /** Run plays: the RB's designed path, absolute [yards past the line, lateral]. */
  runPath?: [number, number][];
  /** The read the card names, and the target the engine weights most. */
  primary: Skill;
  /** Statistical model for the Monte Carlo engine. */
  model: PlayModel;
}

export interface PlayModel {
  /** Who gets the ball and how often (passes); weights, not probabilities. */
  targets: Partial<Record<Skill, number>>;
  /** Multiplies the base completion chance. */
  completion: number;
  /** Multiplies yards per completion; for runs, yards per carry. */
  yards: number;
  /** Spread of the gain, yards. */
  spread: number;
  /** Multiplies the chance of a sack on the dropback. */
  sackRisk: number;
  /** Multiplies the chance of an interception. */
  intRisk: number;
  /** Chance a completed pass or run ends out of bounds (stopping the clock). */
  outOfBounds: number;
}

const go = (lateral = 0): Route => ({ pts: [[45, lateral]] });

export const PLAYBOOK: PlayDef[] = [
  {
    id: 'inside_zone',
    name: 'Inside zone',
    group: 'run',
    type: 'RUN',
    hotkey: '1',
    summary: 'Downhill between the tackles. Reliable, but the clock keeps running.',
    routes: {},
    drop: 0,
    runPath: [[-4.6, 0.9], [-0.5, -1.2], [5, -1.6], [40, -2]],
    primary: 'rb',
    model: { targets: {}, completion: 1, yards: 1, spread: 3.3, sackRisk: 0, intRisk: 0, outOfBounds: 0.04 },
  },
  {
    id: 'stretch',
    name: 'Stretch',
    group: 'run',
    type: 'RUN',
    hotkey: '2',
    summary: 'Outside zone to the tight end side. Boom or bust, can reach the sideline.',
    routes: {},
    drop: 0,
    runPath: [[-4.6, 1.6], [-2.5, 6], [0.5, 9.5], [6, 12], [40, 14]],
    primary: 'rb',
    model: { targets: {}, completion: 1, yards: 1.02, spread: 4.8, sackRisk: 0, intRisk: 0, outOfBounds: 0.3 },
  },
  {
    id: 'slants',
    name: 'Double slants',
    group: 'short',
    type: 'PASS',
    hotkey: '3',
    summary: 'Both receivers break inside at 5 yards, back to the flat. Ball out fast.',
    routes: {
      wr1: { pts: [[3.5, 0], [9, 6], [20, 13]] },
      wr2: { pts: [[3.5, 0], [9, -6], [20, -13]] },
      te: { pts: [[5, 0], [5, -2]], settles: true },
      rb: { pts: [[0.5, -4], [3, -12], [5, -22]] },
    },
    drop: 0.5,
    primary: 'wr1',
    model: { targets: { wr1: 4, wr2: 3, te: 2, rb: 1 }, completion: 1.14, yards: 0.62, spread: 4.5, sackRisk: 0.55, intRisk: 0.9, outOfBounds: 0.08 },
  },
  {
    id: 'quick_outs',
    name: 'Quick outs',
    group: 'short',
    type: 'PASS',
    hotkey: '4',
    summary: 'Six-yard outs on both sides. Catch and step out to stop the clock.',
    routes: {
      wr1: { pts: [[6, 0], [6.5, -6]], settles: true },
      wr2: { pts: [[6, 0], [6.5, 6]], settles: true },
      te: { pts: [[5, 0], [5.5, 5]], settles: true },
      rb: { pts: [[1, 3], [4, 1]], settles: true },
    },
    drop: 0.5,
    primary: 'wr2',
    model: { targets: { wr2: 4, wr1: 3, te: 2, rb: 1 }, completion: 1.1, yards: 0.55, spread: 3.5, sackRisk: 0.6, intRisk: 1, outOfBounds: 0.6 },
  },
  {
    id: 'dagger',
    name: 'Dagger',
    group: 'medium',
    type: 'PASS',
    hotkey: '5',
    summary: 'Tight end clears the seam, WR1 runs a 15-yard dig underneath it.',
    routes: {
      wr1: { pts: [[15, 0], [15, 16], [15, 28]] },
      te: { pts: [[2, 1], [30, -1]] },
      wr2: { pts: [[12, 0], [10.5, -1.5]], settles: true },
    },
    drop: 1.5,
    primary: 'wr1',
    model: { targets: { wr1: 4, te: 2, wr2: 3 }, completion: 0.95, yards: 1.05, spread: 6, sackRisk: 1, intRisk: 1.05, outOfBounds: 0.1 },
  },
  {
    id: 'comebacks',
    name: 'Comebacks',
    group: 'medium',
    type: 'PASS',
    hotkey: '6',
    summary: 'Sell deep, snap back to the sideline at 13. Built for the two-minute drill.',
    routes: {
      wr1: { pts: [[15, 0], [13, -3.5]], settles: true },
      wr2: { pts: [[15, 0], [13, 3.5]], settles: true },
      te: { pts: [[8, 0], [8.5, 7]], settles: true },
      rb: { pts: [[1, -3], [3, -10]], settles: true },
    },
    drop: 1.5,
    primary: 'wr2',
    model: { targets: { wr2: 4, wr1: 3, te: 2, rb: 1 }, completion: 0.97, yards: 1, spread: 5, sackRisk: 1.05, intRisk: 1.1, outOfBounds: 0.55 },
  },
  {
    id: 'four_verts',
    name: 'Four verticals',
    group: 'deep',
    type: 'PASS',
    hotkey: '7',
    summary: 'Everybody goes. Stretches the safeties; no extra blocker.',
    routes: {
      wr1: { pts: [[6, 2], [45, 4]] },
      wr2: { pts: [[6, -2], [45, -4]] },
      te: go(-2),
      rb: { pts: [[1, -4], [6, -9], [45, -12]] },
    },
    drop: 2,
    primary: 'wr1',
    model: { targets: { wr1: 3, wr2: 3, te: 2, rb: 1 }, completion: 0.7, yards: 2, spread: 9, sackRisk: 1.45, intRisk: 1.6, outOfBounds: 0.2 },
  },
  {
    id: 'post_dig',
    name: 'Post-dig',
    group: 'deep',
    type: 'PASS',
    hotkey: '8',
    summary: 'WR1 deep post over a WR2 dig. The back stays in to block.',
    routes: {
      wr1: { pts: [[12, 0], [40, 16]] },
      wr2: { pts: [[14, 0], [14, -14], [14, -26]] },
      te: { pts: [[10, 0], [24, 9]] },
    },
    drop: 2,
    primary: 'wr1',
    model: { targets: { wr1: 4, wr2: 3, te: 2 }, completion: 0.74, yards: 1.85, spread: 8, sackRisk: 1.3, intRisk: 1.5, outOfBounds: 0.2 },
  },
  {
    id: 'hail_mary',
    name: 'Hail Mary',
    group: 'hail',
    type: 'PASS',
    hotkey: '9',
    summary: 'All four flood the end zone. Throw it up and pray.',
    routes: {
      wr1: { pts: [[10, 2], [80, 14]] },
      wr2: { pts: [[10, -2], [80, -12]] },
      te: { pts: [[10, 0], [80, -3]] },
      rb: { pts: [[2, 3], [10, 0], [80, 4]] },
    },
    drop: 2.5,
    primary: 'wr1',
    model: { targets: { wr1: 3, wr2: 3, te: 2, rb: 1 }, completion: 1, yards: 1, spread: 4, sackRisk: 1.6, intRisk: 1, outOfBounds: 0 },
  },
];

export const PLAY_IDS = PLAYBOOK.map((p) => p.id) as PlayId[];
const BY_ID = new Map(PLAYBOOK.map((p) => [p.id, p]));
export const playById = (id: PlayId): PlayDef => BY_ID.get(id)!;
export const isPlayId = (s: string): s is PlayId => BY_ID.has(s as PlayId);

export const GROUP_LABEL: Record<PlayGroup, string> = { run: 'Run', short: 'Short', medium: 'Medium', deep: 'Deep', hail: 'Hail Mary' };
