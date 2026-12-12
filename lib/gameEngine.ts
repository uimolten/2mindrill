import {
  Player,
  Defense,
  DraftState,
  GameState,
  PlayResult,
  TargetReceiver,
  BallCarrierSlot,
} from '@/types/game';
import { Rng, defaultRng } from './rng';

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

export function isHailMarySituation(state: Pick<GameState, 'clockSeconds'>): boolean {
  return state.clockSeconds <= 5;
}

export function isDesperationSituation(state: Pick<GameState, 'clockSeconds' | 'fieldPosition'>): boolean {
  return state.clockSeconds <= 30 && state.fieldPosition < 60;
}

/** Completion probability (0-100) for a normal throw, before the dice roll. */
export function completionProbability(qb: Player, receiver: Player, defense: Defense): number {
  return ((qb.completionPct + receiver.catchPct) / 2) * defense.passDefRating;
}

/**
 * Deep shots are harder to complete than the QB's normal throws.
 * Tuned with the Monte Carlo model (lib/simulation.ts): without these penalties a
 * 75-yard Hail Mary won about 35% of the time, so stalling the clock beat playing the drive.
 */
export const DESPERATION_COMPLETION_FACTOR = 0.75;
export function hailMaryCompletionFactor(yardsToGo: number): number {
  return Math.max(0.15, Math.min(0.6, 0.9 - yardsToGo / 100));
}

/** Completion probability (0-100) for this snap, including deep-shot and Hail Mary penalties. */
export function situationalCompletionProbability(
  qb: Player,
  receiver: Player,
  defense: Defense,
  state?: Pick<GameState, 'clockSeconds' | 'fieldPosition'>
): number {
  const base = completionProbability(qb, receiver, defense);
  if (!state) return base;
  if (isHailMarySituation(state)) return base * hailMaryCompletionFactor(100 - state.fieldPosition);
  if (isDesperationSituation(state)) return base * DESPERATION_COMPLETION_FACTOR;
  return base;
}

/** Yards per completion, from yards per attempt and completion rate. */
export function yardsPerCompletion(qb: Player): number {
  return qb.passYardsPerAtt / Math.max(0.3, qb.completionPct / 100);
}

/** Executes a run play calculation. */
export function executeRunPlay(
  rb: Player,
  defense: Defense,
  rng: Rng = defaultRng
): { yardsGained: number; timeElapsed: number; description: string } {
  // Mean yards scaled by defensive run rating
  const meanYards = rb.rushYardsPerAtt * defense.runDefRating;
  const stdDev = 3.5;

  let yardsGained = Math.round(generateGaussianRandom(meanYards, stdDev, rng));
  // Bounds: -4 tackle for loss up to a 60 yard breakaway
  yardsGained = Math.max(-4, Math.min(60, yardsGained));

  // In-bounds run: 20-28 seconds of clock
  const timeElapsed = randomInt(20, 28, rng);

  let description = `${rb.name} takes the handoff up the middle for a gain of ${yards(yardsGained)}!`;
  if (yardsGained === 0) {
    description = `${rb.name} runs into a wall at the line and is stopped for no gain.`;
  } else if (yardsGained < 0) {
    description = `${rb.name} is met in the backfield by the ${defense.nickname} for a loss of ${yards(Math.abs(yardsGained))}!`;
  } else if (yardsGained >= 15) {
    description = `BREAKOUT! ${rb.name} finds a seam, bounces off a tackle and bursts downfield for ${yardsGained} yards!`;
  }

  return { yardsGained, timeElapsed, description };
}

/** Executes a pass play calculation. */
export function executePassPlay(
  qb: Player,
  receiver: Player,
  defense: Defense,
  gameState?: GameState,
  rng: Rng = defaultRng
): { yardsGained: number; isComplete: boolean; timeElapsed: number; description: string; isHailMary: boolean } {
  const isHailMary = Boolean(gameState && isHailMarySituation(gameState));
  const isDesperation = Boolean(gameState && !isHailMary && isDesperationSituation(gameState));

  const roll = rng() * 100;
  const isComplete = roll <= situationalCompletionProbability(qb, receiver, defense, gameState);

  if (!isComplete) {
    let description = `${qb.name} drops back, fires toward ${receiver.name}, but the pass falls incomplete!`;
    if (isHailMary) {
      description = `HAIL MARY! ${qb.name} heaves a prayer into the endzone... but it's batted down!`;
    } else if (isDesperation) {
      description = `DESPERATION HEAVE! ${qb.name} launches a prayer deep downfield toward ${receiver.name}, but it falls incomplete!`;
    }
    // Incomplete pass stops the clock: 5 seconds elapsed
    return { yardsGained: 0, isComplete: false, timeElapsed: 5, description, isHailMary };
  }

  // Completed pass: yards are centered on the QB's yards per *completion*.
  // (Yards per attempt already averages in the incompletions, which the roll above handles.)
  let meanYards = yardsPerCompletion(qb) * defense.passDefRating;
  let stdDev = 6.2;

  if (isHailMary && gameState) {
    meanYards = 100 - gameState.fieldPosition;
    stdDev *= 2.0;
  } else if (isDesperation) {
    meanYards *= 2.5; // Much longer throws
    stdDev *= 1.5; // Higher variance
  }

  let yardsGained = Math.round(generateGaussianRandom(meanYards, stdDev, rng));
  // Minimum 1 yard for a completion; cap at 75 unless it's a Hail Mary
  yardsGained = Math.max(1, Math.min(isHailMary ? 100 : 75, yardsGained));

  // Completed pass: 12-18 seconds of clock
  const timeElapsed = randomInt(12, 18, rng);

  let description = `${qb.name} connects with ${receiver.name} for a gain of ${yards(yardsGained)}!`;
  if (isHailMary && gameState && gameState.fieldPosition + yardsGained >= 100) {
    description = `MIRACLE! ${qb.name}'s Hail Mary is caught by ${receiver.name} in the endzone for a game-winning TOUCHDOWN!`;
  } else if (isDesperation && yardsGained >= 25) {
    description = `DESPERATION HEAVE! ${qb.name} launches a prayer downfield and ${receiver.name} pulls it down for a massive ${yardsGained}-yard gain!`;
  } else if (yardsGained >= 25) {
    description = `DEEP BOMB! ${qb.name} steps up in the pocket and launches down the sideline to ${receiver.name} for a massive ${yardsGained}-yard gain!`;
  }

  return { yardsGained, isComplete: true, timeElapsed, description, isHailMary };
}

