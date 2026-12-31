/**
 * Switches for the visual upgrades, each reversible on its own without a rebuild:
 *
 *   ?fx=-players,-lighting,-routes,-joystick   (URL, this visit)
 *   localStorage['drill:fx'] = '-routes'        (sticks until cleared)
 *
 * players  : the rebuilt player model (off: the previous model file, models/player-classic.glb)
 * lighting : the field and stadium lighting pass (off: the previous lights and grade)
 * routes   : pre-snap route art for the called play
 * uncapped : draw every screen refresh, past the cap that keeps laptops cool (lib/three/pacing.ts); '+uncapped' to turn on
 * joystick : the on-screen stick and receiver buttons on touch screens ('+joystick' forces it on anywhere)
 */
export interface Features {
  players: boolean;
  lighting: boolean;
  routes: boolean;
  uncapped: boolean;
  joystick: 'auto' | 'on' | 'off';
}

export const DEFAULT_FEATURES: Features = { players: true, lighting: true, routes: true, uncapped: false, joystick: 'auto' };

export function parseFeatures(spec: string | null | undefined, base: Features = DEFAULT_FEATURES): Features {
  const out = { ...base };
  for (const raw of (spec ?? '').split(',')) {
    const t = raw.trim();
    if (!t) continue;
    const on = !t.startsWith('-');
    const name = t.replace(/^[-+]/, '');
    if (name === 'players') out.players = on;
    else if (name === 'lighting') out.lighting = on;
    else if (name === 'routes') out.routes = on;
    else if (name === 'uncapped') out.uncapped = on;
    else if (name === 'joystick') out.joystick = on ? 'on' : 'off';
  }
  return out;
}

export function readFeatures(): Features {
  if (typeof window === 'undefined') return DEFAULT_FEATURES;
  let stored: string | null = null;
  try {
    stored = window.localStorage.getItem('drill:fx');
  } catch {
    /* storage blocked */
  }
  const url = new URLSearchParams(window.location.search).get('fx');
  return parseFeatures(url, parseFeatures(stored));
}
