'use client';

import React from 'react';
import { Target, Flag, ShieldAlert } from 'lucide-react';

interface FieldViewProps {
  fieldPosition: number; // 25 to 100
  lineOfGain: number;   // fieldPosition + distance
  lastYardsGained?: number;
}

export const FieldView: React.FC<FieldViewProps> = ({
  fieldPosition,
  lineOfGain,
  lastYardsGained,
}) => {
  // Clamped positions for percentage rendering (0 to 100%)
  const ballPct = Math.min(100, Math.max(0, fieldPosition));
  const gainPct = Math.min(100, Math.max(0, lineOfGain));

  return (
    <div className="w-full bg-[#050505] p-4 md:p-6 brutalist-border border-emerald-500 relative overflow-hidden shadow-[6px_6px_0_0_rgba(16,185,129,0.3)]">
      {/* Field Header info */}
      <div className="flex items-center justify-between mb-3 text-xs md:text-sm font-mono text-emerald-400">
        <div className="flex items-center gap-2">
          <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-ping" />
          <span className="font-semibold text-emerald-300">FIELD POSITION:</span>
          <span className="font-bold text-white bg-emerald-950/80 px-2.5 py-1 rounded-md border border-emerald-500/40">
            {fieldPosition >= 50 ? `Opponent ${100 - fieldPosition}` : `Own ${fieldPosition}`}-yd line
          </span>
        </div>
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-1.5 text-blue-400">
            <span className="w-3 h-3 bg-blue-500 rounded-sm shadow-sm shadow-blue-500" />
            <span>Line of Scrimmage</span>
          </div>
          <div className="flex items-center gap-1.5 text-yellow-400">
            <span className="w-3 h-3 bg-yellow-400 rounded-sm shadow-sm shadow-yellow-400" />
            <span>Line to Gain</span>
          </div>
        </div>
      </div>

      {/* The 100-Yard Field Visual Container */}
      <div className="relative w-full h-32 md:h-40 brutalist-border border-slate-700 overflow-hidden flex bg-[#0a0a0a]">
        {/* Own End Zone (Left) */}
        <div className="w-[8%] bg-red-900 border-r-4 border-red-500 flex items-center justify-center select-none shadow-[inset_0_0_20px_rgba(0,0,0,0.8)] z-10">
          <span className="rotate-90 text-[10px] md:text-xs font-black font-display tracking-widest text-white shadow-black drop-shadow-md">
            ENDZONE
          </span>
        </div>

        {/* The Field Grid (Yards 0 to 100) */}
        <div className="relative flex-1 turf-gradient flex flex-col justify-between py-2 shadow-[inset_0_0_20px_rgba(0,0,0,0.8)]">
          {/* Turf Hash Lines Background pattern */}
          <div className="absolute inset-0 bg-[linear-gradient(to_right,#10b98115_1px,transparent_1px)] bg-[size:2.5%_100%] pointer-events-none" />

          {/* Major Yard Lines: 10, 20, 30, 40, 50, 40, 30, 20, 10 */}
          <div className="absolute inset-0 flex justify-between px-2 pointer-events-none">
            {[10, 20, 30, 40, 50, 40, 30, 20, 10].map((yard, idx) => (
              <div key={idx} className="h-full flex flex-col justify-between items-center opacity-30">
                <span className="text-[9px] md:text-xs font-bold font-mono text-emerald-200">{yard}</span>
                <div className="w-[1px] h-full bg-emerald-400/40 my-1" />
                <span className="text-[9px] md:text-xs font-bold font-mono text-emerald-200">{yard}</span>
              </div>
            ))}
          </div>

          {/* Line of Scrimmage (Blue) */}
          <div
            className="absolute top-0 bottom-0 w-1 bg-blue-400 z-10 transition-all duration-700 ease-out shadow-[0_0_12px_#60a5fa]"
            style={{ left: `${ballPct}%` }}
          >
            <div className="absolute -top-3 -translate-x-1/2 bg-blue-600 text-white text-[9px] font-bold px-1.5 py-0.5 rounded shadow">
              {fieldPosition}
            </div>
          </div>

          {/* Line to Gain (Yellow) */}
          {gainPct <= 100 && (
            <div
              className="absolute top-0 bottom-0 w-1 bg-yellow-400 z-10 transition-all duration-700 ease-out shadow-[0_0_12px_#facc15]"
              style={{ left: `${gainPct}%` }}
            >
              <div className="absolute -bottom-3 -translate-x-1/2 bg-yellow-500 text-slate-950 text-[9px] font-bold px-1.5 py-0.5 rounded shadow">
                1st Down
              </div>
            </div>
          )}

          {/* Football Ball Position Marker */}
          <div
            className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 z-20 transition-all duration-700 ease-out"
            style={{ left: `${ballPct}%` }}
          >
            <div className="relative group">
              <div className="w-7 h-7 md:w-9 md:h-9 bg-amber-600 rounded-full border-2 border-amber-200 shadow-lg shadow-amber-500/50 flex items-center justify-center animate-bounce">
                <span className="text-xs md:text-base">🏈</span>
              </div>
              {lastYardsGained !== undefined && (
                <div className={`absolute -top-7 left-1/2 -translate-x-1/2 text-xs font-extrabold px-2 py-0.5 rounded shadow-lg whitespace-nowrap animate-fade-in ${
                  lastYardsGained > 0 ? 'bg-emerald-500 text-slate-950' : lastYardsGained < 0 ? 'bg-red-500 text-white' : 'bg-slate-700 text-white'
                }`}>
                  {lastYardsGained > 0 ? `+${lastYardsGained} yds` : `${lastYardsGained} yds`}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Target Touchdown End Zone (Right) */}
        <div className="w-[12%] bg-emerald-700 border-l-4 border-emerald-400 flex flex-col items-center justify-center select-none relative overflow-hidden shadow-[inset_0_0_20px_rgba(0,0,0,0.8)] z-10">
          <Flag className="w-5 h-5 text-yellow-400 mb-1 z-10 drop-shadow-md" />
          <span className="rotate-90 text-[10px] md:text-xs font-black font-display tracking-widest text-white z-10 drop-shadow-md">
            TOUCHDOWN
          </span>
        </div>
      </div>
    </div>
  );
};
