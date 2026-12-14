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
export type TargetReceiver = 'WR1' | 'WR2' | 'TE';
export type BallCarrierSlot = 'RB' | TargetReceiver;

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
}

export interface GameState {
  fieldPosition: number; // 25 to 100 (100 = Touchdown)
  clockSeconds: number;  // Starts at 120 (2:00)
  down: number;          // 1 to 4
  distance: number;      // Yards needed for 1st down
  lineOfGain: number;    // Current fieldPosition + distance
  gameStatus: 'DRAFTING' | 'IN_PROGRESS' | 'WON' | 'LOST';
  endReason?: 'TOUCHDOWN' | 'TURNOVER_ON_DOWNS' | 'TIME_EXPIRED';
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
