'use client';

import { motion } from 'framer-motion';

export type BannerKind = 'td' | 'first' | 'gain' | 'incomplete' | 'loss' | 'turnover' | 'time';
export interface BannerData { kind: BannerKind; title: string; sub: string }

const STYLE: Record<BannerKind, { bg: string; fg: string; size: string }> = {
  td: { bg: 'bg-pylon', fg: 'text-stands-900', size: 'text-[clamp(4rem,12vw,10rem)]' },
  first: { bg: 'bg-fd', fg: 'text-stands-900', size: 'text-[clamp(3rem,8vw,7rem)]' },
  gain: { bg: 'bg-chalk', fg: 'text-stands-900', size: 'text-[clamp(2.5rem,6vw,5rem)]' },
  incomplete: { bg: 'bg-stands-600', fg: 'text-chalk', size: 'text-[clamp(2.5rem,6vw,5rem)]' },
  loss: { bg: 'bg-def', fg: 'text-white', size: 'text-[clamp(2.5rem,6vw,5rem)]' },
  turnover: { bg: 'bg-def', fg: 'text-white', size: 'text-[clamp(3rem,8vw,7rem)]' },
  time: { bg: 'bg-def', fg: 'text-white', size: 'text-[clamp(3rem,8vw,7rem)]' },
};

export function ResultBanner({ data }: { data: BannerData }) {
  const s = STYLE[data.kind];
  const big = data.kind === 'td' || data.kind === 'first' || data.kind === 'turnover' || data.kind === 'time';
  return (
    <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center overflow-hidden" aria-live="assertive">
      {/* Speed streaks */}
      {big && [0, 1, 2].map((i) => (
        <motion.div
          key={i}
          className={`absolute h-2 w-1/2 ${s.bg} opacity-70`}
          style={{ top: `${38 + i * 12}%` }}
          initial={{ x: '-120vw' }}
          animate={{ x: '140vw' }}
          transition={{ duration: 0.6, delay: i * 0.05, ease: 'easeOut' }}
        />
      ))}
      <motion.div
        className={`relative ${s.bg} px-10 py-3 md:px-16`}
        style={{ skewX: -12, rotate: -3 }}
        initial={{ x: '-110vw' }}
        animate={{ x: 0 }}
        exit={{ x: '110vw', transition: { duration: 0.35, ease: 'easeIn' } }}
        transition={{ type: 'spring', stiffness: 420, damping: 30 }}
      >
        <motion.div
          style={{ skewX: 12 }}
          initial={{ scale: big ? 1.8 : 1.2, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ delay: 0.12, duration: 0.18, ease: 'easeIn' }}
          className="text-center"
        >
          <div className={`type-display ${s.size} ${s.fg}`}>{data.title}</div>
          <div className={`font-cond text-lg font-bold md:text-2xl ${s.fg}`}>{data.sub}</div>
        </motion.div>
        {data.kind === 'td' && <span className="absolute inset-y-0 left-0 w-1/3 animate-shine bg-gradient-to-r from-transparent via-white/60 to-transparent" />}
      </motion.div>
    </div>
  );
}
