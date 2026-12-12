'use client';

import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { X } from 'lucide-react';
import { Player } from '@/types/game';
import { PlayerCard, TIER_STYLE } from './ui/PlayerCard';
import { fanfare, thud, tick } from '@/lib/sound';

interface PackOpeningProps {
  label: string;
  title: string;
  loadCandidates: () => Promise<Player[]>;
  current: Player | null;
  onSelect: (p: Player) => void;
  onClose: () => void;
}

type Phase = 'sealed' | 'tearing' | 'reveal' | 'error';

function CardBack({ label }: { label: string }) {
  return (
    <div className="plate relative grid h-[312px] w-[220px] place-items-center overflow-hidden bg-stands-700 shadow-[0_0_0_2px_#FF6A13]">
      <div className="absolute inset-0 opacity-30" style={{ backgroundImage: 'repeating-linear-gradient(45deg,#FF6A13 0 2px,transparent 2px 14px)' }} />
      <div className="slant relative text-center">
        <div className="type-display text-6xl text-fd">2:00</div>
        <div className="type-display -mt-2 text-4xl text-chalk">{label}</div>
      </div>
    </div>
  );
}

export function PackOpening({ label, title, loadCandidates, current, onSelect, onClose }: PackOpeningProps) {
  const [phase, setPhase] = useState<Phase>('sealed');
  const [cards, setCards] = useState<Player[]>([]);
  const [error, setError] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    const started = Date.now();
    const opener = document.activeElement as HTMLElement | null;
    const openerSlot = opener?.closest<HTMLElement>('[data-slot]')?.dataset.slot;
    closeRef.current?.focus();
    loadCandidates()
      .then((c) => {
        if (!alive) return;
        // Keep the shake on screen long enough to read as "opening"
        const wait = Math.max(0, 900 - (Date.now() - started));
        setTimeout(() => {
          if (!alive) return;
          setCards(c);
          setPhase('tearing');
          thud(120, 0.35);
          setTimeout(() => alive && setPhase('reveal'), 450);
          if (c.some((p) => p.tier === 'LEGEND')) setTimeout(() => fanfare(), 1300);
        }, wait);
      })
      .catch((e: Error) => {
        if (!alive) return;
        setError(e.message);
        setPhase('error');
      });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return onClose();
      if (e.key !== 'Tab' || !dialogRef.current) return;
      // Keep focus inside the pack: the draft behind it stays unreachable
      const focusable = Array.from(dialogRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'));
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const inside = dialogRef.current.contains(document.activeElement);
      if (e.shiftKey && (document.activeElement === first || !inside)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !inside)) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      alive = false;
      window.removeEventListener('keydown', onKey);
      // Back to the slot that opened the pack. Signing a player swaps the empty
      // slot button for a card, so fall back to whatever control now fills it.
      const restore = () => {
        if (opener?.isConnected) return opener.focus();
        if (openerSlot) document.querySelector<HTMLElement>(`[data-slot="${openerSlot}"] button`)?.focus();
      };
      requestAnimationFrame(restore);
    };
    // loadCandidates identity changes every render of the parent; run once per open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <motion.div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={`${title} pack`}
      className="fixed inset-0 z-50 flex flex-col items-center justify-center overflow-y-auto bg-stands-950/85 p-6 backdrop-blur-md"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.25 } }}
    >
      {/* Spotlight */}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_45%,rgba(255,212,0,0.12),transparent_55%)]" />
      <button ref={closeRef} onClick={onClose} className="plate-sm absolute right-5 top-5 grid h-11 w-11 place-items-center bg-stands-700 hover:bg-stands-600" aria-label="Close pack">
        <X className="h-5 w-5" />
      </button>

      <motion.h2 initial={{ y: -20, opacity: 0 }} animate={{ y: 0, opacity: 1 }} className="type-display slant mb-8 text-center text-5xl text-chalk md:text-6xl">
        {phase === 'reveal' ? `Pick your ${label}` : `${title} pack`}
      </motion.h2>

      {(phase === 'sealed' || phase === 'tearing') && (
        <div className="relative h-[340px] w-[240px]">
          {/* Pack body */}
          <motion.div
            className="plate absolute inset-0 overflow-hidden"
            style={{ background: 'linear-gradient(160deg,#FF8A3D,#FF6A13 40%,#7A2A00)' }}
            animate={phase === 'sealed' ? { rotate: [0, -3, 3, -4, 4, -2, 0], scale: [1, 1.02, 1] } : { y: 260, opacity: 0, rotate: 6 }}
            transition={phase === 'sealed' ? { duration: 0.5, repeat: Infinity, repeatDelay: 0.1 } : { duration: 0.5, ease: 'easeIn' }}
          >
            <div className="absolute inset-0 opacity-25 mix-blend-overlay" style={{ backgroundImage: 'repeating-linear-gradient(115deg,#fff 0 2px,transparent 2px 10px)' }} />
            <div className="absolute inset-y-0 left-0 w-1/2 animate-shine bg-gradient-to-r from-transparent via-white/40 to-transparent" />
            <div className="slant absolute inset-0 flex flex-col items-center justify-center">
              <span className="type-display text-7xl text-stands-900">2:00</span>
              <span className="type-display -mt-3 text-5xl text-white">Drill</span>
              <span className="type-display mt-6 text-8xl text-stands-900/80">{label}</span>
            </div>
          </motion.div>
          {/* Foil flap tears off the top */}
          <motion.div
            className="absolute inset-x-0 top-0 h-10 bg-[repeating-linear-gradient(90deg,#FFD400_0_10px,#FFB800_10px_20px)]"
            style={{ clipPath: 'polygon(0 0,100% 0,100% 70%,95% 100%,90% 70%,85% 100%,80% 70%,75% 100%,70% 70%,65% 100%,60% 70%,55% 100%,50% 70%,45% 100%,40% 70%,35% 100%,30% 70%,25% 100%,20% 70%,15% 100%,10% 70%,5% 100%,0 70%)' }}
            animate={phase === 'tearing' ? { x: 300, y: -220, rotate: 50, opacity: 0 } : {}}
            transition={{ duration: 0.45, ease: 'easeOut' }}
          />
          {phase === 'sealed' && <p className="absolute -bottom-12 inset-x-0 text-center font-cond font-semibold text-chalk-dim">Opening…</p>}
        </div>
      )}

      {phase === 'error' && (
        <div className="plate max-w-md bg-stands-800 p-6 text-center">
          <p className="font-cond text-lg font-bold text-chalk">{error}</p>
          <button onClick={onClose} className="plate-sm mt-4 bg-pylon px-6 py-2 font-cond font-bold text-stands-900">Back to the draft</button>
        </div>
      )}

      {phase === 'reveal' && (
        <div className="flex flex-wrap items-start justify-center gap-6 md:gap-10">
          {cards.map((p, i) => {
            const isCurrent = current?.id === p.id;
            return (
              <motion.div
                key={p.id}
                className="relative [perspective:1200px]"
                initial={{ y: 220, opacity: 0, rotate: (i - 1) * 12 }}
                animate={{ y: 0, opacity: 1, rotate: 0 }}
                transition={{ delay: i * 0.18, type: 'spring', stiffness: 180, damping: 18 }}
              >
                <motion.div
                  className="relative [transform-style:preserve-3d]"
                  initial={{ rotateY: 180 }}
                  animate={{ rotateY: 0 }}
                  transition={{ delay: 0.35 + i * 0.28, duration: 0.6, ease: [0.3, 1.4, 0.5, 1] }}
                  onAnimationStart={() => setTimeout(() => tick(2400 + i * 400), 350 + i * 280)}
                >
                  <div className="[backface-visibility:hidden]">
                    <motion.div whileHover={{ y: -12 }} transition={{ type: 'spring', stiffness: 400, damping: 20 }}>
                      <PlayerCard player={p} size="lg" slotLabel={label} layoutId={`card-${p.id}`} onClick={() => onSelect(p)} />
                    </motion.div>
                  </div>
                  <div className="absolute inset-0 [backface-visibility:hidden] [transform:rotateY(180deg)]">
                    <CardBack label={label} />
                  </div>
                </motion.div>
                {/* Tier burst behind legends */}
                {p.tier === 'LEGEND' && (
                  <motion.div
                    className="pointer-events-none absolute inset-0 -z-10"
                    initial={{ scale: 0.6, opacity: 0 }}
                    animate={{ scale: [0.6, 1.6, 1.3], opacity: [0, 1, 0.6] }}
                    transition={{ delay: 0.9 + i * 0.28, duration: 0.8 }}
                    style={{ background: `radial-gradient(circle, ${TIER_STYLE.LEGEND.glow}, transparent 65%)` }}
                  />
                )}
                <div className="mt-3 text-center font-cond text-sm font-semibold text-chalk-dim">
                  {isCurrent ? <span className="text-fd">Currently signed</span> : p.accolades}
                </div>
              </motion.div>
            );
          })}
        </div>
      )}
    </motion.div>
  );
}
