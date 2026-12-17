import { describe, expect, it } from 'vitest';
import { crowdPressure } from '@/components/GameScreen';
import { initializeGameState } from '@/lib/gameEngine';

describe('crowd pressure before the snap', () => {
  const s = { ...initializeGameState(), gameStatus: 'IN_PROGRESS' as const };
  it('rises on late downs, in the red zone and at the end, and never passes 1', () => {
    const first = crowdPressure(s);
    const third = crowdPressure({ ...s, down: 3 });
    const fourth = crowdPressure({ ...s, down: 4 });
    expect(third).toBeGreaterThan(first);
    expect(fourth).toBeGreaterThan(third);
    expect(crowdPressure({ ...s, down: 4, fieldPosition: 95, clockSeconds: 8 })).toBe(1);
    // An ordinary first down doesn't shake the screen (the shake starts above 0.45)
    expect(first).toBeLessThan(0.45);
    expect(third).toBeGreaterThan(0.45);
  });
});
