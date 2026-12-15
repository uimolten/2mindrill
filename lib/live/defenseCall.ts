import type { Defense, GameState } from '@/types/game';
import { DEFENSE, formation } from '@/lib/playAnimation';
import type { Rng } from '@/lib/rng';
import type { Pt } from './throw';

/**
 * The defense's call for a snap: how many rush, who blitzes, and the coverage behind it.
 * It comes from the defense's scheme that season (how often it blitzed, which coverages
 * it played) and the situation (down, distance, clock, field position). It never sees
 * the offense's play.
 */

export type DefId = (typeof DEFENSE)[number];
export type Coverage = 'man' | 'cover2' | 'cover3' | 'prevent';

export interface DefenseCall {
  coverage: Coverage;
  /** Everyone rushing the passer, linemen included. */
  rushers: DefId[];
  blitz: boolean;
  /** Linebackers or safeties lined up near the line before the snap. */
  showing: DefId[];
  /** Man coverage: who covers whom. */
  marks: Partial<Record<DefId, 'wr1' | 'wr2' | 'te' | 'rb'>>;
  /** Zone coverage: the spot each dropping defender defends, relative to the line [downfield, lateral]. */
  zones: Partial<Record<DefId, [number, number]>>;
}

/** Team-level ratings for the defenders, from the defense's season. */
export interface DefenseRatings {
  passRush: number;
  coverage: number;
  runStop: number;
  /** Interceptions per catchable ball, relative to an average defense (1). */
  ballSkills: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function defenseRatings(d: Defense): DefenseRatings {
  const sacks = d.scheme?.sacks ?? 42;
  return {
    passRush: clamp(70 + (sacks - 42) * 0.9, 55, 95),
    coverage: clamp(75 + (1 - d.passDefRating) * 70, 55, 95),
    runStop: clamp(75 + (1 - d.runDefRating) * 70, 55, 95),
    ballSkills: clamp((d.scheme?.interceptions ?? 18) / 18, 0.6, 1.8),
  };
}

const LINE: DefId[] = ['de1', 'dt1', 'dt2', 'de2'];

const ZONES: Record<'cover2' | 'cover3' | 'prevent', Partial<Record<DefId, [number, number]>>> = {
  cover3: { cb1: [15, -18], cb2: [15, 18], s1: [17, 0], s2: [6, 14], lb1: [6, -13], lb2: [8, -3], lb3: [8, 5] },
  cover2: { cb1: [5, -18], cb2: [5, 18], s1: [16, -12], s2: [16, 12], lb1: [8, -9], lb2: [13, 0], lb3: [8, 9] },
  prevent: { cb1: [16, -15], cb2: [16, 15], s1: [26, -8], s2: [26, 8], lb1: [12, -11], lb2: [14, 0], lb3: [12, 11], de2: [6, 0] },
};

const MAN: Partial<Record<DefId, 'wr1' | 'wr2' | 'te' | 'rb'>> = { cb1: 'wr1', cb2: 'wr2', s2: 'te', lb1: 'rb' };

function pick<T>(items: [T, number][], rng: Rng): T {
  let r = rng() * items.reduce((a, [, w]) => a + w, 0);
  for (const [v, w] of items) {
    r -= w;
    if (r <= 0) return v;
  }
  return items[items.length - 1][0];
}

export function chooseDefense(d: Defense, state: Pick<GameState, 'down' | 'distance' | 'clockSeconds' | 'fieldPosition'>, rng: Rng): DefenseCall {
  const toGo = 100 - state.fieldPosition;
  const scheme = d.scheme ?? { blitzRate: 0.25, coverage: { man: 0.4, cover2: 0.3, cover3: 0.3 }, sacks: 42, interceptions: 18 };

  // Last-gasp situations: drop eight, rush three, keep everything in front
  if (state.clockSeconds <= 12 || (state.clockSeconds <= 30 && toGo >= 45)) {
    return { coverage: 'prevent', rushers: ['de1', 'dt1', 'dt2'], blitz: false, showing: [], marks: {}, zones: ZONES.prevent };
  }

  let blitzChance = scheme.blitzRate;
  if (state.down >= 3 && state.distance >= 7) blitzChance *= 1.35;
  else if (state.down === 1) blitzChance *= 0.85;
  if (toGo <= 12) blitzChance *= 1.2;
  const blitz = rng() < Math.min(0.85, blitzChance);

  let coverage: Coverage = pick([['man', scheme.coverage.man], ['cover2', scheme.coverage.cover2], ['cover3', scheme.coverage.cover3]], rng);
  // A blitz leaves fewer defenders back: man, or a three-deep zone behind it
  if (blitz && coverage === 'cover2') coverage = rng() < scheme.coverage.man + 0.3 ? 'man' : 'cover3';

  const rushers: DefId[] = [...LINE];
  if (blitz) {
    const pool: DefId[] = coverage === 'man' ? ['lb2', 'lb3', 's1'] : ['lb2', 'lb1', 'lb3'];
    rushers.push(pool[Math.floor(rng() * 2)]);
    if (rng() < 0.35) rushers.push(pool.find((p) => !rushers.includes(p))!);
  }

  const marks = coverage === 'man' ? { ...MAN } : {};
  const zones = coverage === 'man' ? { s1: [17, 0] as [number, number], lb2: [6, 0] as [number, number], lb3: [7, 6] as [number, number] } : { ...ZONES[coverage] };
  // Blitzers leave their coverage: in man, a free safety or linebacker picks up the man left open
  for (const r of rushers) {
    delete zones[r];
    if (marks[r]) {
      const orphan = marks[r]!;
      delete marks[r];
      const helper = (['lb3', 'lb2', 's1'] as DefId[]).find((h) => !rushers.includes(h) && !marks[h]);
      if (helper && orphan !== 'rb') {
        marks[helper] = orphan;
        delete zones[helper];
      }
    }
  }

  // Most blitzers show it before the snap; a defense sometimes walks up and drops out
  const showing = rushers.filter((r) => !LINE.includes(r) && rng() < 0.75);
  if (!blitz && rng() < 0.15) showing.push('lb2');
  return { coverage, rushers, blitz, showing, marks, zones };
}

/** Where each defender lines up for this call. */
export function defenseAlignment(call: DefenseCall, los: number): Record<DefId, Pt> {
  const f = formation(los);
  const out = {} as Record<DefId, Pt>;
  for (const id of DEFENSE) out[id] = { ...f[id] };
  const cap = (x: number) => Math.min(x, 108);
  if (call.coverage === 'man') {
    out.cb1 = { x: los + 1.6, y: -19.4 };
    out.cb2 = { x: los + 1.6, y: 16.4 };
    out.s2 = { x: los + 7, y: 7.5 };
  } else if (call.coverage === 'cover2') {
    out.cb1 = { x: los + 3.5, y: -19 };
    out.cb2 = { x: los + 3.5, y: 16 };
    out.s1 = { x: cap(los + 13), y: -11 };
    out.s2 = { x: cap(los + 13), y: 11 };
  } else if (call.coverage === 'cover3') {
    out.cb1 = { x: los + 7, y: -19 };
    out.cb2 = { x: los + 7, y: 16 };
    out.s1 = { x: cap(los + 14), y: 0 };
    out.s2 = { x: los + 8, y: 9 };
  } else {
    out.cb1 = { x: cap(los + 10), y: -17 };
    out.cb2 = { x: cap(los + 10), y: 15 };
    out.s1 = { x: cap(los + 18), y: -7 };
    out.s2 = { x: cap(los + 18), y: 7 };
    out.de2 = { x: los + 3, y: 0 };
  }
  for (const id of call.showing) {
    const base = out[id];
    out[id] = id.startsWith('s') ? { x: los + 5, y: base.y * 0.6 } : { x: los + 1.6, y: base.y * 0.55 + (id === 'lb2' ? 0.8 : 0) };
  }
  return out;
}
