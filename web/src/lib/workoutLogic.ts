/**
 * Logique pure de la séance en cours (pré-remplissage, séries, statistiques). Aucune dépendance React / réseau.
 */
import type { LastPerformance, TemplateExercise, Workout, WorkoutSet, WorkoutUpsert } from '@shared/types';
import { volume } from '@shared/training';
import { parseDurationRange } from '@shared/coach';
import i18n from '../i18n';
import { weightText } from './weight';

export const DEFAULT_REST_S = 90;
export const DEFAULT_NEW_EXERCISE_SETS = 3;
export const WEIGHT_STEP_KG = 2.5;

/** Consigne d'un exercice venant du modèle / programme (clé : exercise_id). */
export interface PlanEntry {
  reps?: string;
  rest_s?: number;
  notes?: string;
}

export type LastMap = Record<string, LastPerformance | null | undefined>;

export const newId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
      });

/** Répétitions visées : borne basse de « 8-12 », « 5 » → 5 ; durées (« 30 s ») ou texte → null. */
export function parseTargetReps(reps: string | undefined | null): number | null {
  if (!reps) return null;
  if (/\d\s*(s|sec|min)\b/i.test(reps)) return null;
  const m = /\d+/.exec(reps);
  if (!m) return null;
  const n = Number(m[0]);
  return n > 0 && n <= 1000 ? n : null;
}

/** Durée visée d'une consigne au temps (« 10-30 s » → 10, « 1-2 min » → 60), sinon null (phase 18). */
export function parseTargetDuration(reps: string | undefined | null): number | null {
  return reps ? (parseDurationRange(reps)?.min_s ?? null) : null;
}

/** Valeur d'une série pour l'affichage (« précédent », cible) : répétitions et charge, ou durée. */
export interface SetValue {
  reps: number | null;
  weight_kg: number | null;
  duration_s?: number | null;
}

/** Série de référence de la dernière fois : même index (hors échauffement), sinon dernière série. */
export function pickLastSet(last: LastPerformance | null | undefined, index: number): SetValue | null {
  if (!last || last.sets.length === 0) return null;
  const working = last.sets.filter((s) => !s.is_warmup);
  const list = working.length ? working : last.sets;
  return list[index] ?? list[list.length - 1] ?? null;
}

/** Séries pré-remplies depuis un modèle / jour de programme et les performances précédentes (non validées). */
export function buildSetsFromTemplate(
  template: ReadonlyArray<TemplateExercise>,
  last: LastMap,
  makeId: () => string = newId,
): WorkoutSet[] {
  const sets: WorkoutSet[] = [];
  template.forEach((ex, order) => {
    const target = parseTargetReps(ex.reps);
    const duration = parseTargetDuration(ex.reps);
    const n = Math.max(1, ex.sets);
    for (let i = 0; i < n; i++) {
      const ref = pickLastSet(last[ex.exercise_id], i);
      if (duration !== null) {
        // Exercice au temps (phase 18) : durée cible, ni charge ni répétitions.
        const d = ref?.duration_s ?? duration;
        sets.push({
          id: makeId(),
          exercise_id: ex.exercise_id,
          exercise_order: order,
          set_index: i,
          reps: null,
          weight_kg: null,
          rest_s: ex.rest_s,
          done: false,
          is_warmup: false,
          completed_at: null,
          duration_s: d,
          target_duration_s: d,
        });
        continue;
      }
      sets.push({
        id: makeId(),
        exercise_id: ex.exercise_id,
        exercise_order: order,
        set_index: i,
        reps: target ?? ref?.reps ?? null,
        weight_kg: ref?.weight_kg ?? null,
        rest_s: ex.rest_s,
        done: false,
        is_warmup: false,
        completed_at: null,
      });
    }
  });
  return sets;
}

