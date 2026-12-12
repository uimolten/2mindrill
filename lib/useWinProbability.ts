'use client';

import { useEffect, useRef, useState } from 'react';
import type { DraftState, GameState } from '@/types/game';
import { evaluateCalls, Evaluation } from './simulation';
import type { SimRequest, SimResponse } from './simulation.worker';

export interface WinProbabilityResult {
  /** Plays run when this estimate was made, used to line it up with the drive. */
  playIndex: number;
  evaluation: Evaluation;
  ms: number;
  trials: number;
  /** Where the simulation ran: a Web Worker, or the main thread if workers are unavailable. */
  runtime: 'worker' | 'main';
}

/**
 * Runs the Monte Carlo model in a Web Worker whenever the game situation changes.
 * Stale responses (from a situation that has since changed) are dropped by id.
 */
export function useWinProbability(state: GameState, draft: DraftState, trials = 1500) {
  const [result, setResult] = useState<WinProbabilityResult | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const latestId = useRef(0);
  const pending = useRef(new Map<number, number>()); // id -> playIndex

  useEffect(() => {
    if (typeof Worker === 'undefined') return;
    let worker: Worker;
    try {
      worker = new Worker(new URL('./simulation.worker.ts', import.meta.url));
    } catch {
      return;
    }
    const map = pending.current;
    worker.onmessage = (e: MessageEvent<SimResponse>) => {
      const playIndex = map.get(e.data.id);
      map.delete(e.data.id);
      if (e.data.id !== latestId.current || playIndex === undefined) return;
      setResult({ playIndex, evaluation: e.data.result, ms: e.data.ms, trials, runtime: 'worker' });
    };
    workerRef.current = worker;
    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, [trials]);

  const { fieldPosition, clockSeconds, down, distance, gameStatus, totalPlays } = state;

  useEffect(() => {
    if (gameStatus === 'DRAFTING') return;
    const id = ++latestId.current;
    const snapshot: GameState = { ...state, playHistory: [], commentaryLog: [] };

    if (workerRef.current) {
      pending.current.set(id, totalPlays);
      const msg: SimRequest = { id, state: snapshot, draft, trials };
      workerRef.current.postMessage(msg);
      return;
    }

    // No worker (old browser, tests): run a smaller batch on the main thread
    const timer = setTimeout(() => {
      const t0 = performance.now();
      const evaluation = evaluateCalls(snapshot, draft, { trials: Math.min(trials, 400) });
      if (id === latestId.current) {
        setResult({ playIndex: totalPlays, evaluation, ms: performance.now() - t0, trials: Math.min(trials, 400), runtime: 'main' });
      }
    }, 0);
    return () => clearTimeout(timer);
    // `state` itself changes identity on every commentary update; key on the situation instead
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fieldPosition, clockSeconds, down, distance, gameStatus, totalPlays, draft, trials]);

  return result;
}
