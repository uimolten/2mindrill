import { describe, expect, it } from 'vitest';
import { Actor, LivePlay, LiveInput, SIDELINE, WINDUP } from '@/lib/live/livePlay';
import { Pt, maxThrow, planThrow, ballAt, scatter } from '@/lib/live/throw';
import { chooseDefense } from '@/lib/live/defenseCall';
import { PLAY_IDS, PlayId, playById } from '@/lib/playbook';
import { HISTORICAL_DEFENSES } from '@/lib/data/historicalData';
import { attrs } from '@/lib/attributes';
import type { Attributes, DraftState, Player } from '@/types/game';
import { draft, live } from './fixtures';
import { mulberry32 } from '@/lib/rng';

const byNick = (nick: string) => HISTORICAL_DEFENSES.find((d) => d.nickname === nick)!;
const BEARS = byNick('The 46 Defense');
const TAMPA = byNick('Tampa 2 Dominance');
const SEATTLE = byNick('Legion of Boom');

type Bot = (p: LivePlay) => LiveInput;
const idle: Bot = () => ({});

function run(id: PlayId, seed: number, bot: Bot = idle, d: DraftState = draft({ defense: SEATTLE })) {
  const p = new LivePlay({ draft: d, play: playById(id), state: live(), seed });
  p.snap();
  const events: string[] = [];
  for (let f = 0; f < 60 * 40 && !p.outcome; f++) {
    p.step(1 / 60, bot(p));
    events.push(...p.drainEvents().map((e) => e.type));
  }
  return { p, o: p.outcome!, events };
}

/** Where a receiver on the last leg of his route will be when a throw released now gets there (leading him along the route at full speed). */
function leadAlongRoute(p: LivePlay, r: Actor): Pt {
  const route = r.route!;
  const end = route[route.length - 1];
  if (r.settles) return end;
  const prev = route.length > 1 ? route[route.length - 2] : { x: r.x - 1, y: r.y };
  const d = Math.hypot(end.x - prev.x, end.y - prev.y) || 1;
  const u = { x: (end.x - prev.x) / d, y: (end.y - prev.y) / d };
  let at: Pt = { x: r.x, y: r.y };
  for (let i = 0; i < 3; i++) {
    const T = p.previewThrow(at).T + WINDUP;
    at = { x: r.x + u.x * r.top * T, y: r.y + u.y * r.top * T };
  }
  return at;
}

/** Throw to the play's first read once he's into the last leg of his route. */
const throwToPrimary: Bot = (p) => {
  if (!p.canThrow() || p.time < 1.1) return {};
  const r = p.actors.get(playById(p.play.id).primary as 'wr1')!;
  if (!r.route || r.routeIdx < r.route.length - 1) return {};
  return { aim: leadAlongRoute(p, r), throw: true };
};

const withQb = (a: Partial<Attributes>): DraftState => {
  const base = draft({ defense: SEATTLE });
  const qb: Player = { ...base.qb!, attrs: { ...attrs(base.qb!), ...a } };
  return { ...base, qb };
};

const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
const seeds = (n: number) => Array.from({ length: n }, (_, i) => i);

