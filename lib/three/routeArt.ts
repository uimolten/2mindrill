import * as THREE from 'three';
import type { RoutePreview } from '@/lib/live/routePreview';
import type { Pt } from '@/lib/live/throw';

/**
 * Pre-snap route art: every route of the called play as a flat ribbon painted on the
 * turf, a dark edge under a bright core, round joins at the breaks and an arrowhead
 * along the last leg. The primary read is red with a double chevron, the others
 * yellow. All routes are one mesh (one draw call), drawn after the field paint with
 * depth testing but no depth writes, so players stand in front of them.
 */

export const PRIMARY = '#FF3434';
export const OTHER = '#FFDA26';
const EDGE = '#0B1022';

/** Ribbon half-widths in yards at the line of scrimmage; they widen downfield so they read at distance. */
interface Widths {
  core: number;
  primary: number;
  edge: number;
}
const DESKTOP: Widths = { core: 0.13, primary: 0.17, edge: 0.065 };
const PHONE: Widths = { core: 0.1, primary: 0.135, edge: 0.055 };
/** Widening per yard past the line, against perspective. */
const GROW = 0.03;
const LIFT = 0.03;
const ARROW_LEN = 0.95;
const ARROW_HALF = 0.55;

type Tri = number[];

/** Field yards to world (matches stadium.ts W): x downfield is -z, y lateral is +x. */
const wx = (p: Pt) => p.y;
const wz = (p: Pt) => -p.x;

export class RouteArt {
  readonly mesh: THREE.Mesh;
  private key = '';

  constructor() {
    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      depthWrite: false,
      depthTest: true,
      polygonOffset: true,
      polygonOffsetFactor: -6,
      polygonOffsetUnits: -6,
      toneMapped: false,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
    this.mesh.name = 'routeArt';
    // After the field paint (lines are 2), before the players
    this.mesh.renderOrder = 3;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  get shown(): boolean {
    return this.mesh.visible;
  }

  /** Draws these routes. Cached: the same key (play, spot) reuses the geometry. */
  show(routes: RoutePreview[], key: string, los: number, phone: boolean) {
    const k = `${key}|${phone ? 'p' : 'd'}`;
    if (k !== this.key) {
      this.key = k;
      this.build(routes, los, phone ? PHONE : DESKTOP);
    }
    this.mesh.visible = routes.length > 0;
  }

  /** Hides and forgets the routes (snap, cancel, reset, teardown). */
  clear() {
    this.mesh.visible = false;
    if (this.key) {
      this.key = '';
      this.mesh.geometry.dispose();
      this.mesh.geometry = new THREE.BufferGeometry();
    }
  }

  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }

  private build(routes: RoutePreview[], los: number, w: Widths) {
    const edge: Tri = [];
    const core: Tri = [];
    const edgeCol: number[] = [];
    const coreCol: number[] = [];
    const dark = new THREE.Color(EDGE);
    // Primary last, so its ribbon lies over any route it crosses
    const ordered = [...routes].sort((a, b) => Number(a.primary) - Number(b.primary));
    for (const r of ordered) {
      if (r.pts.length < 2) continue;
      const color = new THREE.Color(r.primary ? PRIMARY : OTHER);
      const half = r.primary ? w.primary : w.core;
      const widthAt = (p: Pt) => 1 + Math.max(0, p.x - los) * GROW;
      const chevrons = r.primary ? 2 : 1;
      const { line, tips } = withArrows(r.pts, chevrons, widthAt);
      const e0 = edge.length;
      ribbon(edge, line, (p) => (half + w.edge) * widthAt(p));
      for (const t of tips) arrow(edge, t, w.edge * 1.6);
      pushColor(edgeCol, dark, (edge.length - e0) / 3);
      const c0 = core.length;
      ribbon(core, line, (p) => half * widthAt(p));
      for (const t of tips) arrow(core, t, 0);
      pushColor(coreCol, color, (core.length - c0) / 3);
    }
    // Edges first, cores over them: same draw call, index order is draw order
    const pos = new Float32Array([...edge, ...core]);
    const col = new Float32Array([...edgeCol, ...coreCol]);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.mesh.geometry.dispose();
    this.mesh.geometry = g;
  }
}

