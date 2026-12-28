'use client';

import React, { useEffect, useState } from 'react';
import { AnimatePresence, LayoutGroup, motion } from 'framer-motion';
import { Player, DraftState, DraftSlotKey, Position, Defense } from '@/types/game';
import { PlayerCard } from './ui/PlayerCard';
import { PackOpening } from './PackOpening';
import { RefreshCw, Shuffle } from 'lucide-react';
import { thud } from '@/lib/sound';

interface DraftScreenProps {
  draftState: DraftState;
  onUpdateDraft: React.Dispatch<React.SetStateAction<DraftState>>;
  onStartGame: () => void;
  onResetDraft: () => void;
  seed?: string;
  /** Daily drill: the lineup is set for everyone, so nothing can be drafted or swapped. */
  locked?: boolean;
  lockedError?: boolean;
}

type SlotDef = { key: DraftSlotKey; position: Position; label: string; full: string; x: string; y: string };

// Formation coordinates (percent of the board): trips-right shotgun look
const SLOTS: SlotDef[] = [
  { key: 'wr1', position: 'WR1', label: 'WR1', full: 'Wide receiver 1', x: '9%', y: '30%' },
  { key: 'te', position: 'TE', label: 'TE', full: 'Tight end', x: '70%', y: '30%' },
  { key: 'wr2', position: 'WR2', label: 'WR2', full: 'Wide receiver 2', x: '91%', y: '30%' },
  { key: 'qb', position: 'QB', label: 'QB', full: 'Quarterback', x: '40%', y: '62%' },
  { key: 'rb', position: 'RB', label: 'RB', full: 'Running back', x: '60%', y: '68%' },
];

function DefenseMeter({ label, value }: { label: string; value: number }) {
  // value is a multiplier: 0.74 (elite) .. 1.0 (average). Show "stinginess".
  const pct = Math.min(1, Math.max(0, (1.05 - value) / 0.35));
  return (
    <div className="min-w-[150px]">
      <div className="flex justify-between font-cond text-xs font-bold text-chalk/80">
        <span>{label}</span>
        <span>×{value.toFixed(2)}</span>
      </div>
      <div className="mt-1 h-2 bg-black/40">
        <motion.div className="h-full bg-chalk" initial={{ width: 0 }} animate={{ width: `${pct * 100}%` }} transition={{ delay: 0.4, duration: 0.8, ease: 'easeOut' }} />
      </div>
    </div>
  );
}

function OpponentBanner({ defense, onReroll }: { defense: Defense; onReroll?: () => void }) {
  return (
    <motion.section
      key={defense.id}
      initial={{ x: 80, opacity: 0 }}
      animate={{ x: 0, opacity: 1 }}
      transition={{ type: 'spring', stiffness: 200, damping: 24 }}
      className="plate relative overflow-hidden bg-def"
      aria-label="Tonight's opponent"
    >
      <div className="absolute inset-y-0 right-0 w-1/3 opacity-60" style={{ background: `linear-gradient(100deg, transparent, ${defense.color})` }} />
      <div className="absolute -right-6 -top-10 select-none type-display text-[11rem] leading-none text-black/15" aria-hidden>{defense.abbr}</div>
      <div className="relative flex flex-col gap-5 p-5 md:flex-row md:items-end md:justify-between md:p-6">
        <div className="max-w-2xl">
          <p className="font-cond text-sm font-bold text-white/80">Tonight’s opponent · {defense.year}</p>
          <h2 className="type-display slant mt-1 text-4xl text-white md:text-5xl">
            {defense.team} <span className="text-stands-900">“{defense.nickname}”</span>
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-white/85">{defense.description}</p>
        </div>
        <div className="flex items-end gap-5">
          <div className="space-y-2">
            <DefenseMeter label="Run D" value={defense.runDefRating} />
            <DefenseMeter label="Pass D" value={defense.passDefRating} />
          </div>
          {onReroll && (
            <button onClick={onReroll} className="plate-sm flex items-center gap-2 bg-stands-900/80 px-3 py-2 font-cond text-sm font-bold text-chalk hover:bg-stands-900" title="New opponent (clears your squad)">
              <Shuffle className="h-4 w-4" /> New opponent
            </button>
          )}
        </div>
      </div>
    </motion.section>
  );
}

function EmptySlot({ slot, onClick }: { slot: SlotDef; onClick: () => void }) {
  return (
    <motion.button
      type="button"
      onClick={onClick}
      whileHover={{ scale: 1.06 }}
      whileTap={{ scale: 0.95 }}
      className="group relative grid h-[188px] w-[132px] place-items-center border-2 border-dashed border-chalk/40 bg-stands-900/50 backdrop-blur-sm transition-colors hover:border-pylon hover:bg-stands-900/70"
      aria-label={`Draft a ${slot.full}`}
    >
      <motion.span className="absolute inset-0 border-2 border-pylon" animate={{ opacity: [0, 0.8, 0] }} transition={{ duration: 2, repeat: Infinity }} />
      <span className="text-center">
        <span className="type-display block text-5xl text-chalk/80 group-hover:text-pylon">{slot.label}</span>
        <span className="type-button mt-2 block text-sm text-pylon">Open pack</span>
      </span>
    </motion.button>
  );
}

