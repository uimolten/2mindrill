import {
  Player,
  Defense,
  DraftState,
  GameState,
  PlayOutcome,
  PlayResult,
  BallCarrierSlot,
  TargetReceiver,
} from '@/types/game';
import { defender, extraText, missText } from '@/lib/playDetail';
import { Rng, defaultRng } from './rng';
import { attrs } from './attributes';
import { PlayDef, PlayId, Skill, playById } from './playbook';

export const START_FIELD_POSITION = 25;
export const START_CLOCK_SECONDS = 120;

/**
 * Generates a normally distributed random number using the Box-Muller transform:
 * Z = mu + sigma * sqrt(-2 * ln(U1)) * cos(2 * pi * U2)
 */
export function generateGaussianRandom(mean: number, stdDev: number, rng: Rng = defaultRng): number {
  let u1 = rng();
  let u2 = rng();

  // Ensure u1 is non-zero to prevent Math.log(0) resulting in -Infinity
  while (u1 === 0) u1 = rng();
  while (u2 === 0) u2 = rng();

  const z0 = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
  return mean + z0 * stdDev;
}

/** "1 yard", "7 yards", "-1 yard". */
export function yards(n: number): string {
  return `${n} yard${Math.abs(n) === 1 ? '' : 's'}`;
}

/** Random integer within a min/max range (inclusive). */
function randomInt(min: number, max: number, rng: Rng): number {
  return Math.floor(rng() * (max - min + 1)) + min;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Five seconds or less: nothing but a Hail Mary can score. */
export function isHailMarySituation(state: Pick<GameState, 'clockSeconds'>): boolean {
  return state.clockSeconds <= 5;
}

/** Completion probability (0-100) for a normal throw, before the dice roll. */
export function completionProbability(qb: Player, receiver: Player, defense: Defense): number {
  return ((qb.completionPct + receiver.catchPct) / 2) * defense.passDefRating;
}

/**
 * Hail Marys are long odds, and longer the farther out you are: past about 60 yards
 * only a big arm reaches the end zone at all (`arm` is the QB's 0-99 rating).
 * Tuned with the Monte Carlo model (lib/simulation.ts) so that stalling the clock for
 * one heave never beats playing the drive.
 */
export function hailMaryCompletionFactor(yardsToGo: number, arm = 80): number {
  const range = 58 + (arm - 75) * 0.5; // farthest line of scrimmage he can reach the end zone from
  const reach = Math.min(1, Math.max(0, (range + 6 - yardsToGo) / 12));
  return Math.max(0.01, Math.min(0.5, 0.78 - yardsToGo / 85)) * Math.max(0.05, reach);
}

/** Yards per completion, from yards per attempt and completion rate. */
export function yardsPerCompletion(qb: Player): number {
  return qb.passYardsPerAtt / Math.max(0.3, qb.completionPct / 100);
}

/** Seconds a no-huddle offense needs to get set again while the clock runs. */
export const HURRY_UP_SECONDS: [number, number] = [12, 16];

export const SKILL_SLOT: Record<Skill, TargetReceiver> = { wr1: 'WR1', wr2: 'WR2', te: 'TE', rb: 'RB' };
export const SLOT_SKILL: Record<TargetReceiver, Skill> = { WR1: 'wr1', WR2: 'wr2', TE: 'te', RB: 'rb' };

export function slotPlayer(draft: DraftState, slot: BallCarrierSlot): Player | null {
  switch (slot) {
    case 'QB':
      return draft.qb;
    case 'RB':
      return draft.rb;
    case 'WR2':
      return draft.wr2;
    case 'TE':
      return draft.te;
    default:
      return draft.wr1;
  }
}

/** Pass rush strength relative to an average defense (1), from the team's sacks. */
export function passRushFactor(defense: Defense): number {
  // Damped: the pass defense rating already accounts for some of the pressure
  return ((defense.scheme?.sacks ?? 42) / 42) ** 0.6;
}

/**
 * Completion chance (0-100) for a throw to `slot` on this play: the classic average of
 * the QB's and receiver's rates times the pass defense, adjusted for the concept's depth
 * and the QB's accuracy that season (deep accuracy on deep shots).
 */
export function playCompletionChance(draft: DraftState, play: PlayDef, slot: TargetReceiver, state: Pick<GameState, 'fieldPosition'>): number {
  const qb = draft.qb!;
  const rec = slotPlayer(draft, slot) ?? draft.wr1!;
  const base = completionProbability(qb, rec, draft.defense!);
  const a = attrs(qb);
  if (play.group === 'hail') return base * hailMaryCompletionFactor(100 - state.fieldPosition, a.arm);
  const acc = play.group === 'deep' ? a.deepAccuracy : a.accuracy;
  const hands = attrs(rec).catching;
  return clamp(base * play.model.completion * (1 + (acc - 77) / 220 + (hands - 78) / 400), 1, 97);
}

/** The headline odds a play card shows. */
export function playOdds(draft: DraftState, playId: PlayId, state: Pick<GameState, 'fieldPosition'>): { who: Player; text: string } {
  const play = playById(playId);
  const d = draft.defense!;
  if (play.type === 'RUN') {
    const rb = draft.rb!;
    return { who: rb, text: `Avg ${(rb.rushYardsPerAtt * d.runDefRating * play.model.yards).toFixed(1)} yds` };
  }
  const slot = SKILL_SLOT[play.primary];
  return { who: slotPlayer(draft, slot)!, text: `${Math.round(playCompletionChance(draft, play, slot, state))}% to connect` };
}

function pickTarget(draft: DraftState, play: PlayDef, rng: Rng): TargetReceiver {
  const entries = (Object.entries(play.model.targets) as [Skill, number][]).filter(([s]) => slotPlayer(draft, SKILL_SLOT[s]));
  const weights = entries.map(([s, w]) => w * Math.max(0.3, (slotPlayer(draft, SKILL_SLOT[s])!.catchPct || 60) / 70));
  let r = rng() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < entries.length; i++) {
    r -= weights[i];
    if (r <= 0) return SKILL_SLOT[entries[i][0]];
  }
  return SKILL_SLOT[play.primary];
}

