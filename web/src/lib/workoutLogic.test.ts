import { describe, expect, it } from 'vitest';
import type { LastPerformance, WorkoutSet } from '@shared/types';
import {
  addExercise,
  addSet,
  buildSetsFromTemplate,
  formatLastPerformance,
  moveExercise,
  parseTargetReps,
  pickLastSet,
  removeSet,
  stepWeight,
  templateFromWorkout,
  toggleSetDone,
  toUpsert,
  workoutStats,
} from './workoutLogic';

let n = 0;
const seqId = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;

const last = (sets: Array<[number | null, number | null, boolean?]>): LastPerformance => ({
  workout_id: 'w0',
  date: '2026-11-20T10:00:00.000Z',
  sets: sets.map(([weight_kg, reps, is_warmup = false]) => ({ weight_kg, reps, is_warmup })),
});

const set = (p: Partial<WorkoutSet>): WorkoutSet => ({
  id: seqId(),
  exercise_id: 'bench',
  exercise_order: 0,
  set_index: 0,
  reps: null,
  weight_kg: null,
  rest_s: 90,
  done: false,
  is_warmup: false,
  completed_at: null,
  ...p,
});

describe('pré-remplissage', () => {
  it('reps visées = borne basse ; durées ignorées', () => {
    expect(parseTargetReps('8-12')).toBe(8);
    expect(parseTargetReps('5')).toBe(5);
    expect(parseTargetReps('30 s')).toBeNull();
    expect(parseTargetReps('max')).toBeNull();
  });

  it('dernière fois : même index de série (hors échauffement), sinon dernière série', () => {
    const l = last([
      [20, 10, true],
      [60, 8],
      [62.5, 6],
    ]);
    expect(pickLastSet(l, 0)).toMatchObject({ weight_kg: 60, reps: 8 });
    expect(pickLastSet(l, 1)).toMatchObject({ weight_kg: 62.5 });
    expect(pickLastSet(l, 4)).toMatchObject({ weight_kg: 62.5 });
    expect(pickLastSet(null, 0)).toBeNull();
  });

  it('construit les séries depuis un modèle + /last, non validées', () => {
    const sets = buildSetsFromTemplate(
      [
        { exercise_id: 'bench', sets: 3, reps: '8-12', rest_s: 120 },
        { exercise_id: 'row', sets: 2, reps: '10', rest_s: 60 },
      ],
      { bench: last([[60, 9], [62.5, 7]]), row: null },
      seqId,
    );
    expect(sets).toHaveLength(5);
    expect(sets.slice(0, 3).map((s) => [s.exercise_order, s.set_index, s.weight_kg, s.reps, s.rest_s, s.done])).toEqual([
      [0, 0, 60, 8, 120, false],
      [0, 1, 62.5, 8, 120, false],
      [0, 2, 62.5, 8, 120, false],
    ]);
    expect(sets[3]).toMatchObject({ exercise_id: 'row', exercise_order: 1, weight_kg: null, reps: 10, rest_s: 60 });
  });
});

describe('séries', () => {
  it('valider une série : done, completed_at, propagation vers la suivante vide, repos', () => {
    const a = set({ weight_kg: 80, reps: 5, rest_s: 150 });
    const b = set({ set_index: 1 });
    const c = set({ set_index: 2, weight_kg: 85 });
    const r = toggleSetDone([a, b, c], a.id, '2026-12-01T10:00:00.000Z');
    expect(r.restSeconds).toBe(150);
    expect(r.sets[0]).toMatchObject({ done: true, completed_at: '2026-12-01T10:00:00.000Z' });
    expect(r.sets[1]).toMatchObject({ weight_kg: 80, reps: 5, done: false });
    expect(r.sets[2]).toMatchObject({ weight_kg: 85, reps: null });
    // Dévalider : pas de repos.
    const back = toggleSetDone(r.sets, a.id, '2026-12-01T10:01:00.000Z');
    expect(back.restSeconds).toBeNull();
    expect(back.sets[0]).toMatchObject({ done: false, completed_at: null });
  });

  it('repos par défaut 90 s, ne propage pas vers un autre exercice', () => {
    const a = set({ weight_kg: 40, reps: 10, rest_s: null });
    const b = set({ exercise_id: 'row', exercise_order: 1 });
    const r = toggleSetDone([a, b], a.id, '2026-12-01T10:00:00.000Z');
    expect(r.restSeconds).toBe(90);
    expect(r.sets[1]).toMatchObject({ weight_kg: null, reps: null });
  });

  it('ajout / suppression de séries, renumérotation', () => {
    const a = set({ weight_kg: 50, reps: 10 });
    const withNew = addSet([a], 0, seqId);
    expect(withNew).toHaveLength(2);
    expect(withNew[1]).toMatchObject({ set_index: 1, weight_kg: 50, reps: 10, done: false });
    expect(removeSet(withNew, a.id)[0]).toMatchObject({ set_index: 0, weight_kg: 50 });
  });

  it('ajout et déplacement d’exercice', () => {
    const a = set({});
    const sets = addExercise([a], 'row', last([[70, 8], [70, 8]]), 60, seqId);
    expect(sets.filter((s) => s.exercise_id === 'row')).toHaveLength(2);
    expect(sets[1]).toMatchObject({ exercise_order: 1, weight_kg: 70, reps: 8, rest_s: 60 });
    const moved = moveExercise(sets, 1, -1);
    expect(moved[0]?.exercise_id).toBe('row');
    expect(moved.find((s) => s.exercise_id === 'bench')?.exercise_order).toBe(1);
    expect(addExercise([], 'squat', null, 90, seqId)).toHaveLength(3);
  });

  it('pas de ±2,5 kg arrondi, jamais négatif', () => {
    expect(stepWeight(60, 2.5)).toBe(62.5);
    expect(stepWeight(1, -2.5)).toBe(0);
    expect(stepWeight(null, 2.5)).toBe(2.5);
  });
});

describe('affichage et récapitulatif', () => {
  it('« Dernière fois »', () => {
    expect(formatLastPerformance(last([[60, 8], [60, 8], [60, 8]]))).toBe('3 × 8 à 60 kg');
    expect(formatLastPerformance(last([[60, 8], [62.5, 6]]))).toBe('60 kg × 8, 62,5 kg × 6');
    expect(formatLastPerformance(null)).toBeNull();
  });

  it('statistiques, modèle et corps d’upsert', () => {
    const sets = [
      set({ weight_kg: 100, reps: 5, done: true }),
      set({ set_index: 1, weight_kg: 100, reps: 3, done: true }),
      set({ set_index: 2, weight_kg: 40, reps: 10, done: true, is_warmup: true }),
      set({ set_index: 3, weight_kg: 100, reps: 5, done: false }),
    ];
    expect(workoutStats(sets)).toEqual({ volume_kg: 800, done_sets: 2, pending_sets: 1, exercise_count: 1 });
    expect(templateFromWorkout(sets)).toEqual([{ exercise_id: 'bench', sets: 2, reps: '3-5', rest_s: 90 }]);
    const up = toUpsert({
      id: 'w',
      name: '  ',
      status: 'active',
      started_at: 'x',
      ended_at: null,
      template_id: null,
      program_id: null,
      program_day_index: null,
      notes: '  ',
      sets,
      updated_at: 'y',
    });
    expect(up.name).toBe('Séance');
    expect(up.notes).toBeNull();
    expect('updated_at' in up).toBe(false);
  });
});