/** Trie et renumérote (ordre d'exercice compact 0..n, index de série 0..k). */
export function normalizeSets(sets: ReadonlyArray<WorkoutSet>): WorkoutSet[] {
  const sorted = [...sets].sort((a, b) => a.exercise_order - b.exercise_order || a.set_index - b.set_index);
  const orderMap = new Map<number, number>();
  const counters = new Map<number, number>();
  return sorted.map((s) => {
    if (!orderMap.has(s.exercise_order)) orderMap.set(s.exercise_order, orderMap.size);
    const order = orderMap.get(s.exercise_order)!;
    const idx = counters.get(order) ?? 0;
    counters.set(order, idx + 1);
    return s.exercise_order === order && s.set_index === idx ? s : { ...s, exercise_order: order, set_index: idx };
  });
}

export interface ExerciseBlock {
  order: number;
  exercise_id: string;
  sets: WorkoutSet[];
}

/** Regroupe les séries par exercice (dans l'ordre de la séance). */
export function groupByExercise(sets: ReadonlyArray<WorkoutSet>): ExerciseBlock[] {
  const blocks: ExerciseBlock[] = [];
  for (const s of normalizeSets(sets)) {
    let b = blocks[blocks.length - 1];
    if (!b || b.order !== s.exercise_order) {
      b = { order: s.exercise_order, exercise_id: s.exercise_id, sets: [] };
      blocks.push(b);
    }
    b.sets.push(s);
  }
  return blocks;
}

export interface CompleteResult {
  sets: WorkoutSet[];
  /** Repos à lancer (s) si la série vient d'être validée, sinon null. */
  restSeconds: number | null;
}

/**
 * Valide / dévalide une série. À la validation : `done`, `completed_at`, propagation de la charge / des reps
 * vers la série suivante du même exercice si ses champs sont vides, et durée de repos à lancer.
 */
export function toggleSetDone(
  sets: ReadonlyArray<WorkoutSet>,
  setId: string,
  nowIso: string,
  plan: Record<string, PlanEntry> = {},
): CompleteResult {
  const list = normalizeSets(sets);
  const i = list.findIndex((s) => s.id === setId);
  if (i < 0) return { sets: list, restSeconds: null };
  const cur = list[i]!;
  if (cur.done) {
    list[i] = { ...cur, done: false, completed_at: null };
    return { sets: list, restSeconds: null };
  }
  const next = list[i + 1];
  if (isTimedSet(cur)) {
    // Série au temps (phase 18) : la durée tenue (sinon la durée cible) est enregistrée, sans répétitions.
    const duration = cur.duration_s ?? cur.target_duration_s ?? parseTargetDuration(plan[cur.exercise_id]?.reps);
    list[i] = { ...cur, duration_s: duration, done: true, completed_at: nowIso };
    if (next && next.exercise_order === cur.exercise_order && !next.done && next.duration_s == null && duration != null) {
      list[i + 1] = { ...next, duration_s: duration };
    }
  } else {
    let reps = cur.reps;
    if (reps === null) reps = cur.target_reps ?? parseTargetReps(plan[cur.exercise_id]?.reps);
    list[i] = { ...cur, reps, done: true, completed_at: nowIso };
    if (next && next.exercise_order === cur.exercise_order && !next.done) {
      const patch: Partial<WorkoutSet> = {};
      if (next.weight_kg === null && cur.weight_kg !== null) patch.weight_kg = cur.weight_kg;
      if (next.reps === null && reps !== null) patch.reps = reps;
      if (Object.keys(patch).length) list[i + 1] = { ...next, ...patch };
    }
  }
  const rest = cur.rest_s ?? plan[cur.exercise_id]?.rest_s ?? DEFAULT_REST_S;
  return { sets: list, restSeconds: rest > 0 ? rest : null };
}

export function updateSet(sets: ReadonlyArray<WorkoutSet>, setId: string, patch: Partial<WorkoutSet>): WorkoutSet[] {
  return sets.map((s) => (s.id === setId ? { ...s, ...patch } : s));
}

