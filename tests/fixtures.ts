import type { Defense, DraftState, GameState, Player } from '@/types/game';
import { initializeGameState } from '@/lib/gameEngine';

const player = (over: Partial<Player>): Player => ({
  id: 'p', name: 'Player', position: 'WR1', team: 'TST', year: 2020,
  passYardsPerAtt: 0, completionPct: 0, rushYardsPerAtt: 0, catchPct: 0, ...over,
});

export const defense = (over: Partial<Defense> = {}): Defense => ({
  id: 'd', abbr: 'TST', color: '#000', team: 'Testers', year: 2020, nickname: 'Test D',
  dvoaRating: 0, runDefRating: 1, passDefRating: 1, description: '', ...over,
});

export const draft = (over: Partial<DraftState> = {}): DraftState => ({
  qb: player({ id: 'qb', name: 'Quinn Back', position: 'QB', passYardsPerAtt: 8, completionPct: 66 }),
  rb: player({ id: 'rb', name: 'Rhett Runner', position: 'RB', rushYardsPerAtt: 4.8 }),
  wr1: player({ id: 'wr1', name: 'Wade One', position: 'WR1', catchPct: 70 }),
  wr2: player({ id: 'wr2', name: 'Wes Two', position: 'WR2', catchPct: 64 }),
  te: player({ id: 'te', name: 'Ty End', position: 'TE', catchPct: 72 }),
  defense: defense(),
  isComplete: true,
  ...over,
});

export const live = (over: Partial<GameState> = {}): GameState => ({
  ...initializeGameState(),
  gameStatus: 'IN_PROGRESS',
  ...over,
});

/** An rng that replays a fixed sequence, for forcing exact outcomes. */
export const seq = (...values: number[]) => {
  let i = 0;
  return () => values[i++ % values.length];
};
