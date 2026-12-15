/**
 * Adds the season detail the live game needs to every player-season in nflverse_players.json:
 * sacks, interceptions, air yards, CPOE, scrambles and explosive plays from the nflverse
 * season totals, and the 40-yard dash from the NFL combine.
 *
 *   node lib/data/add_season_stats.js
 *
 * lib/attributes.ts turns these into 0-99 ratings (accuracy, arm, speed, mobility...),
 * each compared against the other players at the position that same season.
 */
const fs = require('fs');
const path = require('path');

const JSON_PATH = path.join(__dirname, 'nflverse_players.json');
const seasonUrl = (season) => `https://github.com/nflverse/nflverse-data/releases/download/stats_player/stats_player_reg_${season}.csv`;
const COMBINE_URL = 'https://github.com/nflverse/nflverse-data/releases/download/combine/combine.csv';

// Splits one CSV line, keeping commas inside quoted fields.
function splitCsv(line) {
  return line.split(/,(?=(?:(?:[^"]*"){2})*[^"]*$)/).map((c) => c.replace(/^"|"$/g, ''));
}

async function loadCsv(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const lines = (await res.text()).split('\n').filter(Boolean);
  const head = splitCsv(lines[0]);
  return lines.slice(1).map((line) => {
    const c = splitCsv(line);
    const row = {};
    head.forEach((h, i) => (row[h] = c[i]));
    return row;
  });
}

const num = (v) => {
  const n = Number(v);
  return v === '' || v === 'NA' || v === undefined || !Number.isFinite(n) ? null : n;
};
const r1 = (v) => (v === null ? null : Math.round(v * 10) / 10);

/** "Robert Griffin III" and "Robert Griffin" match; so do "D.J. Moore" and "DJ Moore". */
const nameKey = (s) =>
  s
    .toLowerCase()
    .replace(/[.'’-]/g, '')
    .replace(/\b(jr|sr|ii|iii|iv|v)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** Air yards and yards after catch were only charted from 2006 on. */
const CHARTED_FROM = 2006;

function seasonDetail(p, row) {
  const g = num(row.games) ?? 0;
  const charted = (v) => (p.year >= CHARTED_FROM ? v : null);
  if (p.position === 'QB') {
    return {
      games: g,
      attempts: num(row.attempts),
      interceptions: num(row.passing_interceptions),
      sacks: num(row.sacks_suffered),
      airYards: charted(num(row.passing_air_yards)),
      cpoe: r1(num(row.passing_cpoe)),
      completions20: num(row.passing_20),
      carries: num(row.carries),
      rushYards: num(row.rushing_yards),
    };
  }
  if (p.position === 'RB') {
    return {
      games: g,
      carries: num(row.carries),
      rushYards: num(row.rushing_yards),
      runs10: num(row.rushing_10),
      runs20: num(row.rushing_20),
      fumblesLost: num(row.rushing_fumbles_lost),
      targets: num(row.targets),
      receptions: num(row.receptions),
    };
  }
  return {
    games: g,
    targets: num(row.targets),
    receptions: num(row.receptions),
    receivingYards: num(row.receiving_yards),
    airYards: charted(num(row.receiving_air_yards)),
    yardsAfterCatch: charted(num(row.receiving_yards_after_catch)),
    catches20: num(row.receiving_20),
  };
}

async function main() {
  const players = JSON.parse(fs.readFileSync(JSON_PATH, 'utf-8'));
  const seasons = [...new Set(players.map((p) => p.year))].sort();

  const stats = new Map();
  for (const s of seasons) {
    process.stdout.write(`season ${s}... `);
    for (const row of await loadCsv(seasonUrl(s))) stats.set(`${row.player_id}-${s}`, row);
    console.log('ok');
  }

  // Combine 40 times, by name; a name can repeat, so keep every entry with its draft class
  const combine = new Map();
  for (const row of await loadCsv(COMBINE_URL)) {
    const forty = num(row.forty);
    if (!forty) continue;
    const key = nameKey(row.player_name);
    const list = combine.get(key) || [];
    list.push({ season: num(row.season), pos: row.pos, forty });
    combine.set(key, list);
  }
  const posOk = (app, pos) =>
    app === 'QB' ? pos === 'QB' : app === 'RB' ? ['RB', 'FB'].includes(pos) : app === 'TE' ? pos === 'TE' : ['WR', 'CB', 'RB'].includes(pos);

  let detailed = 0;
  let timed = 0;
  for (const p of players) {
    const row = stats.get(p.id);
    if (row) {
      p.season = seasonDetail(p, row);
      detailed++;
    }
    const hits = (combine.get(nameKey(p.name)) || []).filter((c) => posOk(p.position, c.pos) && c.season <= p.year && c.season >= p.year - 20);
    if (hits.length) {
      // Most recent combine before this season
      p.forty = hits.sort((a, b) => b.season - a.season)[0].forty;
      timed++;
    } else delete p.forty;
  }

  fs.writeFileSync(JSON_PATH, JSON.stringify(players, null, 2) + '\n');
  console.log(`Season detail for ${detailed} of ${players.length} player-seasons; combine 40 for ${timed}.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
