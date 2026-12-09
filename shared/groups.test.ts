import { describe, expect, it } from 'vitest';
import {
  checkTemplateGroups,
  groupLabel,
  groupPosition,
  nextGroupKey,
  normalizeTemplateGroups,
  repairTemplateGroups,
  repairWorkoutGroups,
  restAfterSet,
  workoutSequence,
  type SequencedSet,
} from './groups';
import type { ExerciseGroup, TemplateExercise } from './types';

const ex = (id: string, group?: string, sets = 3): TemplateExercise => ({ exercise_id: id, sets, reps: '10', rest_s: 60, ...(group ? { group } : {}) });
const G = (key: string, kind: ExerciseGroup['kind'] = 'superset', rounds = 3, rest_s = 90): ExerciseGroup => ({ key, kind, rounds, rest_s });

/** Séance : `spec` = [ordre, nombre de séries de travail, groupe, échauffements]. */
function sets(spec: Array<[number, number, string | null, number?]>): SequencedSet[] {
  const out: SequencedSet[] = [];
  for (const [order, n, key, warm = 0] of spec) {
    let idx = 0;
    for (let w = 0; w < warm; w++) out.push({ id: `${order}-w${w}`, exercise_order: order, set_index: idx++, is_warmup: true, group_key: key });
    for (let i = 0; i < n; i++) out.push({ id: `${order}-${i}`, exercise_order: order, set_index: idx++, is_warmup: false, group_key: key });
  }
  return out;
}

