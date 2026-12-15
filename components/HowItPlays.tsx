'use client';

import { useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import { X } from 'lucide-react';

const SECTIONS = [
  {
    title: 'The draft',
    body: 'Each of your five slots offers three real player-seasons from 2000 to 2023. Ratings come from that season’s numbers, not a video game: accuracy from completion rate, completion percentage over expected and interceptions; arm from average depth of target and big plays, blended with a scouting grade of his arm; mobility from rushing and how rarely he was sacked; speed from his combine 40. Each stat is compared with his peers that same year.',
  },
  {
    title: 'Call it, snap it, play it',
    body: 'Pick one of nine plays: two runs, two short, two medium and two deep passes, and a Hail Mary. You can change the call until you snap it with Space or a click. Then you’re the quarterback: W A S D to move in the pocket or scramble, the mouse to aim at any spot on the field. Click for a lob, or hold the button: after half a second a bullet goes to wherever you’re aiming, faster and flatter but shorter. On a run, or after a catch, the keys steer the ball carrier.',
  },
  {
    title: 'The rush',
    body: 'All 22 players are simulated. Linemen hold their blocks for a time set by the matchup; defenses blitz as often as they did that season, more on obvious passing downs, and play prevent at the very end. Hold the ball and you’ll be sacked. Get hit as you throw and the pass dies short.',
  },
  {
    title: 'Where the ball goes',
    body: 'The ball flies on a real arc, so deep throws hang longer. It lands near your aim: the miss grows with distance, with throwing on the run and under pressure, and shrinks with the QB’s accuracy. Receivers adjust only to balls they can reach from their route, so a heave into coverage is a jump ball. Defenders read your eyes, break on the throw and tip low passes in their lane; one who gets there first can pick it off.',
    formula: 'miss ≈ 0.3 + distance × (100 − accuracy) / 900',
  },
  {
    title: 'The clock',
    body: 'It runs in real time during the snap. Incompletions, going out of bounds and scores stop it; after any other play the hurry-up to the next snap takes 12 to 16 more seconds.',
  },
  {
    title: 'Win probability',
    body: 'A statistical twin of the game, a seeded dice roll for every call, plays out the rest of your drive thousands of times in a background thread. The booth shows how often you score from here; each play card shows your odds if you call it. Ask the OC (Q) and an AI coordinator reads the situation, runs those simulations as tools, and recommends a call.',
    formula: 'WP = wins / n    ±1.96 √(WP(1−WP) / n)',
  },
  {
    title: 'Win condition',
    body: 'Score a touchdown before time runs out. A failed 4th down, an interception, a safety or the clock hitting 0:00 and the defense wins.',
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
