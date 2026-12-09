/** Phase 20 : supersets / circuits, échauffement calculé, modèles groupés (logique pure côté web). */
import { describe, expect, it } from 'vitest';
import type { ExerciseGroup, TemplateExercise, WorkoutSet } from '@shared/types';
import { currentSet, nextPendingAfter, nextSetId } from './gymMode';
import { linkTemplateNext, memberLabel, unlinkTemplate, updateTemplateGroup } from './templateGroups';
import {
  buildSetsFromTemplate,
  insertWarmup,
  isBarbellExercise,
  linkWithNext,
  templateWithGroups,
  tidyWorkout,
  toggleSetDone,
  toUpsert,
  unlinkExercise,
  warmupFor,
  groupByExercise,
} from './workoutLogic';

let n = 0;
const id = () => `id-${++n}`;
const ex = (exercise_id: string, p: Partial<TemplateExercise> = {}): TemplateExercise => ({ exercise_id, sets: 3, reps: '10', rest_s: 60, ...p });
const SUPERSET: ExerciseGroup = { key: 'A', kind: 'superset', rounds: 2, rest_s: 90 };

describe('séance groupée', () => {
  const template = [ex('pushup', { group: 'A', sets: 2 }), ex('row', { group: 'A', sets: 2 }), ex('plank', { reps: '30 s' })];
  const sets = buildSetsFromTemplate(template, {}, id);

  it('reporte la lettre du groupe sur les séries', () => {
    expect(sets.filter((s) => s.group_key === 'A')).toHaveLength(4);
    expect(sets.filter((s) => s.exercise_id === 'plank').every((s) => !s.group_key)).toBe(true);
  });

  it('pas de repos entre A1 et A2, repos du groupe après A2', () => {
    const a1 = sets.find((s) => s.exercise_id === 'pushup')!;
    const r1 = toggleSetDone(sets, a1.id, '2026-12-09T10:00:00Z', {}, [SUPERSET]);
    expect(r1.restSeconds).toBeNull();
    const a2 = r1.sets.find((s) => s.exercise_id === 'row')!;
    const r2 = toggleSetDone(r1.sets, a2.id, '2026-12-09T10:01:00Z', {}, [SUPERSET]);
    expect(r2.restSeconds).toBe(90);
  });

  it('le mode salle enchaîne A1, A2, A1, A2 puis le gainage', () => {
    const order: string[] = [];
    let cur = currentSet(sets, null);
    while (cur) {
      order.push(cur.exercise_id);
      const nx = nextSetId(sets, cur.id);
      cur = nx ? (sets.find((s) => s.id === nx) ?? null) : null;
    }
    expect(order).toEqual(['pushup', 'row', 'pushup', 'row', 'plank', 'plank', 'plank']);
    const a1 = sets.find((s) => s.exercise_id === 'pushup')!;
    expect(nextPendingAfter(sets, a1.id)?.exercise_id).toBe('row');
  });

  it('lier puis délier des exercices garde des groupes valides', () => {
    const plain = buildSetsFromTemplate([ex('a'), ex('b'), ex('c')], {}, id);
    const linked = linkWithNext(plain, [], 0);
    expect(linked.groups).toEqual([{ key: 'A', kind: 'superset', rounds: 3, rest_s: 90 }]);
    expect(groupByExercise(linked.sets).map((b) => b.sets[0]!.group_key)).toEqual(['A', 'A', undefined]);
    const three = linkWithNext(linked.sets, linked.groups, 1);
    expect(groupByExercise(three.sets).map((b) => b.sets[0]!.group_key ?? null)).toEqual(['A', 'A', 'A']);
    const out = unlinkExercise(three.sets, three.groups, 1);
    // Au milieu : B et C sortent, A reste seul → groupe supprimé.
    expect(out.groups).toEqual([]);
    expect(out.sets.every((s) => !s.group_key)).toBe(true);
  });

  it('un déplacement qui casse la contiguïté répare le groupe', () => {
    const grouped = buildSetsFromTemplate([ex('a', { group: 'A' }), ex('b', { group: 'A' }), ex('c')], {}, id);
    const moved: WorkoutSet[] = grouped.map((s) => (s.exercise_order === 1 ? { ...s, exercise_order: 2 } : s.exercise_order === 2 ? { ...s, exercise_order: 1 } : s));
    const r = tidyWorkout(moved, [SUPERSET]);
    expect(r.groups).toEqual([]);
    expect(r.sets.every((s) => !s.group_key)).toBe(true);
  });

  it('envoie les groupes au serveur et les reprend dans un modèle', () => {
    const w = {
      id: 'w1', name: 'S', status: 'active' as const, started_at: '2026-12-09T10:00:00Z', ended_at: null, template_id: null,
      program_id: null, program_day_index: null, notes: null, sets, groups: [SUPERSET], updated_at: '2026-12-09T10:00:00Z',
    };
    expect(toUpsert(w).groups).toEqual([SUPERSET]);
    const tpl = templateWithGroups(sets, [SUPERSET]);
    expect(tpl.groups).toEqual([SUPERSET]);
    expect(tpl.exercises.map((e) => e.group ?? null)).toEqual(['A', 'A', null]);
  });
});

