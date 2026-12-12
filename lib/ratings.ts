import { Player, Tier } from '@/types/game';

/**
 * Overall ratings (OVR) for draft cards.
 *
 * Each player gets two scores, ranked as percentiles within their position group:
 *  - efficiency: the stat the simulation engine actually uses (comp% + YPA, YPC, catch%)
 *  - production: season yards + touchdowns, parsed from the accolades line
 * Blending them stops a 2-catch, 100% catch-rate backup from rating like an All-Pro.
 */

type Group = 'QB' | 'RB' | 'REC';

const groupOf = (p: Player): Group =>
  p.position === 'QB' ? 'QB' : p.position === 'RB' ? 'RB' : 'REC';

/** "72 Rec • 1,265 Yds • 9 TD" -> { yards: 1265, tds: 9 } */
export function parseProduction(accolades = ''): { yards: number; tds: number } {
  const yards = Number((accolades.match(/([\d,]+)\s+(?:Rush\s+)?Yds/i)?.[1] ?? '0').replace(/,/g, ''));
  const tds = Number(accolades.match(/(\d+)\s+TD/i)?.[1] ?? '0');
  return { yards, tds };
}

function efficiency(p: Player): number {
  switch (groupOf(p)) {
    case 'QB':
      return p.completionPct / 10 + p.passYardsPerAtt; // both roughly 5-10 in scale
    case 'RB':
      return p.rushYardsPerAtt;
    default:
      return p.catchPct;
  }
}

function production(p: Player): number {
  const { yards, tds } = parseProduction(p.accolades);
  return yards + tds * 20;
}

/** Percentile rank (0-1) of every value in `values`, ties share a rank. */
function percentiles(values: number[]): number[] {
  const sorted = [...values].sort((a, b) => a - b);
  const n = Math.max(1, sorted.length - 1);
  const rank = (v: number) => {
    // Binary search for the last index <= v
    let lo = 0;
    let hi = sorted.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (sorted[mid] <= v) lo = mid;
      else hi = mid - 1;
    }
    return lo / n;
  };
  return values.map(rank);
}

export function tierFor(ovr: number): Tier {
  if (ovr >= 93) return 'LEGEND';
  if (ovr >= 85) return 'GOLD';
  if (ovr >= 74) return 'SILVER';
  return 'BRONZE';
}

/** Returns new player objects with `ovr` and `tier` filled in. */
export function rateAll(players: Player[]): Player[] {
  const out = players.map((p) => ({ ...p }));
  (['QB', 'RB', 'REC'] as Group[]).forEach((g) => {
    const members = out.filter((p) => groupOf(p) === g);
    const eff = percentiles(members.map(efficiency));
    const prod = percentiles(members.map(production));
    members.forEach((p, i) => {
      const score = 0.45 * eff[i] + 0.55 * prod[i];
      p.ovr = Math.round(55 + score * 44); // 55-99
      p.tier = tierFor(p.ovr);
    });
  });
  return out;
}