/** Ajoute une série à la fin d'un exercice (reprend charge / reps / repos de la dernière série). */
export function addSet(sets: ReadonlyArray<WorkoutSet>, order: number, makeId: () => string = newId): WorkoutSet[] {
  const list = normalizeSets(sets);
  const ofEx = list.filter((s) => s.exercise_order === order);
  const lastSet = ofEx[ofEx.length - 1];
  if (!lastSet) return list;
  const added: WorkoutSet = {
    id: makeId(),
    exercise_id: lastSet.exercise_id,
    exercise_order: order,
    set_index: ofEx.length,
    reps: lastSet.reps,
    weight_kg: lastSet.weight_kg,
    rest_s: lastSet.rest_s,
    done: false,
    is_warmup: false,
    completed_at: null,
    equipment_id: lastSet.equipment_id ?? null,
    target_reps: lastSet.target_reps ?? null,
    target_weight_kg: lastSet.target_weight_kg ?? null,
    ...(isTimedSet(lastSet) ? { duration_s: lastSet.duration_s ?? lastSet.target_duration_s ?? null, target_duration_s: lastSet.target_duration_s ?? null } : {}),
  };
  return normalizeSets([...list, added]);
}

export function removeSet(sets: ReadonlyArray<WorkoutSet>, setId: string): WorkoutSet[] {
  return normalizeSets(sets.filter((s) => s.id !== setId));
}

export function removeExercise(sets: ReadonlyArray<WorkoutSet>, order: number): WorkoutSet[] {
  return normalizeSets(normalizeSets(sets).filter((s) => s.exercise_order !== order));
}

/** Déplace un exercice d'un cran (dir = -1 vers le haut, +1 vers le bas). */
export function moveExercise(sets: ReadonlyArray<WorkoutSet>, order: number, dir: -1 | 1): WorkoutSet[] {
  const list = normalizeSets(sets);
  const target = order + dir;
  const max = list.reduce((m, s) => Math.max(m, s.exercise_order), -1);
  if (target < 0 || target > max) return list;
  return normalizeSets(
    list.map((s) =>
      s.exercise_order === order
        ? { ...s, exercise_order: target }
        : s.exercise_order === target
          ? { ...s, exercise_order: order }
          : s,
    ),
  );
}

/** Ajoute un exercice en fin de séance, pré-rempli depuis la dernière fois (nombre de séries inclus). */
export function addExercise(
  sets: ReadonlyArray<WorkoutSet>,
  exerciseId: string,
  last: LastPerformance | null | undefined,
  restS: number = DEFAULT_REST_S,
  makeId: () => string = newId,
): WorkoutSet[] {
  const list = normalizeSets(sets);
  const order = list.reduce((m, s) => Math.max(m, s.exercise_order), -1) + 1;
  const working = last?.sets.filter((s) => !s.is_warmup) ?? [];
  const n = working.length || DEFAULT_NEW_EXERCISE_SETS;
  const added: WorkoutSet[] = [];
  for (let i = 0; i < n; i++) {
    const ref = pickLastSet(last, i);
    added.push({
      id: makeId(),
      exercise_id: exerciseId,
      exercise_order: order,
      set_index: i,
      reps: ref?.reps ?? null,
      weight_kg: ref?.weight_kg ?? null,
      rest_s: restS,
      done: false,
      is_warmup: false,
      completed_at: null,
    });
  }
  return [...list, ...added];
}

/** Arrondi à 0,01 kg et plancher à 0. */
export function stepWeight(weight: number | null, delta: number): number {
  return Math.max(0, Math.round(((weight ?? 0) + delta) * 100) / 100);
}

export function stepReps(reps: number | null, delta: number): number {
  return Math.max(0, Math.min(1000, (reps ?? 0) + delta));
}

const kg = (v: number) => weightText(v);

/** Série au temps (phase 18) : durée ou durée cible renseignée. */
export function isTimedSet(s: Pick<WorkoutSet, 'duration_s' | 'target_duration_s'>): boolean {
  return s.duration_s != null || s.target_duration_s != null;
}

/** « 30 s », « 1 min 30 s » (durées des exercices au temps). */
export function formatHold(seconds: number): string {
  const v = Math.max(0, Math.round(seconds));
  const m = Math.floor(v / 60);
  const s = v % 60;
  return m > 0 ? (s > 0 ? `${m} min ${s} s` : `${m} min`) : `${s} s`;
}

