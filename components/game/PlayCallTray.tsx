'use client';

import { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { DraftState, GameState } from '@/types/game';
import { isHailMarySituation, playOdds } from '@/lib/gameEngine';
import { GROUP_LABEL, PLAYBOOK, PlayDef, PlayGroup, PlayId, Skill } from '@/lib/playbook';
import { formation } from '@/lib/playAnimation';
import { tick } from '@/lib/sound';
import type { Evaluation } from '@/lib/simulation';
import { fmtPct } from './WinProbability';

const GROUPS: PlayGroup[] = ['run', 'short', 'medium', 'deep', 'hail'];

// Play art: the field from above, the line of scrimmage near the bottom, downfield up
const ART_W = 120;
const ART_H = 76;
const sx = (lateral: number) => ART_W / 2 + lateral * 2.25;
const sy = (downfield: number) => Math.max(3, 54 - downfield * 1.6);
const BASE = formation(0);
const LINE: (keyof typeof BASE)[] = ['lt', 'lg', 'c', 'rg', 'rt'];

function routePath(play: PlayDef, skill: Skill): string | null {
  const start = BASE[skill];
  if (play.type === 'RUN' && skill === 'rb' && play.runPath) {
    return `M${sx(start.y)} ${sy(start.x)} ` + play.runPath.map(([dx, dy]) => `L${sx(dy)} ${sy(dx)}`).join(' ');
  }
  const r = play.routes[skill];
  if (!r) return null;
  return `M${sx(start.y)} ${sy(start.x)} ` + r.pts.map(([dx, dy]) => `L${sx(start.y + dy)} ${sy(start.x + dx)}`).join(' ');
}

function PlayArt({ play, active }: { play: PlayDef; active: boolean }) {
  const paths = (['wr1', 'wr2', 'te', 'rb'] as Skill[])
    .map((s) => ({ s, d: routePath(play, s), primary: s === play.primary }))
    .filter((p): p is { s: Skill; d: string; primary: boolean } => Boolean(p.d))
    // Primary read drawn last, on top
    .sort((a, b) => Number(a.primary) - Number(b.primary));
  return (
    <svg viewBox={`0 0 ${ART_W} ${ART_H}`} className="h-full w-full" aria-hidden>
      <rect width={ART_W} height={ART_H} fill="#1E6B3A" />
      {[10, 20].map((y) => <line key={y} x1="0" x2={ART_W} y1={sy(y)} y2={sy(y)} stroke="#F2F0E6" strokeOpacity=".16" />)}
      <line x1="0" x2={ART_W} y1={sy(0)} y2={sy(0)} stroke="#2F80FF" strokeWidth="1.6" />
      {LINE.map((id) => <circle key={id} cx={sx(BASE[id].y)} cy={sy(BASE[id].x)} r="2.4" fill="#F2F0E6" fillOpacity=".7" />)}
      <circle cx={sx(BASE.qb.y)} cy={sy(BASE.qb.x)} r="2.6" fill="#F2F0E6" />
      {paths.map(({ s, d, primary }) => (
        <motion.path
          key={s}
          d={d}
          fill="none"
          stroke={primary ? '#FFD400' : '#F2F0E6'}
          strokeOpacity={primary ? 1 : 0.5}
          strokeWidth={primary ? 2.6 : 1.6}
          strokeLinecap="round"
          strokeLinejoin="round"
          initial={false}
          animate={{ pathLength: active ? [0, 1] : 1 }}
          transition={{ duration: active ? 0.5 : 0, ease: 'easeOut' }}
        />
      ))}
      {(['wr1', 'wr2', 'te', 'rb'] as Skill[]).map((s) => (
        <circle key={s} cx={sx(BASE[s].y)} cy={sy(BASE[s].x)} r="2.6" fill={s === play.primary ? '#FFD400' : '#F2F0E6'} />
      ))}
    </svg>
  );
}

interface PlayCallTrayProps {
  draftState: DraftState;
  gameState: GameState;
  disabled: boolean;
  onCall: (id: PlayId) => void;
  /** The play called and waiting for the snap. */
  selected?: PlayId | null;
  /** Monte Carlo result for this snap, if it's ready. */
  analytics?: Evaluation | null;
  /** The call the offensive coordinator recommended. */
  ocPick?: PlayId | null;
}

export function PlayCallTray({ draftState, gameState, disabled, onCall, selected, analytics, ocPick }: PlayCallTrayProps) {
  const [hover, setHover] = useState<PlayId | null>(null);
  const lastPlay = isHailMarySituation(gameState);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (disabled || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
      const play = PLAYBOOK.find((p) => p.hotkey === e.key);
      if (play) onCall(play.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [disabled, onCall]);

  const odds = useMemo(
    () => new Map(PLAYBOOK.map((p) => [p.id, playOdds(draftState, p.id, gameState)])),
    [draftState, gameState]
  );

  let index = 0;
  return (
    <div className="grid gap-x-3 gap-y-4 sm:grid-cols-2 lg:grid-cols-5" role="group" aria-label="Call a play">
      {GROUPS.map((g) => (
        <section key={g} aria-label={GROUP_LABEL[g]} className={g === 'hail' ? 'sm:col-span-2 lg:col-span-1' : ''}>
          <h3 className="mb-1.5 font-cond text-sm font-bold text-chalk-dim">{GROUP_LABEL[g]}</h3>
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-1">
            {PLAYBOOK.filter((p) => p.group === g).map((p) => {
              const i = index++;
              const m = odds.get(p.id)!;
              const active = hover === p.id;
              const isSelected = selected === p.id;
              const sim = analytics?.calls.find((c) => c.call === p.id);
              const modelPick = analytics?.best === p.id && !disabled;
              const oc = ocPick === p.id && !disabled;
              const ring = isSelected
                ? 'shadow-[0_0_0_2px_#FFD400,0_10px_28px_-8px_rgba(255,212,0,.55)]'
                : active && !disabled
                  ? 'shadow-[0_0_0_2px_#FF6A13,0_12px_30px_-8px_rgba(255,106,19,.6)]'
                  : oc
                    ? 'shadow-[0_0_0_2px_#FFD400]'
                    : 'shadow-[0_0_0_1px_rgba(255,255,255,.08)]';
              return (
                <motion.button
                  key={p.id}
                  type="button"
                  disabled={disabled}
                  onClick={(e) => { onCall(p.id); e.currentTarget.blur(); }}
                  onMouseEnter={() => { setHover(p.id); if (!disabled) tick(2600); }}
                  onMouseLeave={() => setHover(null)}
                  onFocus={() => setHover(p.id)}
                  onBlur={() => setHover(null)}
                  initial={{ y: 30, opacity: 0 }}
                  animate={{ y: disabled ? 8 : 0, opacity: disabled ? 0.45 : 1 }}
                  whileHover={disabled ? undefined : { y: -5 }}
                  whileTap={disabled ? undefined : { scale: 0.97 }}
                  transition={{ type: 'spring', stiffness: 420, damping: 30, delay: disabled ? 0 : i * 0.025 }}
                  className={`plate relative flex items-stretch gap-2 bg-stands-700 p-1.5 text-left transition-shadow disabled:cursor-not-allowed ${ring}`}
                  aria-pressed={isSelected}
                  aria-label={`${p.name}. ${p.summary} ${p.type === 'RUN' ? 'Hand off to' : 'First read'} ${m.who.name}, ${m.text}.${sim ? ` ${Math.round(sim.wp * 100)}% win probability.` : ''}${oc ? ' Coordinator pick.' : ''} Hotkey ${p.hotkey}`}
                  title={p.summary}
                >
                  <div className="relative aspect-[120/76] w-[46%] shrink-0 self-center overflow-hidden">
                    <PlayArt play={p} active={active} />
                    <span className="absolute left-1 top-1 grid h-5 w-5 place-items-center bg-stands-900/85 font-cond text-xs font-black text-fd">{p.hotkey}</span>
                    {g === 'hail' && lastPlay && (
                      <span className="absolute right-1 top-1 bg-def px-1.5 py-0.5 font-cond text-[11px] font-black text-white">Last play</span>
                    )}
                    {(oc || modelPick) && (
                      <span className={`absolute bottom-0.5 right-0.5 px-1 py-0.5 font-cond text-[10px] font-black ${oc ? 'bg-fd text-stands-900' : 'bg-stands-900/85 text-fd'}`}>
                        {oc ? 'OC call' : 'Model pick'}
                      </span>
                    )}
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col justify-center">
                  <span className="type-button truncate text-base leading-tight text-chalk">{p.name}</span>
                  <span className="truncate font-cond text-xs font-semibold text-chalk-dim">{m.who.name}</span>
                  <div className="mt-0.5 flex flex-wrap items-center justify-between gap-x-1 font-cond text-xs">
                    <span className="truncate font-bold text-fd">{m.text}</span>
                    {sim ? (
                      <span className="shrink-0 font-semibold text-chalk" title={`Win probability if you call this, from ${sim.n.toLocaleString()} simulated drives (±${(sim.se * 196).toFixed(1)} pts at 95%)`}>
                        {fmtPct(sim.wp)}%
                      </span>
                    ) : (
                      <span className="h-3 w-8 shrink-0 animate-pulse bg-white/10" aria-hidden />
                    )}
                  </div>
                  </div>
                </motion.button>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