export const DraftScreen: React.FC<DraftScreenProps> = ({ draftState, onUpdateDraft, onStartGame, onResetDraft, seed, locked = false, lockedError = false }) => {
  const [activeSlot, setActiveSlot] = useState<SlotDef | null>(null);
  // Candidates are remembered per slot so closing a pack doesn't reroll it
  const [slotCandidates, setSlotCandidates] = useState<Partial<Record<DraftSlotKey, Player[]>>>({});

  const hasAnyDrafted = Boolean(draftState.qb || draftState.rb || draftState.wr1 || draftState.wr2 || draftState.te);
  useEffect(() => {
    if (!hasAnyDrafted && !draftState.defense) setSlotCandidates({});
  }, [hasAnyDrafted, draftState.defense]);

  // Pick the opponent on first load
  // Applied to the *current* draft, so a pick made while this loads isn't lost
  const needsOpponent = !draftState.defense && !locked;
  const [opponentAttempt, setOpponentAttempt] = useState(0);
  useEffect(() => {
    if (!needsOpponent) return;
    let stale = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    fetch(`/api/draft-pool${seed ? `?seed=${seed}` : ''}`)
      .then((r) => r.json())
      .then((d) => {
        if (stale) return;
        if (!d.success || !d.defense) throw new Error('No opponent returned');
        onUpdateDraft((cur) => {
          if (cur.defense) return cur;
          const next = { ...cur, defense: d.defense };
          return { ...next, isComplete: Boolean(next.qb && next.rb && next.wr1 && next.wr2 && next.te && next.defense) };
        });
      })
      .catch(() => {
        // Retry with backoff so a blip doesn't leave kickoff disabled until a reload
        if (!stale) retry = setTimeout(() => setOpponentAttempt((n) => n + 1), Math.min(10_000, 1000 * 2 ** opponentAttempt));
      });
    return () => {
      stale = true; // reset or unmount before the response: drop it
      clearTimeout(retry);
    };
  }, [needsOpponent, onUpdateDraft, seed, opponentAttempt]);

  const fetchCandidates = async (slot: SlotDef): Promise<Player[]> => {
    const cached = slotCandidates[slot.key];
    if (cached?.length) return cached;
    const res = await fetch(`/api/draft-pool?position=${slot.position}${seed ? `&seed=${seed}` : ''}`);
    const data = await res.json();
    if (!data.success) throw new Error(data.error || 'Could not open this pack. Try again.');
    setSlotCandidates((prev) => ({ ...prev, [slot.key]: data.candidates }));
    return data.candidates;
  };

  const handleSelect = (player: Player) => {
    if (!activeSlot) return;
    const next: DraftState = { ...draftState, [activeSlot.key]: player };
    next.isComplete = Boolean(next.qb && next.rb && next.wr1 && next.wr2 && next.te && next.defense);
    onUpdateDraft(next);
    setActiveSlot(null);
    setTimeout(() => thud(80, 0.45), 380);
  };

  const handleRerollDefense = async () => {
    const res = await fetch('/api/draft-pool');
    const data = await res.json();
    if (data.success && data.defense) {
      onUpdateDraft({ defense: data.defense, isComplete: false, qb: null, rb: null, wr1: null, wr2: null, te: null });
      setSlotCandidates({});
    }
  };

  const filled = SLOTS.filter((s) => draftState[s.key]).length;
  const roster = SLOTS.map((s) => draftState[s.key]).filter(Boolean) as Player[];
  const teamOvr = roster.length ? Math.round(roster.reduce((a, p) => a + (p.ovr ?? 70), 0) / roster.length) : null;

  return (
    <LayoutGroup>
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-6 md:px-8">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="type-display slant text-5xl text-chalk md:text-6xl">{locked ? 'Today’s lineup' : 'Build your offense'}</h1>
            <p className="mt-1 font-cond text-lg text-chalk-dim">
              {locked
                ? lockedError
                  ? 'Couldn’t load today’s lineup. Check your connection and reload.'
                  : 'Everyone gets the same five players against the same defense, and one try. Your drive counts from kickoff.'
                : 'Open a pack for each position and keep one of three players.'}
            </p>
          </div>
          <div className="flex items-center gap-2 font-cond text-sm font-bold">
            {SLOTS.map((s) => (
              <span key={s.key} className={`plate-sm px-2.5 py-1 ${draftState[s.key] ? 'bg-fd text-stands-900' : 'bg-stands-700 text-chalk-dim'}`}>{s.label}</span>
            ))}
          </div>
        </div>

        {draftState.defense && <OpponentBanner defense={draftState.defense} onReroll={seed ? undefined : handleRerollDefense} />}

        {/* Formation board */}
        <section aria-label="Your formation" className="relative overflow-hidden border-4 border-chalk/80 turf-stripes [--stripe:48px] md:h-[520px]">
          <div className="pointer-events-none absolute inset-0 hidden md:block" aria-hidden>
            {/* line of scrimmage + hash marks */}
            <div className="absolute inset-x-0 top-[51%] h-1 bg-los shadow-[0_0_12px_#2F80FF]" />
            <div className="absolute inset-x-0 top-[22%] border-t-2 border-dashed border-fd/70" />
            <span className="absolute right-3 top-[22%] -translate-y-full font-cond text-xs font-bold text-fd">Line to gain</span>
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="absolute top-[54%] h-6 w-6 rounded-full border-2 border-chalk bg-stands-900/40" style={{ left: `calc(${42 + i * 4}% - 12px)` }} />
            ))}
            {/* defense marks */}
            {[18, 30, 44, 50, 56, 70, 82].map((x, i) => (
              <span key={i} className="type-display absolute text-3xl text-def/80" style={{ left: `${x}%`, top: i % 2 ? '8%' : '38%' }}>×</span>
            ))}
          </div>

          <div className="relative flex flex-wrap justify-center gap-4 p-4 md:absolute md:inset-0 md:block md:p-0">
            {SLOTS.map((slot) => {
              const p = draftState[slot.key];
              return (
                <div key={slot.key} data-slot={slot.key} className="md:absolute md:-translate-x-1/2 md:-translate-y-1/2" style={{ left: slot.x, top: slot.y }}>
                  <div className="md:hidden type-label mb-1 text-center text-chalk">{slot.label}</div>
                  {p ? (
                    <div className="group relative">
                      <PlayerCard player={p} size="sm" slotLabel={slot.label} layoutId={`card-${p.id}`} action="Swap" onClick={locked ? undefined : () => setActiveSlot(slot)} />
                      {!locked && <span className="type-label pointer-events-none absolute -bottom-6 left-1/2 hidden -translate-x-1/2 whitespace-nowrap text-chalk opacity-0 transition-opacity group-hover:opacity-100 md:block">
                        <RefreshCw className="mr-1 inline h-3 w-3" />Swap
                      </span>}
                    </div>
                  ) : locked ? (
                    <div className="h-[188px] w-[132px] animate-pulse border-2 border-chalk/20 bg-stands-900/50" aria-label={`Loading ${slot.full}`} />
                  ) : (
                    <EmptySlot slot={slot} onClick={() => setActiveSlot(slot)} />
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Kickoff bar */}
        <div className="plate flex flex-col items-center justify-between gap-4 bg-stands-800 p-4 md:flex-row md:p-5">
          <div className="flex items-center gap-6">
            <div>
              <div className="type-label text-chalk-dim">Team overall</div>
              <motion.div key={teamOvr ?? 'none'} initial={{ scale: 1.4, color: '#FFD400' }} animate={{ scale: 1, color: '#F2F0E6' }} className="type-display text-5xl">
                {teamOvr ?? '--'}
              </motion.div>
            </div>
            <div className="h-12 w-px bg-white/10" />
            <div>
              <div className="type-label text-chalk-dim">Signed</div>
              <div className="type-display text-5xl text-chalk">{filled}<span className="text-chalk-dim">/5</span></div>
            </div>
          </div>
          <div className="flex w-full items-center gap-3 md:w-auto">
            {!locked && <button onClick={() => { setSlotCandidates({}); onResetDraft(); }} className="plate-sm px-4 py-3 font-cond font-bold text-chalk-dim hover:bg-stands-700 hover:text-chalk">
              Start over
            </button>}
            <motion.button
              onClick={onStartGame}
              disabled={!draftState.isComplete}
              whileHover={draftState.isComplete ? { scale: 1.04 } : undefined}
              whileTap={draftState.isComplete ? { scale: 0.97 } : undefined}
              animate={draftState.isComplete ? { boxShadow: ['0 0 0 0 rgba(255,106,19,0.7)', '0 0 0 18px rgba(255,106,19,0)'] } : {}}
              transition={{ boxShadow: { duration: 1.4, repeat: Infinity } }}
              className="plate type-button relative flex-1 overflow-hidden bg-pylon px-10 py-4 text-3xl text-stands-900 disabled:cursor-not-allowed disabled:bg-stands-700 disabled:text-chalk-dim md:flex-none"
            >
              {draftState.isComplete ? 'Kick off' : locked ? 'Loading…' : `Sign ${5 - filled} more`}
              {draftState.isComplete && <span className="absolute inset-y-0 left-0 w-1/3 animate-shine bg-gradient-to-r from-transparent via-white/50 to-transparent" />}
            </motion.button>
          </div>
        </div>
      </div>

      <AnimatePresence>
        {activeSlot && (
          <PackOpening
            key={activeSlot.key}
            label={activeSlot.label}
            title={activeSlot.full}
            loadCandidates={() => fetchCandidates(activeSlot)}
            current={draftState[activeSlot.key]}
            onSelect={handleSelect}
            onClose={() => setActiveSlot(null)}
          />
        )}
      </AnimatePresence>
    </LayoutGroup>
  );
};
