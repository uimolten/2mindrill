import { NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import type { Player } from '@/types/game';
import { HISTORICAL_DEFENSES } from '@/lib/data/historicalData';
import { rateAll } from '@/lib/ratings';
import { withAttributes } from '@/lib/attributes';
import { fixturesEnabled } from '@/lib/devFixtures';

export const dynamic = 'force-dynamic';

/**
 * Development only: a fixed draft for matched before/after captures of the field
 * (Rivers, Torain, Wycheck against Pittsburgh). Not served in production builds.
 */
const IDS = { qb: '00-0022942-2008', rb: '00-0026279-2010', wr1: '00-0007024-2000', wr2: '00-0008313-2000', te: '00-0018343-2000' };

export async function GET() {
  if (!fixturesEnabled) return new NextResponse('Not found', { status: 404 });
  const raw = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'lib', 'data', 'nflverse_players.json'), 'utf-8')) as Player[];
  const rated = withAttributes(rateAll(raw));
  const byId = new Map(rated.map((p) => [p.id, p]));
  const pick = (id: string) => byId.get(id) ?? null;
  return NextResponse.json({
    qb: pick(IDS.qb),
    rb: pick(IDS.rb),
    wr1: pick(IDS.wr1),
    wr2: pick(IDS.wr2),
    te: pick(IDS.te),
    defense: HISTORICAL_DEFENSES.find((d) => d.abbr === 'PIT') ?? HISTORICAL_DEFENSES[0],
    isComplete: true,
  });
}
