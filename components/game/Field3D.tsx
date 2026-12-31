'use client';

import React, { useEffect, useRef, useState } from 'react';
import type { Defense, DraftState, GameState, PlayOutcome } from '@/types/game';
import type { LiveEvent, LivePlay } from '@/lib/live/livePlay';
import type { FieldScene } from '@/lib/three/fieldScene';
import { PlayScript, buildPlayScript } from '@/lib/playAnimation';
import { resolvePlay, simulateOutcome } from '@/lib/gameEngine';
import { mulberry32 } from '@/lib/rng';
import type { PlayId } from '@/lib/playbook';
import { BroadcastField } from './BroadcastField';
import { TouchControls, touchCapable } from './TouchControls';

export type FieldMode = 'loading' | '3d' | '2d';

interface Field3DProps {
  los: number;
  lineToGain: number | null;
  /** The called play: shown at the line until snapped, then run live. Null between plays. */
  live: LivePlay | null;
  /** Seed for this snap (the 2D fallback rolls the play with the stat engine). */
  seed: number;
  /** Player input on or off. */
  controls: boolean;
  /** Bumped by the on-screen Snap button. */
  snapSignal: number;
  /** A full-screen panel hides the field: stop drawing it. */
  covered?: boolean;
  gameState: GameState;
  defense: Defense;
  draft: DraftState;
  onSnap: () => void;
  onEvent?: (e: LiveEvent) => void;
  onOutcome: (o: PlayOutcome) => void;
  onMode?: (mode: FieldMode) => void;
}

/**
 * The broadcast window. With WebGL it is the playable 3D field (three.js): the scene
 * steps the live play and takes the player's mouse and keys. Without WebGL it falls
 * back to the 2D field, which rolls the snapped play with the stat engine and
 * animates the result. The scene module loads on demand so three.js stays out of the
 * initial bundle.
 */
export function Field3D(props: Field3DProps) {
  const { los, lineToGain, live, seed, controls, snapSignal, covered = false, gameState, defense, draft } = props;
  const hostRef = useRef<HTMLDivElement>(null);
  const fadeRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<FieldScene | null>(null);
  const latest = useRef(props);
  latest.current = props;
  const [mode, setMode] = useState<FieldMode>('loading');
  /** The scene once it is up, for the touch controls. */
  const [liveScene, setLiveScene] = useState<FieldScene | null>(null);
  const [touch, setTouch] = useState(false);

  useEffect(() => {
    latest.current.onMode?.(mode);
  }, [mode]);

  useEffect(() => {
    let alive = true;
    let scene: FieldScene | null = null;
    let ro: ResizeObserver | null = null;
    let io: IntersectionObserver | null = null;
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
        scene = new Scene(hostRef.current, fadeRef.current, defense, draft, { los: latest.current.los, lineToGain: latest.current.lineToGain });
      } catch (err) {
        console.error('3D field failed to start, using the 2D field', err);
        setMode('2d');
        return;
      }
      sceneRef.current = scene;
      const stick = scene.features.joystick;
      setTouch(stick === 'on' || (stick === 'auto' && touchCapable()));
      setLiveScene(scene);
      ro = new ResizeObserver(() => scene?.resize());
      ro.observe(hostRef.current);
      io = new IntersectionObserver((entries) => scene?.setOnScreen(entries[entries.length - 1].isIntersecting));
      io.observe(hostRef.current);
      setMode('3d');
    })();
    return () => {
      alive = false;
      ro?.disconnect();
      io?.disconnect();
      scene?.dispose();
      sceneRef.current = null;
      setLiveScene(null);
    };
    // The teams are fixed for a game; a new draft remounts the game screen
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 3D: hand the scene the play, the lines and the controls
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene || mode !== '3d') return;
    scene.setPlay(live, {
      onSnap: () => latest.current.onSnap(),
      onEvent: (e) => latest.current.onEvent?.(e),
      onOutcome: (o) => latest.current.onOutcome(o),
    });
  }, [live, mode]);

  useEffect(() => {
    if (mode === '3d') sceneRef.current?.setLines(los, lineToGain);
  }, [los, lineToGain, mode]);

  useEffect(() => {
    if (mode === '3d') sceneRef.current?.setControls(controls);
  }, [controls, mode]);

  useEffect(() => {
    if (mode === '3d') sceneRef.current?.setCovered(covered);
  }, [covered, mode]);

  useEffect(() => {
    if (snapSignal > 0 && mode === '3d') sceneRef.current?.snap();
  }, [snapSignal, mode]);

  // 2D fallback: the snapped play is rolled by the stat engine and animated
  const [flat, setFlat] = useState<{ script: PlayScript; outcome: PlayOutcome; key: number } | null>(null);
  const snap2d = useRef<() => void>(() => {});
  snap2d.current = () => {
    if (mode !== '2d' || !live || live.phase !== 'pre' || flat || !controls) return;
    const outcome = simulateOutcome(gameState, draft, live.play.id as PlayId, mulberry32(seed));
    const { lastPlay } = resolvePlay(gameState, draft, outcome, mulberry32(seed + 1));
    setFlat({ script: buildPlayScript(lastPlay), outcome, key: seed });
    latest.current.onSnap();
  };
  useEffect(() => {
    if (snapSignal > 0) snap2d.current();
  }, [snapSignal]);
  useEffect(() => {
    if (mode !== '2d') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.metaKey || e.ctrlKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'BUTTON')) return;
      e.preventDefault();
      snap2d.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode]);
  useEffect(() => {
    if (!live) setFlat(null);
  }, [live]);

  if (mode === '2d') {
    return (
      <BroadcastField
        los={los}
        lineToGain={lineToGain}
        script={flat?.script ?? null}
        playKey={flat?.key ?? 0}
        defense={defense}
        onPlayEnd={() => flat && latest.current.onOutcome(flat.outcome)}
      />
    );
  }

  return (
    <div className="relative h-[clamp(300px,calc(100svh-4.5rem),1000px)] w-full overflow-hidden bg-stands-950">
      <div
        ref={hostRef}
        className={`absolute inset-0 ${live && controls ? 'cursor-crosshair' : ''}`}
        aria-label="3D field. Space or click to snap, W A S D to move, mouse to aim, click to throw."
        role="application"
      />
      {touch && liveScene && mode === '3d' && <TouchControls scene={liveScene} />}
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