/**
 * The statistical engine: rolls how a called play turns out, from the players' season
 * stats and ratings. Used for win probability, the coordinator, and the 2D fallback field.
 */
export function simulateOutcome(state: GameState, draft: DraftState, playId: PlayId, rng: Rng = defaultRng): PlayOutcome {
  const { qb, rb, defense } = draft;
  if (!qb || !rb || !defense) throw new Error('Draft state incomplete');
  const play = playById(playId);
  const toGo = 100 - state.fieldPosition;
  const m = play.model;

  if (play.type === 'RUN') {
    const a = attrs(rb);
    const mean = rb.rushYardsPerAtt * defense.runDefRating * m.yards * (1 + (a.elusiveness - 78) / 260);
    const gain = clamp(Math.round(generateGaussianRandom(mean, m.spread, rng)), -4, toGo);
    const playSeconds = randomInt(4, 6, rng);
    const outOfBounds = gain > 0 && gain < toGo && rng() < m.outOfBounds;
    return { playId, kind: 'run', carrier: 'RB', yards: gain, playSeconds, outOfBounds };
  }

  // Pressure: sacks scale with the team's pass rush and blitz rate, and the concept's hold time
  const q = attrs(qb);
  const blitz = defense.scheme?.blitzRate ?? 0.25;
  const sackChance = 0.065 * m.sackRisk * passRushFactor(defense) * (0.85 + 0.6 * blitz) * clamp(1 - (q.mobility - 68) / 110, 0.55, 1.3);
  if (rng() < sackChance) {
    // A mobile QB slips some of them and takes off
    const escape = clamp((q.mobility - 55) / 110, 0.03, 0.42);
    if (rng() < escape) {
      const gain = clamp(Math.round(generateGaussianRandom(2.5 + (q.speed - 70) / 5, 3.5, rng)), -2, toGo);
      return { playId, kind: 'scramble', carrier: 'QB', yards: gain, playSeconds: randomInt(5, 8, rng), outOfBounds: gain > 0 && gain < toGo && rng() < 0.35 };
    }
    return { playId, kind: 'sack', carrier: 'QB', yards: -randomInt(4, 9, rng), playSeconds: randomInt(3, 5, rng), outOfBounds: false };
  }

  const slot = pickTarget(draft, play, rng);
  const rec = slotPlayer(draft, slot)!;
  const completion = playCompletionChance(draft, play, slot, state);
  const roll = rng() * 100;

  if (roll <= completion) {
    if (play.group === 'hail') {
      // Most completed Hail Marys come down in the end zone; some are tackled short
      const gain = rng() < 0.8 ? toGo : Math.max(1, toGo - randomInt(1, 4, rng));
      return { playId, kind: 'catch', carrier: slot, yards: gain, playSeconds: randomInt(7, 9, rng), outOfBounds: false, airYards: toGo + 3 };
    }
    const r = attrs(rec);
    const mean = yardsPerCompletion(qb) * defense.passDefRating * m.yards * (1 + (r.elusiveness - 74) / 320);
    const gain = clamp(Math.round(generateGaussianRandom(mean, m.spread, rng)), 1, toGo);
    const outOfBounds = gain < toGo && rng() < m.outOfBounds;
    return { playId, kind: 'catch', carrier: slot, yards: gain, playSeconds: randomInt(4, 7, rng), outOfBounds };
  }

  // Interceptions: the defense's ball skills against the QB's decision-making that season
  const acc = play.group === 'deep' || play.group === 'hail' ? q.deepAccuracy : q.accuracy;
  const intChance =
    play.group === 'hail'
      ? 0.1
      : 0.026 * m.intRisk * ((defense.scheme?.interceptions ?? 18) / 18) ** 0.5 * clamp(1 - (acc - 77) / 110, 0.6, 1.4);
  const kind = rng() * (1 - completion / 100) < intChance ? 'interception' : 'incomplete';
  return { playId, kind, carrier: slot, yards: 0, playSeconds: play.group === 'hail' ? randomInt(6, 8, rng) : randomInt(3, 6, rng), outOfBounds: false };
}

