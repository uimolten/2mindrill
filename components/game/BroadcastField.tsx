'use client';

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Defense } from '@/types/game';
import { DEFENSE, LABELS, OFFENSE, PlayScript, SpriteId, formation } from '@/lib/playAnimation';

const YD = 18; // pixels per yard on the field plane
const FIELD_W = 120 * YD; // includes both end zones
const FIELD_H = Math.round(53.33 * YD);
const TILT = 56; // camera pitch in degrees
const px = (yard: number) => (10 + yard) * YD;
const py = (lateral: number) => FIELD_H / 2 + lateral * YD;

interface BroadcastFieldProps {
  los: number;
  lineToGain: number | null;
  script: PlayScript | null;
  playKey: number;
  defense: Defense;
  onPlayEnd: () => void;
}

function Token({ kind, label, highlight }: { kind: 'off' | 'def'; label?: string; highlight?: boolean }) {
  const color = kind === 'off' ? '#FF6A13' : '#E2213B';
  return (
    <div
      className="absolute bottom-0 left-0 flex -translate-x-1/2 flex-col items-center"
      style={{ transform: `translateX(-50%) rotateX(-${TILT}deg)`, transformOrigin: '50% 100%' }}
    >
      <div className="h-[13px] w-[13px] rounded-full border-2" style={{ background: kind === 'off' ? '#F2F0E6' : '#1a0306', borderColor: color }} />
      <div
        className="-mt-px grid h-[20px] w-[22px] place-items-center rounded-t-[7px] font-cond text-[10px] font-black leading-none text-white"
        style={{ background: color, boxShadow: highlight ? '0 0 0 2px #FFD400, 0 0 14px 4px rgba(255,212,0,.7)' : 'inset 0 -4px 0 rgba(0,0,0,.25)' }}
      >
        {label}
      </div>
    </div>
  );
}

function FieldMarkings({ defense }: { defense: Defense }) {
  const yardLines = useMemo(() => Array.from({ length: 21 }, (_, i) => i * 5), []);
  const numbers = [10, 20, 30, 40, 50, 60, 70, 80, 90];
  return (
    <>
      {/* Turf with 5-yard mowing stripes */}
      <div className="absolute inset-0" style={{ background: `repeating-linear-gradient(90deg, #1E6B3A 0 ${5 * YD}px, #1A6134 ${5 * YD}px ${10 * YD}px)` }} />
      {/* End zones */}
      <div className="absolute inset-y-0 left-0 grid place-items-center overflow-hidden bg-stands-700" style={{ width: 10 * YD }}>
        <span className="type-display whitespace-nowrap text-[110px] text-fd/80" style={{ transform: 'rotate(-90deg)' }}>2:00 Drill</span>
      </div>
      <div className="absolute inset-y-0 right-0 grid place-items-center overflow-hidden" style={{ width: 10 * YD, background: defense.color }}>
        <span className="type-display whitespace-nowrap text-[120px] text-white/85" style={{ transform: 'rotate(90deg)' }}>{defense.abbr} {defense.abbr}</span>
      </div>
      {/* Yard lines */}
      {yardLines.map((y) => (
        <div key={y} className="absolute inset-y-0 bg-chalk/80" style={{ left: px(y) - (y % 50 === 0 ? 2 : 1), width: y % 50 === 0 ? 4 : 2 }} />
      ))}
      {/* Hash marks and sideline ticks */}
      {[FIELD_H / 2 - 3.1 * YD, FIELD_H / 2 + 3.1 * YD - 10, 4, FIELD_H - 14].map((top, i) => (
        <div key={i} className="absolute h-[10px]" style={{ top, left: px(0), width: 100 * YD, background: `repeating-linear-gradient(90deg, rgba(242,240,230,.75) 0 2px, transparent 2px ${YD}px)` }} />
      ))}
      {/* Numbers */}
      {numbers.map((n) => {
        const label = n > 50 ? 100 - n : n;
        return (
          <React.Fragment key={n}>
            <span className="type-display absolute -translate-x-1/2 text-[64px] leading-none text-chalk/85" style={{ left: px(n), top: FIELD_H - 12 * YD }}>{label}</span>
            <span className="type-display absolute -translate-x-1/2 rotate-180 text-[64px] leading-none text-chalk/85" style={{ left: px(n), top: 8 * YD }}>{label}</span>
          </React.Fragment>
        );
      })}
      {/* Sideline border */}
      <div className="absolute inset-0 border-[6px] border-chalk/90" />
    </>
  );
}

