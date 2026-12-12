'use client';

import React from 'react';
import { motion, useMotionValue, useSpring, useTransform } from 'framer-motion';
import { Player, Position, Tier } from '@/types/game';

export const TIER_STYLE: Record<Tier, { label: string; color: string; glow: string; grad: string }> = {
  LEGEND: { label: 'Legend', color: '#B48CFF', glow: 'rgba(180,140,255,0.55)', grad: 'linear-gradient(150deg,#C9A8FF 0%,#7B4DE0 38%,#1A1150 100%)' },
  GOLD: { label: 'Gold', color: '#F5C542', glow: 'rgba(245,197,66,0.45)', grad: 'linear-gradient(150deg,#FFE08A 0%,#C9921A 40%,#2A1C05 100%)' },
  SILVER: { label: 'Silver', color: '#C9D1E0', glow: 'rgba(201,209,224,0.35)', grad: 'linear-gradient(150deg,#EEF2F8 0%,#8C97AD 42%,#1B2233 100%)' },
  BRONZE: { label: 'Bronze', color: '#C9814A', glow: 'rgba(201,129,74,0.35)', grad: 'linear-gradient(150deg,#E8A877 0%,#8A4A22 42%,#24130A 100%)' },
};

export function statLines(p: Player): { label: string; value: string }[] {
  if (p.position === 'QB') return [
    { label: 'CMP%', value: p.completionPct.toFixed(1) },
    { label: 'YPA', value: p.passYardsPerAtt.toFixed(1) },
  ];
  if (p.position === 'RB') return [{ label: 'YPC', value: p.rushYardsPerAtt.toFixed(1) }];
  return [{ label: 'CATCH%', value: p.catchPct.toFixed(1) }];
}

const posLabel = (pos: Position, override?: string) => override ?? (pos.startsWith('WR') ? 'WR' : pos);

interface PlayerCardProps {
  player: Player;
  size?: 'sm' | 'md' | 'lg';
  slotLabel?: string;
  tilt?: boolean;
  className?: string;
  onClick?: () => void;
  layoutId?: string;
  /** Verb for the accessible name when clickable, e.g. "Draft" or "Swap". */
  action?: string;
}

const SIZES = {
  sm: 'w-[132px] h-[188px]',
  md: 'w-[176px] h-[250px]',
  lg: 'w-[220px] h-[312px]',
};

/**
 * Collectible-style player card. Tier sets the foil color; the card tilts toward the
 * cursor in 3D and a specular highlight follows it.
 */
export function PlayerCard({ player, size = 'md', slotLabel, tilt = true, className = '', onClick, layoutId, action = 'Draft' }: PlayerCardProps) {
  const tier = TIER_STYLE[player.tier ?? 'BRONZE'];
  const mx = useMotionValue(0.5);
  const my = useMotionValue(0.5);
  const rx = useSpring(useTransform(my, [0, 1], [12, -12]), { stiffness: 220, damping: 18 });
  const ry = useSpring(useTransform(mx, [0, 1], [-14, 14]), { stiffness: 220, damping: 18 });
  const glareX = useTransform(mx, (v) => `${v * 100}%`);
  const glareY = useTransform(my, (v) => `${v * 100}%`);
  const glare = useTransform([glareX, glareY], ([x, y]) => `radial-gradient(circle at ${x} ${y}, rgba(255,255,255,0.45), transparent 45%)`);

  const handleMove = (e: React.PointerEvent<HTMLElement>) => {
    if (!tilt) return;
    const r = e.currentTarget.getBoundingClientRect();
    mx.set((e.clientX - r.left) / r.width);
    my.set((e.clientY - r.top) / r.height);
  };
  const reset = () => { mx.set(0.5); my.set(0.5); };
  const small = size === 'sm';
  const Tag = onClick ? motion.button : motion.div;

  return (
    <div className={`[perspective:900px] ${className}`}>
      <Tag
        type={onClick ? 'button' : undefined}
        layoutId={layoutId}
        onClick={onClick}
        onPointerMove={handleMove}
        onPointerLeave={reset}
        style={{ rotateX: tilt ? rx : 0, rotateY: tilt ? ry : 0, background: tier.grad, boxShadow: `0 18px 40px -12px ${tier.glow}, 0 0 0 2px ${tier.color}` }}
        className={`relative ${SIZES[size]} plate overflow-hidden text-left [transform-style:preserve-3d] ${onClick ? 'cursor-pointer' : ''}`}
        aria-label={onClick ? `${action} ${player.name}, ${posLabel(player.position, slotLabel)}, overall ${player.ovr}` : undefined}
      >
        {/* Foil pattern */}
        <div className="absolute inset-0 opacity-25 mix-blend-overlay" style={{ backgroundImage: 'repeating-linear-gradient(115deg, rgba(255,255,255,.5) 0 2px, transparent 2px 9px)' }} />
        {/* Headshot */}
        <div className="absolute inset-x-0 top-[14%] bottom-[30%] flex items-end justify-center">
          {player.avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={player.avatarUrl} alt="" loading="lazy" className="h-full w-auto max-w-none object-contain object-bottom drop-shadow-[0_8px_12px_rgba(0,0,0,.5)]" style={{ WebkitMaskImage: 'linear-gradient(to top, transparent 0%, black 22%)' }} />
          ) : (
            <span className="type-display text-[5.5rem] text-white/15 leading-none" style={small ? { fontSize: '3.5rem' } : undefined} aria-hidden>
              {player.name.split(' ').map((w) => w[0]).join('').slice(0, 2)}
            </span>
          )}
        </div>
        {/* OVR + position */}
        <div className={`absolute left-0 top-0 flex flex-col items-start ${small ? 'p-2' : 'p-3'}`} style={{ transform: 'translateZ(30px)' }}>
          <span className={`type-display text-white drop-shadow ${small ? 'text-3xl' : 'text-5xl'}`}>{player.ovr ?? '--'}</span>
          <span className="type-label text-white/90 -mt-0.5">{posLabel(player.position, slotLabel)}</span>
        </div>
        <span className={`type-label absolute right-0 top-0 ${small ? 'p-2 text-[9px]' : 'p-3'}`} style={{ color: '#fff', textShadow: `0 0 8px ${tier.color}` }}>
          {tier.label}
        </span>
        {/* Name plate */}
        <div className={`absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/70 to-transparent ${small ? 'p-2 pt-6' : 'p-3 pt-8'}`} style={{ transform: 'translateZ(20px)' }}>
          <div className={`font-cond font-bold leading-tight text-white ${small ? 'text-sm' : 'text-lg'}`}>{player.name}</div>
          <div className={`font-cond text-chalk-dim ${small ? 'text-[10px]' : 'text-xs'}`}>{player.team} {player.year}</div>
          {!small && (
            <div className="mt-1.5 flex gap-4">
              {statLines(player).map((s) => (
                <div key={s.label}>
                  <div className="type-label text-[10px] text-chalk-dim">{s.label}</div>
                  <div className="font-cond text-lg font-bold leading-none text-fd">{s.value}</div>
                </div>
              ))}
            </div>
          )}
        </div>
        {/* Specular glare + moving shine */}
        {tilt && <motion.div className="pointer-events-none absolute inset-0 mix-blend-soft-light" style={{ background: glare }} />}
        <div className="pointer-events-none absolute inset-y-0 left-0 w-1/3 animate-shine bg-gradient-to-r from-transparent via-white/25 to-transparent" />
      </Tag>
    </div>
  );
}
