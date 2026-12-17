import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import { Player, Position } from '@/types/game';
import { HISTORICAL_DEFENSES } from '@/lib/data/historicalData';
import { rateAll } from '@/lib/ratings';
import { withAttributes } from '@/lib/attributes';
import { Rng, hashString, mulberry32 } from '@/lib/rng';

// Rated players are cached in memory per server instance
let cachedPlayers: Player[] | null = null;

function loadAllPlayers(): Player[] {
  if (cachedPlayers) return cachedPlayers;
  try {
    const jsonPath = path.join(process.cwd(), 'lib', 'data', 'nflverse_players.json');
    if (fs.existsSync(jsonPath)) {
      const raw = JSON.parse(fs.readFileSync(jsonPath, 'utf-8')) as Player[];
      // Overall rating for the cards, plus the season ratings the live game plays with
      cachedPlayers = withAttributes(rateAll(raw));
      return cachedPlayers;
    }
  } catch (err) {
    console.error('Error loading nflverse_players.json:', err);
  }
  return [];
}

/** Partial Fisher-Yates: unbiased, unlike sort(() => 0.5 - Math.random()). */
function sample<T>(items: T[], count: number, rng: Rng): T[] {
  const arr = [...items];
  const n = Math.min(count, arr.length);
  for (let i = 0; i < n; i++) {
    const j = i + Math.floor(rng() * (arr.length - i));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr.slice(0, n);
}

export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams;
    const requestedPosition = searchParams.get('position') as Position | null;
    // Optional seed (e.g. the daily challenge): same seed -> same candidates and defense
    const seed = searchParams.get('seed');
    const rng: Rng = seed ? mulberry32(hashString(`${seed}:${requestedPosition ?? 'defense'}`)) : Math.random;
    const defenseRng: Rng = seed ? mulberry32(hashString(`${seed}:defense`)) : Math.random;

    const allPlayers = loadAllPlayers();

    // Daily drill: one fixed lineup for the day, the same for everyone (no draft)
    if (seed && searchParams.get('lineup') === '1') {
      const pick = (positions: Position[], salt: string, not?: Player | null): Player | null => {
        const pool = allPlayers.filter((p) => positions.includes(p.position) && p.id !== not?.id);
        return sample(pool, 1, mulberry32(hashString(`${seed}:lineup:${salt}`)))[0] ?? null;
      };
      const wr1 = pick(['WR1', 'WR2'], 'wr1');
      const lineup = { qb: pick(['QB'], 'qb'), rb: pick(['RB'], 'rb'), wr1, wr2: pick(['WR1', 'WR2'], 'wr2', wr1), te: pick(['TE'], 'te') };
      const defense = HISTORICAL_DEFENSES[Math.floor(defenseRng() * HISTORICAL_DEFENSES.length)];
      return NextResponse.json({ success: true, lineup, defense });
    }

    let availablePlayers = allPlayers;
    if (requestedPosition) {
      availablePlayers =
        requestedPosition === 'WR1' || requestedPosition === 'WR2'
          ? allPlayers.filter((p) => p.position === 'WR1' || p.position === 'WR2')
          : allPlayers.filter((p) => p.position === requestedPosition);
    }
    if (availablePlayers.length === 0) availablePlayers = allPlayers;

    // WR2 draws from the same pool as WR1, so offset the daily seed to avoid identical picks
    const candidates = sample(availablePlayers, requestedPosition === 'WR2' ? 6 : 3, rng).slice(-3);
    const defense = HISTORICAL_DEFENSES[Math.floor(defenseRng() * HISTORICAL_DEFENSES.length)];

    return NextResponse.json({
      success: true,
      candidates,
      defense,
      totalPoolSize: availablePlayers.length,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to fetch draft pool';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
