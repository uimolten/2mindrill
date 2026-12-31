/**
 * Frame pacing. A 120 or 144 Hz screen would otherwise have the GPU draw two or more times
 * the frames the 60 Hz play simulation has anything new for, which is most of the heat.
 */

/** Shortest gap between frames, ms. Below a 100 Hz refresh, so 60, 75, 90 and 100 Hz screens keep every frame. */
const ACTIVE_GAP = 9.2;
/** Nobody is moving and the playbook is open: 30 fps carries the idle breathing and the crowd. */
const IDLE_GAP = 30;

/** Whether this screen refresh should be drawn. `last` is when the previous drawn frame was. */
export function shouldDraw(now: number, last: number, mode: { idle: boolean; uncapped: boolean }): boolean {
  if (mode.uncapped) return true;
  return now - last >= (mode.idle ? IDLE_GAP : ACTIVE_GAP);
}
