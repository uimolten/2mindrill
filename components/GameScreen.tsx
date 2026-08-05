'use client';

import React, { useState, useRef, useEffect } from 'react';
import { GameState, DraftState, TargetReceiver } from '@/types/game';
import { processPlay } from '@/lib/gameEngine';
import { FieldView } from './FieldView';
import { EndGameModal } from './EndGameModal';
import { Clock, Play, Radio, Shield, UserCheck, Flame, Loader2, ArrowRight } from 'lucide-react';

interface GameScreenProps {
  gameState: GameState;
  draftState: DraftState;
  onUpdateGameState: (newState: GameState) => void;
  onResetGame: () => void;
}

export const GameScreen: React.FC<GameScreenProps> = ({
  gameState,
  draftState,
  onUpdateGameState,
  onResetGame,
}) => {
  const [selectedTarget, setSelectedTarget] = useState<TargetReceiver>('WR1');
  const [isSimulating, setIsSimulating] = useState<boolean>(false);
  const commentaryFeedRef = useRef<HTMLDivElement>(null);

  // Auto-scroll commentary feed to bottom on new message
  useEffect(() => {
    if (commentaryFeedRef.current) {
      commentaryFeedRef.current.scrollTop = commentaryFeedRef.current.scrollHeight;
    }
  }, [gameState.commentaryLog]);

  // Format clock seconds (e.g. 120 -> 02:00)
  const formatClock = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins < 10 ? '0' : ''}${mins}:${secs < 10 ? '0' : ''}${secs}`;
  };

  const handleExecutePlay = async (playType: 'RUN' | 'PASS') => {
    if (isSimulating || gameState.gameStatus !== 'IN_PROGRESS') return;

    setIsSimulating(true);

    try {
      // 1. Execute deterministic math engine locally
      const { updatedState, lastPlay } = processPlay(
        gameState,
        draftState,
        playType,
        selectedTarget
      );

      // Target player name for commentary
      let targetName = draftState.rb?.name || 'Running Back';
      if (playType === 'PASS') {
        if (selectedTarget === 'WR1') targetName = draftState.wr1?.name || 'WR1';
        if (selectedTarget === 'WR2') targetName = draftState.wr2?.name || 'WR2';
        if (selectedTarget === 'TE') targetName = draftState.te?.name || 'Tight End';
      }

      // 2. Fetch AI Play-by-Play commentary from API
      let commentaryText = lastPlay.description;
      let callIntensity = lastPlay.callIntensity;

      try {
        const res = await fetch('/api/simulate-play', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            playType,
            ballCarrierOrTarget: targetName,
            quarterbackName: draftState.qb?.name || 'Quarterback',
            defenseName: draftState.defense?.team || 'Defense',
            yardsGained: lastPlay.yardsGained,
            isCompletion: lastPlay.isComplete,
            previousState: {
              down: gameState.down,
              distance: gameState.distance,
              fieldPosition: gameState.fieldPosition,
              clockSeconds: gameState.clockSeconds,
            },
            newState: {
              down: updatedState.down,
              distance: updatedState.distance,
              fieldPosition: updatedState.fieldPosition,
              clockSeconds: updatedState.clockSeconds,
              gameStatus: updatedState.gameStatus,
            },
          }),
        });

        const data = await res.json();
        if (data.success && data.commentary) {
          commentaryText = data.commentary;
          callIntensity = data.callIntensity || callIntensity;
        }
      } catch (aiErr) {
        console.warn('AI commentary fetch issue, fallback used:', aiErr);
      }

      // 3. Update commentary log with timestamps
      const newCommentaryEntry = {
        id: `log-${Date.now()}`,
        text: commentaryText,
        intensity: callIntensity,
        timestamp: formatClock(updatedState.clockSeconds),
        playDetails: `${playType} • ${targetName} • ${lastPlay.yardsGained > 0 ? `+${lastPlay.yardsGained}` : lastPlay.yardsGained} yds`,
      };

      const finalState: GameState = {
        ...updatedState,
        commentaryLog: [...updatedState.commentaryLog, newCommentaryEntry],
      };

      onUpdateGameState(finalState);
    } catch (err) {
      console.error('Play execution error:', err);
    } finally {
      setIsSimulating(false);
    }
  };

  const isLowClock = gameState.clockSeconds <= 30;
  const isGameOver = gameState.gameStatus === 'WON' || gameState.gameStatus === 'LOST';

  return (
    <div className="w-full max-w-7xl mx-auto px-4 py-6 flex flex-col gap-6">
      {/* LED Scoreboard Header */}
      <div className="bg-gradient-to-b from-[#0f172a] to-[#020617] p-4 md:p-6 rounded-b-3xl border-b-4 border-slate-700 relative overflow-hidden shadow-2xl">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-center text-center md:text-left">
          {/* Opponent Defense info */}
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-red-950/80 border border-red-500/40 flex items-center justify-center text-red-400 font-bold shadow">
              <Shield className="w-6 h-6" />
            </div>
            <div>
              <span className="text-[10px] text-red-400 font-bold uppercase tracking-wider block">OPPOSING DEFENSE</span>
              <h4 className="text-base font-extrabold text-white font-display leading-tight">
                {draftState.defense?.team}
              </h4>
              <p className="text-xs text-slate-400">"{draftState.defense?.nickname}"</p>
            </div>
          </div>

          {/* Digital LED Clock */}
          <div className="md:col-span-2 flex flex-col items-center justify-center bg-black/50 border border-slate-800 rounded-2xl p-4 shadow-inner backdrop-blur-sm">
            <span className="text-[10px] font-bold tracking-widest text-slate-400 flex items-center gap-1 mb-1">
              <Clock className="w-3 h-3 text-red-500" /> STADIUM CLOCK
            </span>
            <div className={`text-4xl md:text-6xl font-black tracking-widest mt-1 ${
              isLowClock ? 'led-text animate-pulse' : 'led-text-yellow'
            }`}>
              {formatClock(gameState.clockSeconds)}
            </div>
            <div className="flex items-center gap-6 text-sm font-bold font-mono text-slate-400 mt-2">
              <span className="led-text-yellow text-lg">
                <span className="text-xs text-slate-600">DOWN </span>{gameState.down}
              </span>
              <span className="led-text-yellow text-lg">
                <span className="text-xs text-slate-600">TO GO </span>{gameState.distance}
              </span>
              <span className="led-text text-lg">
                <span className="text-xs text-slate-600">BALL ON </span>{gameState.fieldPosition >= 50 ? `OPP ${100 - gameState.fieldPosition}` : `OWN ${gameState.fieldPosition}`}
              </span>
            </div>
          </div>

          {/* Situation Objective */}
          <div className="bg-emerald-950/40 rounded-xl p-3 border border-emerald-500/30 text-center">
            <span className="text-[10px] text-emerald-400 font-bold uppercase tracking-widest block">TARGET</span>
            <span className="text-xl font-black font-display text-white">75 YARDS TO WIN</span>
            <p className="text-[11px] text-slate-300 mt-0.5">Need Touchdown (0:00 or turnover = Loss)</p>
          </div>
        </div>
      </div>

      {/* Main Interactive Field View */}
      <FieldView
        fieldPosition={gameState.fieldPosition}
        lineOfGain={gameState.lineOfGain}
        lastYardsGained={gameState.playHistory[gameState.playHistory.length - 1]?.yardsGained}
      />

      {/* Main Dashboard Grid: Left Roster | Center Controls | Right Commentary */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Drafted Roster Reference (3 cols) */}
        <div className="lg:col-span-3 broadcast-panel p-5 space-y-4">
          <h3 className="text-xs font-black font-headline text-blue-400 uppercase tracking-widest flex items-center gap-1.5 border-b border-slate-700 pb-3">
            <UserCheck className="w-4 h-4" /> 5-MAN OFFENSIVE SQUAD
          </h3>

          <div className="space-y-2.5">
            {[
              { slot: 'QB', player: draftState.qb, stat: `${draftState.qb?.completionPct}% Comp` },
              { slot: 'RB', player: draftState.rb, stat: `${draftState.rb?.rushYardsPerAtt} YPC` },
              { slot: 'WR1', player: draftState.wr1, stat: `${draftState.wr1?.catchPct}% Catch` },
              { slot: 'WR2', player: draftState.wr2, stat: `${draftState.wr2?.catchPct}% Catch` },
              { slot: 'TE', player: draftState.te, stat: `${draftState.te?.catchPct}% Catch` },
            ].map(({ slot, player, stat }) => (
              <div key={slot} className="bg-stadium-950/80 rounded-xl p-2.5 border border-slate-800/80 flex items-center justify-between text-xs">
                <div>
                  <span className="text-[10px] font-bold font-mono text-emerald-400 mr-2 bg-emerald-950 px-1.5 py-0.5 rounded">
                    {slot}
                  </span>
                  <span className="font-bold text-white">{player?.name}</span>
                </div>
                <span className="text-[11px] font-semibold text-yellow-400">{stat}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Center Column: Play Call Console (5 cols) */}
        <div className="lg:col-span-5 broadcast-panel p-6 flex flex-col justify-between space-y-6">
          <div>
            <div className="flex items-center justify-between border-b border-slate-700 pb-3 mb-5">
              <h3 className="text-sm font-black font-display text-white uppercase tracking-wider flex items-center gap-2 drop-shadow">
                <Flame className="w-4 h-4 text-yellow-400" /> PLAY CALLING CONSOLE
              </h3>
              <span className="text-xs font-headline text-yellow-400 font-bold bg-yellow-950/50 px-2 py-1 rounded-full border border-yellow-700/50">DOWN {gameState.down} OF 4</span>
            </div>

            <div className="space-y-4">
              {/* RUN PLAY BUTTON */}
              <button
                onClick={() => handleExecutePlay('RUN')}
                disabled={isSimulating || isGameOver}
                className="w-full py-4 px-6 broadcast-button-gold font-black text-xl md:text-2xl font-display tracking-widest uppercase disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-between"
              >
                <div className="flex items-center gap-3">
                  <span className="w-9 h-9 rounded-xl bg-slate-950/30 flex items-center justify-center text-xl">🏈</span>
                  <div className="text-left">
                    <div className="text-white text-base leading-tight">RUN THE BALL</div>
                    <div className="text-xs text-emerald-950 font-sans font-bold">Carrier: {draftState.rb?.name}</div>
                  </div>
                </div>
                {isSimulating ? <Loader2 className="w-6 h-6 animate-spin text-slate-950" /> : <ArrowRight className="w-6 h-6" />}
              </button>

              {/* PASS PLAY TARGET SELECTOR */}
              <div className="bg-stadium-950/90 rounded-2xl p-4 border border-slate-800 space-y-3">
                <label className="text-xs font-bold font-mono text-slate-300 block">SELECT RECEIVER TARGET:</label>
                <div className="grid grid-cols-3 gap-2">
                  {(['WR1', 'WR2', 'TE'] as TargetReceiver[]).map((target) => {
                    const targetPlayer =
                      target === 'WR1' ? draftState.wr1 : target === 'WR2' ? draftState.wr2 : draftState.te;

                    return (
                      <button
                        key={target}
                        onClick={() => setSelectedTarget(target)}
                        className={`py-2 px-2 rounded-xl text-xs font-bold transition flex flex-col items-center justify-center border ${
                          selectedTarget === target
                            ? 'bg-yellow-400 text-slate-950 border-yellow-300 font-extrabold shadow'
                            : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
                        }`}
                      >
                        <span>{target}</span>
                        <span className="text-[10px] truncate max-w-full opacity-90">{targetPlayer?.name.split(' ')[1] || targetPlayer?.name}</span>
                      </button>
                    );
                  })}
                </div>

                <button
                onClick={() => handleExecutePlay('PASS')}
                disabled={isSimulating || isGameOver}
                className="w-full py-4 px-6 broadcast-button-blue font-black text-xl md:text-2xl font-display tracking-widest uppercase disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-between"
              >
                  <div className="flex items-center gap-3">
                    <span className="w-9 h-9 rounded-xl bg-slate-950/30 flex items-center justify-center text-xl">🎯</span>
                    <div className="text-left">
                      <div className="text-white text-base leading-tight">PASS PLAY</div>
                      <div className="text-xs text-blue-200 font-sans font-normal">Targeting: {selectedTarget}</div>
                    </div>
                  </div>
                  {isSimulating ? <Loader2 className="w-6 h-6 animate-spin text-white" /> : <ArrowRight className="w-6 h-6 text-white" />}
                </button>
              </div>
            </div>
          </div>

          <div className="text-xs text-slate-400 font-mono text-center bg-stadium-950/60 p-2 rounded-xl border border-slate-800">
            Box-Muller Normal Distribution Yardage Variance Active
          </div>
        </div>

        {/* Right Column: Live Broadcast Commentary Feed (4 cols) */}
        <div className="lg:col-span-4 broadcast-panel p-5 flex flex-col h-[480px]">
          <div className="flex items-center justify-between border-b border-slate-700 pb-3 mb-4">
            <h3 className="text-xs font-black font-headline text-blue-400 uppercase tracking-widest flex items-center gap-2">
              <Radio className="w-4 h-4 text-red-500 animate-pulse" /> LIVE ANNOUNCER BROADCAST
            </h3>
            <span className="text-[10px] text-slate-400">AI COMMENTATOR</span>
          </div>

          <div
            ref={commentaryFeedRef}
            className="flex-1 overflow-y-auto space-y-3 pr-2 scroll-smooth"
          >
            {gameState.commentaryLog.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center p-6 text-slate-500 space-y-2">
                <Radio className="w-8 h-8 opacity-40 animate-pulse" />
                <p className="text-xs font-semibold">The offense breaks the huddle at the 25-yard line.</p>
                <p className="text-[11px] text-slate-600">Select a play call to begin the 2-minute drill broadcast.</p>
              </div>
            ) : (
              gameState.commentaryLog.map((log) => (
                <div
                  key={log.id}
                  className={`rounded-xl p-3 border text-xs space-y-1.5 transition-all animate-fade-in ${
                    log.intensity === 'TOUCHDOWN'
                      ? 'bg-emerald-950/90 border-emerald-400 text-emerald-100 shadow-lg shadow-emerald-950'
                      : log.intensity === 'HIGH'
                      ? 'bg-yellow-950/60 border-yellow-500/50 text-yellow-100'
                      : 'bg-stadium-950/80 border-slate-800 text-slate-200'
                  }`}
                >
                  <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono">
                    <span className="font-bold text-emerald-400">{log.playDetails}</span>
                    <span>Clock: {log.timestamp}</span>
                  </div>
                  <p className="leading-relaxed font-sans">{log.text}</p>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* End Game Victory or Loss Modal */}
      {isGameOver && (
        <EndGameModal
          gameState={gameState}
          draftState={draftState}
          onPlayAgain={onResetGame}
        />
      )}
    </div>
  );
};