/** « 60 kg × 8 », « 8 rép. », « 30 s », « — » (charge dans l'unité de l'utilisateur). */
export function formatSetValue(s: SetValue | null | undefined): string {
  if (s && s.duration_s != null) return formatHold(s.duration_s);
  if (!s || (s.reps === null && s.weight_kg === null)) return '—';
  if (s.weight_kg === null) return i18n.t('training:set.repsOnly', { count: s.reps ?? 0 });
  if (s.reps === null) return kg(s.weight_kg);
  return `${kg(s.weight_kg)} × ${s.reps}`;
}

/** « 3 × 8 à 60 kg » si toutes les séries sont identiques, sinon « 60 kg × 8, 62,5 kg × 6 ». */
export function formatLastPerformance(last: LastPerformance | null | undefined): string | null {
  if (!last || last.sets.length === 0) return null;
  const working = last.sets.filter((s) => !s.is_warmup);
  const list = working.length ? working : last.sets;
  const first = list[0]!;
  if (list.every((s) => s.duration_s != null)) {
    const sameHold = list.every((s) => s.duration_s === first.duration_s);
    return sameHold ? `${list.length} × ${formatHold(first.duration_s!)}` : list.map(formatSetValue).join(', ');
  }
  const same = list.every((s) => s.reps === first.reps && s.weight_kg === first.weight_kg);
  if (same && first.reps !== null) {
    return first.weight_kg !== null
      ? i18n.t('training:set.lastSame', { sets: list.length, reps: first.reps, weight: kg(first.weight_kg) })
      : `${list.length} × ${first.reps}`;
  }
  return list.map(formatSetValue).join(', ');
}

export interface WorkoutStats {
  volume_kg: number;
  done_sets: number;
  pending_sets: number;
  exercise_count: number;
}

export function workoutStats(sets: ReadonlyArray<WorkoutSet>): WorkoutStats {
  const done = sets.filter((s) => s.done);
  return {
    volume_kg: volume(sets),
    done_sets: done.filter((s) => !s.is_warmup).length,
    pending_sets: sets.filter((s) => !s.done).length,
    exercise_count: new Set(sets.map((s) => s.exercise_order)).size,
  };
}

/** Corps `PUT /api/workouts/:id` (nom de repli, notes nettoyées, séries normalisées). */
export function toUpsert(w: Workout): WorkoutUpsert {
  const notes = w.notes?.trim() ? w.notes.trim().slice(0, 2000) : null;
  return {
    id: w.id,
    name: w.name.trim().slice(0, 100) || i18n.t('training:session.defaultName'),
    status: w.status,
    started_at: w.started_at,
    ended_at: w.ended_at,
    template_id: w.template_id,
    program_id: w.program_id,
    program_day_index: w.program_day_index,
    notes,
    location_id: w.location_id ?? null,
    sets: normalizeSets(w.sets),
  };
}

/** Modèle (TemplateExercise[]) à partir des séries de la séance (séries de travail, plage de reps réalisée). */
export function templateFromWorkout(sets: ReadonlyArray<WorkoutSet>, plan: Record<string, PlanEntry> = {}): TemplateExercise[] {
  return groupByExercise(sets).map((b) => {
    const working = b.sets.filter((s) => !s.is_warmup);
    const ref = working.some((s) => s.done) ? working.filter((s) => s.done) : working.length ? working : b.sets;
    const timed = ref.some((s) => isTimedSet(s));
    const values = ref.map((s) => (timed ? (s.duration_s ?? s.target_duration_s ?? null) : s.reps)).filter((r): r is number => r !== null && r > 0);
    const min = values.length ? Math.min(...values) : null;
    const max = values.length ? Math.max(...values) : null;
    const unit = timed ? ' s' : '';
    const fallback = timed ? '20-40 s' : '8-12';
    const repsLabel = plan[b.exercise_id]?.reps ?? (min === null ? fallback : min === max ? `${min}${unit}` : `${min}-${max}${unit}`);
    const rest = b.sets.find((s) => s.rest_s !== null)?.rest_s ?? plan[b.exercise_id]?.rest_s ?? DEFAULT_REST_S;
    return {
      exercise_id: b.exercise_id,
      sets: Math.min(20, Math.max(1, ref.length)),
      reps: repsLabel,
      rest_s: Math.min(900, Math.max(0, rest)),
    };
  });
}
