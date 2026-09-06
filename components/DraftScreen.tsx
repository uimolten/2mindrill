'use client';

import React, { useState, useEffect } from 'react';
import { Player, Defense, DraftState, DraftSlotKey, Position } from '@/types/game';
import { Shield, Sparkles, User, RefreshCw, Trophy, ChevronRight, Zap, Award } from 'lucide-react';

interface DraftScreenProps {
  draftState: DraftState;
  onUpdateDraft: (newDraftState: DraftState) => void;
  onStartGame: () => void;
  onResetDraft: () => void;
}

const SLOT_CONFIG: { key: DraftSlotKey; position: Position; label: string; icon: string }[] = [
  { key: 'qb', position: 'QB', label: 'Quarterback (QB)', icon: '🎯' },
  { key: 'rb', position: 'RB', label: 'Running Back (RB)', icon: '⚡' },
  { key: 'wr1', position: 'WR1', label: 'Wide Receiver 1 (WR1)', icon: '🚀' },
  { key: 'wr2', position: 'WR2', label: 'Wide Receiver 2 (WR2)', icon: '🔥' },
  { key: 'te', position: 'TE', label: 'Tight End (TE)', icon: '💪' },
];

export const DraftScreen: React.FC<DraftScreenProps> = ({
  draftState,
  onUpdateDraft,
  onStartGame,
  onResetDraft,
}) => {
  const [activeSlot, setActiveSlot] = useState<DraftSlotKey | null>(null);
  const [candidates, setCandidates] = useState<Player[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [slotCandidates, setSlotCandidates] = useState<Record<string, Player[]>>({});

  // Reset slot candidates if draft state is cleared completely
  useEffect(() => {
    const hasAnyDrafted = Boolean(
      draftState.qb || draftState.rb || draftState.wr1 || draftState.wr2 || draftState.te || draftState.defense
    );
    if (!hasAnyDrafted) {
      setSlotCandidates({});
    }
  }, [draftState]);

  // Initialize boss defense if not already set
  useEffect(() => {
    if (!draftState.defense) {
      fetch('/api/draft-pool')
        .then((res) => res.json())
        .then((data) => {
          if (data.success && data.defense) {
            onUpdateDraft({ ...draftState, defense: data.defense });
          }
        })
        .catch(() => { });
    }
  }, [draftState, onUpdateDraft]);

  const [rollNames, setRollNames] = useState<string[]>(['', '', '']);

  useEffect(() => {
    if (loading) {
      const MOCK_NAMES = ['Manning', 'Brady', 'Peterson', 'Moss', 'Johnson', 'Gronkowski', 'Gonzalez', 'Tomlinson', 'Faulk', 'Owens', 'Harrison', 'Brees', 'Rodgers', 'Mahomes', 'Henry', 'McCaffrey', 'Kupp', 'Jefferson', 'Kelce', 'Kittle'];
      const interval = setInterval(() => {
        setRollNames([
          MOCK_NAMES[Math.floor(Math.random() * MOCK_NAMES.length)],
          MOCK_NAMES[Math.floor(Math.random() * MOCK_NAMES.length)],
          MOCK_NAMES[Math.floor(Math.random() * MOCK_NAMES.length)],
        ]);
      }, 40); // Faster flashing for pack opening feel
      return () => clearInterval(interval);
    }
  }, [loading]);

  const handleRollSlot = async (slotKey: DraftSlotKey, position: Position) => {
    setActiveSlot(slotKey);
    setError(null);

    // If candidates were already rolled for this slot in current draft, reuse them
    if (slotCandidates[slotKey] && slotCandidates[slotKey].length > 0) {
      setCandidates(slotCandidates[slotKey]);
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const res = await fetch(`/api/draft-pool?position=${position}`);
      const data = await res.json();

      // Artificial delay for the rolling animation to feel satisfying
      setTimeout(() => {
        if (data.success) {
          setCandidates(data.candidates);
          setSlotCandidates((prev) => ({
            ...prev,
            [slotKey]: data.candidates,
          }));
        } else {
          setError('Failed to fetch draft pool choices.');
        }
        setLoading(false);
      }, 1200);
    } catch (err: any) {
      setError(err.message || 'Error fetching candidates.');
      setLoading(false);
    }
  };

  const handleSelectPlayer = (player: Player) => {
    if (!activeSlot) return;

    const nextState: DraftState = {
      ...draftState,
      [activeSlot]: player,
    };

    // Check if all slots filled
    const isAllFilled = Boolean(
      nextState.qb && nextState.rb && nextState.wr1 && nextState.wr2 && nextState.te && nextState.defense
    );

    nextState.isComplete = isAllFilled;
    onUpdateDraft(nextState);
    setActiveSlot(null);
    setCandidates([]);
  };

  const handleRerollDefense = async () => {
    try {
      const res = await fetch('/api/draft-pool');
      const data = await res.json();
      if (data.success && data.defense) {
        onUpdateDraft({
          defense: data.defense,
          isComplete: false,
          qb: null,
          rb: null,
          wr1: null,
          wr2: null,
          te: null,
        });
        setActiveSlot(null);
        setCandidates([]);
        setSlotCandidates({});
      }
    } catch (e) { }
  };

  const handleResetDraft = () => {
    setSlotCandidates({});
    setActiveSlot(null);
    setCandidates([]);
    onResetDraft();
  };

  const isDraftComplete = Boolean(
    draftState.qb && draftState.rb && draftState.wr1 && draftState.wr2 && draftState.te
  );

  return (
    <div className="w-full max-w-6xl mx-auto px-4 py-6 flex flex-col gap-8">
      {/* Header Banner */}
      <div className="text-center space-y-3">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-500/10 border border-blue-500/30 text-blue-400 text-xs font-semibold tracking-wider uppercase shadow-inner">
          <Zap className="w-3.5 h-3.5" /> PHASE 1: DRAFT YOUR 5-MAN OFFENSIVE SQUAD
        </div>
        <h1 className="text-3xl md:text-5xl font-black font-display tracking-tight text-white uppercase drop-shadow-md">
          2-MINUTE <span className="text-transparent bg-clip-text bg-gradient-to-b from-yellow-300 to-yellow-600 drop-shadow">DRILL</span>
        </h1>
        <p className="text-slate-400 text-sm md:text-base max-w-2xl mx-auto">
          You are trailing by 4 points with 2:00 on the clock at your own 25-yard line. Assemble your dream historical offensive lineup to slice through an elite defense!
        </p>
      </div>

      {/* Boss Defense Card Preview */}
      {draftState.defense && (
        <div className="broadcast-panel p-5 md:p-6 relative overflow-hidden">
          <div className="absolute top-0 right-0 w-64 h-64 bg-[url('data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI4IiBoZWlnaHQ9IjgiPjxwYXRoIGQ9Ik0wIDBMOCA4TTAgOEw4IDAiIHN0cm9rZT0iI2ZmMDAwMDIyIiBzdHJva2Utd2lkdGg9IjEiLz48L3N2Zz4=')] opacity-20 pointer-events-none mix-blend-overlay" />
          <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4 relative z-10">
            <div className="flex items-center gap-4">
              <div className="w-14 h-14 md:w-16 md:h-16 bg-gradient-to-br from-red-500 to-red-700 rounded-2xl flex items-center justify-center shadow-lg border border-red-400">
                <Shield className="w-8 h-8 text-white drop-shadow" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-red-400 uppercase tracking-widest bg-red-950/80 px-2 py-0.5 rounded border border-red-500/30">
                    OPPOSING DEFENSE
                  </span>
                  <span className="text-xs text-slate-400">({draftState.defense.year})</span>
                </div>
                <h3 className="text-xl md:text-2xl font-black font-display text-white mt-0.5">
                  {draftState.defense.team} <span className="text-red-400">"{draftState.defense.nickname}"</span>
                </h3>
                <p className="text-xs md:text-sm text-slate-300 mt-1 max-w-xl">
                  {draftState.defense.description}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 self-end md:self-center">
              <div className="bg-slate-950 border-2 border-slate-800 px-4 py-2 text-center shadow-[2px_2px_0_0_#1e293b]">
                <span className="text-[10px] text-slate-400 block font-bold tracking-widest">DVOA RATING</span>
                <span className="text-xl led-text text-red-500">{draftState.defense.dvoaRating * 100}%</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 5-Man Roster Draft Slots */}
      <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
        {SLOT_CONFIG.map(({ key, position, label, icon }) => {
          const player = draftState[key];
          
          let cardColorClass = 'mut-card-empty';
          if (player) {
            if (position.includes('QB')) cardColorClass = 'mut-card-qb';
            else if (position.includes('RB')) cardColorClass = 'mut-card-rb';
            else if (position.includes('WR')) cardColorClass = 'mut-card-wr';
            else if (position.includes('TE')) cardColorClass = 'mut-card-te';
          }

          return (
            <div
              key={key}
              className={`mut-card min-h-[300px] flex flex-col ${cardColorClass} ${
                player ? 'hover:scale-[1.02] shadow-[0_0_20px_rgba(0,0,0,0.5)]' : 'opacity-80 hover:opacity-100 hover:border-slate-500'
              }`}
            >
              <div className="mut-card-inner">
                {/* Top Section */}
                <div className="flex items-center justify-between p-3 z-20 relative">
                  <span className={`text-sm font-black font-headline flex items-center gap-1.5 drop-shadow ${player ? 'text-white' : 'text-slate-400'}`}>
                    <span>{icon}</span> {position}
                  </span>
                </div>

                {/* Middle Content */}
                {player ? (
                  <>
                    <div className="absolute inset-0 flex flex-col justify-end pointer-events-none opacity-90 overflow-hidden">
                      {player.avatarUrl ? (
                        <img 
                          src={player.avatarUrl} 
                          alt={player.name} 
                          className="w-full h-[85%] object-cover object-bottom transition-transform duration-500 scale-[1.1]"
                          style={{ WebkitMaskImage: 'linear-gradient(to top, transparent 10%, black 50%)' }}
                        />
                      ) : (
                        <div className="flex justify-center items-end h-[85%]">
                          <User className="w-32 h-32 text-white/20 mb-[-20px]" />
                        </div>
                      )}
                    </div>
                    <div className="flex-1 flex flex-col justify-end p-3 space-y-2 relative z-10">
                      <div className="mb-1">
                        <h4 className="text-xl font-extrabold text-white leading-none font-display drop-shadow-lg">{player.name}</h4>
                        <p className="text-[11px] text-white/90 font-bold tracking-wider mt-1 drop-shadow-md">{player.team} | {player.year}</p>
                      </div>

                      <div className="bg-black/60 rounded-lg p-2.5 border border-white/10 space-y-1 backdrop-blur-md">
                      {position === 'QB' && (
                        <div className="flex justify-between text-xs">
                          <span className="text-white/60">Comp / YPA:</span>
                          <span className="font-bold text-white">{player.completionPct}% | {player.passYardsPerAtt}</span>
                        </div>
                      )}
                      {position === 'RB' && (
                        <div className="flex justify-between text-xs">
                          <span className="text-white/60">Rush YPC:</span>
                          <span className="font-bold text-white">{player.rushYardsPerAtt}</span>
                        </div>
                      )}
                      {(position === 'WR1' || position === 'WR2' || position === 'TE') && (
                        <div className="flex justify-between text-xs">
                          <span className="text-white/60">Catch %:</span>
                          <span className="font-bold text-white">{player.catchPct}%</span>
                        </div>
                      )}
                      {player.accolades && (
                        <p className="text-[9px] text-yellow-300/90 italic pt-1 border-t border-white/10 leading-tight">
                          {player.accolades}
                        </p>
                      )}
                    </div>
                    </div>
                  </>
                ) : (
                  <div className="flex-1 flex flex-col items-center justify-center space-y-2 p-4 text-center">
                    <div className="w-14 h-14 rounded-full bg-slate-900/80 border border-slate-700 flex items-center justify-center text-slate-500 shadow-inner">
                      <User className="w-8 h-8" />
                    </div>
                    <p className="text-xs font-bold text-slate-500 uppercase">Draft {position}</p>
                  </div>
                )}

                {/* Bottom Action Button */}
                <div className="p-2 w-full mt-auto">

                  <button
                    onClick={() => handleRollSlot(key, position)}
                    className={`w-full py-2.5 px-3 font-black uppercase tracking-widest text-xs flex items-center justify-center gap-1.5 rounded-lg transition-all ${
                      player
                        ? 'bg-black/50 text-white hover:bg-black/70 border border-white/20'
                        : 'bg-gradient-to-b from-blue-500 to-blue-700 text-white hover:from-blue-400 hover:to-blue-600 border border-blue-400 shadow-lg'
                    }`}
                  >
                {player ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5" /> Swap Player
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" /> Roll {position}
                  </>
                )}
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Candidate Selector Modal */}
      {activeSlot && (
        <div className="fixed inset-0 z-50 bg-stadium-950/80 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-stadium-900 border border-emerald-500/40 rounded-3xl p-6 max-w-2xl w-full shadow-2xl space-y-6 animate-scale-up">
            <div className="flex items-center justify-between border-b border-slate-800 pb-4">
              <div>
                <h3 className="text-xl font-extrabold text-white font-display">
                  Select Your {SLOT_CONFIG.find((s) => s.key === activeSlot)?.label}
                </h3>
                <p className="text-xs text-slate-400">Choose 1 of the 3 randomly generated historical stars</p>
              </div>
              <button
                onClick={() => setActiveSlot(null)}
                className="text-slate-400 hover:text-white text-sm bg-slate-800 px-3 py-1.5 rounded-lg border border-slate-700"
              >
                Close
              </button>
            </div>

            {loading ? (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {[0, 1, 2].map((i) => (
                  <div
                    key={i}
                    className="mut-card mut-card-empty min-h-[250px] animate-flash-strobe"
                  >
                    <div className="mut-card-inner flex flex-col justify-center items-center">
                      <h4 className="text-2xl md:text-3xl font-black text-white font-display text-center uppercase tracking-wider">
                        {rollNames[i]}
                      </h4>
                    </div>
                  </div>
                ))}
              </div>
            ) : error ? (
              <div className="py-8 text-center text-red-400 text-sm">{error}</div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {candidates.map((player, index) => {
                  let cardColorClass = 'mut-card-empty';
                  if (player.position.includes('QB')) cardColorClass = 'mut-card-qb';
                  else if (player.position.includes('RB')) cardColorClass = 'mut-card-rb';
                  else if (player.position.includes('WR')) cardColorClass = 'mut-card-wr';
                  else if (player.position.includes('TE')) cardColorClass = 'mut-card-te';

                  return (
                    <div
                      key={player.id}
                      onClick={() => handleSelectPlayer(player)}
                      className={`mut-card ${cardColorClass} min-h-[300px] cursor-pointer hover:scale-[1.05] shadow-2xl animate-reveal-card`}
                      style={{ animationDelay: `${index * 0.15}s` }}
                    >
                      <div className="mut-card-inner">
                        <div className="flex justify-between items-start p-3 z-20 relative">
                          <span className="text-sm font-black text-white font-headline drop-shadow">
                            {player.position}
                          </span>
                        </div>
                        
                        <div className="absolute inset-0 flex flex-col justify-end pointer-events-none opacity-90 overflow-hidden">
                          {player.avatarUrl ? (
                            <img 
                              src={player.avatarUrl} 
                              alt={player.name} 
                              className="w-full h-[85%] object-cover object-bottom transition-transform duration-500 scale-[1.1]"
                              style={{ WebkitMaskImage: 'linear-gradient(to top, transparent 10%, black 50%)' }}
                            />
                          ) : (
                            <div className="flex justify-center items-end h-[85%]">
                              <User className="w-32 h-32 text-white/20 mb-[-20px]" />
                            </div>
                          )}
                        </div>

                        <div className="flex-1 flex flex-col justify-end p-3 space-y-2 relative z-10">
                          <div className="mb-1">
                            <h4 className="text-xl font-extrabold text-white leading-none font-display drop-shadow-lg">{player.name}</h4>
                            <p className="text-[11px] text-white/90 font-bold tracking-wider mt-1 drop-shadow-md">{player.team} | {player.year}</p>
                          </div>
                          
                          <div className="bg-black/60 rounded-lg p-2 border border-white/10 text-xs space-y-1 backdrop-blur-md">
                            {player.position === 'QB' && (
                              <>
                                <div className="flex justify-between"><span className="text-white/60">Pass YPA:</span><span className="font-bold text-white">{player.passYardsPerAtt}</span></div>
                                <div className="flex justify-between"><span className="text-white/60">Comp %:</span><span className="font-bold text-white">{player.completionPct}%</span></div>
                              </>
                            )}
                            {player.position === 'RB' && (
                              <div className="flex justify-between"><span className="text-white/60">Rush YPC:</span><span className="font-bold text-white">{player.rushYardsPerAtt}</span></div>
                            )}
                            {(player.position.includes('WR') || player.position === 'TE') && (
                              <div className="flex justify-between"><span className="text-white/60">Catch %:</span><span className="font-bold text-white">{player.catchPct}%</span></div>
                            )}
                            {player.accolades && (
                              <p className="text-[9px] text-yellow-300/90 italic pt-1 border-t border-white/10 leading-tight">
                                {player.accolades}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="p-2 relative z-20">
                          <button className="w-full py-2 bg-black/70 text-white font-black text-xs rounded-lg transition border border-white/20 hover:bg-black/90 shadow-lg">
                            Draft Player
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Launch Button & Reset Draft */}
      <div className="flex flex-col md:flex-row items-center justify-center gap-4 pt-4">
        <button
          onClick={onStartGame}
          disabled={!isDraftComplete}
          className={`w-full md:w-auto px-12 py-5 font-black text-2xl md:text-3xl font-display tracking-widest uppercase ${
            isDraftComplete
              ? 'broadcast-button-gold cursor-pointer'
              : 'bg-slate-800 text-slate-500 border border-slate-700 rounded-full cursor-not-allowed shadow-inner'
          }`}
        >
          {isDraftComplete ? (
            <span className="flex items-center justify-center gap-3">
              <Trophy className="w-6 h-6" /> START 2-MINUTE DRILL <ChevronRight className="w-6 h-6" />
            </span>
          ) : (
            'DRAFT ALL 5 POSITIONS TO START'
          )}
        </button>

        <button
          onClick={handleResetDraft}
          className="text-xs font-bold font-headline uppercase tracking-widest text-slate-400 hover:text-white bg-slate-800 hover:bg-red-600 px-6 py-4 rounded-full transition border border-slate-700 shadow flex items-center gap-2"
        >
          <RefreshCw className="w-4 h-4" /> ABANDON DRAFT
        </button>
      </div>
    </div>
  );
};