interface Tip {
  /** Where the arrow's point is, its direction and size. */
  at: Pt;
  dir: Pt;
  len: number;
  half: number;
}

/** The ribbon stops short of the end so the arrowhead's point lands on it; returns both. */
function withArrows(pts: Pt[], chevrons: number, widthAt: (p: Pt) => number): { line: Pt[]; tips: Tip[] } {
  // Direction of the last leg with any length
  let i = pts.length - 1;
  let dx = 0;
  let dy = 0;
  while (i > 0) {
    dx = pts[i].x - pts[i - 1].x;
    dy = pts[i].y - pts[i - 1].y;
    if (Math.hypot(dx, dy) > 1e-4) break;
    i--;
  }
  const d = Math.hypot(dx, dy) || 1;
  const dir = { x: dx / d, y: dy / d };
  const end = pts[pts.length - 1];
  const s = widthAt(end);
  const len = ARROW_LEN * s;
  const tips: Tip[] = [];
  for (let k = 0; k < chevrons; k++) {
    const back = k * len * 0.72;
    tips.push({ at: { x: end.x - dir.x * back, y: end.y - dir.y * back }, dir, len, half: ARROW_HALF * s });
  }
  // Pull the ribbon's end back under the last arrowhead
  const pull = len * (0.55 + (chevrons - 1) * 0.72);
  const line = pts.slice(0, -1);
  const last = pts[pts.length - 1];
  const prev = line[line.length - 1];
  const legLen = Math.hypot(last.x - prev.x, last.y - prev.y);
  const k = legLen > pull + 0.05 ? (legLen - pull) / legLen : 0.05;
  line.push({ x: prev.x + (last.x - prev.x) * k, y: prev.y + (last.y - prev.y) * k });
  return { line, tips };
}

function pushColor(out: number[], c: THREE.Color, verts: number) {
  for (let i = 0; i < verts; i++) out.push(c.r, c.g, c.b);
}

function tri(out: Tri, a: Pt, b: Pt, c: Pt) {
  out.push(wx(a), LIFT, wz(a), wx(b), LIFT, wz(b), wx(c), LIFT, wz(c));
}

/** Quads along each leg and a round disc at every point (joins and the start cap). */
function ribbon(out: Tri, pts: Pt[], halfAt: (p: Pt) => number) {
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const d = Math.hypot(dx, dy);
    if (d < 1e-5) continue;
    const nx = -dy / d;
    const ny = dx / d;
    const ha = halfAt(a);
    const hb = halfAt(b);
    const a1 = { x: a.x + nx * ha, y: a.y + ny * ha };
    const a2 = { x: a.x - nx * ha, y: a.y - ny * ha };
    const b1 = { x: b.x + nx * hb, y: b.y + ny * hb };
    const b2 = { x: b.x - nx * hb, y: b.y - ny * hb };
    tri(out, a1, a2, b2);
    tri(out, a1, b2, b1);
  }
  for (let i = 0; i < pts.length; i++) disc(out, pts[i], halfAt(pts[i]));
}

function disc(out: Tri, c: Pt, r: number, segs = 12) {
  for (let k = 0; k < segs; k++) {
    const a0 = (k / segs) * Math.PI * 2;
    const a1 = ((k + 1) / segs) * Math.PI * 2;
    tri(out, c, { x: c.x + Math.cos(a0) * r, y: c.y + Math.sin(a0) * r }, { x: c.x + Math.cos(a1) * r, y: c.y + Math.sin(a1) * r });
  }
}

/** A filled arrowhead (grown by `grow` all round for the dark edge). */
function arrow(out: Tri, t: Tip, grow: number) {
  const { dir } = t;
  const n = { x: -dir.y, y: dir.x };
  const tip = { x: t.at.x + dir.x * grow * 1.6, y: t.at.y + dir.y * grow * 1.6 };
  const base = { x: t.at.x - dir.x * (t.len + grow), y: t.at.y - dir.y * (t.len + grow) };
  const h = t.half + grow;
  tri(out, tip, { x: base.x + n.x * h, y: base.y + n.y * h }, { x: base.x - n.x * h, y: base.y - n.y * h });
}
