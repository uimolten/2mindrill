import type { Vec } from './touchStick';

const DIRS: Record<string, [number, number]> = {
  KeyW: [1, 0], ArrowUp: [1, 0],
  KeyS: [-1, 0], ArrowDown: [-1, 0],
  KeyD: [0, 1], ArrowRight: [0, 1],
  KeyA: [0, -1], ArrowLeft: [0, -1],
};

/**
 * Held keys (oldest first) as a field direction: x downfield, y toward the right sideline.
 * When two opposite keys overlap, as they do in any quick change of direction, the newer
 * one wins rather than the two cancelling out and leaving him without a direction.
 */
export function keysToMove(held: Iterable<string>): Vec | null {
  let x = 0;
  let y = 0;
  for (const k of Array.from(held)) {
    const d = DIRS[k];
    if (!d) continue;
    if (d[0]) x = d[0];
    if (d[1]) y = d[1];
  }
  const l = Math.hypot(x, y);
  return l ? { x: x / l, y: y / l } : null;
}
