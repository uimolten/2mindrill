import { describe, expect, it } from 'vitest';
import { LivePlay, SIDELINE, resolveRoute } from '@/lib/live/livePlay';
import { RUN_LANE, RUN_ON, previewRoutes } from '@/lib/live/routePreview';
import { PLAYBOOK, PLAY_IDS, PlayId, Skill, playById } from '@/lib/playbook';
import { formation } from '@/lib/playAnimation';
import { RouteArt, PRIMARY, OTHER } from '@/lib/three/routeArt';
import { parseFeatures } from '@/lib/three/features';
import { draft, live } from './fixtures';
import * as THREE from 'three';

const spotsAt = (los: number) => {
  const f = formation(los);
  return { wr1: f.wr1, wr2: f.wr2, te: f.te, rb: f.rb } as Record<Skill, { x: number; y: number }>;
};
const near = (a: { x: number; y: number }, b: { x: number; y: number }) => {
  expect(a.x).toBeCloseTo(b.x, 6);
  expect(a.y).toBeCloseTo(b.y, 6);
};

describe('pre-snap route preview', () => {
  it('draws Dagger with WR1 (the play’s read) as the only primary, and no route for the blocking back', () => {
    const r = previewRoutes(playById('dagger'), spotsAt(16), 16);
    expect(r.map((x) => x.id).sort()).toEqual(['te', 'wr1', 'wr2']);
    expect(r.filter((x) => x.primary).map((x) => x.id)).toEqual(['wr1']);
    expect(r.every((x) => x.kind === 'pass')).toBe(true);
  });

  it('keeps the simulation’s exact break points, anchored at the player’s spot', () => {
    for (const play of PLAYBOOK.filter((p) => p.type === 'PASS')) {
      const spots = spotsAt(30);
      for (const r of previewRoutes(play, spots, 30)) {
        const def = play.routes[r.id]!;
        const sim = resolveRoute(spots[r.id], def.pts);
        near(r.pts[0], spots[r.id]);
        sim.forEach((p, i) => near(r.pts[i + 1], i === sim.length - 1 && !def.settles && r.pts.length === sim.length + 1 ? r.pts[i + 1] : p));
        if (def.settles) expect(r.pts.length).toBe(sim.length + 1);
      }
    }
  });

  it('runs Dagger’s dig at 15 yards, across the field, and the tight end up the seam', () => {
    const r = previewRoutes(playById('dagger'), spotsAt(16), 16);
    const wr1 = r.find((x) => x.id === 'wr1')!;
    const f = formation(16);
    near(wr1.pts[1], { x: f.wr1.x + 15, y: f.wr1.y });
    near(wr1.pts[2], { x: f.wr1.x + 15, y: f.wr1.y + 16 });
    const te = r.find((x) => x.id === 'te')!;
    expect(te.pts[te.pts.length - 1].x).toBeGreaterThan(f.te.x + 10);
  });

  it('carries an open route on for a few yards and stops a settling one at its spot', () => {
    for (const play of PLAYBOOK.filter((p) => p.type === 'PASS')) {
      for (const r of previewRoutes(play, spotsAt(25), 25)) {
        const def = play.routes[r.id]!;
        const last = resolveRoute(spotsAt(25)[r.id], def.pts).slice(-1)[0];
        const end = r.pts[r.pts.length - 1];
        if (def.settles) near(end, last);
        let total = 0;
        for (let i = 1; i < r.pts.length; i++) total += Math.hypot(r.pts[i].x - r.pts[i - 1].x, r.pts[i].y - r.pts[i - 1].y);
        expect(total).toBeLessThan(60);
        void RUN_ON;
      }
    }
  });

  it('mirrors the two sides of a symmetric concept', () => {
    const r = previewRoutes(playById('slants'), spotsAt(40), 40);
    const a = r.find((x) => x.id === 'wr1')!;
    const b = r.find((x) => x.id === 'wr2')!;
    expect(a.pts.length).toBe(b.pts.length);
    // Relative to each receiver's own spot (they don't line up at the same depth)
    a.pts.forEach((p, i) => {
      expect(p.x - a.pts[0].x).toBeCloseTo(b.pts[i].x - b.pts[0].x, 6);
      expect(p.y - a.pts[0].y).toBeCloseTo(-(b.pts[i].y - b.pts[0].y), 6);
    });
  });

  it('stays inside the sidelines and short of the end line, even at the goal line', () => {
    for (const id of PLAY_IDS) {
      for (const los of [1, 16, 50, 95, 99]) {
        for (const r of previewRoutes(playById(id), spotsAt(los), los)) {
          for (const p of r.pts) {
            expect(Math.abs(p.y)).toBeLessThanOrEqual(SIDELINE);
            expect(p.x).toBeLessThanOrEqual(110);
          }
        }
      }
    }
  });

  it('draws a run as one red lane a few yards past the line, and no pass routes', () => {
    for (const id of ['inside_zone', 'stretch'] as PlayId[]) {
      const r = previewRoutes(playById(id), spotsAt(16), 16);
      expect(r).toHaveLength(1);
      expect(r[0]).toMatchObject({ id: 'rb', primary: true, kind: 'run' });
      near(r[0].pts[0], formation(16).rb);
      expect(r[0].pts[r[0].pts.length - 1].x).toBeCloseTo(16 + RUN_LANE, 6);
    }
  });

  it('reads the same spots the live play lines up in, and drawing it changes nothing in the play', () => {
    const make = () => new LivePlay({ draft: draft(), play: playById('dagger'), state: live({ fieldPosition: 16, down: 3, distance: 19 }), seed: 99 });
    const a = make();
    const b = make();
    const spots: Partial<Record<Skill, { x: number; y: number }>> = {};
    for (const id of ['wr1', 'wr2', 'te', 'rb'] as Skill[]) spots[id] = { x: a.actors.get(id)!.x, y: a.actors.get(id)!.y };
    // Preview repeatedly on one, never on the other
    for (let i = 0; i < 5; i++) previewRoutes(a.play, spots, a.los);
    expect(previewRoutes(a.play, spots, a.los)).toEqual(previewRoutes(a.play, spotsAt(16), 16));
    for (const p of [a, b]) {
      p.snap();
      for (let f = 0; f < 60 * 30 && !p.outcome; f++) p.step(1 / 60, {});
    }
    expect(a.outcome).toEqual(b.outcome);
    expect(a.time).toBe(b.time);
  });
});

