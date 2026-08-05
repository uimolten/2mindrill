'use client';

import React, { useState } from 'react';
import { DraftState, GameState } from '@/types/game';
import { initializeGameState } from '@/lib/gameEngine';
import { DraftScreen } from '@/components/DraftScreen';
import { GameScreen } from '@/components/GameScreen';
import { Shield, Trophy, Github, Sparkles } from 'lucide-react';
import Link from 'next/link';

const INITIAL_DRAFT_STATE: DraftState = {
  qb: null,
  rb: null,
  wr1: null,
  wr2: null,
  te: null,
  defense: null,
  isComplete: false,
};

export default function Home() {
  const [draftState, setDraftState] = useState<DraftState>(INITIAL_DRAFT_STATE);
  const [gameState, setGameState] = useState<GameState>(initializeGameState());

  const handleStartGame = () => {
    if (!draftState.isComplete) return;
    setGameState((prev) => ({
      ...prev,
      gameStatus: 'IN_PROGRESS',
    }));
  };

  const handleResetGame = () => {
    setDraftState(INITIAL_DRAFT_STATE);
    setGameState(initializeGameState());
  };

  return (
    <div className="min-h-screen bg-stadium-950 flex flex-col justify-between selection:bg-emerald-500 selection:text-slate-950">
      {/* Top Stadium Navigation Bar */}
      <header className="border-b border-slate-800/80 bg-stadium-900/80 backdrop-blur-md sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 h-16 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-3 cursor-pointer hover:opacity-80 transition">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-emerald-500 to-yellow-400 flex items-center justify-center shadow-lg shadow-emerald-500/20">
              <Trophy className="w-5 h-5 text-slate-950 font-black" />
            </div>
            <div>
              <span className="text-lg font-black font-display text-white tracking-wider uppercase">
                2-MINUTE <span className="text-emerald-400">DRILL</span>
              </span>
            </div>
          </Link>

          <div className="flex items-center gap-4">
            <span className="text-xs font-mono font-bold text-slate-400 bg-slate-800/80 px-3 py-1.5 rounded-xl border border-slate-700 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-yellow-400" />
              {gameState.gameStatus === 'DRAFTING' ? 'PHASE 1: DRAFT' : 'PHASE 2: DRILL'}
            </span>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 flex flex-col justify-center">
        {gameState.gameStatus === 'DRAFTING' ? (
          <DraftScreen
            draftState={draftState}
            onUpdateDraft={setDraftState}
            onStartGame={handleStartGame}
            onResetDraft={handleResetGame}
          />
        ) : (
          <GameScreen
            gameState={gameState}
            draftState={draftState}
            onUpdateGameState={setGameState}
            onResetGame={handleResetGame}
          />
        )}
      </main>
    </div>
  );
}
