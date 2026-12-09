import { describe, expect, it } from 'vitest';
import { STRETCH_HOLD_S, STRETCHES, stretchBlock, stretchBlockSeconds } from './stretches';

describe('stretchBlock', () => {
  it('un étirement par muscle travaillé, du plus au moins sollicité', () => {
    const block = stretchBlock({ chest: 6, triceps: 3, shoulders: 3 });
    expect(block.map((s) => s.exercise_id)).toEqual(['FWA_Chest_Doorway_Stretch', 'FWA_Overhead_Triceps_Stretch']);
    expect(block[0]).toMatchObject({ hold_s: STRETCH_HOLD_S, sides: 1, muscles: ['chest', 'shoulders'] });
  });
  it('jambes : quadriceps, ischios, fessiers, mollets', () => {
    const block = stretchBlock(['quadriceps', 'hamstrings', 'glutes', 'calves']);
    expect(block.map((s) => s.exercise_id).sort()).toEqual(
      ['FWA_Calf_Stretch_Wall', 'FWA_Figure_Four_Stretch', 'FWA_Quad_Stretch_Standing', 'FWA_Seated_Hamstring_Stretch'].sort(),
    );
    expect(stretchBlockSeconds(block)).toBe(4 * 2 * STRETCH_HOLD_S);
  });
  it('au plus `max` étirements ; muscles inconnus ou nuls ignorés', () => {
    const all = Object.fromEntries(STRETCHES.flatMap((s) => s.muscles).map((m) => [m, 1]));
    expect(stretchBlock(all).length).toBe(6);
    expect(stretchBlock(all, 3).length).toBe(3);
    expect(stretchBlock({ cardio: 3, chest: 0 })).toEqual([]);
    expect(stretchBlock([])).toEqual([]);
  });
});
