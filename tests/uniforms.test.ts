import { describe, expect, it } from 'vitest';
import { HOUSE_UNIFORM, KNOWN_TEAMS, roadUniform, uniformFor } from '@/lib/three/uniforms';
import players from '@/lib/data/nflverse_players.json';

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
