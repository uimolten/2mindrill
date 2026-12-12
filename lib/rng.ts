/**
 * A random source: returns a float in [0, 1).
 * The engine takes one of these instead of calling Math.random directly, which
 * makes every play reproducible from a seed (unit tests, daily challenge, replays).
 */
export type Rng = () => number;

/** Mulberry32: a tiny, fast 32-bit seeded PRNG with good statistical quality. */
export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a string hash, used to turn a date or label into a seed. */
export function hashString(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export const defaultRng: Rng = Math.random;
