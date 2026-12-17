'use client';

import React, { useEffect, useRef, useState } from 'react';
import type { FieldScene, HudState } from '@/lib/three/fieldScene';
import { stickOutput, thumbOffset } from '@/lib/touchStick';

/** Base and thumb sizes, CSS pixels (the base shrinks on short landscape screens). */
const BASE = 116;
const THUMB = 48;

export function touchCapable(): boolean {
  if (typeof window === 'undefined') return false;
  return (window.matchMedia?.('(pointer: coarse)').matches ?? false) || navigator.maxTouchPoints > 0;
}

/**
 * Touch controls for a live snap: a translucent stick in the lower left that moves
 * whoever has the ball (through the same input as WASD), and one button per
 * eligible receiver on the right that throws him the ball. Dormant in menus and
 * before the snap. The stick takes its own pointer, so moving and throwing work at
 * the same time.
 */
export function TouchControls({ scene }: { scene: FieldScene }) {
  const [hud, setHud] = useState<HudState>({ live: false, receivers: [] });
  const [thumb, setThumb] = useState({ x: 0, y: 0 });
  const [size, setSize] = useState(BASE);
  /** Portrait phones keep the play bar along the bottom: the controls sit above it. */
  const [lift, setLift] = useState(20);
  const pointer = useRef<number | null>(null);
  const baseRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scene.onHud(setHud);
    return () => {
      scene.onHud(null);
      scene.setStick(null);
    };
  }, [scene]);

  // Short landscape phones get a smaller stick so it stays clear of the field
  useEffect(() => {
    const fit = () => {
      setSize(Math.round(Math.max(84, Math.min(BASE, window.innerHeight * 0.3))));
      setLift(window.innerHeight > window.innerWidth ? 96 : 20);
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);

  const release = () => {
    pointer.current = null;
    setThumb({ x: 0, y: 0 });
    scene.setStick(null);
  };
  const releaseRef = useRef(release);
  releaseRef.current = release;

  // Let go on anything that interrupts the gesture or ends the play
  useEffect(() => {
    const stop = () => releaseRef.current();
    const hidden = () => document.hidden && stop();
    window.addEventListener('blur', stop);
    window.addEventListener('orientationchange', stop);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('blur', stop);
      window.removeEventListener('orientationchange', stop);
      document.removeEventListener('visibilitychange', hidden);
      stop();
    };
  }, []);
  useEffect(() => {
    if (!hud.live) releaseRef.current();
  }, [hud.live]);

  const track = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = baseRef.current!.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2);
    const dy = e.clientY - (r.top + r.height / 2);
    const radius = r.width / 2;
    setThumb(thumbOffset(dx, dy, radius));
    scene.setStick(stickOutput(dx, dy, radius));
  };

  if (!hud.live) return null;

  return (
    <div className="pointer-events-none absolute inset-0 z-20 select-none">
      <div
        ref={baseRef}
        aria-label="Move"
        role="application"
        className="pointer-events-auto absolute rounded-full border-2 border-white/30 bg-white/10 backdrop-blur-[2px]"
        style={{
          width: size,
          height: size,
          left: 'calc(env(safe-area-inset-left, 0px) + 20px)',
          bottom: `calc(env(safe-area-inset-bottom, 0px) + ${lift}px)`,
          touchAction: 'none',
        }}
        onPointerDown={(e) => {
          e.stopPropagation();
          e.preventDefault();
          if (pointer.current !== null) return;
          pointer.current = e.pointerId;
          e.currentTarget.setPointerCapture(e.pointerId);
          track(e);
        }}
        onPointerMove={(e) => {
          if (e.pointerId !== pointer.current) return;
          e.stopPropagation();
          track(e);
        }}
        onPointerUp={(e) => e.pointerId === pointer.current && release()}
        onPointerCancel={(e) => e.pointerId === pointer.current && release()}
        onLostPointerCapture={(e) => e.pointerId === pointer.current && release()}
      >
        <div className="absolute inset-[22%] rounded-full border border-white/15" />
        <div
          className="absolute rounded-full border border-white/70 bg-white/80 shadow-[0_2px_10px_rgba(0,0,0,.45)]"
          style={{
            width: THUMB,
            height: THUMB,
            left: `calc(50% - ${THUMB / 2}px)`,
            top: `calc(50% - ${THUMB / 2}px)`,
            transform: `translate(${thumb.x}px, ${thumb.y}px)`,
          }}
        />
      </div>

      {hud.receivers.length > 0 && (
        <div
          className="pointer-events-auto absolute flex flex-wrap-reverse justify-end gap-2.5"
          style={{
            right: 'calc(env(safe-area-inset-right, 0px) + 16px)',
            bottom: `calc(env(safe-area-inset-bottom, 0px) + ${lift}px)`,
            maxWidth: 'min(46vw, 260px)',
            touchAction: 'none',
          }}
        >
          {hud.receivers.map((r) => (
            <button
              key={r.id}
              type="button"
              aria-label={`Throw to ${r.name}`}
              className="flex h-14 w-14 flex-col items-center justify-center rounded-full border-[3px] border-fd bg-stands-950/90 font-cond leading-none text-fd shadow-[0_3px_12px_rgba(0,0,0,.5)] active:scale-95 active:bg-fd active:text-stands-950"
              style={{ touchAction: 'none' }}
              onPointerDown={(e) => {
                e.stopPropagation();
                e.preventDefault();
                scene.throwTo(r.id);
              }}
            >
              <span className="text-xl font-black italic">{r.number ?? '•'}</span>
              <span className="max-w-[3.2rem] truncate text-[9px] font-bold uppercase tracking-wide text-chalk">{r.name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