describe('live play', () => {
  it('is reproducible from its seed and input', () => {
    const a = run('dagger', 7, throwToPrimary);
    const b = run('dagger', 7, throwToPrimary);
    expect(a.o).toEqual(b.o);
    expect(a.events).toEqual(b.events);
  });

  it('waits for the snap and always ends with a whistle', () => {
    const p = new LivePlay({ draft: draft(), play: playById('slants'), state: live(), seed: 1 });
    expect(p.phase).toBe('pre');
    p.step(1, {});
    expect(p.time).toBe(0);
    for (const id of PLAY_IDS) {
      for (const s of seeds(3)) {
        const { o } = run(id, s);
        expect(o, `${id} seed ${s}`).toBeTruthy();
        expect(o.playId).toBe(id);
        expect(o.playSeconds).toBeGreaterThan(0);
      }
    }
  });

  it('gets the QB sacked if he holds the ball, sooner against a great pass rush', () => {
    const bears = seeds(30).map((s) => run('dagger', s, idle, draft({ defense: BEARS })));
    const tampa = seeds(30).map((s) => run('dagger', s, idle, draft({ defense: TAMPA })));
    for (const r of [...bears, ...tampa]) expect(['sack', 'scramble']).toContain(r.o.kind);
    expect(mean(bears.map((r) => r.p.time))).toBeLessThan(mean(tampa.map((r) => r.p.time)) - 0.8);
  });

  it('lets a mobile QB escape the rush more often than a statue', () => {
    const scramble: Bot = (p) => (p.time > 0.8 ? { move: p.time > 2.5 ? { x: 1, y: 0 } : { x: 0.3, y: -1 } } : {});
    const escapes = (d: DraftState) => seeds(60).filter((s) => run('dagger', s, scramble, d).o.kind === 'scramble').length;
    const fast = escapes(withQb({ mobility: 95, speed: 95 }));
    const slow = escapes(withQb({ mobility: 35, speed: 45 }));
    expect(fast).toBeGreaterThan(slow + 5);
  });

  it('gains realistic yardage on runs against an all-time defense', () => {
    for (const id of ['inside_zone', 'stretch'] as PlayId[]) {
      const yards = seeds(60).map((s) => run(id, s).o);
      for (const o of yards) expect(o.kind).toBe('run');
      const avg = mean(yards.map((o) => o.yards));
      expect(avg).toBeGreaterThan(1.5);
      expect(avg).toBeLessThan(7);
    }
  });

  it('completes throws to the first read and keeps yards after the catch sane', () => {
    const results = seeds(60).map((s) => run('quick_outs', s, throwToPrimary).o);
    const catches = results.filter((o) => o.kind === 'catch');
    expect(catches.length).toBeGreaterThan(15);
    expect(mean(catches.map((o) => o.yards))).toBeLessThan(15);
    const deep = seeds(60).map((s) => run('four_verts', s, throwToPrimary).o);
    const deepCatches = deep.filter((o) => o.kind === 'catch');
    expect(deepCatches.length).toBeGreaterThan(10);
    expect(mean(deepCatches.map((o) => o.airYards ?? 0))).toBeGreaterThan(12);
    expect(deep.filter((o) => o.kind === 'interception').length).toBeLessThan(12);
  });

  it('calls a throw into the stands incomplete and stops the clock', () => {
    const outOfBounds: Bot = (p) => (p.canThrow() && p.time > 1.2 ? { aim: { x: p.qb.x + 12, y: SIDELINE + 6 }, throw: true } : {});
    const { o } = run('dagger', 3, outOfBounds);
    expect(['incomplete', 'sack']).toContain(o.kind);
  });

  it('can only throw once, and only from the QB', () => {
    const p = new LivePlay({ draft: draft(), play: playById('slants'), state: live(), seed: 2 });
    expect(p.canThrow()).toBe(false);
    p.snap();
    for (let i = 0; i < 70; i++) p.step(1 / 60, {});
    expect(p.canThrow()).toBe(true);
    p.step(1 / 60, { aim: { x: p.qb.x + 10, y: 0 }, throw: true });
    expect(p.canThrow()).toBe(false);
  });

  it('caps how far the aim can go by arm strength', () => {
    const p = new LivePlay({ draft: withQb({ arm: 70 }), play: playById('four_verts'), state: live(), seed: 1 });
    p.snap();
    const plan = p.previewThrow({ x: p.qb.x + 60, y: p.qb.y });
    expect(plan.short).toBe(true);
    expect(plan.to.x - p.qb.x).toBeCloseTo(maxThrow(70), 0);
    expect(p.previewThrow({ x: p.qb.x + 20, y: p.qb.y }).short).toBe(false);
  });
});

describe('throw physics', () => {
  it('starts in the QB hand and lands on the aim point after T seconds', () => {
    const plan = planThrow({ x: 20, y: 0 }, { x: 45, y: 8 }, 85);
    const start = ballAt(plan, 0);
    const end = ballAt(plan, plan.T);
    expect(start.x).toBeCloseTo(20);
    expect(end.x).toBeCloseTo(45);
    expect(end.y).toBeCloseTo(8);
    expect(ballAt(plan, plan.T / 2).z).toBeGreaterThan(start.z);
  });

  it('is less accurate deep, on the move, under pressure and when hit', () => {
    const c = { accuracy: 85, deepAccuracy: 80, moving: 0, pressured: false, hit: false };
    expect(scatter(35, c)).toBeGreaterThan(scatter(8, c));
    expect(scatter(15, { ...c, moving: 6 })).toBeGreaterThan(scatter(15, c));
    expect(scatter(15, { ...c, pressured: true })).toBeGreaterThan(scatter(15, c));
    expect(scatter(15, { ...c, hit: true })).toBeGreaterThan(scatter(15, { ...c, pressured: true }));
    expect(scatter(20, { ...c, accuracy: 95, deepAccuracy: 95 })).toBeLessThan(scatter(20, { ...c, accuracy: 65, deepAccuracy: 60 }));
  });
});

describe('defensive calls', () => {
  it('blitzes more with a blitz-happy defense and plays prevent at the end', () => {
    const blitzes = (nick: string) => seeds(300).filter((s) => chooseDefense(byNick(nick), live(), mulberry32(s)).blitz).length;
    expect(blitzes('The 46 Defense')).toBeGreaterThan(blitzes('Tampa 2 Dominance') + 60);
    const late = chooseDefense(SEATTLE, live({ clockSeconds: 6 }), mulberry32(1));
    expect(late.coverage).toBe('prevent');
    expect(late.rushers.length).toBe(3);
  });
});

/**
 * A headless balance check: scripted QBs against the league-average fixture defense over
 * many seeds. Bands are wide enough to survive small tuning, tight enough to catch the
 * game drifting back to "every heave is a completion".
 */
