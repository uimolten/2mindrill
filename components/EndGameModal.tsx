'use client';

import React, { useEffect } from 'react';
import confetti from 'canvas-confetti';
import { GameState, DraftState } from '@/types/game';
import { Trophy, Skull, RefreshCw, Award, CheckCircle2, ShieldAlert } from 'lucide-react';

interface EndGameModalProps {
  gameState: GameState;
  draftState: DraftState;
  onPlayAgain: () => void;
}

export const EndGameModal: React.FC<EndGameModalProps> = ({
  gameState,
  draftState,
  onPlayAgain,
}) => {
  const isWon = gameState.gameStatus === 'WON';

  useEffect(() => {
    if (isWon) {
      // Fire confetti burst!
      const duration = 3 * 1000;
      const end = Date.now() + duration;

      const frame = () => {
        confetti({
          particleCount: 5,
          angle: 60,
          spread: 55,
          origin: { x: 0 },
          colors: ['#22c55e', '#eab308', '#38bdf8'],
        });
        confetti({
          particleCount: 5,
          angle: 120,
          spread: 55,
          origin: { x: 1 },
          colors: ['#22c55e', '#eab308', '#38bdf8'],
        });

        if (Date.now() < end) {
          requestAnimationFrame(frame);
        }
      };
      frame();
    }
  }, [isWon]);

  // Format clock seconds to MM:SS
  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
  };

  return (
    <div className="fixed inset-0 z-50 bg-stadium-950/85 backdrop-blur-lg flex items-center justify-center p-4">
      <div className={`max-w-xl w-full rounded-3xl p-6 md:p-8 shadow-2xl border relative overflow-hidden animate-scale-up ${
        isWon ? 'glass-panel-accent border-emerald-400/60 glow-green' : 'glass-panel border-red-500/50 glow-red'
      }`}>
        {/* Background glow circle */}
        <div className={`absolute -right-20 -top-20 w-60 h-60 rounded-full blur-3xl pointer-events-none ${
          isWon ? 'bg-emerald-500/20' : 'bg-red-600/20'
        }`} />

        <div className="text-center space-y-4">
          <div className={`w-20 h-20 rounded-full mx-auto flex items-center justify-center border-4 shadow-xl ${
            isWon ? 'bg-emerald-500 text-slate-950 border-emerald-300' : 'bg-red-950 text-red-400 border-red-500/60'
          }`}>
            {isWon ? <Trophy className="w-10 h-10 animate-bounce" /> : <Skull className="w-10 h-10" />}
          </div>

          <div>
            <span className={`text-xs font-black tracking-widest uppercase px-3 py-1 rounded-full border ${
              isWon ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' : 'bg-red-500/20 text-red-300 border-red-500/40'
            }`}>
              {isWon ? 'GAME-WINNING DRIVE SUCCESSFUL' : 'DRIVE FAILED'}
            </span>
            <h2 className="text-3xl md:text-4xl font-black font-display text-white mt-2 uppercase">
              {isWon ? 'TOUCHDOWN! YOU WIN!' : gameState.endReason === 'TURNOVER_ON_DOWNS' ? 'TURNOVER ON DOWNS' : 'TIME EXPIRED'}
            </h2>
            <p className="text-slate-300 text-xs md:text-sm mt-1">
              {isWon
                ? `You executed an incredible game-winning 2-minute drill against the ${draftState.defense?.team} (${draftState.defense?.year})!`
                : `The legendary ${draftState.defense?.nickname} defense held strong and thwarted your 2-minute drive.`}
            </p>
          </div>

          {/* Drive Performance Metrics */}
          <div className="grid grid-cols-3 gap-3 bg-stadium-950/90 rounded-2xl p-4 border border-slate-800 text-left">
            <div>
              <span className="text-[10px] text-slate-400 block font-semibold">TOTAL YARDS</span>
              <span className="text-lg font-black text-emerald-400">{gameState.totalYards} Yds</span>
            </div>
            <div>
              <span className="text-[10px] text-slate-400 block font-semibold font-mono">TOTAL PLAYS</span>
              <span className="text-lg font-black text-yellow-400">{gameState.totalPlays} Plays</span>
            </div>
            <div>
              <span className="text-[10px] text-slate-400 block font-semibold font-mono">TIME REMAINING</span>
              <span className="text-lg font-black text-blue-400">{formatTime(gameState.clockSeconds)}</span>
            </div>
          </div>

          {/* Final Play Highlight */}
          {gameState.playHistory.length > 0 && (
            <div className="bg-slate-900/80 rounded-xl p-3 text-left border border-slate-800 text-xs text-slate-300 italic">
              <span className="font-bold text-white not-italic block mb-1">Final Play Call:</span>
              "{gameState.playHistory[gameState.playHistory.length - 1].description}"
            </div>
          )}

          {/* Action Button */}
          <button
            onClick={onPlayAgain}
            className="w-full py-4 rounded-2xl font-black font-display text-lg tracking-wide uppercase transition-all shadow-xl bg-gradient-to-r from-emerald-500 to-yellow-400 text-slate-950 hover:scale-[1.02] cursor-pointer flex items-center justify-center gap-2"
          >
            <RefreshCw className="w-5 h-5" /> PLAY AGAIN (DRAFT NEW TEAM)
          </button>
        </div>
      </div>
    </div>
  );
};
