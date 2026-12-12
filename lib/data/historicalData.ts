import { Player, Defense } from '@/types/game';

// Lightweight fallback players for initial state rendering
export const HISTORICAL_PLAYERS: Player[] = [
  {
    id: 'qb-brady-2007',
    name: 'Tom Brady',
    position: 'QB',
    team: 'NE',
    year: 2007,
    passYardsPerAtt: 8.3,
    completionPct: 68.9,
    rushYardsPerAtt: 2.7,
    catchPct: 0,
    avatarUrl: 'https://a.espncdn.com/combiner/i?img=/i/headshots/nfl/players/full/2330.png',
    accolades: '4,806 Yds • 50 TD'
  },
  {
    id: 'rb-peterson-2012',
    name: 'Adrian Peterson',
    position: 'RB',
    team: 'MIN',
    year: 2012,
    passYardsPerAtt: 0,
    completionPct: 0,
    rushYardsPerAtt: 6.0,
    catchPct: 80.0,
    avatarUrl: 'https://a.espncdn.com/combiner/i?img=/i/headshots/nfl/players/full/10452.png',
    accolades: '2,097 Rush Yds • 12 TD'
  },
  {
    id: 'wr-moss-2007',
    name: 'Randy Moss',
    position: 'WR1',
    team: 'NE',
    year: 2007,
    passYardsPerAtt: 0,
    completionPct: 0,
    rushYardsPerAtt: 0,
    catchPct: 61.3,
    avatarUrl: 'https://a.espncdn.com/combiner/i?img=/i/headshots/nfl/players/full/1433.png',
    accolades: '98 Rec • 1,493 Yds • 23 TD'
  },
  {
    id: 'wr-kupp-2021',
    name: 'Cooper Kupp',
    position: 'WR2',
    team: 'LAR',
    year: 2021,
    passYardsPerAtt: 0,
    completionPct: 0,
    rushYardsPerAtt: 0,
    catchPct: 75.9,
    avatarUrl: 'https://a.espncdn.com/combiner/i?img=/i/headshots/nfl/players/full/3961828.png',
    accolades: '145 Rec • 1,947 Yds • 16 TD'
  },
  {
    id: 'te-gronk-2011',
    name: 'Rob Gronkowski',
    position: 'TE',
    team: 'NE',
    year: 2011,
    passYardsPerAtt: 0,
    completionPct: 0,
    rushYardsPerAtt: 0,
    catchPct: 72.0,
    avatarUrl: 'https://a.espncdn.com/combiner/i?img=/i/headshots/nfl/players/full/13229.png',
    accolades: '90 Rec • 1,327 Yds • 17 TD'
  }
];

export const HISTORICAL_DEFENSES: Defense[] = [
  {
    id: 'def-seahawks-2013',
    abbr: 'SEA',
    color: '#69BE28',
    team: 'Seattle Seahawks',
    year: 2013,
    nickname: 'Legion of Boom',
    dvoaRating: -0.28,
    runDefRating: 0.82,
    passDefRating: 0.74,
    description: 'Sherman, Thomas, Chancellor & Avril. Allowed just 14.4 PPG and shut down Peyton Manning in Super Bowl XLVIII.'
  },
  {
    id: 'def-bears-1985',
    abbr: 'CHI',
    color: '#C83803',
    team: 'Chicago Bears',
    year: 1985,
    nickname: 'The 46 Defense',
    dvoaRating: -0.32,
    runDefRating: 0.76,
    passDefRating: 0.74,
    description: 'Mike Singletary, Richard Dent & Buddy Ryan. Brutal pass rush that surrendered only 10 total points in the playoffs.'
  },
  {
    id: 'def-ravens-2000',
    abbr: 'BAL',
    color: '#9E7C0C',
    team: 'Baltimore Ravens',
    year: 2000,
    nickname: 'Bullies of Baltimore',
    dvoaRating: -0.30,
    runDefRating: 0.74,
    passDefRating: 0.78,
    description: 'Ray Lewis & Tony Siragusa. Set NFL 16-game record allowing only 165 total points and 970 rushing yards all season.'
  },
  {
    id: 'def-bucs-2002',
    abbr: 'TB',
    color: '#D50A0A',
    team: 'Tampa Bay Buccaneers',
    year: 2002,
    nickname: 'Tampa 2 Dominance',
    dvoaRating: -0.27,
    runDefRating: 0.80,
    passDefRating: 0.76,
    description: 'Warren Sapp, Derrick Brooks & Ronde Barber. Pick-six machine that allowed an absurd 48.4 opposing passer rating.'
  },
  {
    id: 'def-broncos-2015',
    abbr: 'DEN',
    color: '#FB4F14',
    team: 'Denver Broncos',
    year: 2015,
    nickname: 'No Fly Zone',
    dvoaRating: -0.26,
    runDefRating: 0.84,
    passDefRating: 0.75,
    description: 'Von Miller, Chris Harris Jr & Aqib Talib. Dominated Tom Brady and Cam Newton en route to Super Bowl 50 trophy.'
  },
  {
    id: 'def-patriots-2019',
    abbr: 'NE',
    color: '#C60C30',
    team: 'New England Patriots',
    year: 2019,
    nickname: 'The Boogeymen',
    dvoaRating: -0.25,
    runDefRating: 0.85,
    passDefRating: 0.76,
    description: 'Stephon Gilmore & Devin McCourty. Surrendered only 225 passing yards per game with 25 interceptions.'
  },
  {
    id: 'def-steelers-2008',
    abbr: 'PIT',
    color: '#FFB612',
    team: 'Pittsburgh Steelers',
    year: 2008,
    nickname: 'Steel Curtain II',
    dvoaRating: -0.27,
    runDefRating: 0.79,
    passDefRating: 0.77,
    description: 'Troy Polamalu & James Harrison. Allowed just 13.9 PPG en route to Super Bowl XLIII championship.'
  }
];
