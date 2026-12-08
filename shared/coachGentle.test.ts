import { describe, expect, it } from 'vitest';
import { isRiskyForComfort, parseDurationRange, suggestNext, type SuggestInput } from './coach';

const base = (over: Partial<SuggestInput>): SuggestInput => ({
  exercise_id: 'FWA_Sit_To_Stand',
  catalog_equipment: 'other',
  equipment: null,
  equipment_id: null,
  target: { rep_min: 8, rep_max: 12, work_sets: 2, source: 'program' },
  history: [],
  loadable: false,
  ...over,
});
const h = (id: string, sets: Array<{ reps: number; duration_s?: number }>) => ({
  workout_id: id,
  date: `2026-11-0${id}T08:00:00.000Z`,
  sets: sets.map((x) => ({ reps: x.reps, weight_kg: null, duration_s: x.duration_s ?? null })),
});

describe('parseDurationRange', () => {
  it('secondes et minutes', () => {
    expect(parseDurationRange('30 s')).toEqual({ min_s: 30, max_s: 30 });
    expect(parseDurationRange('10-30 s')).toEqual({ min_s: 10, max_s: 30 });
    expect(parseDurationRange('20–40 sec')).toEqual({ min_s: 20, max_s: 40 });
    expect(parseDurationRange('1-2 min')).toEqual({ min_s: 60, max_s: 120 });
    expect(parseDurationRange('8-12')).toBeNull();
    expect(parseDurationRange('Tenir')).toBeNull();
  });
});

describe('exercices sans charge : progression en répétitions uniquement', () => {
  it('première fois : série test, aucune charge', () => {
    const sg = suggestNext(base({}));
    expect(sg.reason).toBe('gentle_first_time');
    expect(sg.weight_kg).toBeNull();
    expect(sg.next_weight_kg).toBeNull();
    expect(sg.reps).toEqual([8, 8]);
    expect(sg.loadable).toBe(false);
  });
  it('+1 rép. sur la première série sous le max', () => {
    const sg = suggestNext(base({ history: [h('1', [{ reps: 10 }, { reps: 9 }])] }));
    expect(sg.reason).toBe('gentle_add_rep');
    expect(sg.reps).toEqual([11, 9]);
    expect(sg.change).toBe('reps');
  });
  it('au maximum : objectif conservé, jamais de lest ni de variante', () => {
    const sg = suggestNext(base({ catalog_equipment: 'body only', history: [h('1', [{ reps: 12 }, { reps: 12 }])] }));
    expect(sg.reason).toBe('gentle_hold');
    expect(sg.reps).toEqual([12, 12]);
    expect(sg.weight_kg).toBeNull();
    expect(sg.change).toBe('same');
  });
  it('série sous le min : même objectif, sans forcer', () => {
    const sg = suggestNext(base({ history: [h('1', [{ reps: 9 }, { reps: 6 }])] }));
    expect(sg.reason).toBe('gentle_hard');
    expect(sg.reps).toEqual([9, 8]);
    expect(sg.hard_session).toBe(true);
  });
  it('stagnation signalée sur 3 séances sans progrès', () => {
    const sg = suggestNext(base({ history: [h('1', [{ reps: 10 }, { reps: 10 }]), h('2', [{ reps: 10 }, { reps: 10 }]), h('3', [{ reps: 10 }, { reps: 9 }])] }));
    expect(sg.stagnation).toBe(true);
  });
});

describe('exercices au temps : progression en durée', () => {
  const timed = (history: SuggestInput['history']) => base({ measure: 'time', duration_range: { min_s: 10, max_s: 30 }, history });
  it('première fois : durée minimale', () => {
    const sg = suggestNext(timed([]));
    expect(sg.reason).toBe('time_first_time');
    expect(sg.durations_s).toEqual([10, 10]);
    expect(sg.reps).toEqual([]);
    expect(sg.measure).toBe('time');
    expect(sg.duration_range).toEqual({ min_s: 10, max_s: 30 });
  });
  it('+5 s sur la première série sous le max (plafonné)', () => {
    expect(suggestNext(timed([h('1', [{ reps: 0, duration_s: 20 }, { reps: 0, duration_s: 15 }])])).durations_s).toEqual([25, 15]);
    expect(suggestNext(timed([h('1', [{ reps: 0, duration_s: 30 }, { reps: 0, duration_s: 28 }])])).durations_s).toEqual([30, 30]);
  });
  it('à la durée max : objectif conservé', () => {
    const sg = suggestNext(timed([h('1', [{ reps: 0, duration_s: 30 }, { reps: 0, duration_s: 31 }])]));
    expect(sg.reason).toBe('time_hold');
    expect(sg.durations_s).toEqual([30, 30]);
  });
  it('sous la durée min : même objectif', () => {
    const sg = suggestNext(timed([h('1', [{ reps: 0, duration_s: 12 }, { reps: 0, duration_s: 5 }])]));
    expect(sg.reason).toBe('time_hard');
    expect(sg.durations_s).toEqual([12, 10]);
  });
  it('fourchette par défaut sans consigne', () => {
    const sg = suggestNext(base({ measure: 'time' }));
    expect(sg.durations_s).toEqual([20, 20]);
  });
});

describe('mode confort', () => {
  it('un exercice doux n’est jamais « à risque »', () => {
    expect(isRiskyForComfort({ id: 'FWA_Calf_Stretch', category: 'stretching', level: 'beginner' })).toBe(true);
    expect(isRiskyForComfort({ id: 'FWA_Calf_Stretch', category: 'stretching', level: 'beginner', gentle: true })).toBe(false);
  });
});
