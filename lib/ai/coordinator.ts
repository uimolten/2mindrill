import type { DraftState, GameState } from '@/types/game';
import type { CoordinatorRequest } from './schemas';
import { downAndDistance, formatClock, isHailMarySituation, playOdds, yardLineLabel } from '@/lib/gameEngine';
import { attrs } from '@/lib/attributes';
import { PLAYBOOK, playById } from '@/lib/playbook';
import { CALL_IDS, CallId, Evaluation, evaluateCalls } from '@/lib/simulation';

export interface CoordinatorAdvice {
  source: 'gemini' | 'simulation';
  call: CallId;
  headline: string;
  reasoning: string;
  /** Tool calls the coordinator made, shown in the UI as its "work". */
  trace: { tool: string; detail: string }[];
  evaluation?: Evaluation;
}

export const CALL_NAMES = Object.fromEntries(PLAYBOOK.map((p) => [p.id, p.name])) as Record<CallId, string>;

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
    const play = playById(call);
    const odds = playOdds(draft, call, state);
    return {
      call,
      play: play.name,
      kind: play.group === 'hail' ? 'Hail Mary' : play.type === 'RUN' ? 'run' : `${play.group} pass`,
      concept: play.summary,
      keyPlayer: odds.who.name,
      odds: odds.text,
      clock: play.type === 'RUN' ? 'clock runs unless he gets out of bounds' : 'incomplete or out of bounds stops the clock; a catch in bounds keeps it running',
    };
  });
  const qb = draft.qb!;
  const q = attrs(qb);
  return {
    scoreboard: `Down 17-21. ${downAndDistance(state)} at the ${yardLineLabel(state.fieldPosition)}. ${formatClock(state.clockSeconds)} left, no timeouts. ${100 - state.fieldPosition} yards to the end zone.`,
    mode: isHailMarySituation(state) ? 'One play left: only a Hail Mary can score' : 'Normal',
    quarterback: `${qb.name} (${qb.year}): ${qb.completionPct}% completions, ${qb.passYardsPerAtt} yards per attempt. Ratings that season: accuracy ${q.accuracy}, deep accuracy ${q.deepAccuracy}, arm ${q.arm}, mobility ${q.mobility}.`,
    defense: `${d.year} ${d.team} (${d.nickname}). Run defense x${d.runDefRating}, pass defense x${d.passDefRating} (below 1 is tougher). ${d.scheme ? `${d.scheme.sacks} sacks that season, blitzes on about ${Math.round(d.scheme.blitzRate * 100)}% of dropbacks.` : ''}`,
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
export function simulationAdvice(state: GameState, draft: DraftState, trials = 1200): CoordinatorAdvice {
  const evaluation = evaluateCalls(state, draft, { trials });
  const ranked = evaluation.calls.slice().sort((a, b) => b.wp - a.wp);
  const [best, second] = ranked;
  const pct = (x: number) => `${x < 0.1 ? (x * 100).toFixed(1) : Math.round(x * 100)}%`;
  const label = (c: CallId) => CALL_NAMES[c].toLowerCase();
  const reasoning =
    second && withinNoise(best, second)
      ? `It's close: ${label(best.call)} (${pct(best.wp)}) and ${label(second.call)} (${pct(second.wp)}) are within the simulation's margin of error. I lean ${label(best.call)}, but either is defensible.`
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

You have tools. get_situation gives the scoreboard, roster and matchup odds. simulate_plays runs the game's own Monte Carlo engine: for each call it plays out the rest of the drive thousands of times and reports win probability with a 95% interval. There are nine plays: two runs, two short passes, two medium, two deep and a Hail Mary. Base your pick on the simulation, not on general football instinct, because the game has its own rules (for example, incomplete passes and plays that end out of bounds stop the clock, anything else in bounds also costs 12-16 seconds of hurry-up, and an interception ends the game).

When you have enough, call submit_recommendation once. The headline names the play and its win probability. The reasoning is two or three plain sentences a coach can read in five seconds: why this call, what it costs (clock, risk), and, if the top calls are within each other's interval, say it's close rather than overstating the edge.`;
