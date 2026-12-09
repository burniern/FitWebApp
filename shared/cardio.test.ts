import { describe, expect, it } from 'vitest';
import {
  cardioRecords,
  estimateEnergyKcal,
  formatPaceClock,
  intensityFromRpe,
  metFor,
  paceSecondsPerKm,
  paceSecondsPerMile,
  rateKind,
  recordsBeatenBy,
  speedKmh,
  speedMph,
  weekStart,
  weeklySummary,
  type CardioRecordInput,
} from './cardio';

describe('allure et vitesse', () => {
  it('5 km en 25 min : 5:00 /km, 8:03 /mi, 12 km/h, 7,46 mi/h', () => {
    expect(paceSecondsPerKm(5000, 1500)).toBe(300);
    expect(paceSecondsPerMile(5000, 1500)).toBeCloseTo(482.8, 1);
    expect(formatPaceClock(paceSecondsPerMile(5000, 1500)!)).toBe('8:03');
    expect(speedKmh(5000, 1500)).toBe(12);
    expect(speedMph(5000, 1500)).toBeCloseTo(7.456, 3);
  });
  it('sans distance → null', () => {
    expect(paceSecondsPerKm(null, 1500)).toBeNull();
    expect(paceSecondsPerKm(5, 1500)).toBeNull();
    expect(speedKmh(0, 1500)).toBeNull();
  });
  it('format horloge', () => {
    expect(formatPaceClock(307)).toBe('5:07');
    expect(formatPaceClock(3723)).toBe('1:02:03');
  });
  it('type de rythme par activité', () => {
    expect(rateKind('run')).toBe('pace');
    expect(rateKind('ride_indoor')).toBe('speed');
    expect(rateKind('swim')).toBe('pace100');
  });
});

describe('MET et énergie', () => {
  it('course : MET selon la vitesse (Compendium)', () => {
    expect(metFor({ activity: 'run', duration_s: 1500, distance_m: 5000 })).toBe(11.0); // 12 km/h (palier 11,3 km/h)
    expect(metFor({ activity: 'run', duration_s: 3600, distance_m: 8000 })).toBe(8.3);
    expect(metFor({ activity: 'run', duration_s: 3600, distance_m: 6000 })).toBe(6.0);
  });
  it('marche et vélo selon la vitesse', () => {
    expect(metFor({ activity: 'walk', duration_s: 3600, distance_m: 5000 })).toBe(3.5);
    expect(metFor({ activity: 'ride_outdoor', duration_s: 3600, distance_m: 20000 })).toBe(8.0);
  });
  it('sans distance : effort ressenti (défaut modéré)', () => {
    expect(metFor({ activity: 'ride_indoor', duration_s: 1800 })).toBe(6.8);
    expect(metFor({ activity: 'ride_indoor', duration_s: 1800, rpe: 8 })).toBe(8.8);
    expect(metFor({ activity: 'swim', duration_s: 1800, rpe: 2 })).toBe(5.8);
    expect(intensityFromRpe(10)).toBe('very_vigorous');
  });
  it('randonnée avec forte montée → intensité supérieure', () => {
    expect(metFor({ activity: 'hike', duration_s: 7200, distance_m: 8000, rpe: 5 })).toBe(6.0);
    expect(metFor({ activity: 'hike', duration_s: 7200, distance_m: 8000, elevation_m: 600, rpe: 5 })).toBe(7.8);
  });
  it('kcal = MET × kg × h, null sans poids', () => {
    expect(estimateEnergyKcal(8, 70, 3600)).toBe(560);
    expect(estimateEnergyKcal(11.5, 70, 1500)).toBe(335);
    expect(estimateEnergyKcal(8, null, 3600)).toBeNull();
  });
});

const s = (id: string, date: string, duration_s: number, distance_m: number | null, activity: CardioRecordInput['activity'] = 'run'): CardioRecordInput => ({
  id,
  activity,
  date,
  started_at: `${date}T07:00:00.000Z`,
  duration_s,
  distance_m,
});

describe('records', () => {
  const list = [
    s('a', '2026-11-01', 1800, 5000), // 6:00 /km
    s('b', '2026-11-03', 3300, 10000), // 5:30 /km
    s('c', '2026-11-05', 290, 1000), // 4:50 /km
    s('d', '2026-11-06', 5400, null),
    s('e', '2026-11-07', 3600, 30000, 'ride_outdoor'),
  ];
  it('distance, durée, meilleures allures sur 1 / 5 / 10 km', () => {
    const [run, ride] = cardioRecords(list);
    expect(run!.sessions).toBe(4);
    expect(run!.longest_distance).toEqual({ session_id: 'b', date: '2026-11-03', distance_m: 10000 });
    expect(run!.longest_duration?.session_id).toBe('d');
    expect(run!.best_pace['1000']?.session_id).toBe('c');
    expect(run!.best_pace['5000']).toEqual({ session_id: 'b', date: '2026-11-03', pace_s_per_km: 330 });
    expect(run!.best_pace['10000']?.session_id).toBe('b');
    expect(ride!.best_pace).toEqual({});
  });
  it('records battus par une nouvelle séance', () => {
    expect(recordsBeatenBy(s('f', '2026-11-08', 1450, 5100), list)).toEqual(['pace_1000', 'pace_5000']);
    expect(recordsBeatenBy(s('g', '2026-11-08', 6000, 12000), list)).toEqual(['distance', 'duration']);
    expect(recordsBeatenBy(s('h', '2026-10-01', 6000, 12000), list)).toEqual([]);
  });
});

describe('semaines', () => {
  it('lundi de la semaine', () => {
    expect(weekStart('2026-12-08')).toBe('2026-12-07'); // mardi
    expect(weekStart('2026-12-13')).toBe('2026-12-07'); // dimanche
  });
  it('résumé avec semaines vides', () => {
    const weeks = weeklySummary(
      [
        { date: '2026-12-08', duration_s: 1800, distance_m: 5000, energy_kcal: 300 },
        { date: '2026-12-01', duration_s: 600, distance_m: null, energy_kcal: null },
        { date: '2026-10-01', duration_s: 600, distance_m: 1000, energy_kcal: 50 },
      ],
      '2026-12-09',
      3,
    );
    expect(weeks.map((w) => w.week_start)).toEqual(['2026-11-23', '2026-11-30', '2026-12-07']);
    expect(weeks[2]).toEqual({ week_start: '2026-12-07', sessions: 1, duration_s: 1800, distance_m: 5000, energy_kcal: 300 });
    expect(weeks[1]!.sessions).toBe(1);
    expect(weeks[0]!.sessions).toBe(0);
  });
});
