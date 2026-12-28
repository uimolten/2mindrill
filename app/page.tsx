'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { AnimatePresence, motion, useAnimationControls } from 'framer-motion';
import { HISTORICAL_PLAYERS, HISTORICAL_DEFENSES } from '@/lib/data/historicalData';
import { PlayerCard } from '@/components/ui/PlayerCard';
import { MuteButton } from '@/components/ui/MuteButton';
import { HowItPlays } from '@/components/HowItPlays';
import { thud, tick } from '@/lib/sound';
import { loadDaily, todayKey } from '@/lib/dailyStore';
import { Player } from '@/types/game';

const FAN: Player[] = [
  { ...HISTORICAL_PLAYERS[2], ovr: 97, tier: 'LEGEND' },
  { ...HISTORICAL_PLAYERS[0], ovr: 99, tier: 'LEGEND' },
  { ...HISTORICAL_PLAYERS[4], ovr: 94, tier: 'GOLD' },
];

const MENU = [
  { id: 'play', label: 'Play now', sub: 'Draft a squad and take the field', href: '/play' },
  { id: 'daily', label: 'Daily drill', sub: 'Same lineup for everyone, one try a day', href: '/play?mode=daily' },
  { id: 'how', label: 'How it plays', sub: 'The math behind every snap', href: null },
] as const;

const TICKER = [
  ...HISTORICAL_DEFENSES.map((d) => `${d.year} ${d.team} "${d.nickname}": run D x${d.runDefRating}, pass D x${d.passDefRating}`),
  '3,863 real player-seasons from nflverse, 2000 to 2023',
  'Incomplete passes stop the clock. Runs and catches keep it moving',
  'Under 0:30 and short of midfield, your QB starts throwing it deep',
];