function describe(o: PlayOutcome, draft: DraftState, play: PlayDef, isTouchdown: boolean, start: number): string {
  const qb = draft.qb!.name;
  const who = slotPlayer(draft, o.carrier)?.name ?? qb;
  const d = draft.defense!;
  const out = o.outOfBounds ? ' and gets out of bounds to stop the clock' : '';
  switch (o.kind) {
    case 'sack':
      if (o.by) return `SACKED! ${defender(o.by, 'A')} gets home and brings ${qb} down for a loss of ${yards(-o.yards)}.`;
      return `SACKED! The ${d.nickname} get home and bring ${qb} down for a loss of ${yards(-o.yards)}.`;
    case 'scramble':
      if (isTouchdown) return `${qb} escapes the rush and takes off... he's going all the way! Touchdown on the scramble!`;
      return `${qb} escapes the pocket and scrambles for ${o.yards >= 0 ? `a gain of ${yards(o.yards)}` : `a loss of ${yards(-o.yards)}`}${out}.`;
    case 'interception':
      if (o.how === 'jumped') return `INTERCEPTED! ${defender(o.by, 'A')} steps in front of the ${play.name} throw to ${who} and takes it away. That ends it.`;
      if (o.by) return `INTERCEPTED! ${qb} goes for ${who} on the ${play.name} and ${defender(o.by, 'a')} comes down with it. That ends it.`;
      return `INTERCEPTED! ${qb} goes for ${who} on the ${play.name} and the ${d.nickname} pick it off. That ends it.`;
    case 'incomplete':
      if (o.hitWhileThrowing) return `${qb} gets hit as he lets it go and the pass for ${who} flutters to the turf. Incomplete.`;
      if (o.how) return `${play.group === 'hail' ? 'HAIL MARY! ' : ''}${missText(o, qb, who)} Incomplete.`;
      if (play.group === 'hail') return `HAIL MARY! ${qb} heaves it into the end zone... and it's knocked down!`;
      return `${qb} fires for ${who} on the ${play.name}, but the pass falls incomplete.`;
    case 'catch':
      if (isTouchdown && play.group === 'hail') return `MIRACLE! ${qb}'s Hail Mary comes down in the arms of ${who} in the end zone for a TOUCHDOWN!`;
      if (isTouchdown) return `TOUCHDOWN! ${qb} finds ${who} and he takes it ${yards(100 - start)} to the end zone!`;
      if (o.yards >= 25) return `DEEP BOMB! ${qb} launches it to ${who} for a massive ${o.yards}-yard gain${out}!`;
      return `${qb} ${o.how === 'contested_catch' ? `fits it in to ${who} through tight coverage` : o.how === 'open_catch' ? `finds ${who} wide open` : `connects with ${who}`} on the ${play.name} for ${o.yards >= 0 ? `a gain of ${yards(o.yards)}` : `a loss of ${yards(-o.yards)}`}${out}.${extraText(o)}`;
    default:
      if (isTouchdown) return `${who} breaks through on the ${play.name} and he's in! TOUCHDOWN!`;
      if (o.yards === 0) return `${who} runs into a wall at the line and is stopped for no gain.`;
      if (o.yards < 0) return `${who} is met in the backfield by the ${d.nickname} for a loss of ${yards(-o.yards)}!`;
      if (o.yards >= 15) return `BREAKOUT! ${who} finds a seam on the ${play.name} and bursts downfield for ${o.yards} yards${out}!`;
      return `${who} takes the ${play.name} for a gain of ${yards(o.yards)}${out}.${extraText(o)}`;
  }
}