export function receiverForSlot(draftState: DraftState, slot: TargetReceiver): Player | null {
  if (slot === 'WR2') return draftState.wr2;
  if (slot === 'TE') return draftState.te;
  return draftState.wr1;
}

/** Processes the state machine update for a single play. Pure given `rng`. */
export function processPlay(
  currentState: GameState,
  draftState: DraftState,
  playType: 'RUN' | 'PASS',
  targetSlot?: TargetReceiver,
  rng: Rng = defaultRng
): { updatedState: GameState; lastPlay: PlayResult } {
  if (!draftState.qb || !draftState.rb || !draftState.defense) {
    throw new Error('Draft state incomplete');
  }

  let yardsGained = 0;
  let isComplete = true;
  let timeElapsed = 0;
  let playDescription = '';
  let targetPlayerName = '';
  let slot: BallCarrierSlot = 'RB';
  let isHailMary = false;

  if (playType === 'RUN') {
    targetPlayerName = draftState.rb.name;
    const result = executeRunPlay(draftState.rb, draftState.defense, rng);
    yardsGained = result.yardsGained;
    timeElapsed = result.timeElapsed;
    playDescription = result.description;
  } else {
    slot = targetSlot ?? 'WR1';
    // Fall back to WR1, then the RB, if a slot is somehow empty
    const receiver = receiverForSlot(draftState, slot) || draftState.wr1 || draftState.rb;
    targetPlayerName = receiver.name;

    const result = executePassPlay(draftState.qb, receiver, draftState.defense, currentState, rng);
    yardsGained = result.yardsGained;
    isComplete = result.isComplete;
    timeElapsed = result.timeElapsed;
    playDescription = result.description;
    isHailMary = result.isHailMary;
  }

  const newFieldPosition = Math.min(100, currentState.fieldPosition + yardsGained);
  const newClockSeconds = Math.max(0, currentState.clockSeconds - timeElapsed);

  const isTouchdown = newFieldPosition >= 100;
  const isFirstDown = !isTouchdown && yardsGained >= currentState.distance;

  let newDown = currentState.down;
  let newDistance = currentState.distance;

  if (isFirstDown) {
    newDown = 1;
    newDistance = Math.min(10, 100 - newFieldPosition);
  } else if (!isTouchdown) {
    newDown = currentState.down + 1;
    newDistance = currentState.distance - yardsGained;
  }

  const isTurnoverOnDowns = !isTouchdown && newDown > 4 && !isFirstDown;
  const isTimeExpired = !isTouchdown && newClockSeconds <= 0;

  let newGameStatus = currentState.gameStatus;
  let endReason = currentState.endReason;

  if (isTouchdown) {
    newGameStatus = 'WON';
    endReason = 'TOUCHDOWN';
  } else if (isTurnoverOnDowns) {
    newGameStatus = 'LOST';
    endReason = 'TURNOVER_ON_DOWNS';
  } else if (isTimeExpired) {
    newGameStatus = 'LOST';
    endReason = 'TIME_EXPIRED';
  }

  let callIntensity: PlayResult['callIntensity'] = 'LOW';
  if (isTouchdown) callIntensity = 'TOUCHDOWN';
  else if (yardsGained >= 20 || isFirstDown) callIntensity = 'HIGH';
  else if (yardsGained >= 8) callIntensity = 'MEDIUM';

  const lastPlay: PlayResult = {
    playType,
    targetSlot: slot,
    startFieldPosition: currentState.fieldPosition,
    isHailMary,
    targetPlayerName,
    yardsGained,
    isComplete,
    timeElapsedSeconds: timeElapsed,
    isTouchdown,
    isFirstDown,
    isTurnoverOnDowns,
    description: playDescription,
    callIntensity,
  };

  const updatedState: GameState = {
    ...currentState,
    fieldPosition: newFieldPosition,
    clockSeconds: newClockSeconds,
    down: newDown,
    distance: Math.max(1, newDistance),
    lineOfGain: Math.min(100, newFieldPosition + Math.max(1, newDistance)),
    gameStatus: newGameStatus,
    endReason,
    playHistory: [...currentState.playHistory, lastPlay],
    totalPlays: currentState.totalPlays + 1,
    totalYards: currentState.totalYards + Math.max(0, yardsGained),
  };

  return { updatedState, lastPlay };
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
