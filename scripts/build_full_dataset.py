import urllib.request
import csv
import json
import os
from collections import defaultdict

URL = 'https://github.com/nflverse/nflverse-data/releases/download/player_stats/player_stats.csv'

print("Downloading and processing complete nflverse dataset (2000 - 2023)...")

req = urllib.request.Request(URL, headers={'User-Agent': 'Mozilla/5.0'})

# Dictionary to aggregate seasonal stats per player per year
# Key: (player_id, season)
player_seasons = defaultdict(lambda: {
    'id': '',
    'name': '',
    'position': '',
    'position_group': '',
    'team': '',
    'year': 0,
    'headshot_url': '',
    'completions': 0,
    'attempts': 0,
    'passing_yards': 0,
    'passing_tds': 0,
    'carries': 0,
    'rushing_yards': 0,
    'rushing_tds': 0,
    'targets': 0,
    'receptions': 0,
    'receiving_yards': 0,
    'receiving_tds': 0,
})

# Dictionary to aggregate team defense stats per team per season
# Key: (team, season)
team_defenses = defaultdict(lambda: {
    'team': '',
    'year': 0,
    'pass_yards_allowed': 0,
    'rush_yards_allowed': 0,
    'games': 0
})

with urllib.request.urlopen(req) as response:
    # Read CSV lines
    lines = (line.decode('utf-8') for line in response)
    reader = csv.DictReader(lines)
    
    count = 0
    for row in reader:
        count += 1
        season = int(row['season']) if row['season'] and row['season'].isdigit() else 0
        if season < 2000 or season > 2023:
            continue
            
        season_type = row.get('season_type', 'REG')
        if season_type != 'REG':
            continue

        player_id = row['player_id']
        name = row['player_display_name'] or row['player_name']
        position = row['position']
        pos_group = row['position_group']
        team = row['recent_team']
        headshot = row.get('headshot_url', '')

        key = (player_id, season)
        ps = player_seasons[key]
        ps['id'] = f"{player_id}-{season}"
        ps['name'] = name
        ps['position'] = position
        ps['position_group'] = pos_group
        ps['team'] = team
        ps['year'] = season
        if headshot and not ps['headshot_url']:
            ps['headshot_url'] = headshot

        # Aggregate offensive stats
        ps['completions'] += int(float(row['completions'])) if row['completions'] else 0
        ps['attempts'] += int(float(row['attempts'])) if row['attempts'] else 0
        ps['passing_yards'] += int(float(row['passing_yards'])) if row['passing_yards'] else 0
        ps['passing_tds'] += int(float(row['passing_tds'])) if row['passing_tds'] else 0

        ps['carries'] += int(float(row['carries'])) if row['carries'] else 0
        ps['rushing_yards'] += int(float(row['rushing_yards'])) if row['rushing_yards'] else 0
        ps['rushing_tds'] += int(float(row['rushing_tds'])) if row['rushing_tds'] else 0

        ps['targets'] += int(float(row['targets'])) if row['targets'] else 0
        ps['receptions'] += int(float(row['receptions'])) if row['receptions'] else 0
        ps['receiving_yards'] += int(float(row['receiving_yards'])) if row['receiving_yards'] else 0
        ps['receiving_tds'] += int(float(row['receiving_tds'])) if row['receiving_tds'] else 0

print(f"Processed {count} weekly records.")

# Transform aggregated player seasons into clean Player objects for web app
final_players = []

for (player_id, season), data in player_seasons.items():
    pos = data['position_group'] or data['position']
    
    # Map positions to QB, RB, WR1/WR2, TE
    app_pos = None
    if pos == 'QB' and data['attempts'] >= 250:
        app_pos = 'QB'
    elif pos == 'RB' and data['carries'] >= 100:
        app_pos = 'RB'
    elif pos == 'WR' and data['targets'] >= 60:
        app_pos = 'WR1' # Will be distributed to WR1 / WR2 dynamically
    elif pos == 'TE' and data['targets'] >= 50:
        app_pos = 'TE'

    if not app_pos:
        continue

    passYPA = round(data['passing_yards'] / data['attempts'], 1) if data['attempts'] > 0 else 0.0
    compPct = round((data['completions'] / data['attempts']) * 100, 1) if data['attempts'] > 0 else 0.0
    rushYPC = round(data['rushing_yards'] / data['carries'], 1) if data['carries'] > 0 else 0.0
    catchPct = round((data['receptions'] / data['targets']) * 100, 1) if data['targets'] > 0 else 0.0

    accolades = ""
    if app_pos == 'QB':
        accolades = f"{data['passing_yards']:,} Yds • {data['passing_tds']} TD"
    elif app_pos == 'RB':
        accolades = f"{data['rushing_yards']:,} Rush Yds • {data['rushing_tds']} TD"
    elif app_pos in ['WR1', 'TE']:
        accolades = f"{data['receptions']} Rec • {data['receiving_yards']:,} Yds • {data['receiving_tds']} TD"

    final_players.append({
        'id': data['id'],
        'name': data['name'],
        'position': app_pos,
        'team': data['team'],
        'year': data['year'],
        'passYardsPerAtt': passYPA,
        'completionPct': compPct,
        'rushYardsPerAtt': rushYPC,
        'catchPct': catchPct,
        'avatarUrl': data['headshot_url'],
        'accolades': accolades
    })

print(f"Generated {len(final_players)} qualifying starting player seasons from 2000-2023!")

# Save to output file
out_path = os.path.join('c:\\Users\\rionn\\Downloads\\2mindrill', 'lib', 'data', 'nflverse_players.json')
with open(out_path, 'w', encoding='utf-8') as f:
    json.dump(final_players, f, indent=2)

print(f"Successfully saved complete dataset to {out_path}")
