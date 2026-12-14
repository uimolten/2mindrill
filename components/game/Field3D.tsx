'use client';

import React, { useEffect, useRef, useState } from 'react';
import type { Defense, DraftState } from '@/types/game';
import type { PlayScript } from '@/lib/playAnimation';
import type { FieldScene } from '@/lib/three/fieldScene';
import { BroadcastField } from './BroadcastField';

interface Field3DProps {
  los: number;
  lineToGain: number | null;
  script: PlayScript | null;
  playKey: number;
  defense: Defense;
  draft: DraftState;
  onPlayEnd: () => void;
}

/**
 * Behind-the-offense 3D broadcast view (three.js). Falls back to the 2D field when
 * WebGL is unavailable. The scene module loads on demand so three.js stays out of
 * the initial bundle.
 */
export function Field3D({ los, lineToGain, script, playKey, defense, draft, onPlayEnd }: Field3DProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const fadeRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<FieldScene | null>(null);
  const latest = useRef({ los, lineToGain, script, playKey });
  latest.current = { los, lineToGain, script, playKey };
  const [mode, setMode] = useState<'loading' | '3d' | '2d'>('loading');

  useEffect(() => {
    let alive = true;
    let scene: FieldScene | null = null;
    let ro: ResizeObserver | null = null;
    (async () => {
      const [{ FieldScene: Scene, webglAvailable }, { loadFonts }] = await Promise.all([import('@/lib/three/fieldScene'), import('@/lib/three/textures')]);
      if (!alive) return;
      if (!webglAvailable()) {
        setMode('2d');
        return;
      }
      await loadFonts();
      if (!alive || !hostRef.current) return;
      try {
        scene = new Scene(hostRef.current, fadeRef.current, defense, draft, latest.current);
      } catch (err) {
        console.error('3D field failed to start, using the 2D field', err);
        setMode('2d');
        return;
      }
      sceneRef.current = scene;
      ro = new ResizeObserver(() => scene?.resize());
      ro.observe(hostRef.current);
      setMode('3d');
    })();
    return () => {
      alive = false;
      ro?.disconnect();
      scene?.dispose();
      sceneRef.current = null;
    };
    // The teams are fixed for a game; a new draft remounts the game screen
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    sceneRef.current?.setState({ los, lineToGain, script, playKey });
  }, [los, lineToGain, script, playKey]);

  // End-of-play callback once the choreography finishes (same timing as the 2D field)
  useEffect(() => {
    if (!script || mode === '2d') return;
    const t = setTimeout(onPlayEnd, script.duration * 1000 + 450);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playKey, mode]);

  if (mode === '2d') {
    return <BroadcastField los={los} lineToGain={lineToGain} script={script} playKey={playKey} defense={defense} onPlayEnd={onPlayEnd} />;
  }

  return (
    <div className="relative h-[clamp(360px,64vh,700px)] w-full overflow-hidden bg-stands-950">
      <div ref={hostRef} className="absolute inset-0" aria-label="3D field view" role="img" />
      {/* Cut to black between plays */}
      <div ref={fadeRef} className="pointer-events-none absolute inset-0 bg-stands-950" style={{ opacity: 0 }} />
      {mode === 'loading' && (
        <div className="absolute inset-0 grid place-items-center">
          <span className="font-cond text-sm font-bold text-chalk/70">Loading the stadium…</span>
        </div>
      )}
      <div className="pointer-events-none absolute inset-0 shadow-[inset_0_0_90px_24px_rgba(3,6,26,.65)]" />
    </div>
  );
}
