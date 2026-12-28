import type { DraftState, GameState } from '@/types/game';
import { START_FIELD_POSITION, initializeGameState } from './gameEngine';
import { simulateDrive } from './simulation';
import { hashString, mulberry32 } from './rng';

/** Scoring and ranking for the daily drill. */

export interface DriveSummary {
  won: boolean;
  clockSeconds: number;
  /** 0-100, where the ball ended up. */
  fieldPosition: number;
}

export const summarize = (g: GameState): DriveSummary => ({ won: g.gameStatus === 'WON', clockSeconds: g.clockSeconds, fieldPosition: g.fieldPosition });

/** A touchdown always beats a drive that came up short; then time left, or yards gained. */
export function driveScore(s: DriveSummary): number {
  if (s.won) return 1000 + s.clockSeconds * 5;
  return Math.max(0, Math.min(74, s.fieldPosition - START_FIELD_POSITION)) * 10;
}

/** Percentile rank, 0-100, given how many others scored below and exactly the same (ties count half). */
export const percentile = (below: number, ties: number, others: number) => (others > 0 ? Math.round(((below + ties / 2) / others) * 100) : 0);

export function ordinal(n: number): string {
  const t = n % 100;
  const suffix = t > 10 && t < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th';
  return `${n}${suffix}`;
}

/** Scores of simulated drives with today's lineup: the same set for everyone that day. */
export function simulatedField(draft: DraftState, day: string, n = 2000): number[] {
  const start: GameState = { ...initializeGameState(), gameStatus: 'IN_PROGRESS' };
  const seed = hashString(`${day}:field`);
  return Array.from({ length: n }, (_, i) => driveScore(summarize(simulateDrive(start, draft, mulberry32(seed + i)).end)));
}

export function rankIn(field: number[], score: number): number {
  return percentile(field.filter((s) => s < score).length, field.filter((s) => s === score).length, field.length);
}

/** Real players needed on the board before ranking against them says anything. */
export const MIN_OTHERS = 5;

/** The day is the player's local date, so it can be one off from UTC either way. */
export function isCurrentDay(day: string, now = Date.now()): boolean {
  const t = Date.parse(`${day}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day && now >= t - 14 * 3600e3 && now < t + 36 * 3600e3;
}
