'use client';

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { GameState } from '@/types/game';

function Typewriter({ text }: { text: string }) {
  const [n, setN] = useState(0);
  const prev = useRef('');
  useEffect(() => {
    // Streaming text grows chunk by chunk: keep typing from where we were
    if (!text.startsWith(prev.current)) setN(0);
    prev.current = text;
    const id = setInterval(() => setN((v) => (v >= text.length ? v : v + 2)), 16);
    return () => clearInterval(id);
  }, [text]);
  return (
    <>
      <span>{text.slice(0, n)}</span>
      <span className="sr-only">{text}</span>
      {n < text.length && <span className="ml-0.5 inline-block h-4 w-2 animate-pulse bg-fd align-middle" aria-hidden />}
    </>
  );
}

interface BoothProps {
  log: GameState['commentaryLog'];
  /** Streamed commentary by log id; replaces the stored text as it arrives. */
  live?: Record<string, { text: string; source: string }>;
  children?: React.ReactNode;
}

export function Booth({ log, live = {}, children }: BoothProps) {
  const listRef = useRef<HTMLOListElement>(null);
  const latest = log[log.length - 1];
  const earlier = log.slice(0, -1).reverse();

  useEffect(() => {
    listRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  }, [log.length]);

  return (
    <section className="plate flex h-full min-h-[260px] flex-col bg-stands-800 p-4" aria-label="Broadcast booth">
      <div className="mb-3 flex items-center gap-2">
        <span className="relative flex h-2.5 w-2.5">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-def opacity-75" />
          <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-def" />
        </span>
        <h2 className="font-cond text-sm font-bold text-chalk">In the booth</h2>
      </div>
      {children}
      <div className="min-h-[88px] font-sans text-[15px] leading-relaxed text-chalk" aria-live="polite">
        {latest ? (
          <AnimatePresence mode="wait">
            <motion.div key={latest.id} initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }}>
              <div className="mb-1 flex items-center gap-2 font-cond text-xs font-bold text-fd">
                <span>{latest.playDetails} · {latest.timestamp}</span>
                {live[latest.id]?.source === 'gemini' && <span className="bg-los px-1 text-[10px] text-white">Gemini</span>}
              </div>
              <Typewriter text={live[latest.id]?.text || latest.text} />
            </motion.div>
          </AnimatePresence>
        ) : (
          <p className="text-chalk-dim">Seventy-five yards to go and two minutes to get there. Call the first play.</p>
        )}
      </div>
      {earlier.length > 0 && (
        <ol ref={listRef} className="mt-3 max-h-40 flex-1 space-y-2 overflow-y-auto border-t border-white/10 pt-3 pr-1">
          {earlier.map((l) => (
            <li key={l.id} className="text-sm text-chalk-dim">
              <span className="font-cond font-bold text-chalk/70">{l.timestamp}</span> {live[l.id]?.text || l.text}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