/**
 * Applies a play's outcome to the game: ball spot, clock, downs, and the end of the
 * game. Incompletions and plays that end out of bounds stop the clock; anything else
 * also costs the hurry-up time to get set for the next snap. Pure given `rng`.
 */
export function resolvePlay(
  currentState: GameState,
  draftState: DraftState,
  outcome: PlayOutcome,
  rng: Rng = defaultRng
): { updatedState: GameState; lastPlay: PlayResult } {
  if (!draftState.qb || !draftState.rb || !draftState.defense) throw new Error('Draft state incomplete');
  const play = playById(outcome.playId as PlayId);
  const isComplete = outcome.kind !== 'incomplete' && outcome.kind !== 'interception';
  const yardsGained = isComplete ? Math.round(outcome.yards) : 0;
  const isInterception = outcome.kind === 'interception';

  const newFieldPosition = Math.min(100, currentState.fieldPosition + yardsGained);
  const isTouchdown = newFieldPosition >= 100;
  const isSafety = newFieldPosition <= 0;

  const clockRuns = isComplete && !outcome.outOfBounds && !isTouchdown;
  const timeElapsed = Math.round(outcome.playSeconds) + (clockRuns ? randomInt(HURRY_UP_SECONDS[0], HURRY_UP_SECONDS[1], rng) : 0);
  const newClockSeconds = Math.max(0, currentState.clockSeconds - timeElapsed);

  const isFirstDown = !isTouchdown && !isInterception && yardsGained >= currentState.distance;
  let newDown = currentState.down;
  let newDistance = currentState.distance;
  if (isFirstDown) {
    newDown = 1;
    newDistance = Math.min(10, 100 - newFieldPosition);
  } else if (!isTouchdown) {
    newDown = currentState.down + 1;
    newDistance = currentState.distance - yardsGained;
  }

  const isTurnoverOnDowns = !isTouchdown && !isInterception && !isSafety && newDown > 4 && !isFirstDown;
  let newGameStatus = currentState.gameStatus;
  let endReason = currentState.endReason;
  if (isTouchdown) {
    newGameStatus = 'WON';
    endReason = 'TOUCHDOWN';
  } else if (isInterception) {
    newGameStatus = 'LOST';
    endReason = 'INTERCEPTION';
  } else if (isSafety) {
    newGameStatus = 'LOST';
    endReason = 'SAFETY';
  } else if (isTurnoverOnDowns) {
    newGameStatus = 'LOST';
    endReason = 'TURNOVER_ON_DOWNS';
  } else if (newClockSeconds <= 0) {
    newGameStatus = 'LOST';
    endReason = 'TIME_EXPIRED';
  }

  let callIntensity: PlayResult['callIntensity'] = 'LOW';
  if (isTouchdown) callIntensity = 'TOUCHDOWN';
  else if (yardsGained >= 20 || isFirstDown || isInterception || outcome.kind === 'sack') callIntensity = 'HIGH';
  else if (yardsGained >= 8) callIntensity = 'MEDIUM';

  const carrier = slotPlayer(draftState, outcome.carrier) ?? draftState.qb;
  const lastPlay: PlayResult = {
    playType: play.type,
    targetSlot: outcome.carrier,
    startFieldPosition: currentState.fieldPosition,
    isHailMary: play.group === 'hail',
    targetPlayerName: carrier.name,
    yardsGained,
    isComplete,
    timeElapsedSeconds: timeElapsed,
    isTouchdown,
    isFirstDown,
    isTurnoverOnDowns,
    description: describe(outcome, draftState, play, isTouchdown, currentState.fieldPosition),
    callIntensity,
    playId: play.id,
    playName: play.name,
    isSack: outcome.kind === 'sack',
    isScramble: outcome.kind === 'scramble',
    isInterception,
    outOfBounds: outcome.outOfBounds,
    hitWhileThrowing: outcome.hitWhileThrowing,
    how: outcome.how,
    by: outcome.by,
    airYards: outcome.airYards,
    brokenTackles: outcome.brokenTackles,
  };

  const updatedState: GameState = {
    ...currentState,
    fieldPosition: Math.max(0, newFieldPosition),
    clockSeconds: newClockSeconds,
    down: Math.min(4, newDown),
    distance: Math.max(1, newDistance),
    lineOfGain: Math.min(100, Math.max(0, newFieldPosition) + Math.max(1, newDistance)),
    gameStatus: newGameStatus,
    endReason,
    playHistory: [...currentState.playHistory, lastPlay],
    totalPlays: currentState.totalPlays + 1,
    totalYards: currentState.totalYards + yardsGained,
  };

  return { updatedState, lastPlay };
}

