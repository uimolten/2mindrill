import type { DraftState, GameState } from '@/types/game';
import { resolvePlay } from './gameEngine';
import { hashString, mulberry32 } from './rng';

/** Today's daily drill attempt, kept in this browser so it can be played only once. */
export interface DailyRecord {
  day: string;
  draft: DraftState;
  game: GameState;
  /** A play that was snapped and hasn't been resolved, and whether it was already intercepted. */
  snap: { playId: string; picked: boolean } | null;
}

const KEY = 'drill:daily';
const ID_KEY = 'drill:player';

/** Local calendar date, so "today's" daily drill matches the player's day. */
export function todayKey(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function loadDaily(day: string): DailyRecord | null {
  try {
    const r = JSON.parse(localStorage.getItem(KEY) ?? 'null') as DailyRecord | null;
    return r?.day === day && r.draft?.isComplete && r.game ? r : null;
  } catch {
    return null;
  }
}

export function saveDaily(r: DailyRecord) {
  try {
    localStorage.setItem(KEY, JSON.stringify(r));
  } catch {
    // Storage blocked or full: the drill still plays, it just can't be resumed
  }
}

export function updateDaily(day: string, change: Partial<Pick<DailyRecord, 'game' | 'snap'>>) {
  const r = loadDaily(day);
  if (r && r.game.gameStatus === 'IN_PROGRESS') saveDaily({ ...r, ...change });
}

/**
 * Today's attempt, ready to resume. Leaving in the middle of a play doesn't undo it: it
 * counts as an incompletion, or as the interception it already was.
 */
export function restoreDaily(day: string): DailyRecord | null {
  const r = loadDaily(day);
  if (!r?.snap) return r;
  const { updatedState } = resolvePlay(
    r.game,
    r.draft,
    { playId: r.snap.playId, kind: r.snap.picked ? 'interception' : 'incomplete', carrier: 'WR1', yards: 0, playSeconds: 5, outOfBounds: false },
    mulberry32(hashString(`${day}:${r.game.totalPlays}`))
  );
  const next = { ...r, game: updatedState, snap: null };
  saveDaily(next);
  return next;
}

/** A random id for this browser, so the board counts each player once. Says nothing about who they are. */
export function playerId(): string {
  const fresh = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  try {
    const saved = localStorage.getItem(ID_KEY);
    if (saved && /^[0-9a-f]{32}$/.test(saved)) return saved;
    const id = fresh();
    localStorage.setItem(ID_KEY, id);
    return id;
  } catch {
    return fresh();
  }
}
