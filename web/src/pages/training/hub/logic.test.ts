import { describe, expect, it } from 'vitest';
import type { Workout } from '@shared/types';
import { groupWorkout } from './HistoryDetailPage';
import { cleanExercises, formatRest, validateExercises } from './labels';
import { validateProgram } from './ProgramEditor';
import { validateGenerateRequest } from './ProgramGeneratePage';

describe('hub entraînement — logique', () => {
  it('formate le repos', () => {
    expect(formatRest(45)).toBe('45 s');
    expect(formatRest(90)).toBe('1 min 30');
    expect(formatRest(120)).toBe('2 min');
  });

  it('valide les exercices et le programme', () => {
    expect(validateExercises([])).toBe('Ajoutez au moins un exercice.');
    expect(validateExercises([{ exercise_id: 'a', sets: 0, reps: '5', rest_s: 60 }])).toBe('Séries : entre 1 et 20.');
    expect(validateExercises([{ exercise_id: 'a', sets: 3, reps: ' ', rest_s: 60 }])).toMatch(/répétitions/);
    expect(validateExercises([{ exercise_id: 'a', sets: 3, reps: '5', rest_s: 901 }])).toBe('Repos : entre 0 et 900 s.');
    const ok = { name: 'P', days_per_week: 3, level: 'beginner' as const, goal: 'general' as const, days: [{ name: 'A', exercises: [{ exercise_id: 'a', sets: 3, reps: '5', rest_s: 60 }] }] };
    expect(validateProgram(ok)).toBeNull();
    expect(validateProgram({ ...ok, days: [{ name: 'A', exercises: [] }] })).toBe('A : Ajoutez au moins un exercice.');
    expect(validateProgram({ ...ok, name: ' ' })).toBe('Donnez un nom au programme.');
    expect(cleanExercises([{ exercise_id: 'a', sets: 3, reps: ' 8-12 ', rest_s: 60, notes: '  ' }])).toEqual([
      { exercise_id: 'a', sets: 3, reps: '8-12', rest_s: 60 },
    ]);
  });

  it('valide la demande de génération', () => {
    const base = { days_per_week: 3, session_minutes: 60, level: 'beginner' as const, goal: 'general' as const, equipment: 'full_gym' as const };
    expect(validateGenerateRequest(base)).toBeNull();
    expect(validateGenerateRequest({ ...base, days_per_week: 7 })).toMatch(/entre 2 et 6/);
    expect(validateGenerateRequest({ ...base, session_minutes: 20 })).toMatch(/entre 30 et 120/);
  });

  it('regroupe les séries par exercice et calcule volume, séries et durée', () => {
    const set = (o: number, i: number, reps: number, kg: number, extra: Partial<Workout['sets'][number]> = {}) => ({
      id: `${o}-${i}`,
      exercise_id: `ex${o}`,
      exercise_order: o,
      set_index: i,
      reps,
      weight_kg: kg,
      rest_s: null,
      done: true,
      is_warmup: false,
      completed_at: null,
      ...extra,
    });
    const w: Workout = {
      id: 'w',
      name: 'S',
      status: 'done',
      started_at: '2026-11-01T10:00:00.000Z',
      ended_at: '2026-11-01T11:00:00.000Z',
      template_id: null,
      program_id: null,
      program_day_index: null,
      notes: null,
      updated_at: '',
      sets: [set(1, 1, 5, 100), set(0, 1, 10, 50), set(0, 0, 10, 20, { is_warmup: true }), set(1, 0, 5, 100, { done: false })],
    };
    const r = groupWorkout(w);
    expect(r.groups.map((g) => g.exercise_id)).toEqual(['ex0', 'ex1']);
    expect(r.groups[0]!.sets.map((s) => s.set_index)).toEqual([0, 1]);
    expect(r.volume).toBe(500 + 500);
    expect(r.sets).toBe(2);
    expect(r.duration).toBe(3600);
  });
});
