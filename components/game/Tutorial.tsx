'use client';

import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';

const KEY = 'drill:tutorial';

/** True until the player has finished or skipped the tutorial once. */
export function tutorialPending(): boolean {
  try {
    return window.localStorage.getItem(KEY) !== 'done';
  } catch {
    return false; // storage blocked: don't nag every visit
  }
}

function markDone() {
  try {
    window.localStorage.setItem(KEY, 'done');
  } catch {
    // storage blocked: it shows again next visit
  }
}

/** Fired by the header's Tutorial button to replay it. */
export const TUTORIAL_EVENT = 'drill:tutorial';

type Step = { title: string; body: string; touch?: string };

const STEPS: Step[] = [
  {
    title: 'Two minutes. One drive.',
    body: 'You’re the quarterback, down 4 with the ball on your own 25. Score a touchdown before the clock hits 0:00. An interception, a safety or a failed 4th down and the defense wins.',
  },
  {
    title: 'Call a play',
    body: 'Pick a play from the tray, or press 1–9. Each card shows how often you score from here if you call it. Not sure? Ask the OC with Q.',
    touch: 'Tap a play in the tray. Each card shows how often you score from here if you call it. Not sure? Ask the OC.',
  },
  {
    title: 'Read the routes',
    body: 'Before the snap your routes are drawn on the field. The red one with the double arrow is your first read; the yellow ones are your other receivers. On a run you see the running lane.',
  },
  {
    title: 'Snap it',
    body: 'Press Space, click the field or hit Snap. Listen for the cadence. On big downs the crowd gets loud and the stadium shakes: don’t rush it.',
    touch: 'Tap the field or hit Snap. Listen for the cadence. On big downs the crowd gets loud and the stadium shakes: don’t rush it.',
  },
  {
    title: 'Move and throw',
    body: 'W A S D moves your QB in the pocket or out of it. Aim with the mouse: click for a lob, or hold the button for a bullet that’s faster and flatter. Lead your receiver: throw where he’s going.',
    touch: 'Drag the stick on the left to move. Tap a receiver’s button to throw to him; the ball is led to where he’s going.',
  },
  {
    title: 'Pick your spot',
    body: 'Hold the ball too long and you’ll be sacked. Throw into a crowd and it gets picked off. After the catch, and on runs, W A S D steers the ball carrier. Get out of bounds to stop the clock.',
    touch: 'Hold the ball too long and you’ll be sacked. Throw into a crowd and it gets picked off. After the catch, and on runs, the stick steers the ball carrier. Get out of bounds to stop the clock.',
  },
];

export function Tutorial({ onClose }: { onClose: () => void }) {
  const [i, setI] = useState(0);
  const [touch, setTouch] = useState(false);
  useEffect(() => setTouch(window.matchMedia('(pointer: coarse)').matches), []);
  const last = i === STEPS.length - 1;
  const step = STEPS[i];

  const close = () => {
    markDone();
    onClose();
  };

  // While it's up, keys drive the tutorial only (no snapping or calling plays underneath)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab') return;
      e.stopImmediatePropagation();
      e.preventDefault();
      if (e.key === 'Escape') close();
      else if (e.key === 'ArrowRight' || e.key === 'Enter' || e.key === ' ') {
        if (last) close();
        else setI((n) => n + 1);
      } else if (e.key === 'ArrowLeft') setI((n) => Math.max(0, n - 1));
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [last]);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="absolute inset-0 z-40 flex items-end justify-center bg-stands-950/70 p-3 backdrop-blur-[2px] md:items-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tutorial-title"
    >
      <motion.div
        key={i}
        initial={{ y: 16, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.2 }}
        className="plate w-full max-w-lg bg-stands-800 p-5 shadow-2xl md:p-6"
      >
        <div className="flex items-center justify-between">
          <span className="type-label text-fd">
            How to play · {i + 1}/{STEPS.length}
          </span>
          <button type="button" onClick={close} className="font-cond text-sm font-bold text-chalk-dim hover:text-chalk">
            Skip
          </button>
        </div>
        <h2 id="tutorial-title" className="type-display slant mt-2 text-3xl text-chalk md:text-4xl">
          {step.title}
        </h2>
        <p className="mt-2 text-base leading-relaxed text-chalk/90">{touch && step.touch ? step.touch : step.body}</p>
        {i === 2 && (
          <div className="mt-3 flex items-center gap-4 font-cond text-sm font-bold" aria-hidden>
            <span className="flex items-center gap-2 text-chalk">
              <span className="h-1.5 w-8 bg-[#FF3434]" /> First read
            </span>
            <span className="flex items-center gap-2 text-chalk">
              <span className="h-1.5 w-8 bg-[#FFDA26]" /> Other receivers
            </span>
          </div>
        )}
        <div className="mt-5 flex items-center justify-between">
          <div className="flex gap-1.5" aria-hidden>
            {STEPS.map((_, n) => (
              <span key={n} className={`h-1.5 w-5 ${n <= i ? 'bg-fd' : 'bg-white/15'}`} />
            ))}
          </div>
          <div className="flex gap-2">
            {i > 0 && (
              <button type="button" onClick={() => setI(i - 1)} className="plate-sm bg-stands-700 px-4 py-2 font-cond font-bold text-chalk hover:bg-stands-600">
                Back
              </button>
            )}
            <button
              type="button"
              autoFocus
              onClick={() => (last ? close() : setI(i + 1))}
              className="plate-sm bg-pylon px-5 py-2 font-cond font-black text-stands-900 hover:bg-fd"
            >
              {last ? 'Let’s go' : 'Next'}
            </button>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}
