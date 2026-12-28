/**
 * Team uniform colors by season, for dressing the 3D players.
 *
 * Only colors and numbers: no logos or helmet decals. A few teams changed their
 * look during the 2000-2023 span the dataset covers, so those entries depend on
 * the year. Offense wears the colored home jersey of each player's own team that
 * season; the defense wears its white road jersey, so the two sides never clash.
 */

export interface Uniform {
  helmet: string;
  mask: string;
  /** Colored (home) jersey. */
  jersey: string;
  number: string;
  outline: string;
  pants: string;
  /** Trim on sleeves, collar, pants stripe and socks. */
  trim: string;
  socks: string;
}

type Era = Partial<Uniform> & { from?: number; to?: number };

const BASE: Record<string, Uniform> = {
  ARI: { helmet: '#F4F4F4', mask: '#8A8D8F', jersey: '#97233F', number: '#FFFFFF', outline: '#000000', pants: '#F4F4F4', trim: '#000000', socks: '#97233F' },
  ATL: { helmet: '#101820', mask: '#101820', jersey: '#101820', number: '#FFFFFF', outline: '#A71930', pants: '#F4F4F4', trim: '#A71930', socks: '#101820' },
  BAL: { helmet: '#1A1A1A', mask: '#1A1A1A', jersey: '#241773', number: '#FFFFFF', outline: '#9E7C0C', pants: '#F4F4F4', trim: '#000000', socks: '#241773' },
  BUF: { helmet: '#F4F4F4', mask: '#00338D', jersey: '#00338D', number: '#FFFFFF', outline: '#C60C30', pants: '#F4F4F4', trim: '#C60C30', socks: '#00338D' },
  CAR: { helmet: '#A5ACAF', mask: '#101820', jersey: '#101820', number: '#0085CA', outline: '#FFFFFF', pants: '#F4F4F4', trim: '#0085CA', socks: '#101820' },
  CHI: { helmet: '#0B162A', mask: '#0B162A', jersey: '#0B162A', number: '#FFFFFF', outline: '#C83803', pants: '#F4F4F4', trim: '#C83803', socks: '#0B162A' },
  CIN: { helmet: '#FB4F14', mask: '#000000', jersey: '#101820', number: '#FB4F14', outline: '#FFFFFF', pants: '#F4F4F4', trim: '#FB4F14', socks: '#101820' },
  CLE: { helmet: '#FF3C00', mask: '#8A8D8F', jersey: '#311D00', number: '#FFFFFF', outline: '#FF3C00', pants: '#F4F4F4', trim: '#FF3C00', socks: '#311D00' },
  DAL: { helmet: '#869397', mask: '#041E42', jersey: '#041E42', number: '#FFFFFF', outline: '#869397', pants: '#B0B7BC', trim: '#869397', socks: '#041E42' },
  DEN: { helmet: '#002244', mask: '#002244', jersey: '#FB4F14', number: '#FFFFFF', outline: '#002244', pants: '#F4F4F4', trim: '#002244', socks: '#002244' },
  DET: { helmet: '#B0B7BC', mask: '#0076B6', jersey: '#0076B6', number: '#FFFFFF', outline: '#B0B7BC', pants: '#B0B7BC', trim: '#B0B7BC', socks: '#0076B6' },
  GB: { helmet: '#FFB612', mask: '#203731', jersey: '#203731', number: '#FFFFFF', outline: '#FFB612', pants: '#FFB612', trim: '#FFB612', socks: '#203731' },
  HOU: { helmet: '#03202F', mask: '#03202F', jersey: '#03202F', number: '#FFFFFF', outline: '#A71930', pants: '#F4F4F4', trim: '#A71930', socks: '#03202F' },
  IND: { helmet: '#F4F4F4', mask: '#002C5F', jersey: '#002C5F', number: '#FFFFFF', outline: '#002C5F', pants: '#F4F4F4', trim: '#F4F4F4', socks: '#002C5F' },
  JAX: { helmet: '#101820', mask: '#101820', jersey: '#006778', number: '#FFFFFF', outline: '#D7A22A', pants: '#F4F4F4', trim: '#D7A22A', socks: '#006778' },
  KC: { helmet: '#E31837', mask: '#8A8D8F', jersey: '#E31837', number: '#FFFFFF', outline: '#FFB81C', pants: '#F4F4F4', trim: '#FFB81C', socks: '#E31837' },
  LV: { helmet: '#A5ACAF', mask: '#101820', jersey: '#101820', number: '#FFFFFF', outline: '#A5ACAF', pants: '#A5ACAF', trim: '#A5ACAF', socks: '#101820' },
  LA: { helmet: '#003594', mask: '#003594', jersey: '#003594', number: '#FFD100', outline: '#FFFFFF', pants: '#F4F4F4', trim: '#FFA300', socks: '#003594' },
  LAC: { helmet: '#F4F4F4', mask: '#FFC20E', jersey: '#0080C6', number: '#FFC20E', outline: '#FFFFFF', pants: '#F4F4F4', trim: '#FFC20E', socks: '#0080C6' },
  MIA: { helmet: '#F4F4F4', mask: '#008E97', jersey: '#008E97', number: '#FFFFFF', outline: '#FC4C02', pants: '#F4F4F4', trim: '#FC4C02', socks: '#008E97' },
  MIN: { helmet: '#4F2683', mask: '#4F2683', jersey: '#4F2683', number: '#FFFFFF', outline: '#FFC62F', pants: '#F4F4F4', trim: '#FFC62F', socks: '#4F2683' },
  NE: { helmet: '#B0B7BC', mask: '#002244', jersey: '#002244', number: '#FFFFFF', outline: '#C60C30', pants: '#B0B7BC', trim: '#C60C30', socks: '#002244' },
  NO: { helmet: '#D3BC8D', mask: '#101820', jersey: '#101820', number: '#D3BC8D', outline: '#FFFFFF', pants: '#D3BC8D', trim: '#D3BC8D', socks: '#101820' },
  NYG: { helmet: '#0B2265', mask: '#8A8D8F', jersey: '#0B2265', number: '#FFFFFF', outline: '#A71930', pants: '#A5ACAF', trim: '#A71930', socks: '#0B2265' },
  NYJ: { helmet: '#125740', mask: '#125740', jersey: '#125740', number: '#FFFFFF', outline: '#000000', pants: '#F4F4F4', trim: '#FFFFFF', socks: '#125740' },
  PHI: { helmet: '#004C54', mask: '#101820', jersey: '#004C54', number: '#FFFFFF', outline: '#101820', pants: '#F4F4F4', trim: '#A5ACAF', socks: '#004C54' },
  PIT: { helmet: '#101820', mask: '#101820', jersey: '#101820', number: '#FFB612', outline: '#FFB612', pants: '#FFB612', trim: '#FFB612', socks: '#101820' },
  SEA: { helmet: '#002244', mask: '#002244', jersey: '#002244', number: '#FFFFFF', outline: '#69BE28', pants: '#A5ACAF', trim: '#69BE28', socks: '#002244' },
  SF: { helmet: '#B3995D', mask: '#8A8D8F', jersey: '#AA0000', number: '#FFFFFF', outline: '#101820', pants: '#B3995D', trim: '#101820', socks: '#AA0000' },
  TB: { helmet: '#34302B', mask: '#101820', jersey: '#D50A0A', number: '#FFFFFF', outline: '#34302B', pants: '#F4F4F4', trim: '#34302B', socks: '#D50A0A' },
  TEN: { helmet: '#0C2340', mask: '#0C2340', jersey: '#0C2340', number: '#FFFFFF', outline: '#4B92DB', pants: '#F4F4F4', trim: '#4B92DB', socks: '#0C2340' },
  WAS: { helmet: '#5A1414', mask: '#5A1414', jersey: '#5A1414', number: '#FFFFFF', outline: '#FFB612', pants: '#FFB612', trim: '#FFB612', socks: '#5A1414' },
};

