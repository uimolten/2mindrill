'use client';

import { useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import { X } from 'lucide-react';

const SECTIONS = [
  {
    title: 'The draft',
    body: 'Each of your five slots offers three real player-seasons from 2000 to 2023. A card’s overall rating ranks the player within his position on efficiency (the stat the engine uses) and production (yards and touchdowns).',
  },
  {
    title: 'Every snap is a dice roll',
    body: 'Run yards are drawn from a normal distribution centered on the back’s yards per carry, scaled by the defense’s run rating. The engine uses the Box-Muller transform to turn two uniform random numbers into that bell curve.',
    formula: 'z = √(−2 ln u₁) · cos(2π u₂)    yards = μ + σz',
  },
  {
    title: 'Passing',
    body: 'Completion chance is the average of your QB’s completion rate and the receiver’s catch rate, scaled by the defense’s pass rating. Catches then draw yards around the QB’s yards per completion (yards per attempt divided by completion rate, so incompletions aren’t counted twice).',
    formula: 'P(catch) = ((QB cmp% + WR catch%) / 2) × pass D',
  },
  {
    title: 'The clock',
    body: 'Runs burn 20 to 28 seconds. Catches burn 12 to 18. Incompletions stop the clock after 5. Inside 30 seconds and short of midfield, your QB throws deeper but completes fewer; with 5 seconds left it’s a Hail Mary, and the farther out you are, the longer the odds.',
  },
  {
    title: 'Win probability',
    body: 'Because every snap is a seeded dice roll, the game can play out the rest of your drive thousands of times in a background thread. The booth shows how often you score from here; each play card shows your odds if you call it. Ask the OC (Q) and an AI coordinator reads the situation, runs those simulations as tools, and recommends a call.',
    formula: 'WP = wins / n    ±1.96 √(WP(1−WP) / n)',
  },
  {
    title: 'Win condition',
    body: 'Score a touchdown before the clock hits 0:00. Fail to convert on 4th down or run out of time and the defense wins.',
  },
];

export function HowItPlays({ onClose }: { onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <motion.div
      className="fixed inset-0 z-50 flex justify-end bg-stands-950/70 backdrop-blur-sm"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={onClose}
    >
      <motion.aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="how-title"
        className="h-full w-full max-w-xl overflow-y-auto border-l-4 border-fd bg-stands-800 p-8 md:p-10"
        initial={{ x: '100%' }}
        animate={{ x: 0 }}
        exit={{ x: '100%' }}
        transition={{ type: 'spring', stiffness: 260, damping: 30 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-8 flex items-start justify-between">
          <h2 id="how-title" className="type-display slant text-6xl text-chalk">How it plays</h2>
          <button ref={closeRef} onClick={onClose} className="plate-sm grid h-10 w-10 place-items-center bg-stands-700 hover:bg-stands-600" aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </div>
        <ol className="space-y-7">
          {SECTIONS.map((s, i) => (
            <motion.li key={s.title} initial={{ opacity: 0, x: 30 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.15 + i * 0.06 }} className="flex gap-5">
              <span className="type-display w-8 shrink-0 text-4xl text-fd">{i + 1}</span>
              <div>
                <h3 className="font-cond text-xl font-bold text-chalk">{s.title}</h3>
                <p className="mt-1 leading-relaxed text-chalk-dim">{s.body}</p>
                {s.formula && <code className="mt-3 block bg-stands-900 px-4 py-3 font-cond text-base text-fd">{s.formula}</code>}
              </div>
            </motion.li>
          ))}
        </ol>
      </motion.aside>
    </motion.div>
  );
}