/** Rolls a called play with the statistical engine and applies it. Pure given `rng`. */
export function processPlay(
  currentState: GameState,
  draftState: DraftState,
  playId: PlayId,
  rng: Rng = defaultRng
): { updatedState: GameState; lastPlay: PlayResult } {
  return resolvePlay(currentState, draftState, simulateOutcome(currentState, draftState, playId, rng), rng);
}

/** Initializes fresh game state. */
export function initializeGameState(): GameState {
  return {
    fieldPosition: START_FIELD_POSITION, // Own 25 (75 yards to score)
    clockSeconds: START_CLOCK_SECONDS, // 2:00
    down: 1,
    distance: 10,
    lineOfGain: START_FIELD_POSITION + 10,
    gameStatus: 'DRAFTING',
    playHistory: [],
    commentaryLog: [],
    totalPlays: 0,
    totalYards: 0,
  };
}

// ---------- Display helpers ----------

export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

/** 25 -> "OWN 25", 62 -> "OPP 38", 50 -> "50". */
export function yardLineLabel(fieldPosition: number): string {
  if (fieldPosition === 50) return '50';
  return fieldPosition > 50 ? `OPP ${100 - fieldPosition}` : `OWN ${fieldPosition}`;
}

export function ordinal(n: number): string {
  return ['', '1st', '2nd', '3rd', '4th'][n] ?? `${n}th`;
}

export function downAndDistance(state: Pick<GameState, 'down' | 'distance' | 'fieldPosition' | 'lineOfGain'>): string {
  const goal = state.lineOfGain >= 100;
  return `${ordinal(state.down)} & ${goal ? 'Goal' : state.distance}`;
}
