'use client';

import { useEffect, useState } from 'react';
import { animate, motion, AnimatePresence } from 'framer-motion';
import { Defense } from '@/types/game';
import { formatClock, ordinal, yardLineLabel } from '@/lib/gameEngine';

interface ScorebugProps {
  defense: Defense;
  scoreYou: number;
  scoreThem: number;
  clockFrom: number;
  clockTo: number;
  clockDuration: number; // seconds to tick from -> to (0 = jump)
  down: number;
  distance: number;
  fieldPosition: number;
  goalToGo: boolean;
}

/** Ticks the game clock down over the length of the play animation. */
function useTickingClock(from: number, to: number, duration: number) {
  const [value, setValue] = useState(to);
  useEffect(() => {
    if (duration <= 0 || from === to) {
      setValue(to);
      return;
    }
    const controls = animate(from, to, { duration, ease: 'linear', onUpdate: (v) => setValue(Math.ceil(v)) });
    return () => controls.stop();
  }, [from, to, duration]);
  return value;
}

function Flip({ value, className }: { value: string | number; className?: string }) {
  return (
    <span className={`relative inline-block overflow-hidden align-bottom ${className}`}>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span key={String(value)} className="block" initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '-100%' }} transition={{ type: 'spring', stiffness: 380, damping: 30 }}>
          {value}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

export function Scorebug(p: ScorebugProps) {
  const clock = useTickingClock(p.clockFrom, p.clockTo, p.clockDuration);
  const danger = clock <= 30;
  return (
    <div className="plate flex items-stretch overflow-hidden bg-stands-900/95 shadow-2xl backdrop-blur" role="status" aria-label="Scoreboard">
      <div className="flex flex-col justify-center bg-stands-700 px-3 py-1.5 md:px-4">
        <span className="type-label text-[10px] text-chalk-dim">You</span>
        <Flip value={p.scoreYou} className="type-display text-3xl text-chalk md:text-4xl" />
      </div>
      <div className="flex flex-col justify-center px-3 py-1.5 md:px-4" style={{ background: p.defense.color }}>
        <span className="type-label text-[10px] text-white/90">{p.defense.abbr}</span>
        <Flip value={p.scoreThem} className="type-display text-3xl text-white md:text-4xl" />
      </div>
      <div className="flex flex-col justify-center px-3 py-1.5 md:px-5">
        <span className="type-label text-[10px] text-chalk-dim">4th</span>
        <motion.span
          className={`type-display text-3xl tabular-nums md:text-4xl ${danger ? 'text-def' : 'text-fd'}`}
          animate={danger ? { opacity: [1, 0.55, 1] } : { opacity: 1 }}
          transition={danger ? { duration: 0.8, repeat: Infinity } : undefined}
        >
          {formatClock(clock)}
        </motion.span>
      </div>
      <div className="flex flex-col justify-center bg-fd px-3 py-1.5 text-stands-900 md:px-4">
        <span className="type-label text-[10px]">{yardLineLabel(p.fieldPosition)}</span>
        <Flip value={`${ordinal(p.down)} & ${p.goalToGo ? 'Goal' : p.distance}`} className="font-cond text-xl font-black md:text-2xl" />
      </div>
    </div>
  );
}
