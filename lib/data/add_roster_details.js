/**
 * Adds jersey number, height and weight to every player-season in nflverse_players.json,
 * using the nflverse season rosters (one CSV per season).
 *
 *   node lib/data/add_roster_details.js
 *
 * The 3D field uses these to put the right number on each jersey and size each
 * player model by his listed height and weight.
 */
const fs = require('fs');
const path = require('path');

const JSON_PATH = path.join(__dirname, 'nflverse_players.json');
const rosterUrl = (season) => `https://github.com/nflverse/nflverse-data/releases/download/rosters/roster_${season}.csv`;

// Splits one CSV line, keeping commas inside quoted fields.
function splitCsv(line) {
  return line.split(/,(?=(?:(?:[^"]*"){2})*[^"]*$)/).map((c) => c.replace(/^"|"$/g, ''));
}

async function loadRoster(season) {
  const res = await fetch(rosterUrl(season));
  if (!res.ok) throw new Error(`roster ${season}: HTTP ${res.status}`);
  const lines = (await res.text()).split('\n').filter(Boolean);
  const head = splitCsv(lines[0]);
  const col = (name) => head.indexOf(name);
  const [gsis, num, height, weight, team] = ['gsis_id', 'jersey_number', 'height', 'weight', 'team'].map(col);
  const byId = new Map();
  for (const line of lines.slice(1)) {
    const c = splitCsv(line);
    if (!c[gsis] || c[gsis] === 'NA') continue;
    // A player traded mid-season appears once per team; keep every row
    const rows = byId.get(c[gsis]) || [];
    rows.push({ number: Number(c[num]), height: Number(c[height]), weight: Number(c[weight]), team: c[team] });
    byId.set(c[gsis], rows);
  }
  return byId;
}

async function main() {
  const players = JSON.parse(fs.readFileSync(JSON_PATH, 'utf-8'));
  const seasons = [...new Set(players.map((p) => p.year))].sort();
  const rosters = new Map();
  for (const s of seasons) {
    process.stdout.write(`roster ${s}... `);
    rosters.set(s, await loadRoster(s));
    console.log('ok');
  }

  let matched = 0;
  for (const p of players) {
    const gsisId = p.id.split('-').slice(0, 2).join('-');
    const rows = rosters.get(p.year)?.get(gsisId);
    if (!rows) continue;
    // Prefer the row for the team the stats were credited to
    const row = rows.find((r) => r.team === p.team) || rows[rows.length - 1];
    if (Number.isFinite(row.number) && row.number > 0) p.jerseyNumber = row.number;
    if (Number.isFinite(row.height) && row.height > 60) p.heightIn = row.height;
    if (Number.isFinite(row.weight) && row.weight > 140) p.weightLb = row.weight;
    if (p.jerseyNumber) matched++;
  }

  fs.writeFileSync(JSON_PATH, JSON.stringify(players, null, 2) + '\n');
  console.log(`Jersey numbers for ${matched} of ${players.length} player-seasons.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
