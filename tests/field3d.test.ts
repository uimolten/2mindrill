import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { DEFENSE, buildPlayScript } from '@/lib/playAnimation';
import { ballHolder, fallProgress, flightPoint, pickTackler, SNAP_END } from '@/lib/three/choreography';
import { HOUSE_UNIFORM, KNOWN_TEAMS, roadUniform, uniformFor } from '@/lib/three/uniforms';
import type { PlayResult } from '@/types/game';
import players from '@/lib/data/nflverse_players.json';

const play = (over: Partial<PlayResult>): PlayResult => ({
  playType: 'PASS',
  targetSlot: 'WR1',
  startFieldPosition: 30,
  targetPlayerName: 'Test',
  yardsGained: 12,
  isComplete: true,
  timeElapsedSeconds: 6,
  isTouchdown: false,
  isFirstDown: true,
  isTurnoverOnDowns: false,
  description: '',
  callIntensity: 'MEDIUM',
  ...over,
});

describe('play events', () => {
  it('marks handoff and tackle on a run', () => {
    const s = buildPlayScript(play({ playType: 'RUN', targetSlot: 'RB', yardsGained: 4 }));
    expect(s.events.handoffT).toBeGreaterThan(0);
    expect(s.events.tackleT).toBeDefined();
    expect(s.events.releaseT).toBeUndefined();
  });

  it('has no tackle on a touchdown or an incompletion', () => {
    expect(buildPlayScript(play({ isTouchdown: true, yardsGained: 70 })).events.tackleT).toBeUndefined();
    const inc = buildPlayScript(play({ isComplete: false, yardsGained: 0 })).events;
    expect(inc.tackleT).toBeUndefined();
    expect(inc.complete).toBe(false);
    expect(inc.releaseT! < inc.catchT!).toBe(true);
  });
});

describe('ballHolder', () => {
  it('follows the ball from snap to handoff to the running back', () => {
    const s = buildPlayScript(play({ playType: 'RUN', targetSlot: 'RB', yardsGained: 4 }));
    expect(ballHolder(s, 0)).toBe('track');
    expect(ballHolder(s, SNAP_END + 0.01)).toBe('qb');
    expect(ballHolder(s, 0.5)).toBe('rb');
  });

  it('puts a pass in the air between release and catch', () => {
    const s = buildPlayScript(play({ targetSlot: 'WR2' }));
    const { releaseT, catchT } = s.events;
    expect(ballHolder(s, releaseT! - 0.01)).toBe('qb');
    expect(ballHolder(s, (releaseT! + catchT!) / 2)).toBe('flight');
    expect(ballHolder(s, catchT! + 0.01)).toBe('wr2');
    const inc = buildPlayScript(play({ isComplete: false, yardsGained: 0 }));
    expect(ballHolder(inc, inc.events.catchT! + 0.01)).toBe('track');
  });
});

describe('flightPoint', () => {
  it('starts at the release, ends at the catch and arcs above both', () => {
    const a = new THREE.Vector3(0, 2, 0);
    const b = new THREE.Vector3(0, 1.5, -30);
    expect(flightPoint(a, b, 0).distanceTo(a)).toBeCloseTo(0);
    expect(flightPoint(a, b, 1).distanceTo(b)).toBeCloseTo(0);
    expect(flightPoint(a, b, 0.5).y).toBeGreaterThan(5);
  });
});

describe('tackles', () => {
  it('picks a defender as the tackler', () => {
    const s = buildPlayScript(play({ playType: 'RUN', targetSlot: 'RB', yardsGained: 6 }));
    expect(DEFENSE).toContain(pickTackler(s));
  });

  it('eases a fall from 0 to 1', () => {
    expect(fallProgress(-1)).toBe(0);
    expect(fallProgress(0.25)).toBeGreaterThan(0);
    expect(fallProgress(5)).toBe(1);
  });
});

describe('uniforms', () => {
  it('knows every team in the dataset', () => {
    const teams = new Set((players as { team: string }[]).map((p) => p.team));
    teams.forEach((t) => expect(KNOWN_TEAMS).toContain(t));
  });

  it('switches looks by season', () => {
    expect(uniformFor('DEN', 2005).jersey).not.toBe(uniformFor('DEN', 2015).jersey);
    expect(uniformFor('SEA', 2000).helmet).not.toBe(uniformFor('SEA', 2013).helmet);
    expect(uniformFor('LA', 2021).jersey).toBe('#003594');
  });

  it('falls back to the house look and makes a white road jersey', () => {
    expect(uniformFor('XXX', 2010)).toEqual(HOUSE_UNIFORM);
    const road = roadUniform(uniformFor('PIT', 2008));
    expect(road.jersey).toBe('#F2F2EE');
    expect(road.number).not.toBe(road.jersey);
  });

  it('has a jersey number for nearly every player-season', () => {
    const list = players as { jerseyNumber?: number }[];
    const withNumber = list.filter((p) => typeof p.jerseyNumber === 'number').length;
    expect(withNumber / list.length).toBeGreaterThan(0.99);
  });
});
