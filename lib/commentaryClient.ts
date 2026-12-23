import type { DraftState, GameState, PlayResult } from '@/types/game';
import type { CommentaryRequest } from './ai/schemas';

const situation = (s: GameState): CommentaryRequest['before'] => ({
  fieldPosition: s.fieldPosition,
  clockSeconds: s.clockSeconds,
  down: Math.min(5, s.down),
  distance: Math.max(1, s.distance),
  lineOfGain: s.lineOfGain,
  gameStatus: s.gameStatus === 'DRAFTING' ? 'IN_PROGRESS' : s.gameStatus,
  endReason: s.endReason,
  totalPlays: s.totalPlays,
  totalYards: s.totalYards,
});

export function commentaryRequest(
  play: PlayResult,
  before: GameState,
  after: GameState,
  draft: DraftState,
  winProbability?: { before: number; after: number }
): CommentaryRequest {
  return {
    play: {
      playType: play.playType,
      targetPlayerName: play.targetPlayerName,
      yardsGained: play.yardsGained,
      isComplete: play.isComplete,
      isTouchdown: play.isTouchdown,
      isFirstDown: play.isFirstDown,
      isTurnoverOnDowns: play.isTurnoverOnDowns,
      isHailMary: play.isHailMary,
      playName: play.playName,
      isSack: play.isSack,
      isScramble: play.isScramble,
      isInterception: play.isInterception,
      outOfBounds: play.outOfBounds,
      hitWhileThrowing: play.hitWhileThrowing,
      how: play.how,
      by: play.by,
    },
    before: situation(before),
    after: situation(after),
    quarterback: draft.qb?.name ?? 'The quarterback',
    defense: { team: draft.defense!.team, nickname: draft.defense!.nickname, year: draft.defense!.year },
    winProbability,
  };
}

export interface CommentaryStream {
  /** Resolves true once text has started arriving, false if the request failed. */
  ready: Promise<boolean>;
  /** Called with the full text so far on every chunk. */
  subscribe: (fn: (text: string, source: string) => void) => void;
  abort: () => void;
}

/** Starts streaming commentary right at the snap, so it's ready when the play ends. */
export function streamCommentary(body: CommentaryRequest): CommentaryStream {
  const ctrl = new AbortController();
  let text = '';
  let source = 'offline';
  const subscriber: { fn?: (t: string, s: string) => void } = {};
  let resolveReady!: (ok: boolean) => void;
  const ready = new Promise<boolean>((r) => (resolveReady = r));

  (async () => {
    try {
      const res = await fetch('/api/commentary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) return resolveReady(false);
      source = res.headers.get('X-Commentary-Source') ?? 'offline';
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        text += decoder.decode(value, { stream: true });
        if (text.trim()) resolveReady(true);
        subscriber.fn?.(text, source);
      }
      resolveReady(text.trim().length > 0);
    } catch {
      resolveReady(false);
    }
  })();

  return {
    ready,
    subscribe: (fn) => {
      subscriber.fn = fn;
      if (text) fn(text, source);
    },
    abort: () => ctrl.abort(),
  };
}
