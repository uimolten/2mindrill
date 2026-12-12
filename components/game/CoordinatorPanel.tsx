'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { Headset, X } from 'lucide-react';
import type { CoordinatorAdvice } from '@/lib/ai/coordinator';

export type CoordinatorStatus =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ready'; advice: CoordinatorAdvice }
  | { kind: 'error'; message: string };

interface Props {
  status: CoordinatorStatus;
  disabled: boolean;
  onAsk: () => void;
  onRun: (advice: CoordinatorAdvice) => void;
  onDismiss: () => void;
}

export function AskOcButton({ disabled, loading, onAsk }: { disabled: boolean; loading: boolean; onAsk: () => void }) {
  return (
    <button
      type="button"
      onClick={onAsk}
      disabled={disabled || loading}
      className="plate-sm flex items-center gap-2 bg-stands-700 px-3 py-1.5 font-cond text-sm font-bold text-chalk shadow-[0_0_0_1px_rgba(255,255,255,.1)] transition hover:bg-stands-600 disabled:cursor-not-allowed disabled:opacity-50"
      aria-keyshortcuts="Q"
    >
      <Headset className={`h-4 w-4 text-fd ${loading ? 'animate-pulse' : ''}`} aria-hidden />
      {loading ? 'OC is on it…' : 'Ask the OC'}
      <span className="hidden bg-stands-900/80 px-1.5 text-xs text-fd sm:inline">Q</span>
    </button>
  );
}

/** The coordinator's answer, delivered over the headset. */
export function CoordinatorPanel({ status, disabled, onRun, onDismiss }: Props) {
  return (
    <AnimatePresence initial={false}>
      {status.kind !== 'idle' && (
        <motion.div
          key="oc"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ type: 'spring', stiffness: 320, damping: 32 }}
          className="overflow-hidden"
        >
          <div className="plate relative mb-3 bg-gradient-to-r from-stands-700 to-stands-800 p-4 pr-10" role="status" aria-live="polite">
            <button type="button" onClick={onDismiss} className="absolute right-2 top-2 p-1 text-chalk-dim hover:text-chalk" aria-label="Dismiss coordinator">
              <X className="h-4 w-4" />
            </button>

            {status.kind === 'loading' && (
              <div className="flex items-center gap-3">
                <div className="flex h-8 items-end gap-1" aria-hidden>
                  {[0, 1, 2, 3, 4].map((i) => (
                    <motion.span key={i} className="w-1.5 bg-fd" animate={{ height: [6, 26, 10, 22, 6] }} transition={{ duration: 0.9, repeat: Infinity, delay: i * 0.12 }} />
                  ))}
                </div>
                <div>
                  <div className="font-cond text-sm font-bold text-chalk">Offensive coordinator</div>
                  <div className="text-sm text-chalk-dim">Reading the defense and simulating every call…</div>
                </div>
              </div>
            )}

            {status.kind === 'error' && <p className="text-sm text-chalk-dim">{status.message}</p>}

            {status.kind === 'ready' && (
              <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <div className="min-w-0">
                  <div className="mb-1 flex flex-wrap items-center gap-2 font-cond text-xs font-bold">
                    <span className="text-chalk-dim">Offensive coordinator</span>
                    <span className={`px-1.5 py-0.5 ${status.advice.source === 'claude' ? 'bg-los text-white' : 'bg-white/10 text-chalk'}`}>
                      {status.advice.source === 'claude' ? 'Claude' : 'Simulator'}
                    </span>
                  </div>
                  <div className="type-button text-2xl text-fd">{status.advice.headline}</div>
                  <p className="mt-1 max-w-2xl text-[15px] leading-snug text-chalk">{status.advice.reasoning}</p>
                  <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="What the coordinator checked">
                    {status.advice.trace.map((t, i) => (
                      <motion.li
                        key={i}
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: 0.15 + i * 0.08 }}
                        className="bg-stands-900/70 px-2 py-0.5 font-mono text-[11px] text-chalk-dim"
                      >
                        {t.tool}({t.detail})
                      </motion.li>
                    ))}
                  </ul>
                </div>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onRun(status.advice)}
                  className="plate-sm type-button shrink-0 bg-pylon px-5 py-2.5 text-lg text-white transition hover:bg-pylon-dark disabled:opacity-50"
                >
                  Run it
                </button>
              </div>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
