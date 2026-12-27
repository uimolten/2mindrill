import { describe, expect, it } from 'vitest';
import { LivePlay, LiveInput, SIDELINE, burnChance } from '@/lib/live/livePlay';
import { maxThrow, planThrow, ballAt, scatter, rangeOf } from '@/lib/live/throw';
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

/** Throw to the play's first read once he's into the last leg of his route. */
const throwToPrimary: Bot = (p) => {
  if (!p.canThrow() || p.time < 1.1) return {};
  const r = p.actors.get(playById(p.play.id).primary as 'wr1')!;
  if (!r.route || r.routeIdx < r.route.length - 1) return {};
  const end = r.route[r.route.length - 1];
  if (r.settles) return { aim: end, throw: true };
  const T = planThrow({ x: p.qb.x, y: p.qb.y }, r, 80).T + 0.26;
  return { aim: { x: r.x + r.vx * T, y: r.y + r.vy * T }, throw: true };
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
    const deep = seeds(150).map((s) => run('four_verts', s, throwToPrimary).o);
    const deepCatches = deep.filter((o) => o.kind === 'catch');
    expect(deepCatches.length / deep.length).toBeGreaterThan(0.15);
    expect(mean(deepCatches.map((o) => o.airYards ?? 0))).toBeGreaterThan(12);
    expect(deep.filter((o) => o.kind === 'interception').length / deep.length).toBeLessThan(0.15);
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

  it('makes the receiver work for a ball thrown off his line instead of running under anything', () => {
    // The same throw, on his line and then well wide of it
    const lead = (offY: number): Bot => (p) => {
      if (!p.canThrow() || p.time < 1.3) return {};
      const r = p.actors.get('wr1')!;
      if (!r.route || r.routeIdx < r.route.length - 1) return {};
      return { aim: { x: r.x + 14, y: r.y + offY }, throw: true };
    };
    const caught = (offY: number) => seeds(80).filter((s) => run('four_verts', s, lead(offY)).o.kind === 'catch').length;
    const onLine = caught(0);
    const offLine = caught(9);
    // Deep defenders carry an ordinary receiver up the field, so even on his line it's contested
    expect(onLine).toBeGreaterThan(8);
    // Tight coverage contests the on-line throws too, so the bound is absolute: a ball well
    // wide of his line is caught well under one time in six
    expect(offLine).toBeLessThan(onLine);
    expect(offLine).toBeLessThan(80 / 6);
  });

  it('picks off a good share of throws that land among defenders with no receiver there', () => {
    // Straight at the deep middle safety's spot with nobody running there
    const results = seeds(120).map((s) => run('quick_outs', s, (p) => (p.canThrow() && p.time > 1.2 ? { aim: { x: p.los + 17, y: 0 }, throw: true } : {})).o);
    const thrown = results.filter((o) => o.kind !== 'sack');
    expect(thrown.filter((o) => o.kind === 'catch').length).toBeLessThan(thrown.length * 0.15);
  });

  it('intercepts most balls thrown right to a defender with no receiver around', () => {
    const count = { gift: 0, picked: 0 };
    for (const id of ['slants', 'dagger', 'four_verts'] as PlayId[]) {
      for (const who of ['s1', 's2', 'cb1'] as const) {
        for (const s of seeds(35)) {
          const p = new LivePlay({ draft: draft({ defense: SEATTLE }), play: playById(id), state: live(), seed: s });
          p.snap();
          let gift = false;
          for (let f = 0; f < 900 && !p.outcome; f++) {
            const d = p.actors.get(who)!;
            const t = planThrow(p.qb, d, 85).T + 0.26;
            p.step(1 / 60, p.canThrow() && p.time > 1.6 ? { aim: { x: d.x + d.vx * t, y: d.y + d.vy * t }, throw: true } : {});
            const plan = p.ball.mode === 'air' ? p.ball.plan : null;
            if (!plan) continue;
            const nearest = (offense: boolean) =>
              Math.min(...Array.from(p.actors.values()).filter((a) => a.offense === offense && !a.down && !a.engaged && a.id !== 'qb').map((a) => Math.hypot(a.x - plan.to.x, a.y - plan.to.y)));
            gift = Math.abs(plan.to.y) < SIDELINE - 0.5 && nearest(false) < 0.8 && nearest(true) > 3.5;
          }
          if (!gift) continue;
          count.gift++;
          if (p.outcome!.kind === 'interception') count.picked++;
        }
      }
    }
    expect(count.gift).toBeGreaterThan(40);
    expect(count.picked / count.gift).toBeGreaterThan(0.6);
    expect(count.picked / count.gift).toBeLessThan(0.95);
  });

  it('lets a defender who beats the receiver to the ball come down with about half of them', () => {
    let inHands = 0;
    let picked = 0;
    for (const id of ['slants', 'dagger', 'post_dig', 'comebacks'] as PlayId[]) {
      for (const s of seeds(100)) {
        const p = new LivePlay({ draft: draft({ defense: SEATTLE }), play: playById(id), state: live(), seed: s });
        p.snap();
        for (let f = 0; f < 900 && !p.outcome; f++) {
          p.step(1 / 60, throwToPrimary(p));
          const e = p.drainEvents().find((x) => x.type === 'interception' || x.type === 'breakup');
          if (!e) continue;
          const gap = (a: { x: number; y: number }) => Math.hypot(a.x - p.ball.px, a.y - p.ball.py);
          const mine = gap(p.actors.get(e.actor!)!);
          if (mine > 0.7 || (['wr1', 'wr2', 'te', 'rb'] as const).some((r) => gap(p.actors.get(r)!) < mine)) continue;
          inHands++;
          if (e.type === 'interception') picked++;
        }
      }
    }
    expect(inHands).toBeGreaterThan(40);
    expect(picked / inHands).toBeGreaterThan(0.33);
    expect(picked / inHands).toBeLessThan(0.75);
  });

  it('throws a bullet flatter and sooner than a lob, but not as far', () => {
    const lob = planThrow({ x: 20, y: 0 }, { x: 40, y: 5 }, 85, 'lob');
    const bullet = planThrow({ x: 20, y: 0 }, { x: 40, y: 5 }, 85, 'bullet');
    expect(bullet.T).toBeLessThan(lob.T * 0.8);
    expect(Math.max(...[0.25, 0.5, 0.75].map((k) => ballAt(bullet, bullet.T * k).z))).toBeLessThan(Math.max(...[0.25, 0.5, 0.75].map((k) => ballAt(lob, lob.T * k).z)));
    expect(rangeOf(85, 'bullet')).toBeLessThan(rangeOf(85, 'lob'));
    const p = new LivePlay({ draft: draft(), play: playById('slants'), state: live(), seed: 2 });
    p.snap();
    for (let i = 0; i < 70; i++) p.step(1 / 60, {});
    p.step(1 / 60, { aim: { x: p.qb.x + 12, y: 0 }, throw: true, bullet: true });
    for (let i = 0; i < 30 && p.ball.mode !== 'air'; i++) p.step(1 / 60, {});
    expect(p.ball.plan?.kind).toBe('bullet');
  });

  it('runs a fast player faster than a slow one, and a strong arm farther', () => {
    const fast = new LivePlay({ draft: withQb({ speed: 90 }), play: playById('slants'), state: live(), seed: 1 });
    const slow = new LivePlay({ draft: withQb({ speed: 58 }), play: playById('slants'), state: live(), seed: 1 });
    expect(fast.qb.top - slow.qb.top).toBeGreaterThan(2);
    expect(fast.qb.accel).toBeGreaterThan(slow.qb.accel);
    expect(maxThrow(94) - maxThrow(80)).toBeGreaterThan(12);
  });

  it('throws 45 yards with the weakest arm and 75 with the strongest, never more', () => {
    expect(maxThrow(75)).toBeCloseTo(45, 0);
    expect(maxThrow(96)).toBeCloseTo(75, 0);
    expect(maxThrow(99)).toBeLessThanOrEqual(76);
    expect(maxThrow(85)).toBeGreaterThan(50);
    expect(maxThrow(85)).toBeLessThan(65);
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

describe('coverage and the receiver rating', () => {
  const withReceivers = (ovr: number): DraftState => {
    const d = draft({ defense: SEATTLE });
    return { ...d, wr1: { ...d.wr1!, ovr }, wr2: { ...d.wr2!, ovr }, te: { ...d.te!, ovr } };
  };

  it('completes more throws to a 95 than to a 72 against the same coverage', () => {
    const rate = (ovr: number) => seeds(200).filter((s) => run('dagger', s, throwToPrimary, withReceivers(ovr)).o.kind === 'catch').length;
    expect(rate(95)).toBeGreaterThan(rate(72) * 1.2);
  });

  it('chases the QB, not the running back, when he keeps it', () => {
    const p = new LivePlay({ draft: draft({ defense: SEATTLE }), play: playById('inside_zone'), state: live(), seed: 3 });
    p.snap();
    // Pull it and run wide left before the mesh
    for (let i = 0; i < 70; i++) p.step(1 / 60, { move: { x: 0.3, y: -1 } });
    expect(p.ball.holder).toBe('qb');
    const qb = p.qb;
    const rb = p.actors.get('rb')!;
    let toQb = 0;
    let toRb = 0;
    p.actors.forEach((d) => {
      if (d.offense || d.engaged) return;
      const sp = Math.hypot(d.vx, d.vy) || 1;
      const at = (t: { x: number; y: number }) => (d.vx * (t.x - d.x) + d.vy * (t.y - d.y)) / (sp * (Math.hypot(t.x - d.x, t.y - d.y) || 1));
      if (at(qb) > at(rb)) toQb++;
      else toRb++;
    });
    expect(toQb).toBeGreaterThan(toRb);
  });
});

describe('who goes for a thrown ball', () => {
  /** Throws once, at `lead` yards past where WR1 will be when the ball gets there. */
  const leadBot = (lead: number, side = 0) => (p: LivePlay): LiveInput => {
    if (!p.canThrow() || p.time < 1.4) return {};
    const r = p.actors.get('wr1')!;
    const T = planThrow({ x: p.qb.x, y: p.qb.y }, r, 80).T + 0.26;
    const sp = Math.hypot(r.vx, r.vy) || 1;
    return { aim: { x: r.x + r.vx * T + (r.vx / sp) * lead - (r.vy / sp) * side, y: r.y + r.vy * T + (r.vy / sp) * lead + (r.vx / sp) * side }, throw: true };
  };
  const targetOf = (p: LivePlay) => (p as unknown as { target: string | null }).target;
  const thrown = (bot: Bot) =>
    seeds(60)
      .map((s) => {
        const p = new LivePlay({ draft: draft({ defense: SEATTLE }), play: playById('four_verts'), state: live(), seed: s });
        p.snap();
        let aimed = false;
        for (let f = 0; f < 60 * 12 && !p.outcome; f++) {
          const inp = aimed ? {} : bot(p);
          if (inp.throw) aimed = true;
          p.step(1 / 60, inp);
          if (p.ball.mode === 'air' && p.ball.plan && p.time - p.ball.releasedAt < 0.02) return targetOf(p);
        }
        return aimed ? targetOf(p) : undefined;
      })
      .filter((t) => t !== undefined);

  it('sends the receiver it was thrown to after a ball led a few yards ahead of him', () => {
    const t = thrown(leadBot(3));
    expect(t.length).toBeGreaterThan(20);
    expect(t.filter((x) => x === 'wr1').length / t.length).toBeGreaterThan(0.8);
  });

  it('only sends another receiver when the one it was thrown to can\u2019t get there', () => {
    for (const lead of [0, 2, 4]) {
      const t = thrown(leadBot(lead));
      // A wild one (the throw sprays past his reach) can still go to whoever is nearer
      expect(t.filter((x) => x && x !== 'wr1').length / t.length).toBeLessThan(0.05);
    }
  });

  it('lets a ball thrown well away from everyone fall', () => {
    const t = thrown(leadBot(0, 14));
    expect(t.filter((x) => x === 'wr1').length / Math.max(1, t.length)).toBeLessThan(0.3);
  });
});

describe('beating the deep coverage', () => {
  const withWr = (ovr: number): DraftState => {
    const d = draft({ defense: SEATTLE });
    return { ...d, wr1: { ...d.wr1!, ovr }, wr2: { ...d.wr2!, ovr }, te: { ...d.te!, ovr } };
  };
  /** Leads WR1 properly the moment he is level with or past the deep men near him. */
  const deepShot: Bot = (p) => {
    const r = p.actors.get('wr1')!;
    if (!p.canThrow() || r.x < p.los + 15 || p.time > 5) return {};
    let level = true;
    p.actors.forEach((d) => {
      if (!d.offense && Math.abs(d.y - r.y) < 8 && d.x > r.x + 1) level = false;
    });
    if (!level) return {};
    let aim = { x: r.x, y: r.y };
    for (let i = 0; i < 4; i++) {
      const T = p.previewThrow(aim, 'lob').T + WINDUP_S;
      aim = { x: r.x + r.vx * T, y: r.y + r.vy * T };
    }
    return { aim, throw: true };
  };
  const WINDUP_S = 0.26;

  it('rarely lets a receiver run clean past the deep man, more often for the elite', () => {
    const mk = (ovr: number, top: number) => ({ r: { ovr }, top }) as unknown as Parameters<typeof burnChance>[0];
    const safety = mk(80, 8.6);
    expect(burnChance(mk(75, 8.6), safety)).toBeLessThan(0.05);
    expect(burnChance(mk(92, 8.6), safety)).toBeGreaterThan(burnChance(mk(86, 8.6), safety));
    expect(burnChance(mk(96, 8.6), safety)).toBeGreaterThan(0.25);
    expect(burnChance(mk(96, 9.4), safety)).toBeGreaterThan(burnChance(mk(96, 8.6), safety));
  });

  it('keeps ordinary receivers covered deep, and the great ones win far more of those throws', () => {
    const caught = (ovr: number) => seeds(120).filter((s) => run('four_verts', s, deepShot, withWr(ovr)).o.kind === 'catch').length;
    const avg = caught(75);
    const elite = caught(96);
    expect(avg).toBeLessThan(120 * 0.35);
    expect(elite).toBeGreaterThan(avg * 2);
  });
});

describe('the ball in flight', () => {
  /** Ball positions tick by tick from the throw until it stops, for one play. */
  function track(seed: number, bot: Bot) {
    const p = new LivePlay({ draft: draft({ defense: SEATTLE }), play: playById('dagger'), state: live(), seed });
    p.snap();
    const path: { x: number; y: number; z: number; mode: string; tumbling: boolean }[] = [];
    for (let f = 0; f < 60 * 12; f++) {
      p.step(1 / 60, bot(p));
      const b = p.ball;
      if (b.mode === 'air' || b.mode === 'loose' || (b.mode === 'dead' && path.length)) path.push({ x: b.x, y: b.y, z: b.z, mode: b.mode, tumbling: b.tumbling });
      if (b.mode === 'dead') break;
    }
    return { p, path };
  }
  const nobody: Bot = (p) => (p.canThrow() && p.time > 1 ? { aim: { x: p.qb.x + 22, y: SIDELINE + 4 }, throw: true } : {});

  it('follows one parabola from the hand to the turf, with no stall or jump', () => {
    let seen = 0;
    for (const s of seeds(12)) {
      const { p, path } = track(s, nobody);
      const ground = path.findIndex((q) => q.tumbling);
      if (p.outcome?.how !== 'out_of_bounds' || ground < 10) continue;
      seen++;
      expect(path.slice(0, ground).some((q) => q.mode === 'loose')).toBe(true);
      const step = Math.hypot(path[2].x - path[1].x, path[2].y - path[1].y);
      for (let i = 2; i < ground - 1; i++) {
        // Even forward speed, and the same pull of gravity on every tick
        expect(Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y)).toBeCloseTo(step, 5);
        expect(path[i + 1].z - 2 * path[i].z + path[i - 1].z).toBeCloseTo(-10.72 / 3600, 5);
      }
    }
    expect(seen).toBeGreaterThan(5);
  });

  it('bounces on past where it landed and comes to rest', () => {
    const { path } = track(3, nobody);
    const ground = path.findIndex((q) => q.tumbling);
    const end = path[path.length - 1];
    expect(Math.max(...path.slice(ground).map((q) => q.z))).toBeGreaterThan(0.4);
    expect(Math.hypot(end.x - path[ground].x, end.y - path[ground].y)).toBeGreaterThan(1.5);
    expect(end.mode).toBe('dead');
  });

  it('says how every pass came out, and which defender got to it', () => {
    const hows = new Set<string>();
    for (const id of ['slants', 'dagger', 'quick_outs'] as PlayId[]) {
      for (const s of seeds(60)) {
        const { o } = run(id, s, throwToPrimary);
        if (o.kind === 'incomplete') {
          expect(o.how).toBeTruthy();
          hows.add(o.how!);
        }
        if (o.kind === 'interception' || o.kind === 'sack' || o.how === 'broken_up' || o.how === 'tipped') expect(o.by).toBeTruthy();
      }
    }
    expect(hows.size).toBeGreaterThan(2);
  });
});
