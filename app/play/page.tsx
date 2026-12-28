'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { AnimatePresence } from 'framer-motion';
import { DraftState, GameState } from '@/types/game';
import { initializeGameState } from '@/lib/gameEngine';
import { loadDaily, restoreDaily, saveDaily, todayKey, updateDaily } from '@/lib/dailyStore';
import { DailyResult } from '@/components/game/DailyResult';
import { EndScreen } from '@/components/game/EndScreen';
import { fixturesEnabled } from '@/lib/devFixtures';
import { DraftScreen } from '@/components/DraftScreen';
import { GameScreen } from '@/components/GameScreen';
import { MatchupIntro } from '@/components/MatchupIntro';
import { Wordmark } from '@/components/ui/Wordmark';
import { MuteButton } from '@/components/ui/MuteButton';

const EMPTY_DRAFT: DraftState = { qb: null, rb: null, wr1: null, wr2: null, te: null, defense: null, isComplete: false };

type Phase = 'draft' | 'intro' | 'game' | 'result';

function PlayInner() {
  const params = useSearchParams();
  const daily = params.get('mode') === 'daily';
  const [seed] = useState(() => (daily ? todayKey() : undefined));
  const [phase, setPhase] = useState<Phase>('draft');
  const [draftState, setDraftState] = useState<DraftState>(EMPTY_DRAFT);
  const [gameState, setGameState] = useState<GameState>(initializeGameState());

  // Development only: ?fixture=drive jumps to a fixed draft and situation (own 16, 3rd & 19,
  // 1:38) so screenshots and profiles can be matched before and after a change.
  const fixture = fixturesEnabled ? params.get('fixture') : null;
  useEffect(() => {
    if (fixture !== 'drive') return;
    fetch('/api/dev-fixture')
      .then((r) => r.json())
      .then((d: DraftState) => {
        setDraftState(d);
        setGameState({ ...initializeGameState(), gameStatus: 'IN_PROGRESS', fieldPosition: 16, down: 3, distance: 19, lineOfGain: 35, clockSeconds: 98 });
        setPhase('game');
      })
      .catch((err) => console.error('fixture failed', err));
  }, [fixture]);

  // Daily drill: everyone gets the same five players and defense today, so there's no draft
  const [dailyError, setDailyError] = useState(false);
  useEffect(() => {
    if (!seed) return;
    // One try a day: pick up today's drive where it was left, or show how it ended
    const saved = restoreDaily(seed);
    if (saved) {
      setDraftState(saved.draft);
      setGameState(saved.game);
      setPhase(saved.game.gameStatus === 'IN_PROGRESS' ? 'game' : 'result');
      return;
    }
    let stale = false;
    fetch(`/api/draft-pool?seed=${seed}&lineup=1`)
      .then((r) => r.json())
      .then((d) => {
        if (stale) return;
        if (!d.success) throw new Error(d.error ?? 'No lineup');
        const l = d.lineup;
        setDraftState({ ...l, defense: d.defense, isComplete: Boolean(l.qb && l.rb && l.wr1 && l.wr2 && l.te && d.defense) });
      })
      .catch(() => !stale && setDailyError(true));
    return () => {
      stale = true;
    };
  }, [seed]);

  const startGame = () => {
    if (!draftState.isComplete) return;
    const fresh: GameState = { ...initializeGameState(), gameStatus: 'IN_PROGRESS' };
    if (seed) {
      // Already started in another tab: go to that drive instead of a second one
      if (loadDaily(seed)) return window.location.reload();
      saveDaily({ day: seed, draft: draftState, game: fresh, snap: null });
    }
    setGameState(fresh);
    setPhase('intro');
    // Kick off sits at the bottom of the draft; start the game at the top of the field view
    window.scrollTo({ top: 0 });
  };
  const endIntro = useCallback(() => setPhase((p) => (p === 'intro' ? 'game' : p)), []);
  const rematch = () => {
    setGameState({ ...initializeGameState(), gameStatus: 'IN_PROGRESS' });
    setPhase('intro');
  };
  const reset = () => {
    // The daily lineup is fixed: back to it, not to an empty draft
    if (!seed) setDraftState(EMPTY_DRAFT);
    setGameState(initializeGameState());
    setPhase('draft');
  };

  const dailyHooks = seed
    ? {
        onSnap: (playId: string) => updateDaily(seed, { snap: { playId, picked: false } }),
        onPicked: (playId: string) => updateDaily(seed, { snap: { playId, picked: true } }),
        onResolved: (game: GameState) => updateDaily(seed, { game, snap: null }),
        result: <DailyResult day={seed} gameState={gameState} draftState={draftState} />,
      }
    : undefined;

  return (
    <div className="flex min-h-screen flex-col bg-stands-900">
      <header className="sticky top-0 z-40 border-b border-white/5 bg-stands-900/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-4 md:px-8">
          <Wordmark />
          <div className="flex items-center gap-3">
            {seed && <span className="plate-sm bg-fd px-3 py-1 font-cond text-sm font-black text-stands-900">Daily drill · {seed}</span>}
            <span className="hidden font-cond text-sm font-semibold text-chalk-dim sm:inline">
              {phase === 'draft' ? 'Draft' : phase === 'result' ? 'Final' : 'The drive'}
            </span>
            {phase === 'game' && (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new Event('drill:tutorial'))}
                className="font-cond text-sm font-bold text-chalk-dim hover:text-chalk"
              >
                Tutorial
              </button>
            )}
            <MuteButton />
          </div>
        </div>
      </header>

      <main className="flex flex-1 flex-col">
        {phase === 'draft' ? (
          <DraftScreen draftState={draftState} onUpdateDraft={setDraftState} onStartGame={startGame} onResetDraft={reset} seed={seed} locked={Boolean(seed)} lockedError={dailyError} />
        ) : phase === 'result' ? (
          <EndScreen gameState={gameState} draftState={draftState} once>
            {dailyHooks?.result}
          </EndScreen>
        ) : (
          <GameScreen gameState={gameState} draftState={draftState} onUpdateGameState={setGameState} onRematch={rematch} onResetGame={reset} paused={phase === 'intro'} daily={dailyHooks} />
        )}
      </main>

      <AnimatePresence>{phase === 'intro' && <MatchupIntro draftState={draftState} onDone={endIntro} />}</AnimatePresence>
    </div>
  );
}

/** Remounts when switching between the daily drill and a regular game, which share this page. */
function PlayByMode() {
  const params = useSearchParams();
  return <PlayInner key={params.get('mode') ?? 'free'} />;
}

export default function PlayPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-stands-900" />}>
      <PlayByMode />
    </Suspense>
  );
}
