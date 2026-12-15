import type { Attributes, Player } from '@/types/game';

/**
 * Madden-style 0-99 ratings for each player-season, from what he actually did that season.
 *
 * Each stat is compared with every other player at his position in the same season
 * (a z-score), so a 64% passer in 2003 and a 68% passer in 2021 can both be accurate
 * for their era. Speed comes from the player's combine 40-yard dash, blended with how
 * much he ran that season; without a 40, the season stats estimate it.
 *
 *   QB accuracy        completion %, CPOE (2006+), interception rate
 *   QB deep accuracy   20+ yard completions per attempt, yards per attempt, interceptions
 *   QB arm             air yards per attempt (2006+), yards per attempt, 20+ yard completions
 *   QB mobility        rushing yards per game, sack rate (lower is better)
 *   RB elusiveness     yards per carry, 10+ yard runs per carry
 *   RB power           body weight, yards per carry, fumbles
 *   WR/TE catching     catch rate, adjusted for how deep he was targeted
 *   WR/TE route run    catch rate and yards per target
 *   WR/TE elusiveness  yards after catch per reception (2006+)
 */

type Group = 'QB' | 'RB' | 'WR' | 'TE';
type Metric = (p: Player) => number | null;

const groupOf = (p: Player): Group => (p.position === 'QB' ? 'QB' : p.position === 'RB' ? 'RB' : p.position === 'TE' ? 'TE' : 'WR');
const per = (a: number | null | undefined, b: number | null | undefined): number | null => (a == null || !b ? null : a / b);
const nonZero = (v: number | null): number | null => (v === null || v <= 0 ? null : v);

const METRICS: Record<Group, Record<string, Metric>> = {
  QB: {
    cmp: (p) => p.completionPct || null,
    ypa: (p) => p.passYardsPerAtt || null,
    cpoe: (p) => p.season?.cpoe ?? null,
    int: (p) => per(p.season?.interceptions, p.season?.attempts),
    sack: (p) => per(p.season?.sacks, (p.season?.attempts ?? 0) + (p.season?.sacks ?? 0)),
    big: (p) => per(p.season?.completions20, p.season?.attempts),
    adot: (p) => nonZero(per(p.season?.airYards, p.season?.attempts)),
    rush: (p) => per(p.season?.rushYards, p.season?.games),
  },
  RB: {
    ypc: (p) => p.rushYardsPerAtt || null,
    burst: (p) => per(p.season?.runs10, p.season?.carries),
    breakaway: (p) => per(p.season?.runs20, p.season?.carries),
    fumble: (p) => per(p.season?.fumblesLost, p.season?.carries),
    weight: (p) => p.weightLb ?? null,
    hands: (p) => per(p.season?.receptions, p.season?.targets),
  },
  WR: receiverMetrics(),
  TE: receiverMetrics(),
};

function receiverMetrics(): Record<string, Metric> {
  return {
    hands: (p) => p.catchPct || null,
    ypt: (p) => per(p.season?.receivingYards, p.season?.targets),
    adot: (p) => per(p.season?.airYards, p.season?.targets),
    yac: (p) => per(p.season?.yardsAfterCatch, p.season?.receptions),
    big: (p) => per(p.season?.catches20, p.season?.targets),
  };
}

interface Stat { mean: number; sd: number }
export type Norms = Map<string, Stat>;

const normKey = (year: number, group: Group, metric: string) => `${year}|${group}|${metric}`;

/** Mean and spread of every metric, per season and position group. */
export function buildNorms(players: Player[]): Norms {
  const buckets = new Map<string, number[]>();
  for (const p of players) {
    const g = groupOf(p);
    for (const [name, f] of Object.entries(METRICS[g])) {
      const v = f(p);
      if (v === null || !Number.isFinite(v)) continue;
      const k = normKey(p.year, g, name);
      const list = buckets.get(k) ?? [];
      list.push(v);
      buckets.set(k, list);
    }
  }
  const norms: Norms = new Map();
  buckets.forEach((vals, k) => {
    if (vals.length < 5) return;
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / (vals.length - 1));
    if (sd > 1e-9) norms.set(k, { mean, sd });
  });
  return norms;
}

