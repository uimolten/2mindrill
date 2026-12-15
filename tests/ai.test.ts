import { describe, expect, it } from 'vitest';
import { CommentaryRequestSchema, CoordinatorRequestSchema } from '@/lib/ai/schemas';
import { commentaryFacts, fallbackCommentary } from '@/lib/ai/commentary';
import { describeSituation, simulationAdvice, withinNoise } from '@/lib/ai/coordinator';
import { resolvePlay } from '@/lib/gameEngine';
import { PLAY_IDS } from '@/lib/playbook';
import { commentaryRequest } from '@/lib/commentaryClient';
import { createRateLimiter } from '@/lib/rateLimit';
import { draft, live } from './fixtures';

function requestFor(yardsForced: 'incomplete' | 'gain1') {
  const before = live();
  const { updatedState, lastPlay } = resolvePlay(
    before,
    draft(),
    yardsForced === 'incomplete'
      ? { playId: 'dagger', kind: 'incomplete', carrier: 'WR1', yards: 0, playSeconds: 5, outOfBounds: false }
      : { playId: 'inside_zone', kind: 'run', carrier: 'RB', yards: 1, playSeconds: 5, outOfBounds: false }
  );
  return { req: commentaryRequest(lastPlay, before, updatedState, draft()), lastPlay };
}

describe('commentary', () => {
  it('builds requests that pass validation', () => {
    const { req } = requestFor('incomplete');
    expect(CommentaryRequestSchema.safeParse(req).success).toBe(true);
  });

  it('rejects malformed requests', () => {
    expect(CommentaryRequestSchema.safeParse({ play: { playType: 'PUNT' } }).success).toBe(false);
    const { req } = requestFor('incomplete');
    expect(CommentaryRequestSchema.safeParse({ ...req, quarterback: 'x'.repeat(500) }).success).toBe(false);
  });

  it('states the incompletion as fact for the model', () => {
    const { req } = requestFor('incomplete');
    expect(commentaryFacts(req).result).toMatch(/Incomplete/);
  });

  it('calls sacks and interceptions as what they are', () => {
    const before = live();
    const sack = resolvePlay(before, draft(), { playId: 'four_verts', kind: 'sack', carrier: 'QB', yards: -7, playSeconds: 4, outOfBounds: false });
    const sackReq = commentaryRequest(sack.lastPlay, before, sack.updatedState, draft());
    expect(CommentaryRequestSchema.safeParse(sackReq).success).toBe(true);
    expect(commentaryFacts(sackReq).result).toMatch(/Sacked/);
    expect(fallbackCommentary(sackReq)).toMatch(/Sacked/);
    const pick = resolvePlay(before, draft(), { playId: 'four_verts', kind: 'interception', carrier: 'WR1', yards: 0, playSeconds: 4, outOfBounds: false });
    const pickReq = commentaryRequest(pick.lastPlay, before, pick.updatedState, draft());
    expect(commentaryFacts(pickReq).after).toMatch(/Interception/);
  });

  it('never says "1 yards"', () => {
    const { req } = requestFor('incomplete');
    for (const g of [-1, 1, 2]) {
      const text = fallbackCommentary({ ...req, play: { ...req.play, playType: 'RUN', isComplete: true, yardsGained: g } });
      expect(text).not.toMatch(/\b1 yards\b/);
    }
  });
});

describe('coordinator', () => {
  it('accepts a real game snapshot', () => {
    const { playHistory: _h, commentaryLog: _c, ...state } = live();
    const { isComplete: _i, ...d } = draft();
    expect(CoordinatorRequestSchema.safeParse({ state, draft: d }).success).toBe(true);
  });

  it('describes every option for the model', () => {
    const s = describeSituation(live(), draft());
    expect(s.options.map((o) => o.call)).toEqual(PLAY_IDS);
    expect(s.scoreboard).toContain('1st & 10');
  });

  it('gives simulator advice when offline', () => {
    const a = simulationAdvice(live(), draft(), 300);
    expect(a.source).toBe('simulation');
    expect(PLAY_IDS).toContain(a.call);
    expect(a.evaluation?.best).toBe(a.call);
  });

  it('treats overlapping estimates as noise', () => {
    expect(withinNoise({ wp: 0.4, se: 0.02 }, { wp: 0.42, se: 0.02 })).toBe(true);
    expect(withinNoise({ wp: 0.2, se: 0.01 }, { wp: 0.5, se: 0.01 })).toBe(false);
  });
});

describe('rate limiter', () => {
  it('allows a burst up to capacity, then refills over time', () => {
    const take = createRateLimiter({ capacity: 2, refillPerSecond: 1 });
    expect(take('a', 0).ok).toBe(true);
    expect(take('a', 0).ok).toBe(true);
    expect(take('a', 0).ok).toBe(false);
    expect(take('b', 0).ok).toBe(true);
    expect(take('a', 1000).ok).toBe(true);
  });
});

describe('review regressions', () => {
  it('accepts dataset players with off-position outlier stats', async () => {
    const { PlayerSchema } = await import('@/lib/ai/schemas');
    const base = { id: 'x', name: 'X', team: 'NO', year: 2000, completionPct: 0, catchPct: 50 };
    // 2000 Ricky Williams (RB) has 34 pass YPA; 2000 Eddie Kennison (WR) has 24 rush YPA
    expect(PlayerSchema.safeParse({ ...base, position: 'RB', passYardsPerAtt: 34, rushYardsPerAtt: 3.5 }).success).toBe(true);
    expect(PlayerSchema.safeParse({ ...base, position: 'WR1', passYardsPerAtt: 0, rushYardsPerAtt: 24 }).success).toBe(true);
  });

  it('keys rate limits on platform headers, not caller-supplied ones', async () => {
    const { clientKey } = await import('@/lib/rateLimit');
    expect(clientKey(new Headers({ 'x-forwarded-for': '6.6.6.6, 10.0.0.1', 'x-real-ip': '1.2.3.4' }))).toBe('1.2.3.4');
    // Without a trusted header, the spoofable first hop is ignored
    expect(clientKey(new Headers({ 'x-forwarded-for': '6.6.6.6, 10.0.0.1' }))).toBe('10.0.0.1');
  });
});