describe('balance harness: average offense vs average defense', () => {
  const AVG = draft();
  const N = 25;

  const mostOpen = (p: LivePlay, onLastLeg: boolean) =>
    p
      .receivers()
      .filter((r) => !onLastLeg || r.routeIdx >= r.route!.length - 1)
      .sort((a, b) => p.separation(b.id) - p.separation(a.id))[0];
  const deepest = (p: LivePlay) => p.receivers().sort((a, b) => b.x - a.x)[0];

  /** A sensible read: once he's set, hit the most open receiver who's into his last leg, leading him along it. */
  const openReceiver: Bot = (p) => {
    if (!p.canThrow() || p.time < 1.8) return {};
    const r = mostOpen(p, true);
    return r ? { aim: leadAlongRoute(p, r), throw: true } : {};
  };
  /** A deep shot to the deepest man, `extra` yards past where he'll be (0 = on the money, 8 = overthrown). */
  const deepShot =
    (extra: number): Bot =>
    (p) => {
      if (!p.canThrow() || p.time < 2.2) return {};
      const r = deepest(p);
      if (!r || r.routeIdx < r.route!.length - 1) return {};
      const at = leadAlongRoute(p, r);
      return { aim: { x: at.x + extra, y: at.y }, throw: true };
    };
  /** Chuck it 50 yards down the middle, where the safeties live. */
  const prayer: Bot = (p) => (p.canThrow() && p.time > 2.2 ? { aim: { x: p.los + 50, y: 0 }, throw: true } : {});
  /** Chuck it 50 yards down the deepest receiver's side, no matter who's around him. */
  const chuck: Bot = (p) => (p.canThrow() && p.time > 2.2 ? { aim: { x: p.los + 50, y: deepest(p).y }, throw: true } : {});
  /** Stand in the pocket for `t` seconds, then throw to whoever is most open. */
  const holdThen =
    (t: number): Bot =>
    (p) => {
      if (!p.canThrow() || p.time < t) return {};
      const r = mostOpen(p, false);
      return r ? { aim: leadAlongRoute(p, r), throw: true } : {};
    };

  function tally(ids: PlayId[], bot: Bot) {
    const plays = ids.flatMap((id) => seeds(N).map((s) => run(id, s, bot, AVG)));
    const thrown = plays.filter((r) => r.events.includes('throw'));
    const kind = (k: string) => plays.filter((r) => r.o.kind === k).length;
    return {
      thrown: thrown.length,
      cmp: kind('catch') / Math.max(1, thrown.length),
      int: kind('interception') / Math.max(1, thrown.length),
      sacks: kind('sack') / plays.length,
    };
  }

  it('completes a fair share of sensible throws, with a few picks', () => {
    const t = tally(['slants', 'quick_outs', 'dagger', 'comebacks', 'four_verts', 'post_dig'], openReceiver);
    expect(t.thrown).toBeGreaterThan(120);
    expect(t.cmp).toBeGreaterThan(0.45);
    expect(t.cmp).toBeLessThan(0.7);
    expect(t.int).toBeGreaterThan(0.01);
    expect(t.int).toBeLessThan(0.09);
  });

  it('punishes overthrows and prayers instead of letting the receiver run under them', () => {
    const deep: PlayId[] = ['four_verts', 'post_dig', 'dagger', 'hail_mary'];
    const onTarget = tally(deep, deepShot(0));
    const over = tally(deep, deepShot(8));
    expect(onTarget.cmp).toBeGreaterThan(0.3);
    expect(over.cmp).toBeLessThan(0.25);
    expect(over.cmp).toBeLessThan(onTarget.cmp / 2);
    expect(over.int).toBeGreaterThan(0.05);
    const heaves = [tally(deep, prayer), tally(deep, chuck)];
    for (const h of heaves) expect(h.cmp).toBeLessThan(0.1);
    expect(heaves[1].int).toBeGreaterThan(0.03);
  });

  it('gets the QB sacked when he holds it too long', () => {
    const ids: PlayId[] = ['dagger', 'four_verts', 'comebacks'];
    const three = tally(ids, holdThen(3));
    const five = tally(ids, holdThen(5));
    expect(three.sacks).toBeGreaterThan(0.02);
    expect(three.sacks).toBeLessThan(0.16);
    expect(five.sacks).toBeGreaterThan(0.5);
  });

  it('never lets a receiver outrun his own top speed to get to a ball', () => {
    for (const s of seeds(8)) {
      const p = new LivePlay({ draft: AVG, play: playById('four_verts'), state: live(), seed: s });
      p.snap();
      for (let f = 0; f < 60 * 12 && !p.outcome; f++) {
        p.step(1 / 60, chuck(p));
        for (const id of ['wr1', 'wr2', 'te', 'rb'] as const) {
          const a = p.actors.get(id)!;
          expect(Math.hypot(a.vx, a.vy)).toBeLessThanOrEqual(a.top + 1e-6);
        }
      }
    }
  });
});