describe('échauffement calculé', () => {
  const block = (weight: number | null, extra: Partial<WorkoutSet> = {}) =>
    groupByExercise(buildSetsFromTemplate([ex('squat')], {}, id).map((s) => ({ ...s, weight_kg: weight, ...extra })))[0]!;
  const DEFAULT = { kind: 'default' as const, step_kg: 2.5, min_kg: 0 };

  it('barre × 10, 40 % × 5, 60 % × 3, 80 % × 1 pour 100 kg à la barre', () => {
    const steps = warmupFor(block(100), { equipment: 'barbell' }, DEFAULT, 'metric');
    expect(steps.map((s) => [s.weight_kg, s.reps])).toEqual([[20, 10], [40, 5], [60, 3], [80, 1]]);
  });

  it('arrondi à 5 lb en impérial', () => {
    const steps = warmupFor(block(102.058), { equipment: 'barbell' }, DEFAULT, 'imperial');
    for (const s of steps) expect(Math.round(s.weight_kg / 0.45359237) % 5).toBe(0);
  });

  it('rien sans charge, pour un exercice doux ou déjà échauffé', () => {
    expect(warmupFor(block(null), { equipment: 'barbell' }, DEFAULT, 'metric')).toEqual([]);
    expect(warmupFor(block(100), { equipment: 'body only', loadable: false }, DEFAULT, 'metric')).toEqual([]);
    expect(warmupFor(block(100, { done: true }), { equipment: 'barbell' }, DEFAULT, 'metric')).toEqual([]);
  });

  it('insère des séries marquées échauffement en tête', () => {
    const sets = buildSetsFromTemplate([ex('squat', { group: 'A' }), ex('row', { group: 'A' })], {}, id).map((s) => ({ ...s, weight_kg: 100 }));
    const steps = warmupFor(groupByExercise(sets)[0]!, { equipment: 'barbell' }, DEFAULT, 'metric');
    const out = insertWarmup(sets, 0, steps, id);
    const squat = groupByExercise(out)[0]!.sets;
    expect(squat.slice(0, 4).every((s) => s.is_warmup && !s.done && s.group_key === 'A')).toBe(true);
    expect(squat.slice(4).every((s) => !s.is_warmup)).toBe(true);
    expect(isBarbellExercise('dumbbell', DEFAULT)).toBe(false);
  });
});

describe('éditeur de modèles groupés', () => {
  it('crée un superset, change en circuit et en tours, puis dégroupe', () => {
    const list = [ex('a', { sets: 3 }), ex('b', { sets: 4 }), ex('c')];
    const linked = linkTemplateNext(list, [], 0);
    expect(linked.groups[0]).toMatchObject({ key: 'A', kind: 'superset', rounds: 4 });
    expect(linked.exercises.map((e) => e.sets)).toEqual([4, 4, 3]);
    expect(memberLabel(linked.exercises, 1)).toEqual({ key: 'A', index: 1, first: false, last: true });
    const circuit = updateTemplateGroup(linked.exercises, linked.groups, 'A', { kind: 'circuit', rounds: 5, rest_s: 120 });
    expect(circuit.groups).toEqual([{ key: 'A', kind: 'circuit', rounds: 5, rest_s: 120 }]);
    expect(circuit.exercises.slice(0, 2).every((e) => e.sets === 5)).toBe(true);
    const merged = linkTemplateNext(circuit.exercises, circuit.groups, 1);
    expect(merged.exercises.map((e) => e.group)).toEqual(['A', 'A', 'A']);
    const out = unlinkTemplate(merged.exercises, merged.groups, 0);
    expect(out.exercises.map((e) => e.group ?? null)).toEqual([null, 'A', 'A']);
  });
});