describe('libellés et clés', () => {
  it('A1, A2… et première lettre libre', () => {
    expect(groupLabel('A', 0)).toBe('A1');
    expect(groupLabel('B', 2)).toBe('B3');
    expect(nextGroupKey([])).toBe('A');
    expect(nextGroupKey(['A', 'C'])).toBe('B');
    expect(nextGroupKey('ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split(''))).toBeNull();
  });
});

describe('checkTemplateGroups', () => {
  it('accepte une liste sans groupe ou avec des groupes consécutifs', () => {
    expect(checkTemplateGroups([ex('a'), ex('b')], [])).toBeNull();
    expect(checkTemplateGroups([ex('a', 'A'), ex('b', 'A'), ex('c'), ex('d', 'B'), ex('e', 'B'), ex('f', 'B')], [G('A'), G('B', 'circuit')])).toBeNull();
  });
  it('refuse clé en double, groupe inconnu, membres non consécutifs, un seul membre', () => {
    expect(checkTemplateGroups([ex('a', 'A'), ex('b', 'A')], [G('A'), G('A')])).toEqual({ code: 'duplicate_key', key: 'A' });
    expect(checkTemplateGroups([ex('a', 'Z'), ex('b', 'Z')], [G('A')])).toEqual({ code: 'unknown_group', key: 'Z', index: 0 });
    expect(checkTemplateGroups([ex('a', 'A'), ex('b'), ex('c', 'A')], [G('A')])).toEqual({ code: 'not_contiguous', key: 'A' });
    expect(checkTemplateGroups([ex('a', 'A'), ex('b')], [G('A')])).toEqual({ code: 'too_few', key: 'A' });
    const many = Array.from({ length: 13 }, (_, i) => ex(`e${i}`, 'A'));
    expect(checkTemplateGroups(many, [G('A')])).toEqual({ code: 'too_many', key: 'A' });
  });
});

describe('normalizeTemplateGroups / repairTemplateGroups', () => {
  it('séries des membres = tours ; groupes inutilisés retirés', () => {
    const r = normalizeTemplateGroups([ex('a', 'A', 2), ex('b', 'A', 5), ex('c', undefined, 4)], [G('B'), G('A', 'circuit', 4, 120)]);
    expect(r.exercises.map((e) => e.sets)).toEqual([4, 4, 4]);
    expect(r.groups).toEqual([G('A', 'circuit', 4, 120)]);
    expect('group' in r.exercises[2]!).toBe(false);
  });
  it('dégroupe un membre isolé ou séparé', () => {
    const r = repairTemplateGroups([ex('a', 'A'), ex('b'), ex('c', 'A'), ex('d', 'A')], [G('A')]);
    expect(r.exercises.map((e) => e.group ?? null)).toEqual([null, null, 'A', 'A']);
    const solo = repairTemplateGroups([ex('a', 'A'), ex('b')], [G('A')]);
    expect(solo.exercises.every((e) => !e.group)).toBe(true);
    expect(solo.groups).toEqual([]);
  });
});

describe('workoutSequence', () => {
  it('hors groupe : exercice par exercice', () => {
    expect(workoutSequence(sets([[0, 2, null], [1, 2, null]])).map((s) => s.id)).toEqual(['0-0', '0-1', '1-0', '1-1']);
  });
  it('superset : A1, A2 alternés tour par tour, échauffements d’abord', () => {
    const list = sets([[0, 2, null], [1, 3, 'A', 2], [2, 3, 'A'], [3, 1, null]]);
    expect(workoutSequence(list).map((s) => s.id)).toEqual([
      '0-0', '0-1', '1-w0', '1-w1', '1-0', '2-0', '1-1', '2-1', '1-2', '2-2', '3-0',
    ]);
  });
  it('circuit à membres inégaux : le tour saute le membre sans série', () => {
    const list = sets([[0, 2, 'A'], [1, 3, 'A'], [2, 1, 'A']]);
    expect(workoutSequence(list).map((s) => s.id)).toEqual(['0-0', '1-0', '2-0', '0-1', '1-1', '1-2']);
  });
});

describe('groupPosition et restAfterSet', () => {
  const groups = [G('A', 'circuit', 3, 120)];
  const list = sets([[0, 3, 'A'], [1, 3, 'A'], [2, 3, 'A'], [3, 2, null]]);
  it('position : A2, tour 2 sur 3', () => {
    expect(groupPosition(list, groups, '1-1')).toEqual({ key: 'A', kind: 'circuit', member: 1, members: 3, round: 2, rounds: 3, label: 'A2' });
    expect(groupPosition(list, groups, '3-0')).toBeNull();
    expect(groupPosition(list, [], '1-1')).toBeNull();
  });
  it('pas de repos entre membres, repos du groupe après le dernier exercice', () => {
    expect(restAfterSet(list, groups, '0-0', 60)).toBeNull();
    expect(restAfterSet(list, groups, '1-0', 60)).toBeNull();
    expect(restAfterSet(list, groups, '2-0', 60)).toBe(120);
    expect(restAfterSet(list, groups, '3-0', 75)).toBe(75);
    expect(restAfterSet(list, groups, '3-1', 0)).toBeNull();
  });
  it('membre sans série dans ce tour : le repos tombe sur le dernier membre qui en a une', () => {
    const uneven = sets([[0, 3, 'A'], [1, 2, 'A']]);
    expect(restAfterSet(uneven, groups, '0-2', 60)).toBe(120);
    expect(restAfterSet(uneven, groups, '0-1', 60)).toBeNull();
  });
  it('échauffement d’un membre : son propre repos', () => {
    const warm = sets([[0, 2, 'A', 1], [1, 2, 'A']]);
    expect(restAfterSet(warm, groups, '0-w0', 45)).toBe(45);
  });
});

describe('repairWorkoutGroups', () => {
  it('garde un groupe valide, dégroupe un exercice isolé et retire les groupes vides', () => {
    const r = repairWorkoutGroups(sets([[0, 2, 'A'], [1, 2, 'A'], [2, 2, 'B'], [3, 1, null]]), [G('A'), G('B'), G('C')]);
    expect(r.groups.map((g) => g.key)).toEqual(['A']);
    expect(r.sets.filter((s) => s.group_key === 'A').length).toBe(4);
    expect(r.sets.filter((s) => s.exercise_order === 2).every((s) => s.group_key === null)).toBe(true);
  });
  it('membres séparés par un déplacement : seul le premier bloc reste groupé', () => {
    const r = repairWorkoutGroups(sets([[0, 1, 'A'], [1, 1, 'A'], [2, 1, null], [3, 1, 'A']]), [G('A')]);
    expect(r.sets.map((s) => s.group_key ?? null)).toEqual(['A', 'A', null, null]);
  });
  it('clé inconnue retirée', () => {
    const r = repairWorkoutGroups(sets([[0, 1, 'Q'], [1, 1, 'Q']]), []);
    expect(r.sets.every((s) => s.group_key === null)).toBe(true);
  });
});