/** Looks that a team wore for part of the span, newest rule last. */
const ERAS: Record<string, Era[]> = {
  ATL: [{ to: 2002, mask: '#8A8D8F', trim: '#A71930' }],
  BUF: [{ from: 2002, to: 2010, jersey: '#0C2340', socks: '#0C2340', mask: '#0C2340' }],
  CHI: [{ to: 1999, mask: '#8A8D8F' }],
  CLE: [{ from: 2015, mask: '#311D00' }],
  DEN: [{ to: 2011, jersey: '#0C2340', number: '#FFFFFF', outline: '#FB4F14', trim: '#FB4F14', socks: '#0C2340' }, { to: 1996, helmet: '#1D4F9E', mask: '#8A8D8F', jersey: '#FB4F14', outline: '#1D4F9E', trim: '#1D4F9E', socks: '#FB4F14' }],
  JAX: [{ to: 2012, helmet: '#101820', jersey: '#006778', outline: '#101820' }],
  LA: [{ to: 2019, helmet: '#002244', mask: '#002244', jersey: '#002244', number: '#FFFFFF', outline: '#C9AF74', trim: '#C9AF74', socks: '#002244', pants: '#C9AF74' }],
  LAC: [
    { to: 2006, helmet: '#0C2340', mask: '#8A8D8F', jersey: '#0C2340', number: '#FFFFFF', outline: '#FFC20E', socks: '#0C2340' },
    { from: 2007, to: 2019, jersey: '#0C2340', number: '#FFFFFF', outline: '#0080C6', mask: '#0C2340', socks: '#0C2340' },
  ],
  MIA: [{ to: 1996, mask: '#8A8D8F' }],
  MIN: [{ to: 2005, pants: '#FFC62F' }, { to: 1995, mask: '#8A8D8F', pants: '#F4F4F4' }],
  NYG: [{ to: 1999, pants: '#F4F4F4' }],
  NYJ: [{ to: 2018, helmet: '#203731', mask: '#203731', jersey: '#203731', socks: '#203731' }, { from: 1978, to: 1989, helmet: '#046A38', mask: '#F4F4F4', jersey: '#046A38', socks: '#046A38' }],
  PHI: [{ to: 1995, helmet: '#046A38', mask: '#8A8D8F', jersey: '#046A38', pants: '#B0B7BC', socks: '#046A38' }],
  SEA: [
    { to: 2001, helmet: '#A5ACAF', mask: '#2F4B8C', jersey: '#2F4B8C', outline: '#A5ACAF', trim: '#A5ACAF', socks: '#2F4B8C', pants: '#A5ACAF' },
    { from: 2002, to: 2011, helmet: '#4F6D9A', mask: '#0D2240', jersey: '#4F6D9A', outline: '#0D2240', trim: '#0D2240', socks: '#0D2240' },
  ],
  TB: [{ to: 2019, number: '#FFFFFF', outline: '#FF7900' }],
  TEN: [{ to: 2017, helmet: '#F4F4F4', mask: '#0C2340' }],
};