export default function TitleScreen() {
  const router = useRouter();
  const [active, setActive] = useState(0);
  const [showHow, setShowHow] = useState(false);
  const shake = useAnimationControls();
  // Known only in the browser, so it's filled in after the first render
  const [dailySub, setDailySub] = useState<string | null>(null);
  useEffect(() => {
    const d = loadDaily(todayKey());
    if (d) setDailySub(d.game.gameStatus === 'IN_PROGRESS' ? 'Pick up today’s drive' : 'Played today. See how you did');
  }, []);

  // Logo slam lands at ~1.25s: kick the screen
  useEffect(() => {
    const t = setTimeout(() => {
      shake.start({ x: [0, -10, 9, -6, 4, 0], y: [0, 6, -5, 3, -1, 0], transition: { duration: 0.45 } });
    }, 1250);
    return () => clearTimeout(t);
  }, [shake]);

  const choose = (i: number) => {
    const item = MENU[i];
    thud(70, 0.4);
    if (item.href) router.push(item.href);
    else setShowHow(true);
  };

  // Console-style keyboard navigation
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (showHow) return;
      if (e.key === 'ArrowDown' || e.key === 's') { e.preventDefault(); setActive((a) => (a + 1) % MENU.length); tick(); }
      if (e.key === 'ArrowUp' || e.key === 'w') { e.preventDefault(); setActive((a) => (a + MENU.length - 1) % MENU.length); tick(); }
      if (e.key === 'Enter' && (document.activeElement === document.body || !document.activeElement)) choose(active);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, showHow]);

  return (
    <motion.main animate={shake} className="relative h-[100svh] min-h-[640px] overflow-hidden bg-stands-900">
      {/* Stadium glow */}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_80%_55%_at_50%_0%,#1F2B5E_0%,transparent_70%)]" />

      {/* Light rigs */}
      {[{ left: '6%', r: '-22deg' }, { left: '30%', r: '-8deg' }, { left: '62%', r: '8deg' }, { left: '86%', r: '22deg' }].map((b, i) => (
        <motion.div
          key={i}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.1 + i * 0.12, duration: 0.05 }}
          className="pointer-events-none absolute -top-10 h-[120%] w-40 origin-top animate-beam-sway"
          style={{ left: b.left, ['--r' as string]: b.r, background: 'linear-gradient(to bottom, rgba(255,255,240,0.22), rgba(255,255,240,0) 70%)', filter: 'blur(6px)', animationDelay: `${i * -1.7}s` }}
        >
          <div className="mx-auto h-3 w-24 rounded-sm bg-white shadow-[0_0_40px_16px_rgba(255,255,230,0.65)]" />
        </motion.div>
      ))}

      {/* Perspective field rolling toward camera */}
      <div className="absolute inset-x-0 bottom-0 h-[62%] [perspective:600px]">
        <motion.div
          initial={{ rotateX: 80, opacity: 0 }}
          animate={{ rotateX: 62, opacity: 1 }}
          transition={{ duration: 1.4, ease: [0.2, 0.8, 0.2, 1] }}
          className="absolute -left-[30%] top-0 h-[220%] w-[160%] origin-top animate-turf-roll"
          style={{
            backgroundColor: '#1E6B3A',
            backgroundImage:
              'linear-gradient(to bottom, rgba(242,240,230,0.55) 0 4px, transparent 4px 80px, rgba(0,0,0,0.12) 80px 160px), linear-gradient(90deg, transparent 49.85%, rgba(242,240,230,0.5) 49.85% 50.15%, transparent 50.15%)',
            backgroundSize: '100% 160px, 100% 100%',
          }}
        />
        <div className="absolute inset-0 bg-gradient-to-b from-stands-900 via-stands-900/40 to-transparent" />
      </div>

      {/* Top bar */}
      <div className="absolute inset-x-0 top-0 z-20 flex items-center justify-end p-5">
        <MuteButton />
      </div>

      {/* Logo lockup */}
      <div className="relative z-10 flex h-full flex-col justify-between px-6 pb-16 pt-[9vh] md:px-24">
        <div className="slant origin-bottom-left">
          <h1 className="type-display select-none" aria-label="2:00 Drill">
            <motion.span
              aria-hidden
              initial={{ opacity: 0 }}
              animate={{ opacity: [0, 1, 0.2, 1, 0.4, 1] }}
              transition={{ delay: 0.5, duration: 0.6, times: [0, 0.2, 0.35, 0.5, 0.65, 1] }}
              className="block text-[clamp(6rem,19vw,15rem)] text-fd [text-shadow:0_0_40px_rgba(255,212,0,0.45)]"
            >
              2<span className="animate-flicker">:</span>00
            </motion.span>
            <motion.span
              aria-hidden
              initial={{ scale: 3.2, opacity: 0, filter: 'blur(16px)' }}
              animate={{ scale: 1, opacity: 1, filter: 'blur(0px)' }}
              transition={{ delay: 1.05, duration: 0.22, ease: 'easeIn' }}
              className="-mt-[0.02em] block origin-left text-[clamp(5rem,15vw,12rem)] text-chalk"
            >
              Drill
            </motion.span>
          </h1>
          <motion.p
            initial={{ opacity: 0, x: -20 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: 1.5 }}
            className="unslant mt-3 max-w-md font-cond text-lg font-semibold text-chalk-dim md:text-xl"
          >
            Down 4. Ball on your own 25. Two minutes to beat one of the best defenses ever.
          </motion.p>
        </div>

        {/* Console menu */}
        <nav aria-label="Main menu" className="flex w-full max-w-xl flex-col gap-1.5">
          {MENU.map((item, i) => {
            const isActive = i === active;
            const inner = (
              <>
                <motion.span
                  className="absolute inset-0 -z-10 bg-pylon plate-sm"
                  initial={false}
                  animate={{ scaleX: isActive ? 1 : 0, opacity: isActive ? 1 : 0 }}
                  style={{ originX: 0 }}
                  transition={{ type: 'spring', stiffness: 500, damping: 36 }}
                />
                <span className={`type-button text-2xl md:text-3xl ${isActive ? 'text-stands-900' : 'text-chalk'}`}>{item.label}</span>
                <span className={`hidden font-cond text-sm font-semibold sm:inline ${isActive ? 'text-stands-900' : 'text-chalk-dim'}`}>{(item.id === 'daily' && dailySub) || item.sub}</span>
              </>
            );
            const cls = 'relative isolate flex items-center gap-4 bg-stands-900/70 px-5 py-2.5 text-left backdrop-blur-sm plate-sm';
            return (
              <motion.div
                key={item.id}
                initial={{ opacity: 0, x: -60 }}
                animate={{ opacity: 1, x: isActive ? 12 : 0 }}
                transition={{ delay: 1.6 + i * 0.08, type: 'spring', stiffness: 300, damping: 26 }}
                onMouseEnter={() => { if (!isActive) { setActive(i); tick(); } }}
              >
                {item.href ? (
                  <Link href={item.href} className={cls} onClick={() => thud(70, 0.4)} onFocus={() => setActive(i)}>{inner}</Link>
                ) : (
                  <button type="button" className={`${cls} w-full`} onClick={() => choose(i)} onFocus={() => setActive(i)}>{inner}</button>
                )}
              </motion.div>
            );
          })}
          <p className="mt-2 hidden font-cond text-xs text-chalk-dim/70 md:block">Arrow keys to move, Enter to select</p>
        </nav>
      </div>

      {/* Card fan */}
      <div className="pointer-events-none absolute right-[4%] top-[18%] z-10 hidden lg:block">
        {FAN.map((p, i) => (
          <motion.div
            key={p.id}
            className="pointer-events-auto absolute"
            initial={{ x: 400, y: -80, rotate: 40, opacity: 0 }}
            animate={{ x: -i * 150, y: [0, -10, 0].map((v) => v + Math.abs(i - 1) * 26), rotate: (i - 1) * -9, opacity: 1 }}
            transition={{
              x: { delay: 1.8 + i * 0.12, type: 'spring', stiffness: 140, damping: 16 },
              rotate: { delay: 1.8 + i * 0.12, type: 'spring', stiffness: 140, damping: 16 },
              opacity: { delay: 1.8 + i * 0.12 },
              y: { delay: 2.4, duration: 5 + i, repeat: Infinity, ease: 'easeInOut' },
            }}
            style={{ right: 0, zIndex: i === 1 ? 3 : 1 }}
          >
            <PlayerCard player={p} size="lg" />
          </motion.div>
        ))}
      </div>

      {/* Ticker */}
      <div className="absolute inset-x-0 bottom-0 z-20 flex h-10 items-center overflow-hidden border-t border-white/10 bg-stands-800/95">
        <span className="type-label z-10 flex h-full shrink-0 items-center bg-pylon px-4 text-stands-900">On the wire</span>
        <div className="flex w-max animate-ticker whitespace-nowrap">
          {[...TICKER, ...TICKER].map((t, i) => (
            <span key={i} className="px-8 font-cond text-sm font-semibold text-chalk">
              <span className="mr-8 text-fd">/</span>{t}
            </span>
          ))}
        </div>
      </div>

      <AnimatePresence>{showHow && <HowItPlays onClose={() => setShowHow(false)} />}</AnimatePresence>
    </motion.main>
  );
}
