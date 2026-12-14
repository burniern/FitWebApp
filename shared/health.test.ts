import { describe, expect, it } from 'vitest';
import {
  localDateOf,
  movingAverage,
  parseFlexibleDate,
  parseInstant,
  parseLocaleNumber,
  parseSleepDuration,
  quickEntryFromTotals,
  splitMinutes,
  statOf,
  zonedToUtc,
} from './health';

describe('statOf', () => {
  it('moyenne, minimum, maximum, valeurs absentes ignorées', () => {
    expect(statOf([1, 2, null, 4, undefined, Number.NaN])).toEqual({ avg: 2.3, min: 1, max: 4, count: 3 });
    expect(statOf([])).toEqual({ avg: null, min: null, max: null, count: 0 });
    expect(statOf([7000, 8001], 0)).toEqual({ avg: 7501, min: 7000, max: 8001, count: 2 });
  });
});

describe('nombres et dates des fichiers importés', () => {
  it.each([
    ['72,5', 72.5],
    ['72.5', 72.5],
    ["1'234", 1234],
    ['1 234,5', 1234.5],
    ['1,234.5', 1234.5],
    ['1.234,5', 1234.5],
    ['-3', -3],
    ['', null],
    ['abc', null],
    ['1,2,3', null],
    ['12kg', null],
  ])('parseLocaleNumber(%j) = %j', (s, n) => expect(parseLocaleNumber(s)).toBe(n));

  it.each([
    ['2026-12-31', '2026-12-31'],
    ['2026-1-5', '2026-01-05'],
    ['31.12.2026', '2026-12-31'],
    ['31/12/2026', '2026-12-31'],
    ['2026-12-01 07:30:00 +0100', '2026-12-01'],
    ['2026-02-30', null],
    ['12/31/2026', null],
    ['hier', null],
  ])('parseFlexibleDate(%j) = %j', (s, d) => expect(parseFlexibleDate(s)).toBe(d));

  it('instants : ISO, Apple Santé, heure locale (changement d’heure compris)', () => {
    expect(parseInstant('2026-12-01T07:30:00Z', 'Europe/Zurich')).toBe('2026-12-01T07:30:00.000Z');
    expect(parseInstant('2026-12-01T07:30:45+01:00', 'Europe/Zurich')).toBe('2026-12-01T06:30:00.000Z');
    expect(parseInstant('2026-12-01 07:30:00 +0100', 'UTC')).toBe('2026-12-01T06:30:00.000Z');
    expect(parseInstant('2026-12-01 07:30', 'Europe/Zurich')).toBe('2026-12-01T06:30:00.000Z');
    expect(parseInstant('01.07.2026 07:30', 'Europe/Zurich')).toBe('2026-07-01T05:30:00.000Z');
    expect(parseInstant('2026-12-01 25:00', 'Europe/Zurich')).toBeNull();
    expect(parseInstant('n’importe quoi', 'Europe/Zurich')).toBeNull();
    expect(new Date(zonedToUtc('2026-03-29', 3, 0, 'Europe/Zurich')).toISOString()).toBe('2026-03-29T01:00:00.000Z');
    expect(localDateOf('2026-11-30T23:30:00.000Z', 'Europe/Zurich')).toBe('2026-12-01');
  });
});

describe('quickEntryFromTotals', () => {
  it('quantité fictive dans les bornes (≤ 1000 kcal et ≤ 100 g par 100 g) qui redonne les totaux', () => {
    for (const t of [
      { kcal: 412.5, protein_g: 18.3, carbs_g: 55.2, fat_g: 12.1 },
      { kcal: 2400, protein_g: 80, carbs_g: 300, fat_g: 90 },
      { kcal: 50, protein_g: 0, carbs_g: 12, fat_g: 0 },
      { kcal: 9000, protein_g: 900, carbs_g: 1000, fat_g: 400 },
    ]) {
      const q = quickEntryFromTotals(t)!;
      expect(q.per100.kcal).toBeLessThanOrEqual(1000);
      for (const k of ['protein_g', 'carbs_g', 'fat_g'] as const) expect(q.per100[k]).toBeLessThanOrEqual(100);
      expect((q.per100.kcal * q.quantity_g) / 100).toBeCloseTo(t.kcal, 1);
      expect((q.per100.carbs_g * q.quantity_g) / 100).toBeCloseTo(t.carbs_g, 1);
    }
    expect(quickEntryFromTotals({ kcal: -1, protein_g: 0, carbs_g: 0, fat_g: 0 })).toBeNull();
    expect(quickEntryFromTotals({ kcal: 60_000, protein_g: 0, carbs_g: 0, fat_g: 0 })).toBeNull();
  });
});

describe('sommeil et séries', () => {
  it.each([
    ['7 h 30', 450],
    ['7h', 420],
    ['7:15', 435],
    ['7,5', 450],
    ['450 min', 450],
    ['480', 480],
    ['25 h', null],
    ['2000', null],
  ])('parseSleepDuration(%j) = %j', (s, n) => expect(parseSleepDuration(s)).toBe(n));

  it('splitMinutes et moyenne mobile', () => {
    expect(splitMinutes(455)).toEqual({ h: 7, min: 35 });
    expect(
      movingAverage(
        [
          { date: '2026-11-03', value: 3000 },
          { date: '2026-11-01', value: 1000 },
          { date: '2026-11-20', value: 9000 },
        ],
        7,
      ),
    ).toEqual([
      { date: '2026-11-01', value: 1000 },
      { date: '2026-11-03', value: 2000 },
      { date: '2026-11-20', value: 9000 },
    ]);
  });
});
