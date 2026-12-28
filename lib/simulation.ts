import { DraftState, GameState } from '@/types/game';
import { isHailMarySituation, processPlay } from './gameEngine';
import { PLAY_IDS, PlayId } from './playbook';
import { Rng, mulberry32, hashString } from './rng';

/**
 * Monte Carlo win-probability model.
 *
 * The game engine is a pure function of (state, play call, rng), so we can ask
 * "how often do we score from here?" by playing the rest of the drive thousands
 * of times with a simple coaching policy and counting the wins.
 *
 * Runs in a Web Worker in the browser (lib/simulation.worker.ts) and on the
 * server as a tool for the AI offensive coordinator (app/api/coordinator).
 */

/** A play call is a playbook play. */
export type CallId = PlayId;
export const CALL_IDS: CallId[] = PLAY_IDS;

export interface Estimate {
  /** Win probability, 0-1. */
  wp: number;
  /** Standard error of the estimate: sqrt(p(1-p)/n). */
  se: number;
  n: number;
}

export interface CallEvaluation extends Estimate {
  call: CallId;
  /** Average yards gained on this play across the simulations. */
  avgYards: number;
}

export interface Evaluation {
  current: Estimate;
  calls: CallEvaluation[];
  best: CallId;
}

export interface SimOptions {
  /** Simulated drives per estimate. */
  trials?: number;
  /** Base seed; the same seed and state always give the same answer. */
  seed?: number;
}

const DEFAULT_TRIALS = 1500;
/** Safety valve: no drive in this game can last this many plays (4 downs x clock). */
const MAX_PLAYS = 60;

export function toEstimate(wins: number, n: number): Estimate {
  const wp = n > 0 ? wins / n : 0;
  return { wp, se: n > 0 ? Math.sqrt((wp * (1 - wp)) / n) : 0, n };
}

export function isTerminal(state: Pick<GameState, 'gameStatus'>): boolean {
  return state.gameStatus === 'WON' || state.gameStatus === 'LOST';
}

/** A stable seed for a game situation, so re-renders don't make the number jitter. */
export function situationSeed(state: GameState, salt = ''): number {
  return hashString(`${state.fieldPosition}|${state.clockSeconds}|${state.down}|${state.distance}|${state.totalPlays}|${salt}`);
}

/** Picks from weighted options with one random number. */
function weighted(options: [CallId, number][], rng: Rng): CallId {
  let r = rng() * options.reduce((a, [, w]) => a + w, 0);
  for (const [call, w] of options) {
    r -= w;
    if (r <= 0) return call;
  }
  return options[options.length - 1][0];
}

/**
 * The rollout policy: a plausible coach, not an optimal one. It keeps simulated
 * drives realistic (run in short yardage, work the sideline and take shots when the
 * clock is short, heave it with nothing left) and adds randomness so the model
 * doesn't assume one fixed script.
 */
export function rolloutPolicy(state: GameState, _draft: DraftState, rng: Rng): CallId {
  const toGo = 100 - state.fieldPosition;
  const clock = state.clockSeconds;
  if (isHailMarySituation(state) || (clock <= 9 && toGo > 25)) return 'hail_mary';
  const hurry = clock < 45;
  const goalLine = toGo <= 10;
  const shortYardage = state.distance <= 3;
  const run = shortYardage ? 2.2 : hurry ? 0.25 : 1.1;
  return weighted(
    [
      ['inside_zone', run * 0.6],
      ['stretch', run * 0.4],
      ['slants', goalLine ? 1.4 : 0.8],
      ['quick_outs', hurry ? 1.3 : 0.7],
      ['dagger', goalLine ? 0.3 : 0.8],
      ['comebacks', hurry ? 1.2 : 0.6],
      ['four_verts', goalLine ? 0.2 : clock < 30 && toGo > 35 ? 1.2 : 0.35],
      ['post_dig', goalLine ? 0.2 : 0.4],
    ],
    rng
  );
}

export function applyCall(state: GameState, draft: DraftState, call: CallId, rng: Rng) {
  return processPlay(state, draft, call, rng);
}

/** Plays out one drive. Returns whether it ended in a touchdown and the first play's yards. */
export function simulateDrive(
  start: GameState,
  draft: DraftState,
  rng: Rng,
  firstCall?: CallId
): { won: boolean; firstYards: number; end: GameState } {
  // Drop the history arrays: the engine copies them every play and rollouts don't need them
  let state: GameState = { ...start, playHistory: [], commentaryLog: [] };
  let firstYards = 0;

  for (let i = 0; i < MAX_PLAYS && !isTerminal(state); i++) {
    const call = i === 0 && firstCall ? firstCall : rolloutPolicy(state, draft, rng);
    const { updatedState, lastPlay } = applyCall(state, draft, call, rng);
    if (i === 0) firstYards = lastPlay.yardsGained;
    state = { ...updatedState, playHistory: [] };
  }
  return { won: state.gameStatus === 'WON', firstYards, end: state };
}

/** Win probability from this state if the policy calls every remaining play. */
export function winProbability(state: GameState, draft: DraftState, opts: SimOptions = {}): Estimate {
  if (isTerminal(state)) return { wp: state.gameStatus === 'WON' ? 1 : 0, se: 0, n: 0 };
  const trials = opts.trials ?? DEFAULT_TRIALS;
  const seed = opts.seed ?? situationSeed(state);
  let wins = 0;
  for (let i = 0; i < trials; i++) {
    if (simulateDrive(state, draft, mulberry32(seed + i)).won) wins++;
  }
  return toEstimate(wins, trials);
}

/**
 * Evaluates each play call: force that call now, then let the policy finish the drive.
 *
 * Uses common random numbers: trial i of every call shares the same seed, so the
 * comparison between calls isn't swamped by luck in the later plays.
 */
export function evaluateCalls(
  state: GameState,
  draft: DraftState,
  opts: SimOptions & { calls?: CallId[] } = {}
): Evaluation {
  const calls = opts.calls?.length ? opts.calls : CALL_IDS;
  const trials = opts.trials ?? DEFAULT_TRIALS;
  const seed = opts.seed ?? situationSeed(state);

  if (isTerminal(state)) {
    const wp = state.gameStatus === 'WON' ? 1 : 0;
    return {
      current: { wp, se: 0, n: 0 },
      calls: calls.map((call) => ({ call, wp, se: 0, n: 0, avgYards: 0 })),
      best: calls[0],
    };
  }

  const results: CallEvaluation[] = calls.map((call) => {
    let wins = 0;
    let yards = 0;
    for (let i = 0; i < trials; i++) {
      const r = simulateDrive(state, draft, mulberry32(seed + i), call);
      if (r.won) wins++;
      yards += r.firstYards;
    }
    return { call, ...toEstimate(wins, trials), avgYards: yards / trials };
  });

  const best = results.reduce((a, b) => (b.wp > a.wp ? b : a)).call;
  const current = winProbability(state, draft, { trials, seed: seed ^ 0x9e3779b9 });
  return { current, calls: results, best };
}
