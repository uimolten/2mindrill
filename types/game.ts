export type Position = 'QB' | 'RB' | 'WR1' | 'WR2' | 'TE';

export interface Player {
  id: string;
  name: string;
  position: Position;
  team: string;
  year: number;
  passYardsPerAtt: number; // e.g. 8.9 (QB)
  completionPct: number;  // e.g. 68.9 (QB)
  rushYardsPerAtt: number; // e.g. 5.1 (RB)
  catchPct: number;        // e.g. 72.5 (WR/TE)
  avatarUrl?: string;
  /** From the season roster: jersey number, height (inches), weight (pounds). */
  jerseyNumber?: number;
  heightIn?: number;
  weightLb?: number;
  accolades?: string;
  /** 50-99 overall rating, computed from percentile rank within position. */
  ovr?: number;
  tier?: Tier;
  /** Season totals behind the ratings (lib/data/add_season_stats.js). */
  season?: SeasonDetail;
  /** 40-yard dash at the NFL combine, seconds. */
  forty?: number;
  /** 0-99 ratings for that season, from lib/attributes.ts. */
  attrs?: Attributes;
}

/** Season totals from nflverse; which fields are set depends on the position. */
export interface SeasonDetail {
  games: number;
  attempts?: number | null;
  interceptions?: number | null;
  sacks?: number | null;
  /** Charted from 2006 on; null before. */
  airYards?: number | null;
  /** Completion % over expected, charted from 2006 on. */
  cpoe?: number | null;
  completions20?: number | null;
  carries?: number | null;
  rushYards?: number | null;
  runs10?: number | null;
  runs20?: number | null;
  fumblesLost?: number | null;
  targets?: number | null;
  receptions?: number | null;
  receivingYards?: number | null;
  yardsAfterCatch?: number | null;
  catches20?: number | null;
}

/**
 * Madden-style 0-99 ratings for one player-season. Every player gets every rating;
 * the ones his position doesn't use sit at a neutral value.
 */
export interface Attributes {
  /** Top speed. */
  speed: number;
  /** Short and intermediate ball placement (QB). */
  accuracy: number;
  /** Ball placement on throws past 20 yards (QB). */
  deepAccuracy: number;
  /** How far and how fast the ball travels (QB). */
  arm: number;
  /** Escaping the rush and running with it (QB). */
  mobility: number;
  /** Hands. */
  catching: number;
  /** Making tacklers miss in space. */
  elusiveness: number;
  /** Running through contact. */
  power: number;
  /** Separation at the top of routes. */
  routeRunning: number;
}

/** How a defense plays, from its season. */
export interface DefenseScheme {
  /** Share of dropbacks with five or more rushers. */
  blitzRate: number;
  /** Mix of coverages called on a normal down (sums to 1). */
  coverage: { man: number; cover2: number; cover3: number };
  /** Team sacks and interceptions that season. */
  sacks: number;
  interceptions: number;
}

export type Tier = 'LEGEND' | 'GOLD' | 'SILVER' | 'BRONZE';

export interface Defense {
  id: string;
  abbr: string;  // e.g. 'SEA', shown on the scorebug
  color: string; // team accent color

  team: string;
  year: number;
  nickname: string;
  dvoaRating: number;   // e.g., -0.25 (elite) to +0.15 (weak)
  runDefRating: number; // multiplier e.g. 0.85 (stout) to 1.15 (porous)
  passDefRating: number;// multiplier e.g. 0.82 (shut-down) to 1.18 (vulnerable)
  description: string;
  scheme?: DefenseScheme;
}

export type DraftSlotKey = 'qb' | 'rb' | 'wr1' | 'wr2' | 'te';

export interface DraftState {
  qb: Player | null;
  rb: Player | null;
  wr1: Player | null;
  wr2: Player | null;
  te: Player | null;
  defense: Defense | null;
  isComplete: boolean;
}

export type PlayType = 'RUN' | 'PASS';
export type TargetReceiver = 'WR1' | 'WR2' | 'TE' | 'RB';
export type BallCarrierSlot = 'QB' | TargetReceiver;

/**
 * What happened on a snap, before the rules are applied: who ended up with the ball,
 * where, and how long it took. The live game and the statistical engine both produce
 * one; resolvePlay (lib/gameEngine.ts) turns it into the next game state.
 */
/** How a play ended, beyond its yardage: what happened to a pass, or how the defender got there. */
export type PlayHow =
  | 'batted' | 'tipped' | 'broken_up' | 'dropped' | 'overthrown' | 'underthrown' | 'wide' | 'out_of_bounds' | 'out_of_reach' | 'no_receiver'
  | 'jumped' | 'picked'
  | 'contested_catch' | 'open_catch';

/** The defender involved, by position (the defenses are units, not named players). */
export type DefenderPos = 'DE' | 'DT' | 'LB' | 'CB' | 'S';

export interface PlayOutcome {
  playId: string;
  kind: 'run' | 'catch' | 'incomplete' | 'sack' | 'scramble' | 'interception';
  /** Who had the ball at the whistle, or the intended receiver of an incomplete or picked pass. */
  carrier: BallCarrierSlot;
  /** Yards from the line of scrimmage to where the play ended (0 on an incompletion). */
  yards: number;
  /** Seconds from the snap to the whistle. */
  playSeconds: number;
  /** The carrier went out of bounds (the clock stops). */
  outOfBounds: boolean;
  /** The QB was hit as he threw. */
  hitWhileThrowing?: boolean;
  /** How far past the line the ball was thrown. */
  airYards?: number;
  /** Tackles the carrier broke or made miss. */
  brokenTackles?: number;
  /** What happened to the pass. */
  how?: PlayHow;
  /** Who swatted it, picked it, or made the tackle or sack. */
  by?: DefenderPos;
}

export interface PlayResult {
  playType: PlayType;
  targetSlot: BallCarrierSlot;
  /** Field position before the snap, needed to replay the play on the field. */
  startFieldPosition: number;
  isHailMary?: boolean;
  targetPlayerName: string;
  yardsGained: number;
  isComplete: boolean;
  timeElapsedSeconds: number;
  isTouchdown: boolean;
  isFirstDown: boolean;
  isTurnoverOnDowns: boolean;
  description: string;
  callIntensity: 'LOW' | 'MEDIUM' | 'HIGH' | 'TOUCHDOWN';
  /** Playbook play that was called (lib/playbook.ts). */
  playId?: string;
  playName?: string;
  isSack?: boolean;
  isScramble?: boolean;
  isInterception?: boolean;
  outOfBounds?: boolean;
  hitWhileThrowing?: boolean;
  how?: PlayHow;
  by?: DefenderPos;
  airYards?: number;
  brokenTackles?: number;
}

export interface GameState {
  fieldPosition: number; // 25 to 100 (100 = Touchdown)
  clockSeconds: number;  // Starts at 120 (2:00)
  down: number;          // 1 to 4
  distance: number;      // Yards needed for 1st down
  lineOfGain: number;    // Current fieldPosition + distance
  gameStatus: 'DRAFTING' | 'IN_PROGRESS' | 'WON' | 'LOST';
  endReason?: 'TOUCHDOWN' | 'TURNOVER_ON_DOWNS' | 'TIME_EXPIRED' | 'INTERCEPTION' | 'SAFETY';
  playHistory: PlayResult[];
  commentaryLog: {
    id: string;
    text: string;
    intensity: 'LOW' | 'MEDIUM' | 'HIGH' | 'TOUCHDOWN';
    timestamp: string;
    playDetails: string;
  }[];
  totalPlays: number;
  totalYards: number;
}
