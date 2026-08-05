import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import { Player, Position } from '@/types/game';
import { HISTORICAL_DEFENSES } from '@/lib/data/historicalData';

// Cache in memory on server
let cachedPlayers: Player[] | null = null;

function loadAllPlayers(): Player[] {
  if (cachedPlayers) return cachedPlayers;

  try {
    const jsonPath = path.join(process.cwd(), 'lib', 'data', 'nflverse_players.json');
    if (fs.existsSync(jsonPath)) {
      const fileData = fs.readFileSync(jsonPath, 'utf-8');
      cachedPlayers = JSON.parse(fileData) as Player[];
      return cachedPlayers;
    }
  } catch (err) {
    console.error('Error loading nflverse_players.json:', err);
  }

  return [];
}

export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams;
    const requestedPosition = searchParams.get('position') as Position | null;

    const allPlayers = loadAllPlayers();

    let availablePlayers = allPlayers;
    if (requestedPosition) {
      if (requestedPosition === 'WR1' || requestedPosition === 'WR2') {
        availablePlayers = allPlayers.filter(
          (p) => p.position === 'WR1' || p.position === 'WR2'
        );
      } else {
        availablePlayers = allPlayers.filter(
          (p) => p.position === requestedPosition
        );
      }
    }

    if (availablePlayers.length === 0) {
      availablePlayers = allPlayers;
    }

    // Shuffle and select 3 candidates
    const shuffled = [...availablePlayers].sort(() => 0.5 - Math.random());
    const candidates = shuffled.slice(0, 3);

    // Pick a random boss defense
    const randomDefense = HISTORICAL_DEFENSES[Math.floor(Math.random() * HISTORICAL_DEFENSES.length)];

    return NextResponse.json({
      success: true,
      candidates,
      defense: randomDefense,
      totalPoolSize: availablePlayers.length,
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to fetch draft pool' },
      { status: 500 }
    );
  }
}
