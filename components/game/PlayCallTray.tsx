'use client';

import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { DraftState, GameState, TargetReceiver } from '@/types/game';
import { situationalCompletionProbability, isDesperationSituation, isHailMarySituation, receiverForSlot } from '@/lib/gameEngine';
import { tick } from '@/lib/sound';
import type { CallId, Evaluation } from '@/lib/simulation';
import { fmtPct } from './WinProbability';

export type PlayCall = { type: 'RUN' } | { type: 'PASS'; slot: TargetReceiver };

interface PlayDef {
  id: string;
  name: string;
  call: PlayCall;
  route: string; // SVG path for the highlighted route
  hotkey: string;
}

const PLAYS: PlayDef[] = [
  { id: 'run', name: 'Inside zone', call: { type: 'RUN' }, route: 'M68 72 C 70 62, 62 56, 60 44 L 56 16', hotkey: '1' },
  { id: 'wr1', name: 'Post', call: { type: 'PASS', slot: 'WR1' }, route: 'M14 52 L 14 26 L 42 8', hotkey: '2' },
  { id: 'wr2', name: 'Deep out', call: { type: 'PASS', slot: 'WR2' }, route: 'M100 54 L 100 22 L 116 22', hotkey: '3' },
  { id: 'te', name: 'Seam', call: { type: 'PASS', slot: 'TE' }, route: 'M82 52 L 84 8', hotkey: '4' },
];

const callIdOf = (c: PlayCall): CallId => (c.type === 'RUN' ? 'RUN' : c.slot);

const DOTS: [number, number][] = [[48, 52], [54, 52], [60, 52], [66, 52], [72, 52], [60, 64], [68, 72], [14, 52], [82, 52], [100, 54]];

function PlayArt({ route, active }: { route: string; active: boolean }) {
  return (
    <svg viewBox="0 0 120 84" className="h-full w-full" aria-hidden>
      <rect width="120" height="84" fill="#1E6B3A" />
      {[16, 32].map((y) => <line key={y} x1="0" x2="120" y1={y} y2={y} stroke="#F2F0E6" strokeOpacity=".18" />)}
      <line x1="0" x2="120" y1="48" y2="48" stroke="#2F80FF" strokeWidth="2" />
      {DOTS.map(([x, y], i) => <circle key={i} cx={x} cy={y} r="3.2" fill="#F2F0E6" />)}
      <motion.path
        d={route}
        fill="none"
        stroke="#FFD400"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
        initial={false}
        animate={{ pathLength: active ? [0, 1] : 1, opacity: 1 }}
        transition={{ duration: active ? 0.55 : 0, ease: 'easeOut' }}
      />
    </svg>
  );
}

interface PlayCallTrayProps {
  draftState: DraftState;
  gameState: GameState;
  disabled: boolean;
  onCall: (call: PlayCall) => void;
  /** Monte Carlo result for this snap, if it's ready. */
  analytics?: Evaluation | null;
  /** The call the offensive coordinator recommended. */
  ocPick?: CallId | null;
}

