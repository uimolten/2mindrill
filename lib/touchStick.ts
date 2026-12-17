/**
 * On-screen joystick math, kept pure for tests. Screen axes: x right, y up.
 */
export interface Vec {
  x: number;
  y: number;
}

/** Fraction of the stick's reach that does nothing, so a resting thumb doesn't drift the player. */
export const DEAD_ZONE = 0.12;

/**
 * Stick output from the thumb's offset from the base center (CSS pixels, y down as the
 * pointer reports it) and the base radius: direction times
 * clamp((m - DEAD_ZONE) / (1 - DEAD_ZONE), 0, 1), with m the normalized reach.
 */
export function stickOutput(dx: number, dy: number, radius: number): Vec {
  const d = Math.hypot(dx, dy);
  if (d < 1e-6 || radius <= 0) return { x: 0, y: 0 };
  const m = Math.min(1, d / radius);
  const k = Math.min(1, Math.max(0, (m - DEAD_ZONE) / (1 - DEAD_ZONE)));
  return { x: (dx / d) * k, y: (-dy / d) * k };
}

/** Where to draw the thumb: the offset clamped to the base radius. */
export function thumbOffset(dx: number, dy: number, radius: number): Vec {
  const d = Math.hypot(dx, dy);
  if (d <= radius || d < 1e-6) return { x: dx, y: dy };
  return { x: (dx / d) * radius, y: (dy / d) * radius };
}

/**
 * A stick vector (screen right/up) as a field direction, through the camera: up on the
 * screen is wherever the camera looks along the turf. `fwd` is the camera's view
 * direction on the turf in field yards (x downfield, y toward +lateral), unit length.
 */
export function stickToField(stick: Vec, fwd: Vec): Vec {
  // Looking along fwd, the screen's right is fwd turned a quarter turn clockwise (toward +y when fwd is +x)
  const right = { x: -fwd.y, y: fwd.x };
  return { x: fwd.x * stick.y + right.x * stick.x, y: fwd.y * stick.y + right.y * stick.x };
}
