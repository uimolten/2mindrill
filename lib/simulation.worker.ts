/// <reference lib="webworker" />
import { evaluateCalls, Evaluation } from './simulation';
import type { DraftState, GameState } from '@/types/game';

export interface SimRequest {
  id: number;
  state: GameState;
  draft: DraftState;
  trials: number;
}

export interface SimResponse {
  id: number;
  result: Evaluation;
  ms: number;
}

// Thousands of simulated drives take tens of milliseconds: off the main thread,
// so the field animation never drops a frame while the model runs.
self.onmessage = (e: MessageEvent<SimRequest>) => {
  const { id, state, draft, trials } = e.data;
  const t0 = performance.now();
  const result = evaluateCalls(state, draft, { trials });
  const msg: SimResponse = { id, result, ms: performance.now() - t0 };
  self.postMessage(msg);
};
