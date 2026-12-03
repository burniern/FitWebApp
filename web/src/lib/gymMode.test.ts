import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { WorkoutSet } from '@shared/types';
import { mockMatchMedia } from '../test/matchMedia';
import {
  allDone,
  currentSet,
  getGymModePreference,
  GYM_MODE_KEY,
  nextSetId,
  prevSetId,
  setGymModePreference,
  setPosition,
  useGymMode,
} from './gymMode';

const set = (p: Partial<WorkoutSet> & Pick<WorkoutSet, 'id' | 'exercise_order' | 'set_index'>): WorkoutSet => ({
  exercise_id: `ex${p.exercise_order}`,
  reps: 8,
  weight_kg: 60,
  rest_s: 90,
  done: false,
  is_warmup: false,
  completed_at: null,
  ...p,
});

// Ordre volontairement mélangé : la navigation suit exercice puis série.
const SETS: WorkoutSet[] = [
  set({ id: 'b1', exercise_order: 1, set_index: 0 }),
  set({ id: 'a0', exercise_order: 0, set_index: 0, is_warmup: true }),
  set({ id: 'a2', exercise_order: 0, set_index: 2 }),
  set({ id: 'a1', exercise_order: 0, set_index: 1 }),
];

describe('navigation de série en série', () => {
  it('série courante : curseur, sinon première non validée, sinon dernière', () => {
    expect(currentSet(SETS, null)?.id).toBe('a0');
    expect(currentSet(SETS, 'a2')?.id).toBe('a2');
    expect(currentSet(SETS, 'disparue')?.id).toBe('a0');
    const someDone = SETS.map((s) => (s.id === 'a0' || s.id === 'a1' ? { ...s, done: true } : s));
    expect(currentSet(someDone, null)?.id).toBe('a2');
    const all = SETS.map((s) => ({ ...s, done: true }));
    expect(currentSet(all, null)?.id).toBe('b1');
    expect(currentSet([], null)).toBeNull();
  });

  it('suivante / précédente dans l’ordre de la séance', () => {
    expect(nextSetId(SETS, 'a0')).toBe('a1');
    expect(nextSetId(SETS, 'a2')).toBe('b1');
    expect(nextSetId(SETS, 'b1')).toBeNull();
    expect(prevSetId(SETS, 'b1')).toBe('a2');
    expect(prevSetId(SETS, 'a0')).toBeNull();
    expect(nextSetId(SETS, 'inconnue')).toBeNull();
  });

  it('position : exercice n/N, série de travail k/K, échauffement sans numéro', () => {
    expect(setPosition(SETS, 'a0')).toEqual({ exercise: 1, exercises: 2, set: null, sets: 2 });
    expect(setPosition(SETS, 'a2')).toEqual({ exercise: 1, exercises: 2, set: 2, sets: 2 });
    expect(setPosition(SETS, 'b1')).toEqual({ exercise: 2, exercises: 2, set: 1, sets: 1 });
    expect(setPosition(SETS, 'x')).toBeNull();
  });

  it('toutes les séries faites', () => {
    expect(allDone([])).toBe(false);
    expect(allDone(SETS)).toBe(false);
    expect(allDone(SETS.map((s) => ({ ...s, done: true })))).toBe(true);
  });
});

describe('préférence du mode salle', () => {
  let media: ReturnType<typeof mockMatchMedia>;
  beforeEach(() => {
    localStorage.clear();
    media = mockMatchMedia({ width: 390 });
  });
  afterEach(() => media.restore());

  it('proposé sur tablette tant qu’aucun choix n’est mémorisé, jamais imposé', () => {
    const { result } = renderHook(() => useGymMode());
    expect(result.current).toMatchObject({ on: false, suggest: false });
    act(() => {
      media.setMedia({ width: 1180 });
    });
    expect(result.current).toMatchObject({ on: false, suggest: true });
    act(() => result.current.set(false));
    expect(result.current).toMatchObject({ on: false, suggest: false });
    expect(localStorage.getItem(GYM_MODE_KEY)).toBe('off');
  });

  it('mémorise l’activation sur l’appareil', () => {
    const { result } = renderHook(() => useGymMode());
    act(() => result.current.set(true));
    expect(result.current.on).toBe(true);
    expect(getGymModePreference()).toBe('on');
    act(() => setGymModePreference(null));
    expect(result.current.on).toBe(false);
    localStorage.setItem(GYM_MODE_KEY, 'n’importe quoi');
    expect(getGymModePreference()).toBeNull();
  });
});