/** Neutral look for a team code the table does not know. */
export const HOUSE_UNIFORM: Uniform = {
  helmet: '#10183A', mask: '#8A8D8F', jersey: '#10183A', number: '#FFFFFF', outline: '#FF6A13', pants: '#F4F4F4', trim: '#FF6A13', socks: '#10183A',
};

export function uniformFor(team: string | undefined, year: number): Uniform {
  const base = (team && BASE[team]) || HOUSE_UNIFORM;
  const era = (team && ERAS[team]?.filter((e) => (e.from ?? -Infinity) <= year && year <= (e.to ?? Infinity))) || [];
  return era.reduce<Uniform>((u, e) => {
    const colors = { ...e };
    delete colors.from;
    delete colors.to;
    return { ...u, ...colors };
  }, { ...base });
}

/** The road version: white jersey with the team color moved onto the numbers and trim. */
export function roadUniform(u: Uniform): Uniform {
  const light = (hex: string) => parseInt(hex.slice(1, 3), 16) + parseInt(hex.slice(3, 5), 16) + parseInt(hex.slice(5, 7), 16) > 600;
  return {
    ...u,
    jersey: '#F2F2EE',
    number: light(u.jersey) ? u.trim : u.jersey,
    outline: light(u.number) && !light(u.trim) ? u.trim : light(u.outline) ? u.jersey : u.outline,
    trim: light(u.jersey) ? u.trim : u.jersey,
  };
}

export const KNOWN_TEAMS = Object.keys(BASE);
