'use client';

import { useEffect } from 'react';
import { animate, motion, useMotionValue, useTransform } from 'framer-motion';
import type { WinProbabilityResult } from '@/lib/useWinProbability';

/** Whole percents, with one decimal under 10% where small differences matter. */
export const fmtPct = (wp: number) => (wp < 0.1 && wp > 0 ? (wp * 100).toFixed(1) : `${Math.round(wp * 100)}`);

const W = 300;
const H = 64;

function AnimatedPct({ value }: { value: number }) {
  const mv = useMotionValue(value);
  const text = useTransform(mv, (v) => fmtPct(v));
  useEffect(() => {
    const c = animate(mv, value, { duration: 0.9, ease: [0.2, 0.8, 0.2, 1] });
    return () => c.stop();
  }, [mv, value]);
  return <motion.span>{text}</motion.span>;
}

/** Live win probability from the Monte Carlo model, with the drive's history as a sparkline. */
export function WinProbability({ history, result }: { history: number[]; result: WinProbabilityResult | null }) {
  const now = history[history.length - 1];
  const prev = history[history.length - 2];
  const rawDelta = now !== undefined && prev !== undefined ? (now - prev) * 100 : 0;
  const delta = Math.abs(rawDelta) < 10 ? Math.round(rawDelta * 10) / 10 : Math.round(rawDelta);
  const se = result?.evaluation.current.se ?? 0;

  // Auto-scale: most drives live under 20%, which would hug the floor on a 0-100 axis
  const yMax = Math.min(1, Math.max(0.05, ...history) * 1.35);
  const yOf = (wp: number) => H - 4 - (wp / yMax) * (H - 8);
  const n = Math.max(2, history.length);
  const pts = history.map((wp, i) => [(i / (n - 1)) * W, yOf(wp)] as const);
  const baseline = history.length ? yOf(history[0]) : H / 2;
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const area = pts.length ? `${line} L${pts[pts.length - 1][0].toFixed(1)} ${H} L0 ${H} Z` : '';
  const last = pts[pts.length - 1];

  return (
    <div className="mb-4 border-b border-white/10 pb-4" aria-label="Win probability">
      <div className="flex items-end justify-between gap-3">
        <div>
          <div className="font-cond text-xs font-bold text-chalk-dim">Win probability</div>
          <div className="type-display text-5xl leading-none text-chalk" aria-live="polite">
            {now === undefined ? <span className="text-chalk-dim">--</span> : <><AnimatedPct value={now} /><span className="text-2xl">%</span></>}
          </div>
        </div>
        <div className="text-right font-cond text-xs font-semibold text-chalk-dim">
          {delta !== 0 && (
            <motion.div
              key={history.length}
              initial={{ y: 8, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              className={`mb-1 inline-block px-1.5 py-0.5 text-sm font-black ${delta > 0 ? 'bg-fd text-stands-900' : 'bg-def text-white'}`}
            >
              {delta > 0 ? '+' : ''}{delta}
            </motion.div>
          )}
          {se > 0 && <div>±{(se * 196).toFixed(1)} pts (95%)</div>}
        </div>
      </div>

      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="mt-2 h-16 w-full overflow-visible" aria-hidden>
        <defs>
          <linearGradient id="wp-area" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="#2F80FF" stopOpacity=".45" />
            <stop offset="1" stopColor="#2F80FF" stopOpacity="0" />
          </linearGradient>
        </defs>
        {/* Reference line: where the drive started */}
        <line x1="0" x2={W} y1={baseline} y2={baseline} stroke="#F2F0E6" strokeOpacity=".2" strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />
        {pts.length > 1 && (
          <>
            <motion.path d={area} fill="url(#wp-area)" initial={false} animate={{ d: area }} transition={{ duration: 0.6 }} />
            <motion.path d={line} fill="none" stroke="#F2F0E6" strokeWidth="2" vectorEffect="non-scaling-stroke" initial={false} animate={{ d: line }} transition={{ duration: 0.6 }} />
          </>
        )}
        {last && (
          <motion.circle
            r="4"
            fill="#FFD400"
            initial={false}
            animate={{ cx: last[0], cy: last[1] }}
            transition={{ duration: 0.6 }}
          />
        )}
      </svg>

      {result && result.evaluation.current.n > 0 && (
        <div className="mt-1 font-cond text-[11px] font-semibold text-chalk-dim/80">
          Monte Carlo · {(result.trials * (result.evaluation.calls.length + 1)).toLocaleString()} simulated drives · {Math.round(result.ms)} ms
          {result.runtime === 'worker' ? ' in a Web Worker' : ''}
        </div>
      )}
    </div>
  );
}
