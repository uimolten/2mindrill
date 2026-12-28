'use client';

import { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { DraftState, GameState } from '@/types/game';
import { MIN_OTHERS, driveScore, ordinal, rankIn, simulatedField, summarize } from '@/lib/daily';
import { playerId } from '@/lib/dailyStore';

interface Board {
  available: boolean;
  others?: number;
  percentile?: number;
}

function untilMidnight(): string {
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const m = Math.max(1, Math.ceil((next.getTime() - now.getTime()) / 60000));
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
}

/** The daily drill's score and where it ranks: against today's players, or simulated drives until there are enough. */
export function DailyResult({ day, gameState, draftState }: { day: string; gameState: GameState; draftState: DraftState }) {
  const summary = useMemo(() => summarize(gameState), [gameState]);
  const score = driveScore(summary);
  const [board, setBoard] = useState<Board | null>(null);
  const simulated = useMemo(() => rankIn(simulatedField(draftState, day), score), [draftState, day, score]);

  useEffect(() => {
    let stale = false;
    fetch('/api/daily-result', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ day, player: playerId(), ...summary }),
    })
      .then((r) => (r.ok ? (r.json() as Promise<Board>) : { available: false }))
      .catch(() => ({ available: false }))
      .then((b) => !stale && setBoard(b));
    return () => {
      stale = true;
    };
  }, [day, summary]);

  const others = board?.others ?? 0;
  const real = Boolean(board?.available && others >= MIN_OTHERS);
  const pct = real ? board!.percentile! : simulated;
  const against = real
    ? `Ranked against ${others.toLocaleString()} other players today.`
    : `Ranked against 2,000 simulated drives with today’s lineup.${board?.available ? ` ${others === 0 ? 'You’re the first player on today’s board' : `${others} other ${others === 1 ? 'player has' : 'players have'} finished so far`}; check back for the real ranking.` : ''}`;

  return (
    <section aria-label="Daily drill result" className="plate bg-stands-800 p-5">
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
        <div aria-live="polite">
          <div className="type-label text-chalk-dim">Today’s percentile</div>
          <div className="type-display text-6xl text-fd">{board ? ordinal(pct) : '…'}</div>
        </div>
        <div>
          <div className="type-label text-chalk-dim">Daily score</div>
          <div className="type-display text-6xl text-chalk">{score.toLocaleString()}</div>
        </div>
        <div>
          <div className="type-label text-chalk-dim">Next drill in</div>
          <div className="type-display text-6xl text-chalk">{untilMidnight()}</div>
        </div>
      </div>
      <div className="relative mt-4 h-3 bg-stands-600" aria-hidden>
        {board && <motion.div className="h-full bg-fd" initial={{ width: 0 }} animate={{ width: `${pct}%` }} transition={{ delay: 0.3, duration: 0.7, ease: 'easeOut' }} />}
      </div>
      <p className="mt-3 font-cond text-base font-semibold text-chalk-dim">{board ? against : 'Checking today’s results'}</p>
    </section>
  );
}
