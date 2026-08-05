const fs = require('fs');

const CSV_PATH = './test_stats.csv';
const JSON_PATH = './nflverse_players.json';

async function main() {
  console.log('Reading local test_stats.csv...');
  
  const csvData = fs.readFileSync(CSV_PATH, 'utf-8');
  
  console.log('Parsing CSV for headshots...');
  const lines = csvData.split('\n');
  const headers = lines[0].split(',').map(h => h.replace(/"/g, '').trim());
  const gsisIdx = headers.indexOf('player_id');
  const headshotIdx = headers.indexOf('headshot_url');
  
  if (gsisIdx === -1 || headshotIdx === -1) {
    console.error('Could not find required columns. Found:', headers.slice(0, 10));
    process.exit(1);
  }
  
  // Map gsis_id -> headshot_url
  const headshotMap = new Map();
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i]) continue;
    const cols = lines[i].split(/,(?=(?:(?:[^"]*"){2})*[^"]*$)/);
    const gsisId = cols[gsisIdx]?.replace(/"/g, '');
    const headshot = cols[headshotIdx]?.replace(/"/g, '');
    if (gsisId && headshot && headshot !== 'NA' && headshot.startsWith('http')) {
      headshotMap.set(gsisId, headshot);
    }
  }
  
  console.log(`Found ${headshotMap.size} unique headshots. Updating JSON...`);
  
  const players = JSON.parse(fs.readFileSync(JSON_PATH, 'utf-8'));
  let updatedCount = 0;
  
  for (const player of players) {
    const gsisId = player.id.split('-').slice(0, 2).join('-');
    const url = headshotMap.get(gsisId);
    if (url) {
      player.avatarUrl = url;
      updatedCount++;
    }
  }
  
  fs.writeFileSync(JSON_PATH, JSON.stringify(players, null, 2));
  console.log(`Updated ${updatedCount} out of ${players.length} players with headshots.`);
}

main().catch(console.error);
