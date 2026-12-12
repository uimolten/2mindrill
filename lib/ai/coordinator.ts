import type { DraftState, GameState } from '@/types/game';
import type { CoordinatorRequest } from './schemas';
import { situationalCompletionProbability, downAndDistance, formatClock, isDesperationSituation, isHailMarySituation, receiverForSlot, yardLineLabel } from '@/lib/gameEngine';
import { CALL_IDS, CallId, Evaluation, evaluateCalls } from '@/lib/simulation';

export interface CoordinatorAdvice {
  source: 'claude' | 'simulation';
  call: CallId;
  headline: string;
  reasoning: string;
  /** Tool calls the coordinator made, shown in the UI as its "work". */
  trace: { tool: string; detail: string }[];
  evaluation?: Evaluation;
}

export const CALL_NAMES: Record<CallId, string> = {
  RUN: 'Inside zone run',
  WR1: 'Post to WR1',
  WR2: 'Deep out to WR2',
  TE: 'Seam to the TE',
};

/** Rebuilds engine types from the validated request (the engine needs full objects). */
export function toEngine(req: CoordinatorRequest): { state: GameState; draft: DraftState } {
  return {
    state: { ...req.state, playHistory: [], commentaryLog: [] },
    draft: { ...req.draft, isComplete: true },
  };
}

/** What get_situation returns: the scoreboard, the roster and the matchup math, in words. */
export function describeSituation(state: GameState, draft: DraftState) {
  const d = draft.defense!;
  const options = CALL_IDS.map((call) => {
    if (call === 'RUN') {
      return { call, play: CALL_NAMES.RUN, player: draft.rb!.name, expectedYards: +(draft.rb!.rushYardsPerAtt * d.runDefRating).toFixed(1), clock: 'runs 20-28 seconds' };
    }
    const rec = receiverForSlot(draft, call)!;
    return {
      call,
      play: CALL_NAMES[call],
      player: rec.name,
      completionChance: `${Math.round(Math.min(99, situationalCompletionProbability(draft.qb!, rec, d, state)))}%`,
      clock: 'complete: 12-18 seconds; incomplete: 5 seconds',
    };
  });
  return {
    scoreboard: `Down 17-21. ${downAndDistance(state)} at the ${yardLineLabel(state.fieldPosition)}. ${formatClock(state.clockSeconds)} left, no timeouts. ${100 - state.fieldPosition} yards to the end zone.`,
    mode: isHailMarySituation(state) ? 'Hail Mary: any pass is a heave to the end zone' : isDesperationSituation(state) ? 'Desperation: passes are deep shots (longer, riskier)' : 'Normal',
    quarterback: `${draft.qb!.name}: ${draft.qb!.completionPct}% completions, ${draft.qb!.passYardsPerAtt} yards per attempt`,
    defense: `${d.year} ${d.team} (${d.nickname}). Run defense x${d.runDefRating}, pass defense x${d.passDefRating} (below 1 is tougher).`,
    options,
  };
}

/** Formats a simulation result for the model: numbers plus their uncertainty. */
export function summarizeEvaluation(ev: Evaluation) {
  const pct = (x: number) => +(x * 100).toFixed(1);
  return {
    winProbabilityNow: `${pct(ev.current.wp)}% (if we keep calling plays like an average coach)`,
    byCall: ev.calls
      .slice()
      .sort((a, b) => b.wp - a.wp)
      .map((c) => ({
        call: c.call,
        play: CALL_NAMES[c.call],
        winProbability: `${pct(c.wp)}%`,
        ci95: `${pct(Math.max(0, c.wp - 1.96 * c.se))}-${pct(Math.min(1, c.wp + 1.96 * c.se))}%`,
        avgYardsThisPlay: +c.avgYards.toFixed(1),
      })),
    drivesSimulatedPerCall: ev.calls[0]?.n ?? 0,
  };
}

/** True when two estimates are within each other's noise (95% level on the difference). */
export function withinNoise(a: { wp: number; se: number }, b: { wp: number; se: number }) {
  return Math.abs(a.wp - b.wp) < 1.96 * Math.sqrt(a.se ** 2 + b.se ** 2);
}

/** Offline coordinator: picks the call with the best simulated win probability. */
export function simulationAdvice(state: GameState, draft: DraftState, trials = 2000): CoordinatorAdvice {
  const evaluation = evaluateCalls(state, draft, { trials });
  const ranked = evaluation.calls.slice().sort((a, b) => b.wp - a.wp);
  const [best, second] = ranked;
  const pct = (x: number) => `${x < 0.1 ? (x * 100).toFixed(1) : Math.round(x * 100)}%`;
  const who = (c: CallId) => (c === 'RUN' ? draft.rb!.name : receiverForSlot(draft, c)!.name);

  const label = (c: CallId) => (c === 'RUN' ? `the run with ${who(c)}` : `the throw to ${who(c)}`);
  const reasoning =
    second && withinNoise(best, second)
      ? `It's close: ${label(best.call)} (${pct(best.wp)}) and ${label(second.call)} (${pct(second.wp)}) are within the simulation's margin of error. I lean ${who(best.call)}, but either is defensible.`
      : `Across ${trials.toLocaleString()} simulated drives, ${label(best.call)} wins ${pct(best.wp)} of the time, clearly ahead of ${label(second.call)} at ${pct(second.wp)}.`;

  return {
    source: 'simulation',
    call: best.call,
    headline: `${CALL_NAMES[best.call]}: ${pct(best.wp)} to win`,
    reasoning,
    trace: [{ tool: 'simulate_plays', detail: `${evaluation.calls.length} calls x ${trials.toLocaleString()} drives` }],
    evaluation,
  };
}

export const COORDINATOR_SYSTEM = `You are the offensive coordinator in a two-minute-drill football game. The user is the head coach and asks you which play to call next. Down 17-21, the offense needs a touchdown; a field goal doesn't help.

You have tools. get_situation gives the scoreboard, roster and matchup odds. simulate_plays runs the game's own Monte Carlo engine: for each call it plays out the rest of the drive thousands of times and reports win probability with a 95% interval. Base your pick on the simulation, not on general football instinct, because the game has its own rules (for example, incomplete passes stop the clock, and runs burn 20-28 seconds).

When you have enough, call submit_recommendation once. The headline names the play and its win probability. The reasoning is two or three plain sentences a coach can read in five seconds: why this call, what it costs (clock, risk), and, if the top calls are within each other's interval, say it's close rather than overstating the edge.`;
