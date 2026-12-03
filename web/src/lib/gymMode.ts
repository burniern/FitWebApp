/**
 * Mode salle (phase 13) : tablette posée ou fixée en salle, une série à la fois en très gros.
 * - préférence mémorisée sur l'appareil (`on` / `off`), proposée automatiquement sur tablette (≥ 768 px)
 *   tant que l'utilisateur n'a pas choisi ;
 * - navigation de série en série dans l'ordre de la séance (logique pure, testée).
 */
import { useSyncExternalStore } from 'react';
import type { WorkoutSet } from '@shared/types';
import { normalizeSets } from './workoutLogic';

export const GYM_MODE_KEY = 'fitwebapp.gymMode';
/** Largeur à partir de laquelle le mode salle est proposé (tablette). */
export const GYM_MODE_SUGGEST_QUERY = '(min-width: 768px)';

export type GymModePreference = 'on' | 'off' | null;

const listeners = new Set<() => void>();

export function getGymModePreference(): GymModePreference {
  try {
    const v = localStorage.getItem(GYM_MODE_KEY);
    return v === 'on' || v === 'off' ? v : null;
  } catch {
    return null;
  }
}

export function setGymModePreference(v: 'on' | 'off' | null): void {
  try {
    if (v === null) localStorage.removeItem(GYM_MODE_KEY);
    else localStorage.setItem(GYM_MODE_KEY, v);
  } catch {
    /* stockage indisponible : préférence de session seulement */
  }
  listeners.forEach((l) => l());
}

const subscribe = (cb: () => void) => {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => e.key === GYM_MODE_KEY && cb();
  if (typeof window !== 'undefined') window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(cb);
    if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
  };
};

function subscribeMedia(cb: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
  const m = window.matchMedia(GYM_MODE_SUGGEST_QUERY);
  m.addEventListener?.('change', cb);
  return () => m.removeEventListener?.('change', cb);
}
const isTabletWidth = (): boolean =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(GYM_MODE_SUGGEST_QUERY).matches;

/** Mode salle : actif, proposé (tablette, aucun choix mémorisé), et changement de préférence. */
export function useGymMode(): { on: boolean; suggest: boolean; set: (on: boolean) => void } {
  const pref = useSyncExternalStore(subscribe, getGymModePreference, () => null);
  const tablet = useSyncExternalStore(subscribeMedia, isTabletWidth, () => false);
  return { on: pref === 'on', suggest: pref === null && tablet, set: (on) => setGymModePreference(on ? 'on' : 'off') };
}

// ───────────── Navigation de série en série ─────────────

/** Série affichée : celle choisie (si elle existe encore), sinon la première non validée, sinon la dernière. */
export function currentSet(sets: ReadonlyArray<WorkoutSet>, cursor: string | null): WorkoutSet | null {
  const list = normalizeSets(sets);
  if (cursor) {
    const c = list.find((s) => s.id === cursor);
    if (c) return c;
  }
  return list.find((s) => !s.done) ?? list[list.length - 1] ?? null;
}

/** Série suivante dans l'ordre de la séance (null : dernière). */
export function nextSetId(sets: ReadonlyArray<WorkoutSet>, id: string): string | null {
  const list = normalizeSets(sets);
  const i = list.findIndex((s) => s.id === id);
  return i >= 0 ? (list[i + 1]?.id ?? null) : null;
}

/** Série précédente (null : première). */
export function prevSetId(sets: ReadonlyArray<WorkoutSet>, id: string): string | null {
  const list = normalizeSets(sets);
  const i = list.findIndex((s) => s.id === id);
  return i > 0 ? (list[i - 1]?.id ?? null) : null;
}

export interface SetPosition {
  /** Rang de l'exercice (1…n) et nombre d'exercices. */
  exercise: number;
  exercises: number;
  /** Numéro de la série de travail (1…k), null pour un échauffement ; nombre de séries de travail. */
  set: number | null;
  sets: number;
}

/** Position d'une série : « Exercice 2/5 · Série 2 sur 3 ». */
export function setPosition(sets: ReadonlyArray<WorkoutSet>, id: string): SetPosition | null {
  const list = normalizeSets(sets);
  const s = list.find((x) => x.id === id);
  if (!s) return null;
  const exercises = new Set(list.map((x) => x.exercise_order)).size;
  const block = list.filter((x) => x.exercise_order === s.exercise_order);
  const working = block.filter((x) => !x.is_warmup);
  return {
    exercise: s.exercise_order + 1,
    exercises,
    set: s.is_warmup ? null : working.findIndex((x) => x.id === id) + 1,
    sets: working.length,
  };
}

/** Toutes les séries sont validées. */
export const allDone = (sets: ReadonlyArray<WorkoutSet>): boolean => sets.length > 0 && sets.every((s) => s.done);
