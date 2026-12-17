import type { PlayDef, Skill } from '@/lib/playbook';
import type { Pt } from './throw';
import { SIDELINE, resolveRoute, resolveRunPath } from './livePlay';

/**
 * What the pre-snap route art draws for a called play: the same waypoints the
 * simulation runs (resolveRoute / resolveRunPath), anchored at each player's spot.
 * Pure: it reads the play and the spots, never the simulation's state or its RNG, so
 * drawing it cannot change how the play turns out.
 */
export interface RoutePreview {
  /** Stable assignment id (the skill player's field id). */
  id: Skill;
  /** The play's designated read (its `primary`), drawn red with a double chevron. */
  primary: boolean;
  kind: 'pass' | 'run';
  /** Field yards: the player's spot first, then every break, then where the arrow ends. */
  pts: Pt[];
}

/** Skill players in a fixed order, so the output never depends on object key order. */
const ORDER: Skill[] = ['wr1', 'te', 'wr2', 'rb'];
/** How far past its last break an open-ended route is drawn (it keeps running in the sim). */
export const RUN_ON = 9;
/** How far past the line of scrimmage a run's lane is drawn. */
export const RUN_LANE = 7;
const END_LINE = 110;
const IN_BOUNDS = SIDELINE - 1.2;

const len = (x: number, y: number) => Math.hypot(x, y);

/** Cuts a path once it has run `max` yards past its point `from`. */
function cutAfter(pts: Pt[], from: number, max: number): Pt[] {
  const out = pts.slice(0, from + 1);
  let left = max;
  for (let i = from + 1; i < pts.length; i++) {
    const a = out[out.length - 1];
    const b = pts[i];
    const d = len(b.x - a.x, b.y - a.y);
    if (d >= left) {
      out.push({ x: a.x + ((b.x - a.x) * left) / d, y: a.y + ((b.y - a.y) * left) / d });
      return out;
    }
    out.push(b);
    left -= d;
  }
  return out;
}

/** Continues the last leg of an open route up to RUN_ON yards, inside the field. */
function runOn(pts: Pt[]): Pt[] {
  const n = pts.length;
  const a = pts[n - 2];
  const b = pts[n - 1];
  const d = len(b.x - a.x, b.y - a.y);
  if (d < 1e-6) return pts;
  // A long last leg (a go route) is cut; a short one is carried on along its direction
  if (d > RUN_ON) return cutAfter(pts, n - 2, RUN_ON);
  const ux = (b.x - a.x) / d;
  const uy = (b.y - a.y) / d;
  let t = RUN_ON - d;
  // Stop at the sideline and short of the end line, as the receiver does
  if (uy > 1e-6) t = Math.min(t, (IN_BOUNDS - b.y) / uy);
  if (uy < -1e-6) t = Math.min(t, (-IN_BOUNDS - b.y) / uy);
  if (ux > 1e-6) t = Math.min(t, (END_LINE - 3 - b.x) / ux);
  if (t < 0.3) return pts;
  return [...pts, { x: b.x + ux * t, y: b.y + uy * t }];
}

/**
 * Routes for a called play from the players' spots at the snap. Pass plays: one path
 * per receiver with a route (blockers get none). Run plays: the back's designed lane.
 */
export function previewRoutes(play: PlayDef, spots: Partial<Record<Skill, Pt>>, los: number): RoutePreview[] {
  if (play.type === 'RUN') {
    const spot = spots.rb;
    if (!play.runPath || !spot) return [];
    const path = [{ x: spot.x, y: spot.y }, ...resolveRunPath(los, play.runPath)];
    // Through the mesh point and the hole, then a few yards into the second level
    return [{ id: 'rb', primary: true, kind: 'run', pts: trimToLane(path, los) }];
  }
  const out: RoutePreview[] = [];
  for (const id of ORDER) {
    const route = play.routes[id];
    const spot = spots[id];
    if (!route || !spot) continue;
    let pts = [{ x: spot.x, y: spot.y }, ...resolveRoute(spot, route.pts)];
    if (!route.settles) pts = runOn(pts);
    out.push({ id, primary: play.primary === id, kind: 'pass', pts });
  }
  return out;
}

/** A run lane stops RUN_LANE yards past the line, however its legs fall. */
function trimToLane(pts: Pt[], los: number): Pt[] {
  const limit = los + RUN_LANE;
  const out: Pt[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const a = out[out.length - 1];
    const b = pts[i];
    if (b.x <= limit) {
      out.push(b);
      continue;
    }
    const t = (limit - a.x) / (b.x - a.x);
    out.push({ x: limit, y: a.y + (b.y - a.y) * t });
    break;
  }
  return out;
}