export function PlayCallTray({ draftState, gameState, disabled, onCall, analytics, ocPick }: PlayCallTrayProps) {
  const [hover, setHover] = useState<string | null>(null);
  const d = draftState.defense!;
  const hailMary = isHailMarySituation(gameState);
  const deep = !hailMary && isDesperationSituation(gameState);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (disabled || e.metaKey || e.ctrlKey) return;
      const play = PLAYS.find((p) => p.hotkey === e.key);
      if (play) onCall(play.call);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [disabled, onCall]);

  const meta = (p: PlayDef) => {
    if (p.call.type === 'RUN') {
      const rb = draftState.rb!;
      return { who: rb.name, odds: `Avg ${(rb.rushYardsPerAtt * d.runDefRating).toFixed(1)} yds`, clock: 'Clock runs' };
    }
    const rec = receiverForSlot(draftState, p.call.slot)!;
    const pct = Math.min(99, situationalCompletionProbability(draftState.qb!, rec, d, gameState));
    return { who: rec.name, odds: `${Math.round(pct)}% to connect`, clock: 'Stops clock if incomplete' };
  };

  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4" role="group" aria-label="Call a play">
      {PLAYS.map((p, i) => {
        const m = meta(p);
        const active = hover === p.id;
        const isPass = p.call.type === 'PASS';
        const id = callIdOf(p.call);
        const sim = analytics?.calls.find((c) => c.call === id);
        const modelPick = analytics?.best === id && !disabled;
        const oc = ocPick === id && !disabled;
        return (
          <motion.button
            key={p.id}
            type="button"
            disabled={disabled}
            onClick={() => onCall(p.call)}
            onMouseEnter={() => { setHover(p.id); if (!disabled) tick(2600); }}
            onMouseLeave={() => setHover(null)}
            onFocus={() => setHover(p.id)}
            onBlur={() => setHover(null)}
            initial={{ y: 40, opacity: 0 }}
            animate={{ y: disabled ? 14 : 0, opacity: disabled ? 0.45 : 1 }}
            whileHover={disabled ? undefined : { y: -8 }}
            whileTap={disabled ? undefined : { scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 400, damping: 28, delay: disabled ? 0 : i * 0.04 }}
            className={`plate group relative flex flex-col bg-stands-700 p-2.5 text-left transition-shadow disabled:cursor-not-allowed ${active && !disabled ? 'shadow-[0_0_0_2px_#FF6A13,0_12px_30px_-8px_rgba(255,106,19,.6)]' : oc ? 'shadow-[0_0_0_2px_#FFD400,0_10px_28px_-8px_rgba(255,212,0,.55)]' : 'shadow-[0_0_0_1px_rgba(255,255,255,.08)]'}`}
            aria-label={`${p.name}: ${isPass ? 'pass to' : 'hand off to'} ${m.who}. ${m.odds}.${sim ? ` ${Math.round(sim.wp * 100)}% win probability.` : ''}${oc ? ' Coordinator pick.' : ''} Hotkey ${p.hotkey}`}
          >
            <div className="relative aspect-[120/84] w-full overflow-hidden">
              <PlayArt route={p.route} active={active} />
              <span className="absolute left-1 top-1 grid h-6 w-6 place-items-center bg-stands-900/85 font-cond text-sm font-black text-fd">{p.hotkey}</span>
              {isPass && (hailMary || deep) && (
                <span className="absolute right-1 top-1 bg-def px-1.5 py-0.5 font-cond text-[11px] font-black uppercase text-white">{hailMary ? 'Hail Mary' : 'Deep shot'}</span>
              )}
              {(oc || modelPick) && (
                <motion.span
                  initial={{ scale: 0.6, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  className={`absolute bottom-1 right-1 px-1.5 py-0.5 font-cond text-[11px] font-black ${oc ? 'bg-fd text-stands-900' : 'bg-stands-900/85 text-fd'}`}
                >
                  {oc ? 'OC call' : 'Model pick'}
                </motion.span>
              )}
            </div>
            <div className="mt-2 flex items-baseline justify-between gap-2">
              <span className="type-button text-xl text-chalk">{p.name}</span>
              <span className="font-cond text-xs font-bold text-pylon">{isPass ? 'Pass' : 'Run'}</span>
            </div>
            <div className="truncate font-cond text-sm font-semibold text-chalk-dim">{m.who}</div>
            <div className="mt-1 flex items-center justify-between gap-2 font-cond text-sm">
              <span className="font-bold text-fd">{m.odds}</span>
              {sim ? (
                <span className="font-semibold text-chalk" title={`Win probability if you call this, from ${sim.n.toLocaleString()} simulated drives (±${(sim.se * 196).toFixed(1)} pts at 95%)`}>
                  Win {fmtPct(sim.wp)}%
                </span>
              ) : (
                <span className="h-3 w-12 animate-pulse bg-white/10" aria-hidden />
              )}
            </div>
          </motion.button>
        );
      })}
    </div>
  );
}