/**
 * League-wide fallbacks for a player whose season isn't in the norms (hand-built
 * fixtures, or a season with too few players at his position).
 */
const FALLBACK: Record<Group, Record<string, Stat>> = {
  QB: { cmp: { mean: 62, sd: 3.6 }, ypa: { mean: 7, sd: 0.7 }, cpoe: { mean: 0, sd: 3 }, int: { mean: 0.026, sd: 0.008 }, sack: { mean: 0.065, sd: 0.017 }, big: { mean: 0.09, sd: 0.017 }, adot: { mean: 8, sd: 1 }, rush: { mean: 12, sd: 11 } },
  RB: { ypc: { mean: 4.2, sd: 0.55 }, burst: { mean: 0.1, sd: 0.03 }, breakaway: { mean: 0.03, sd: 0.012 }, fumble: { mean: 0.008, sd: 0.005 }, weight: { mean: 215, sd: 12 }, hands: { mean: 0.76, sd: 0.08 } },
  WR: { hands: { mean: 62, sd: 6 }, ypt: { mean: 8.3, sd: 1.2 }, adot: { mean: 11.5, sd: 2.5 }, yac: { mean: 4.4, sd: 1.1 }, big: { mean: 0.11, sd: 0.03 } },
  TE: { hands: { mean: 70, sd: 6 }, ypt: { mean: 7.5, sd: 1.1 }, adot: { mean: 7.5, sd: 1.5 }, yac: { mean: 4.8, sd: 1.1 }, big: { mean: 0.07, sd: 0.025 } },
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const rating = (z: number, base = 75, scale = 9) => Math.round(clamp(base + z * scale, 40, 99));

/** Weighted average of the z-scores that exist; null when none do. */
function blend(parts: [number | null, number][]): number | null {
  let sum = 0;
  let w = 0;
  for (const [z, weight] of parts) {
    if (z === null) continue;
    sum += z * weight;
    w += Math.abs(weight);
  }
  return w ? sum / w : null;
}

/** Madden's speed scale against the 40: 4.28 s is 97, 4.50 is 88, 5.00 is 67. */
export function speedFromForty(forty: number): number {
  return Math.round(clamp(97 - (forty - 4.28) * 42, 40, 99));
}

/** A metric's z-score for one player-season against his season's norms (or the league fallback). */
function zOf(p: Player, metric: string, norms?: Norms): number | null {
  const g = groupOf(p);
  const v = METRICS[g][metric](p);
  if (v === null || !Number.isFinite(v)) return null;
  const n = norms?.get(normKey(p.year, g, metric)) ?? FALLBACK[g][metric];
  return clamp((v - n.mean) / n.sd, -3.5, 3.5);
}

/** How far a QB pushes the ball in one season, as a z-score: depth of target first, then big plays and yards per attempt. */
const armZ = (p: Player, norms?: Norms) => blend([[zOf(p, 'adot', norms), 0.55], [zOf(p, 'big', norms), 0.25], [zOf(p, 'ypa', norms), 0.2]]);

/** What a QB's whole career in the data says about him, beyond any one season. */
export interface Career {
  /** Arm z-score averaged over all his seasons, weighted by attempts. */
  armZ: number;
  /** His first season in the data. */
  firstYear: number;
}
export type Careers = Map<string, Career>;

/** The same player across seasons: ids are "<gsis id>-<season>". */
export const careerKey = (p: Player) => p.id.replace(/-\d{4}$/, '') || p.name;

export function buildCareers(players: Player[], norms?: Norms): Careers {
  const acc = new Map<string, { sum: number; w: number; first: number }>();
  for (const p of players) {
    if (groupOf(p) !== 'QB') continue;
    const k = careerKey(p);
    const a = acc.get(k) ?? { sum: 0, w: 0, first: p.year };
    const zz = armZ(p, norms);
    const w = Math.max(50, p.season?.attempts ?? 300);
    if (zz !== null) {
      a.sum += zz * w;
      a.w += w;
    }
    a.first = Math.min(a.first, p.year);
    acc.set(k, a);
  }
  const out: Careers = new Map();
  acc.forEach((a, k) => out.set(k, { armZ: a.w ? a.sum / a.w : 0, firstYear: a.first }));
  return out;
}

/**
 * Ratings for one player-season.
 *
 * Speed (all positions) is on Madden's scale. Skill players lean on the 40 (75%); a QB's
 * leans on how much he actually ran that season (60%) with the 40 as the rest, since a
 * pocket passer with a fine 40 still doesn't move like a runner.
 *
 * Arm (QB) is mostly a physical trait, so it is 65% his career depth of target / big-play
 * rate / yards per attempt and 35% that season's, then loses 1.5 a season from his 12th
 * season in the data on (at most 8): the age decline of a long career.
 */
export function attributesOf(p: Player, norms?: Norms, careers?: Careers): Attributes {
  const g = groupOf(p);
  const z = (metric: string): number | null => zOf(p, metric, norms);
  const r = (zz: number | null, base = 75, scale = 9) => rating(zz ?? 0, base, scale);
  const forty = p.forty ? speedFromForty(p.forty) : null;
  const withForty = (estimate: number, share = 0.7) => Math.round(forty === null ? estimate : forty * share + estimate * (1 - share));

  // Neutral values for the ratings a position doesn't use
  const out: Attributes = { speed: 70, accuracy: 35, deepAccuracy: 30, arm: 40, mobility: 50, catching: 55, elusiveness: 60, power: 60, routeRunning: 50 };

  if (g === 'QB') {
    const rushing = r(z('rush'), 66, 9);
    out.accuracy = r(blend([[z('cmp'), 0.55], [z('cpoe'), 0.3], [z('int'), -0.15]]), 77, 8);
    out.deepAccuracy = r(blend([[z('big'), 0.45], [z('ypa'), 0.35], [z('int'), -0.2]]), 75, 9);
    const career = careers?.get(careerKey(p));
    const season = armZ(p, norms);
    const armBlend = career ? 0.65 * career.armZ + 0.35 * (season ?? career.armZ) : season;
    const decline = career ? clamp((p.year - career.firstYear - 11) * 1.5, 0, 8) : 0;
    out.arm = Math.round(clamp(r(armBlend, 80, 12) - decline, 40, 99));
    out.mobility = r(blend([[z('rush'), 0.65], [z('sack'), -0.35]]), 68, 10);
    out.speed = withForty(rushing, 0.4);
    out.catching = 30;
    out.elusiveness = Math.round((out.mobility + out.speed) / 2);
    out.power = 55;
  } else if (g === 'RB') {
    out.speed = withForty(r(z('breakaway'), 86, 4), 0.75);
    out.elusiveness = r(blend([[z('ypc'), 0.5], [z('burst'), 0.5]]), 78, 9);
    out.power = r(blend([[z('weight'), 0.55], [z('ypc'), 0.3], [z('fumble'), -0.15]]), 76, 9);
    out.catching = r(z('hands'), 66, 8);
    out.routeRunning = r(z('hands'), 55, 8);
  } else {
    const tight = g === 'TE';
    out.speed = withForty(r(blend([[z('adot'), 0.6], [z('big'), 0.4]]), tight ? 76 : 87, 4), 0.75);
    // Deep targets are caught less often: credit the depth so a deep threat isn't rated as having bad hands
    out.catching = r(blend([[z('hands'), 0.7], [z('adot'), 0.3]]), 78, 8);
    out.routeRunning = r(blend([[z('hands'), 0.5], [z('ypt'), 0.5]]), 76, 9);
    out.elusiveness = r(z('yac'), tight ? 66 : 74, 8);
    out.power = tight ? 74 : 58;
  }
  return out;
}

/** Returns new player objects with `attrs` filled in, each rated against his own season. */
export function withAttributes(players: Player[]): Player[] {
  const norms = buildNorms(players);
  const careers = buildCareers(players, norms);
  return players.map((p) => ({ ...p, attrs: attributesOf(p, norms, careers) }));
}

/** The player's ratings, computing them on the spot if the draft data predates them. */
export const attrs = (p: Player): Attributes => p.attrs ?? attributesOf(p);
