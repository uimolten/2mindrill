import { z } from 'zod';

/**
 * Request schemas for the AI routes. Everything that reaches a prompt or the
 * simulator is validated here first: the client is untrusted, and a malformed
 * body should be a 400, not a crash or a confusing prompt.
 */

const name = z.string().trim().min(1).max(80);
const pct = z.number().min(0).max(100);
const rating = z.number().min(0).max(99);

export const PlayerSchema = z.object({
  id: z.string().max(80),
  name,
  position: z.enum(['QB', 'RB', 'WR1', 'WR2', 'TE']),
  team: z.string().max(40),
  year: z.number().int().min(1920).max(2100),
  // Bounds cover the shipped dataset, including stats a position doesn't use (an RB's pass YPA)
  passYardsPerAtt: z.number().min(-50).max(150),
  completionPct: pct,
  rushYardsPerAtt: z.number().min(-50).max(150),
  catchPct: pct,
  accolades: z.string().max(200).optional(),
  ovr: z.number().optional(),
  attrs: z
    .object({
      speed: rating,
      accuracy: rating,
      deepAccuracy: rating,
      arm: rating,
      mobility: rating,
      catching: rating,
      elusiveness: rating,
      power: rating,
      routeRunning: rating,
    })
    .optional(),
});

export const DefenseSchema = z.object({
  id: z.string().max(80),
  abbr: z.string().max(5),
  color: z.string().max(20),
  team: z.string().max(60),
  year: z.number().int(),
  nickname: z.string().max(60),
  dvoaRating: z.number(),
  runDefRating: z.number().min(0.3).max(2),
  passDefRating: z.number().min(0.3).max(2),
  description: z.string().max(400),
  scheme: z
    .object({
      blitzRate: z.number().min(0).max(1),
      coverage: z.object({ man: z.number().min(0).max(1), cover2: z.number().min(0).max(1), cover3: z.number().min(0).max(1) }),
      sacks: z.number().min(0).max(100),
      interceptions: z.number().min(0).max(60),
    })
    .optional(),
});

export const DraftSchema = z.object({
  qb: PlayerSchema,
  rb: PlayerSchema,
  wr1: PlayerSchema,
  wr2: PlayerSchema,
  te: PlayerSchema,
  defense: DefenseSchema,
});

export const SituationSchema = z.object({
  fieldPosition: z.number().int().min(0).max(100),
  clockSeconds: z.number().int().min(0).max(120),
  down: z.number().int().min(1).max(5),
  distance: z.number().int().min(1).max(100),
  lineOfGain: z.number().int().min(0).max(100),
  gameStatus: z.enum(['IN_PROGRESS', 'WON', 'LOST']),
  endReason: z.enum(['TOUCHDOWN', 'TURNOVER_ON_DOWNS', 'TIME_EXPIRED', 'INTERCEPTION', 'SAFETY']).optional(),
  totalPlays: z.number().int().min(0).max(200),
  totalYards: z.number().int().min(-100).max(500),
});

export const CommentaryRequestSchema = z.object({
  play: z.object({
    playType: z.enum(['RUN', 'PASS']),
    targetPlayerName: name,
    yardsGained: z.number().int().min(-30).max(100),
    isComplete: z.boolean(),
    isTouchdown: z.boolean(),
    isFirstDown: z.boolean(),
    isTurnoverOnDowns: z.boolean(),
    isHailMary: z.boolean().optional(),
    playName: z.string().max(40).optional(),
    isSack: z.boolean().optional(),
    isScramble: z.boolean().optional(),
    isInterception: z.boolean().optional(),
    outOfBounds: z.boolean().optional(),
    hitWhileThrowing: z.boolean().optional(),
    how: z
      .enum(['batted', 'tipped', 'broken_up', 'dropped', 'overthrown', 'underthrown', 'wide', 'out_of_bounds', 'out_of_reach', 'no_receiver', 'jumped', 'picked', 'contested_catch', 'open_catch'])
      .optional(),
    by: z.enum(['DE', 'DT', 'LB', 'CB', 'S']).optional(),
  }),
  before: SituationSchema,
  after: SituationSchema,
  quarterback: name,
  defense: z.object({ team: z.string().max(60), nickname: z.string().max(60), year: z.number().int() }),
  /** Win probability before and after the play, from the Monte Carlo model (0-1). */
  winProbability: z.object({ before: z.number().min(0).max(1), after: z.number().min(0).max(1) }).optional(),
});

export const CoordinatorRequestSchema = z.object({
  state: SituationSchema,
  draft: DraftSchema,
});

export type CommentaryRequest = z.infer<typeof CommentaryRequestSchema>;
export type CoordinatorRequest = z.infer<typeof CoordinatorRequestSchema>;