export function BroadcastField({ los, lineToGain, script, playKey, defense, onPlayEnd }: BroadcastFieldProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [vw, setVw] = useState(1200);

  useLayoutEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setVw(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // End-of-play callback once the choreography finishes
  useEffect(() => {
    if (!script) return;
    const t = setTimeout(onPlayEnd, script.duration * 1000 + 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playKey]);

  const camX = (yard: number) => vw * 0.46 - px(Math.min(Math.max(yard, -2), 102)) - (vw < 768 ? 0 : 60);
  const idle = formation(los);
  const scriptTracks = script ? Object.fromEntries(script.tracks.map((t) => [t.id, t])) : null;
  const playTransition = script ? { duration: script.duration, ease: 'linear' as const } : null;

  const sprite = (id: SpriteId) => {
    if (id === 'ball') return null;
    const kind = (OFFENSE as readonly string[]).includes(id) ? 'off' : 'def';
    const tr = scriptTracks?.[id];
    const animate = tr ? { x: tr.xs.map(px), y: tr.ys.map(py) } : { x: px(idle[id].x), y: py(idle[id].y) };
    const transition = tr && playTransition ? { ...playTransition, times: tr.times } : { type: 'spring' as const, stiffness: 60, damping: 16, mass: 1.2 };
    return (
      <motion.div
        key={`${id}-${tr ? playKey : 'idle'}`}
        className="absolute left-0 top-0 [transform-style:preserve-3d]"
        initial={tr ? { x: px(tr.xs[0]), y: py(tr.ys[0]) } : false}
        animate={animate}
        transition={transition}
      >
        <div className="absolute h-[8px] w-[20px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-black/40" />
        <Token kind={kind} label={LABELS[id]} highlight={Boolean(script && script.carrierId === id)} />
      </motion.div>
    );
  };

  const ballTrack = scriptTracks?.ball;

  return (
    <div ref={viewportRef} className="relative h-[clamp(320px,50vh,520px)] w-full overflow-hidden bg-stands-900 [perspective:1300px] [perspective-origin:50%_15%]">
      {/* Stands + crowd flashes */}
      <div className="absolute inset-x-0 top-0 h-[34%] bg-[radial-gradient(ellipse_at_50%_120%,#1F2B5E,transparent_70%)]" />
      <div className="absolute inset-x-0 top-0 h-[30%] opacity-60" style={{ backgroundImage: 'radial-gradient(rgba(242,240,230,.18) 1px, transparent 1.5px)', backgroundSize: '9px 7px' }} />
      {Array.from({ length: 14 }).map((_, i) => (
        <span
          key={i}
          className="absolute h-1 w-1 rounded-full bg-white animate-flicker"
          style={{ left: `${(i * 37) % 100}%`, top: `${4 + ((i * 13) % 22)}%`, animationDelay: `${(i * 0.7) % 4}s`, animationDuration: `${2.5 + (i % 4)}s` }}
        />
      ))}

      {/* Camera dolly */}
      <motion.div
        className="absolute left-0 top-[44%] [transform-style:preserve-3d]"
        initial={false}
        animate={{ x: script ? [camX(script.cameraFrom), camX(script.cameraFrom), camX(script.cameraTo)] : camX(los) }}
        transition={script ? { duration: script.duration, times: [0, 0.38, 1], ease: 'easeInOut' } : { type: 'spring', stiffness: 50, damping: 18 }}
      >
        <div
          className="absolute [transform-style:preserve-3d]"
          style={{ width: FIELD_W, height: FIELD_H, top: -FIELD_H / 2, transform: `rotateX(${TILT}deg)`, transformOrigin: '50% 50%', boxShadow: '0 0 0 60px #154d29' }}
        >
          <FieldMarkings defense={defense} />

          {/* Line of scrimmage + line to gain */}
          <motion.div className="absolute inset-y-0 w-[5px] bg-los shadow-[0_0_14px_3px_rgba(47,128,255,.75)]" initial={false} animate={{ left: px(script ? script.cameraFrom : los) - 2 }} transition={{ type: 'spring', stiffness: 80, damping: 18 }} />
          {lineToGain !== null && lineToGain < 100 && (
            <motion.div className="absolute inset-y-0 w-[5px] bg-fd shadow-[0_0_14px_3px_rgba(255,212,0,.7)]" initial={false} animate={{ left: px(lineToGain) - 2 }} transition={{ type: 'spring', stiffness: 80, damping: 18 }} />
          )}

          {DEFENSE.map(sprite)}
          {OFFENSE.map(sprite)}

          {/* Ball: shadow on the turf, ball lifted with translateZ */}
          {ballTrack && playTransition && (
            <>
              <motion.div key={`bs-${playKey}`} className="absolute left-0 top-0" initial={{ x: px(ballTrack.xs[0]), y: py(ballTrack.ys[0]) }} animate={{ x: ballTrack.xs.map(px), y: ballTrack.ys.map(py) }} transition={{ ...playTransition, times: ballTrack.times }}>
                <div className="h-[6px] w-[12px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-black/50" />
              </motion.div>
              <motion.div
                key={`b-${playKey}`}
                className="absolute left-0 top-0 [transform-style:preserve-3d]"
                initial={{ x: px(ballTrack.xs[0]), y: py(ballTrack.ys[0]), z: ballTrack.zs[0] * YD }}
                animate={{ x: ballTrack.xs.map(px), y: ballTrack.ys.map(py), z: ballTrack.zs.map((z) => z * YD) }}
                transition={{ ...playTransition, times: ballTrack.times }}
              >
                <div style={{ transform: `rotateX(-${TILT}deg)` }} className="-translate-x-1/2 -translate-y-1/2">
                  <div className="h-[11px] w-[18px] rounded-[50%] border border-[#3b1d07] bg-[#8B4A1C] shadow-[0_0_10px_rgba(255,212,0,.6)]">
                    <div className="mx-auto mt-[4px] h-px w-2 bg-white" />
                  </div>
                </div>
              </motion.div>
            </>
          )}
        </div>
      </motion.div>

      {/* Vignette */}
      <div className="pointer-events-none absolute inset-0 shadow-[inset_0_0_120px_40px_rgba(3,6,26,.85)]" />
    </div>
  );
}
