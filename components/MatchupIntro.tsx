'use client';

import { useEffect } from 'react';
import { motion } from 'framer-motion';
import { DraftState, Player } from '@/types/game';
import { PlayerCard } from './ui/PlayerCard';
import { crowd, thud, whistle } from '@/lib/sound';

const DURATION_MS = 4600;

export function MatchupIntro({ draftState, onDone }: { draftState: DraftState; onDone: () => void }) {
  const d = draftState.defense!;
  const roster = [draftState.wr1, draftState.qb, draftState.rb, draftState.te, draftState.wr2].filter(Boolean) as Player[];
  const ovr = Math.round(roster.reduce((a, p) => a + (p.ovr ?? 70), 0) / roster.length);

  useEffect(() => {
    const timers = [
      setTimeout(() => thud(60, 0.7), 900),
      setTimeout(() => crowd(0.5, 2.6), 1000),
      setTimeout(() => whistle(0.4), DURATION_MS - 700),
      setTimeout(onDone, DURATION_MS),
    ];
    const skip = (e: KeyboardEvent) => (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape') && onDone();
    window.addEventListener('keydown', skip);
    return () => {
      timers.forEach(clearTimeout);
      window.removeEventListener('keydown', skip);
    };
  }, [onDone]);

  return (
    <motion.div
      className="fixed inset-0 z-50 overflow-hidden bg-stands-950"
      onClick={onDone}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, x: [0, 0, -12, 10, -6, 0] }}
      exit={{ opacity: 0, scale: 1.08, transition: { duration: 0.4 } }}
      transition={{ x: { delay: 0.9, duration: 0.4 }, opacity: { duration: 0.2 } }}
      role="dialog"
      aria-label="Matchup"
    >
      {/* Offense half */}
      <motion.div
        className="absolute inset-0 bg-gradient-to-br from-los via-stands-700 to-stands-900"
        style={{ clipPath: 'polygon(0 0, 58% 0, 42% 100%, 0 100%)' }}
        initial={{ x: '-100%' }}
        animate={{ x: 0 }}
        transition={{ duration: 0.5, ease: [0.7, 0, 0.2, 1] }}
      />
      {/* Defense half */}
      <motion.div
        className="absolute inset-0"
        style={{ clipPath: 'polygon(58% 0, 100% 0, 100% 100%, 42% 100%)', background: `linear-gradient(225deg, ${d.color}, #E2213B 45%, #3a0710)` }}
        initial={{ x: '100%' }}
        animate={{ x: 0 }}
        transition={{ duration: 0.5, ease: [0.7, 0, 0.2, 1], delay: 0.1 }}
      />
      {/* Seam flash */}
      <motion.div
        className="absolute inset-0 bg-white"
        style={{ clipPath: 'polygon(57.6% 0, 58.4% 0, 42.4% 100%, 41.6% 100%)' }}
        initial={{ opacity: 0 }}
        animate={{ opacity: [0, 1, 0.6] }}
        transition={{ delay: 0.55, duration: 0.3 }}
      />

      {/* Offense side */}
      <div className="absolute left-[4%] top-1/2 -translate-y-1/2">
        <motion.p initial={{ opacity: 0, x: -40 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.6 }} className="font-cond text-xl font-bold text-chalk/80">
          Your offense · {ovr} OVR
        </motion.p>
        <div className="mt-4 hidden h-[200px] w-[560px] md:block">
          {roster.map((p, i) => (
            <motion.div
              key={p.id}
              className="absolute"
              style={{ left: `calc(4% + ${i * 92}px)` }}
              initial={{ y: 300, rotate: -20, opacity: 0 }}
              animate={{ y: Math.abs(i - 2) * 14, rotate: (i - 2) * 5, opacity: 1 }}
              transition={{ delay: 0.7 + i * 0.07, type: 'spring', stiffness: 200, damping: 18 }}
            >
              <PlayerCard player={p} size="sm" tilt={false} />
            </motion.div>
          ))}
        </div>
        <motion.h2 initial={{ opacity: 0, x: -60 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.8 }} className="type-display slant mt-6 text-6xl text-chalk md:hidden">
          {draftState.qb?.name.split(' ').slice(-1)[0]} & co.
        </motion.h2>
      </div>

      {/* Defense side */}
      <div className="absolute right-[5%] top-1/2 -translate-y-1/2 text-right">
        <motion.div
          initial={{ opacity: 0, scale: 1.6 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ delay: 0.7, duration: 0.3, ease: 'easeIn' }}
          className="type-display text-[clamp(6rem,16vw,13rem)] leading-[0.8] text-white/95"
        >
          {d.abbr}
        </motion.div>
        <motion.p initial={{ opacity: 0, x: 40 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.85 }} className="type-display slant text-3xl text-stands-900 md:text-4xl">
          “{d.nickname}”
        </motion.p>
        <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 1 }} className="font-cond text-lg font-bold text-white/85">
          {d.year} {d.team}
        </motion.p>
      </div>

      {/* VS */}
      <motion.div
        className="type-display absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-[clamp(5rem,12vw,10rem)] text-fd [text-shadow:0_0_50px_rgba(255,212,0,.7),6px_6px_0_#060B1F]"
        initial={{ scale: 5, opacity: 0, rotate: -20 }}
        animate={{ scale: 1, opacity: 1, rotate: -8 }}
        transition={{ delay: 0.75, duration: 0.2, ease: 'easeIn' }}
      >
        VS
      </motion.div>

      {/* Situation lower third */}
      <motion.div
        className="absolute inset-x-0 bottom-[10%] flex justify-center"
        initial={{ y: 80, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ delay: 1.8, type: 'spring', stiffness: 220, damping: 22 }}
      >
        <div className="plate flex items-stretch overflow-hidden bg-stands-900 font-cond text-xl font-bold md:text-2xl">
          <span className="bg-fd px-5 py-3 text-stands-900">4th quarter</span>
          <span className="px-5 py-3 text-chalk">2:00 left</span>
          <span className="bg-def px-5 py-3 text-white">Down 17–21</span>
          <span className="px-5 py-3 text-chalk">Ball on your 25</span>
        </div>
      </motion.div>

      <motion.p
        className="type-display slant absolute inset-x-0 top-[12%] text-center text-6xl text-chalk md:text-7xl"
        initial={{ opacity: 0, scale: 0.6 }}
        animate={{ opacity: [0, 1, 1, 0], scale: [0.6, 1, 1, 1.2] }}
        transition={{ delay: 3.2, duration: 1.3, times: [0, 0.15, 0.8, 1] }}
      >
        Ready… break!
      </motion.p>

      <p className="absolute bottom-4 right-5 font-cond text-sm text-white/60">Click or press Enter to skip</p>
    </motion.div>
  );
}
