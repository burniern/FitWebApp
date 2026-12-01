import { describe, expect, it } from 'vitest';
import { best1RM, epley1RM, volume } from './training';

describe('epley1RM', () => {
  it('charge × (1 + reps/30)', () => {
    expect(epley1RM(100, 10)).toBeCloseTo(133.333, 2);
    expect(epley1RM(60, 5)).toBe(70);
  });
  it('1 répétition → la charge', () => {
    expect(epley1RM(120, 1)).toBe(120);
  });
  it('données invalides → 0', () => {
    expect(epley1RM(0, 5)).toBe(0);
    expect(epley1RM(50, 0)).toBe(0);
  });
});

describe('volume', () => {
  it('Σ reps × charge, échauffement et séries non faites exclus', () => {
    expect(
      volume([
        { reps: 10, weight_kg: 40, is_warmup: true },
        { reps: 8, weight_kg: 80, is_warmup: false },
        { reps: 6, weight_kg: 85, is_warmup: false, done: true },
        { reps: 6, weight_kg: 85, is_warmup: false, done: false },
        { reps: null, weight_kg: 85, is_warmup: false },
      ]),
    ).toBe(1150);
  });
  it('meilleur 1RM estimé', () => {
    expect(
      best1RM([
        { reps: 5, weight_kg: 60, is_warmup: false },
        { reps: 1, weight_kg: 75, is_warmup: false },
        { reps: 3, weight_kg: 100, is_warmup: true },
      ]),
    ).toBe(75);
  });
});
