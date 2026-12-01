import { describe, expect, it } from 'vitest';
import type { Measurement, WeightEntry } from '@shared/types';
import { daysBetween, filterPeriod, formatDelta, measurementSeries, movingAverage, weightChange, weightChartData } from './body';

const w = (id: number, date: string, weight_kg: number): WeightEntry => ({ id, date, weight_kg, note: null });

const entries = [
  w(1, '2026-10-01', 80),
  w(2, '2026-11-01', 78),
  w(3, '2026-11-20', 77),
  w(4, '2026-11-24', 76.6),
  w(5, '2026-11-28', 76.2),
  w(6, '2026-12-01', 76),
];

describe('body', () => {
  it('daysBetween', () => {
    expect(daysBetween('2026-11-28', '2026-12-01')).toBe(3);
    expect(daysBetween('2026-03-28', '2026-03-30')).toBe(2); // changement d'heure
  });

  it('moyenne mobile sur 7 jours calendaires', () => {
    const ma = movingAverage([...entries].reverse());
    expect(ma.map((p) => p.date)).toEqual(entries.map((e) => e.date));
    expect(ma[0]!.value).toBe(80);
    // 24.11 → 20.11 (4 j) inclus : (77 + 76,6) / 2
    expect(ma[3]!.value).toBe(76.8);
    // 01.12 → 28.11 et 24.11 (7 j exclus) : (76,2 + 76) / 2
    expect(ma[5]!.value).toBe(76.1);
  });

  it('variation sur 7 et 30 jours', () => {
    expect(weightChange(entries, 7)).toBe(-0.6); // vs 24.11
    expect(weightChange(entries, 30)).toBe(-2); // vs 01.11
    expect(weightChange([w(1, '2026-12-01', 70)], 7)).toBeNull();
  });

  it('filtre par période', () => {
    expect(filterPeriod(entries, '1m', '2026-12-01').map((e) => e.id)).toEqual([2, 3, 4, 5, 6]);
    expect(filterPeriod(entries, 'all', '2026-12-01')).toHaveLength(6);
    const data = weightChartData(entries, '1m', '2026-12-01');
    expect(data[0]).toMatchObject({ date: '2026-11-01', weight: 78 });
  });

  it('série de mensurations sans valeurs nulles', () => {
    const m = (id: number, date: string, waist: number | null): Measurement => ({
      id,
      date,
      waist_cm: waist,
      hips_cm: null,
      chest_cm: null,
      arm_cm: null,
      thigh_cm: null,
      neck_cm: null,
      body_fat_pct: null,
    });
    expect(measurementSeries([m(2, '2026-11-02', 84), m(1, '2026-11-01', null)], 'waist_cm')).toHaveLength(1);
  });

  it('formatDelta', () => {
    expect(formatDelta(-0.6)).toBe('−0,6 kg');
    expect(formatDelta(1.25)).toBe('+1,3 kg');
    expect(formatDelta(0.01)).toBe('0 kg');
    expect(formatDelta(null)).toBe('–');
  });
});