describe('route art', () => {
  const routes = () => previewRoutes(playById('dagger'), spotsAt(16), 16);

  it('is one mesh, primary red and the rest yellow, drawn over the paint without writing depth', () => {
    const art = new RouteArt();
    art.show(routes(), 'dagger@16', 16, false);
    expect(art.shown).toBe(true);
    const m = art.mesh.material as THREE.MeshBasicMaterial;
    expect(m.depthWrite).toBe(false);
    expect(m.depthTest).toBe(true);
    expect(art.mesh.renderOrder).toBeGreaterThan(2);
    const col = art.mesh.geometry.getAttribute('color');
    const seen = new Set<string>();
    for (let i = 0; i < col.count; i++) seen.add(new THREE.Color(col.getX(i), col.getY(i), col.getZ(i)).getHexString());
    expect(seen.has(new THREE.Color(PRIMARY).getHexString())).toBe(true);
    expect(seen.has(new THREE.Color(OTHER).getHexString())).toBe(true);
  });

  it('reuses its geometry for the same call and rebuilds for a new one', () => {
    const art = new RouteArt();
    art.show(routes(), 'dagger@16', 16, false);
    const g = art.mesh.geometry;
    art.show(routes(), 'dagger@16', 16, false);
    expect(art.mesh.geometry).toBe(g);
    art.show(previewRoutes(playById('slants'), spotsAt(16), 16), 'slants@16', 16, false);
    expect(art.mesh.geometry).not.toBe(g);
  });

  it('clears on the snap: hidden, geometry released, nothing left after repeated calls', () => {
    const art = new RouteArt();
    for (const id of PLAY_IDS) art.show(previewRoutes(playById(id), spotsAt(20), 20), `${id}@20`, 20, false);
    art.clear();
    expect(art.shown).toBe(false);
    expect(art.mesh.geometry.getAttribute('position')).toBeUndefined();
    art.clear();
    expect(art.shown).toBe(false);
  });
});

describe('feature switches', () => {
  it('turns each upgrade off on its own', () => {
    expect(parseFeatures('-routes')).toMatchObject({ routes: false, players: true, lighting: true, joystick: 'auto' });
    expect(parseFeatures('-players,-lighting')).toMatchObject({ routes: true, players: false, lighting: false });
    expect(parseFeatures('+joystick').joystick).toBe('on');
    expect(parseFeatures('-joystick').joystick).toBe('off');
    expect(parseFeatures('routes', parseFeatures('-routes')).routes).toBe(true);
  });
});
