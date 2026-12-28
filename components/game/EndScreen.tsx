'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import confetti from 'canvas-confetti';
import { motion } from 'framer-motion';
import { DraftState, GameState } from '@/types/game';
import { START_FIELD_POSITION, formatClock } from '@/lib/gameEngine';
import { crowd, fanfare } from '@/lib/sound';

export function driveGrade(g: GameState): string {
  if (g.gameStatus === 'WON') return g.clockSeconds >= 45 ? 'A+' : g.clockSeconds >= 20 ? 'A' : 'B+';
  const gained = g.fieldPosition - START_FIELD_POSITION;
  return gained >= 55 ? 'C' : gained >= 30 ? 'D' : 'F';
}

function DriveChart({ game }: { game: GameState }) {
  const pct = (y: number) => `${Math.min(100, Math.max(0, y))}%`;
  return (
    <div className="relative h-16 w-full overflow-hidden border-2 border-chalk/70 bg-turf-500" aria-label="Drive chart">
      {[10, 20, 30, 40, 50, 60, 70, 80, 90].map((y) => <div key={y} className="absolute inset-y-0 w-px bg-chalk/40" style={{ left: `${y}%` }} />)}
      <div className="absolute inset-y-0 right-0 w-[3%] bg-def/70" />
      {game.playHistory.map((p, i) => {
        const from = p.startFieldPosition;
        const to = Math.min(100, from + p.yardsGained);
        const color = p.isTouchdown ? '#FF6A13' : p.yardsGained < 0 ? '#E2213B' : p.isFirstDown ? '#FFD400' : !p.isComplete ? '#9AA3C7' : '#F2F0E6';
        const top = 8 + (i % 4) * 12;
        return (
          <motion.div
            key={i}
            className="absolute h-2"
            style={{ top, left: pct(Math.min(from, to)), background: color, minWidth: 4 }}
            initial={{ width: 0 }}
            animate={{ width: `${Math.max(Math.abs(to - from), 0.6)}%` }}
            transition={{ delay: 0.9 + i * 0.12, duration: 0.35 }}
            title={`${p.playType} ${p.targetPlayerName}: ${p.yardsGained} yds`}
          />
        );
      })}
    </div>
  );
}

interface EndScreenProps {
  gameState: GameState;
  draftState: DraftState;
  onRematch?: () => void;
  onNewDraft?: () => void;
  /** The daily drill can't be replayed. */
  once?: boolean;
  children?: React.ReactNode;
}

export function EndScreen({ gameState, draftState, onRematch, onNewDraft, once = false, children }: EndScreenProps) {
  const won = gameState.gameStatus === 'WON';
  const d = draftState.defense!;
  const grade = driveGrade(gameState);

  useEffect(() => {
    if (!won) return;
    fanfare([523, 659, 784, 1046, 1318]);
    crowd(1, 3.5);
    const end = Date.now() + 2600;
    const colors = ['#FF6A13', '#FFD400', '#F2F0E6', '#2F80FF'];
    const frame = () => {
      confetti({ particleCount: 6, angle: 60, spread: 60, origin: { x: 0, y: 0.7 }, colors });
      confetti({ particleCount: 6, angle: 120, spread: 60, origin: { x: 1, y: 0.7 }, colors });
      if (Date.now() < end) requestAnimationFrame(frame);
    };
    frame();
  }, [won]);

  const reason = gameState.endReason;
  const headline = won
    ? 'Touchdown'
    : reason === 'TURNOVER_ON_DOWNS'
      ? 'Defense holds'
      : reason === 'INTERCEPTION'
        ? 'Picked off'
        : reason === 'SAFETY'
          ? 'Safety'
          : 'Time expires';
  const sub = won
    ? `You beat the ${d.year} ${d.team} with ${formatClock(gameState.clockSeconds)} to spare.`
    : reason === 'TURNOVER_ON_DOWNS'
      ? `The ${d.nickname} stop you on 4th down.`
      : reason === 'INTERCEPTION'
        ? `The ${d.nickname} take it away with ${formatClock(gameState.clockSeconds)} left.`
        : reason === 'SAFETY'
          ? `Taken down in your own end zone by the ${d.nickname}.`
          : `The clock hits 0:00 with the ball on the ${100 - gameState.fieldPosition}.`;

  return (
    <motion.div
      className="fixed inset-0 z-50 overflow-y-auto bg-stands-950/90 backdrop-blur-md"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="end-title"
    >
      <motion.div
        className={`absolute inset-x-0 top-0 h-[52%] ${won ? 'bg-pylon' : 'bg-def'}`}
        style={{ clipPath: 'polygon(0 0,100% 0,100% 84%,0 100%)' }}
        initial={{ y: '-100%' }}
        animate={{ y: 0 }}
        transition={{ type: 'spring', stiffness: 140, damping: 20 }}
      />
      <div className="relative mx-auto flex min-h-full max-w-4xl flex-col justify-center gap-6 px-5 py-10">
        <div>
          <motion.h2
            id="end-title"
            className="type-display slant text-[clamp(4rem,13vw,9.5rem)] text-stands-900"
            initial={{ scale: 2.2, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ delay: 0.25, duration: 0.25, ease: 'easeIn' }}
          >
            {headline}
          </motion.h2>
          <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.6 }} className="font-cond text-xl font-bold text-stands-900 md:text-2xl">
            {sub}
          </motion.p>
        </div>

        <motion.div
          className="plate grid grid-cols-2 gap-px overflow-hidden bg-white/10 md:grid-cols-5"
          initial={{ y: 40, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          transition={{ delay: 0.5, type: 'spring', stiffness: 200, damping: 22 }}
        >
          {[
            { label: 'Final', value: `${won ? 23 : 17}–21`, color: won ? 'text-fd' : 'text-chalk' },
            { label: 'Drive grade', value: grade, color: won ? 'text-pylon' : 'text-def' },
            { label: 'Plays', value: gameState.totalPlays, color: 'text-chalk' },
            { label: 'Yards', value: gameState.totalYards, color: 'text-chalk' },
            { label: 'Clock left', value: formatClock(gameState.clockSeconds), color: 'text-chalk' },
          ].map((s, i) => (
            <motion.div key={s.label} className="bg-stands-800 p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.6 + i * 0.07 }}>
              <div className="type-label text-chalk-dim">{s.label}</div>
              <div className={`type-display text-5xl ${s.color}`}>{s.value}</div>
            </motion.div>
          ))}
        </motion.div>

        <div>
          <div className="mb-2 flex justify-between font-cond text-sm font-bold text-chalk-dim">
            <span>Your goal line</span>
            <span>Drive chart</span>
            <span>{d.abbr} end zone</span>
          </div>
          <DriveChart game={gameState} />
        </div>

        {children}

        <motion.div className="flex flex-wrap gap-3" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 1.1 }}>
          {once ? (
            <Link href="/play" className="plate type-button bg-pylon px-8 py-4 text-2xl text-stands-900 hover:brightness-110">
              Play a regular game
            </Link>
          ) : (
            <>
              <button onClick={onRematch} className="plate type-button bg-pylon px-8 py-4 text-2xl text-stands-900 hover:brightness-110" autoFocus>
                Run it back
              </button>
              <button onClick={onNewDraft} className="plate type-button bg-stands-700 px-8 py-4 text-2xl text-chalk hover:bg-stands-600">
                New draft
              </button>
            </>
          )}
          <Link href="/" className="plate type-button grid place-items-center px-6 py-4 text-xl text-chalk-dim hover:text-chalk">
            Main menu
          </Link>
        </motion.div>
      </div>
    </motion.div>
  );
}
