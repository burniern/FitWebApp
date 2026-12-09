/** Séances : dépôt, résumés, statistiques par exercice (dernière fois, progression, records). */
import type {
  ExerciseGroup,
  ExerciseHistoryPage,
  ExerciseHistorySession,
  ExerciseProgress,
  FinishWorkoutResponse,
  LastPerformance,
  PersonalRecord,
  Workout,
  WorkoutSet,
  WorkoutSummary,
} from '../../../shared/types';
import { epley1RM, isBodyweightRepSet, isHoldSet, isWorkingSet, volume } from '../../../shared/training';
import { all, get, type Db } from '../db/index';
import { exerciseNames } from './exercises';

export interface WorkoutRow {
  id: string;
  user_id: number;
  name: string;
  status: 'active' | 'done';
  started_at: string;
  ended_at: string | null;
  template_id: number | null;
  program_id: number | null;
  program_day_index: number | null;
  notes: string | null;
  updated_at: string;
  new_records: number;
  program_advanced: number;
  location_id: number | null;
  /** Phase 20 (migration 020) : JSON ExerciseGroup[] ou NULL. */
  groups?: string | null;
}

export interface SetRow {
  id: string;
  workout_id: string;
  user_id: number;
  exercise_id: string;
  exercise_order: number;
  set_index: number;
  reps: number | null;
  weight_kg: number | null;
  rest_s: number | null;
  done: number;
  is_warmup: number;
  completed_at: string | null;
  equipment_id: number | null;
  target_reps: number | null;
  target_weight_kg: number | null;
  duration_s?: number | null;
  target_duration_s?: number | null;
  group_key?: string | null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function rowToSet(r: SetRow): WorkoutSet {
  return {
    id: r.id,
    exercise_id: r.exercise_id,
    exercise_order: r.exercise_order,
    set_index: r.set_index,
    reps: r.reps,
    weight_kg: r.weight_kg,
    rest_s: r.rest_s,
    done: r.done === 1,
    is_warmup: r.is_warmup === 1,
    completed_at: r.completed_at,
    equipment_id: r.equipment_id,
    target_reps: r.target_reps,
    target_weight_kg: r.target_weight_kg,
    duration_s: r.duration_s ?? null,
    target_duration_s: r.target_duration_s ?? null,
    group_key: r.group_key ?? null,
  };
}

/** Groupes (supersets / circuits) d'une séance, [] si aucun ou JSON illisible. */
export function parseGroups(json: string | null | undefined): ExerciseGroup[] {
  if (!json) return [];
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) ? (v as ExerciseGroup[]) : [];
  } catch {
    return [];
  }
}

/** Séance de l'utilisateur, undefined si absente ou appartenant à un autre utilisateur. */
export function getWorkoutRow(db: Db, userId: number, id: string): WorkoutRow | undefined {
  return get<WorkoutRow>(db, 'SELECT * FROM workouts WHERE id = ? AND user_id = ?', id, userId);
}

/** Propriétaire d'une séance quel qu'il soit (contrôle du PUT idempotent : jamais d'écrasement chez autrui). */
export function workoutOwner(db: Db, id: string): number | undefined {
  return get<{ user_id: number }>(db, 'SELECT user_id FROM workouts WHERE id = ?', id)?.user_id;
}

export function loadWorkout(db: Db, userId: number, id: string): Workout | null {
  const w = getWorkoutRow(db, userId, id);
  if (!w) return null;
  const sets = all<SetRow>(
    db,
    'SELECT * FROM workout_sets WHERE workout_id = ? AND user_id = ? ORDER BY exercise_order, set_index, id',
    id,
    userId,
  ).map(rowToSet);
  return {
    id: w.id,
    name: w.name,
    status: w.status,
    started_at: w.started_at,
    ended_at: w.ended_at,
    template_id: w.template_id,
    program_id: w.program_id,
    program_day_index: w.program_day_index,
    notes: w.notes,
    location_id: w.location_id,
    groups: parseGroups(w.groups),
    sets,
    updated_at: w.updated_at,
  };
}

/** Résumé d'une séance (séries de travail faites et volume, hors échauffement ; durée). */
export function workoutSummary(db: Db, w: WorkoutRow): WorkoutSummary {
  const s = get<{ exercise_count: number; set_count: number | null; volume_kg: number | null }>(
    db,
    `SELECT COUNT(DISTINCT exercise_id) AS exercise_count,
            SUM(CASE WHEN done = 1 AND is_warmup = 0 THEN 1 ELSE 0 END) AS set_count,
            SUM(CASE WHEN done = 1 AND is_warmup = 0 THEN COALESCE(reps, 0) * COALESCE(weight_kg, 0) ELSE 0 END) AS volume_kg
       FROM workout_sets WHERE workout_id = ? AND user_id = ?`,
    w.id,
    w.user_id,
  );
  const start = Date.parse(w.started_at);
  const end = w.ended_at ? Date.parse(w.ended_at) : NaN;
  return {
    id: w.id,
    name: w.name,
    status: w.status,
    started_at: w.started_at,
    ended_at: w.ended_at,
    duration_s: Number.isFinite(start) && Number.isFinite(end) ? Math.max(0, Math.round((end - start) / 1000)) : null,
    exercise_count: s?.exercise_count ?? 0,
    set_count: s?.set_count ?? 0,
    volume_kg: r2(s?.volume_kg ?? 0),
    new_records: w.new_records ?? 0,
  };
}

// ───────────── Statistiques par exercice ─────────────

interface StatSetRow {
  workout_id: string;
  started_at: string;
  exercise_id: string;
  reps: number | null;
  weight_kg: number | null;
  is_warmup: number;
  duration_s?: number | null;
}

/** Bilan d'un exercice dans une séance (séries faites, hors échauffement). */
export interface SessionStats {
  workout_id: string;
  date: string;
  exercise_id: string;
  best_weight_kg: number;
  best_weight_reps: number;
  best_e1rm_kg: number;
  volume_kg: number;
  sets: number;
  /** Phase 20 : meilleure série sans charge (répétitions) et plus longue durée tenue (0 : aucune). */
  best_reps: number;
  best_duration_s: number;
}

/** Séries faites des séances terminées de l'utilisateur, triées chronologiquement (filtrables par exercice). */
function doneSets(db: Db, userId: number, exerciseId?: string, equipmentId?: number): StatSetRow[] {
  const eq = exerciseId && equipmentId !== undefined;
  return all<StatSetRow>(
    db,
    `SELECT s.workout_id, w.started_at, s.exercise_id, s.reps, s.weight_kg, s.is_warmup, s.duration_s
       FROM workout_sets s JOIN workouts w ON w.id = s.workout_id
      WHERE w.user_id = ? AND s.user_id = ? AND w.status = 'done' AND s.done = 1 ${exerciseId ? 'AND s.exercise_id = ?' : ''}
        ${eq ? 'AND s.equipment_id = ?' : ''}
      ORDER BY w.started_at, w.id, s.exercise_order, s.set_index`,
    userId,
    userId,
    ...(exerciseId ? [exerciseId] : []),
    ...(eq ? [equipmentId] : []),
  );
}

/**
 * Agrège des séries par (séance, exercice), dans l'ordre chronologique. Seules les séances avec ≥ 1 série comptée :
 * série de travail en charge, série au poids du corps (répétitions sans charge) ou série tenue (phase 20).
 */
export function aggregateSessions(rows: StatSetRow[]): SessionStats[] {
  const map = new Map<string, SessionStats>();
  for (const r of rows) {
    const set = { reps: r.reps, weight_kg: r.weight_kg, is_warmup: r.is_warmup === 1, duration_s: r.duration_s ?? null };
    const working = isWorkingSet(set);
    const bodyweight = isBodyweightRepSet(set);
    const hold = isHoldSet(set);
    if (!working && !bodyweight && !hold) continue;
    const key = `${r.workout_id}\u0000${r.exercise_id}`;
    let s = map.get(key);
    if (!s) {
      s = {
        workout_id: r.workout_id,
        date: r.started_at,
        exercise_id: r.exercise_id,
        best_weight_kg: 0,
        best_weight_reps: 0,
        best_e1rm_kg: 0,
        volume_kg: 0,
        sets: 0,
        best_reps: 0,
        best_duration_s: 0,
      };
      map.set(key, s);
    }
    s.sets++;
    if (bodyweight) s.best_reps = Math.max(s.best_reps, r.reps!);
    if (hold) s.best_duration_s = Math.max(s.best_duration_s, r.duration_s!);
    if (!working) continue;
    const w = r.weight_kg!;
    const reps = r.reps!;
    s.volume_kg = r2(s.volume_kg + volume([set]));
    if (w > s.best_weight_kg || (w === s.best_weight_kg && reps > s.best_weight_reps)) {
      s.best_weight_kg = w;
      s.best_weight_reps = reps;
    }
    s.best_e1rm_kg = Math.max(s.best_e1rm_kg, r2(epley1RM(w, reps)));
  }
  return [...map.values()];
}

/** Records d'un exercice à partir de ses séances (chronologiques). null si aucune charge enregistrée. */
export function recordFromSessions(exerciseId: string, name: string, sessions: SessionStats[]): PersonalRecord | null {
  let rec: PersonalRecord | null = null;
  for (const s of sessions) {
    if (!rec) {
      rec = {
        exercise_id: exerciseId,
        exercise_name: name,
        max_weight_kg: s.best_weight_kg,
        max_weight_reps: s.best_weight_reps,
        max_weight_date: s.date,
        best_e1rm_kg: s.best_e1rm_kg,
        best_e1rm_date: s.date,
        best_volume_kg: s.volume_kg,
        best_volume_date: s.date,
        max_reps: s.best_reps > 0 ? s.best_reps : null,
        max_reps_date: s.best_reps > 0 ? s.date : null,
        max_duration_s: s.best_duration_s > 0 ? s.best_duration_s : null,
        max_duration_date: s.best_duration_s > 0 ? s.date : null,
      };
      continue;
    }
    if (s.best_reps > (rec.max_reps ?? 0)) {
      rec.max_reps = s.best_reps;
      rec.max_reps_date = s.date;
    }
    if (s.best_duration_s > (rec.max_duration_s ?? 0)) {
      rec.max_duration_s = s.best_duration_s;
      rec.max_duration_date = s.date;
    }
    if (
      s.best_weight_kg > rec.max_weight_kg ||
      (s.best_weight_kg === rec.max_weight_kg && s.best_weight_reps > rec.max_weight_reps)
    ) {
      rec.max_weight_kg = s.best_weight_kg;
      rec.max_weight_reps = s.best_weight_reps;
      rec.max_weight_date = s.date;
    }
    if (s.best_e1rm_kg > rec.best_e1rm_kg) {
      rec.best_e1rm_kg = s.best_e1rm_kg;
      rec.best_e1rm_date = s.date;
    }
    if (s.volume_kg > rec.best_volume_kg) {
      rec.best_volume_kg = s.volume_kg;
      rec.best_volume_date = s.date;
    }
  }
  if (!rec || (rec.max_weight_kg <= 0 && rec.best_volume_kg <= 0 && !rec.max_reps && !rec.max_duration_s)) return null;
  return rec;
}

/** GET /api/exercises/:id/progress (?equipment_id= : séries faites avec cet équipement uniquement). */
export function exerciseProgress(db: Db, userId: number, exerciseId: string, name: string, equipmentId?: number): ExerciseProgress {
  const sessions = aggregateSessions(doneSets(db, userId, exerciseId, equipmentId));
  return {
    exercise_id: exerciseId,
    ...(equipmentId !== undefined ? { equipment_id: equipmentId } : {}),
    sessions: sessions.map((s) => ({
      workout_id: s.workout_id,
      date: s.date,
      best_weight_kg: s.best_weight_kg,
      best_e1rm_kg: s.best_e1rm_kg,
      volume_kg: s.volume_kg,
      sets: s.sets,
      best_reps: s.best_reps > 0 ? s.best_reps : null,
      best_duration_s: s.best_duration_s > 0 ? s.best_duration_s : null,
    })),
    records: recordFromSessions(exerciseId, name, sessions),
  };
}

/** GET /api/records : records de tous les exercices pratiqués (tri par nom). */
export function allRecords(db: Db, userId: number): PersonalRecord[] {
  const sessions = aggregateSessions(doneSets(db, userId));
  const byExercise = new Map<string, SessionStats[]>();
  for (const s of sessions) {
    const list = byExercise.get(s.exercise_id) ?? [];
    list.push(s);
    byExercise.set(s.exercise_id, list);
  }
  const names = exerciseNames(db, userId, [...byExercise.keys()]);
  const out: PersonalRecord[] = [];
  for (const [id, list] of byExercise) {
    const rec = recordFromSessions(id, names.get(id) ?? id, list);
    if (rec) out.push(rec);
  }
  return out.sort((a, b) => a.exercise_name.localeCompare(b.exercise_name, 'fr'));
}

/**
 * GET /api/exercises/:id/last : séries faites lors de la dernière séance terminée contenant l'exercice.
 * Avec `equipmentId` : dernière séance faite avec cet équipement (séries de cet équipement), repli sur la dernière
 * séance de l'exercice (`equipment_match: false`).
 */
export function lastPerformance(db: Db, userId: number, exerciseId: string, equipmentId?: number): LastPerformance | null {
  const find = (withEquipment: boolean) =>
    get<{ id: string; started_at: string }>(
      db,
      `SELECT w.id, w.started_at FROM workouts w
        WHERE w.user_id = ? AND w.status = 'done'
          AND EXISTS (SELECT 1 FROM workout_sets s WHERE s.workout_id = w.id AND s.user_id = w.user_id AND s.exercise_id = ?
                      AND s.done = 1 ${withEquipment ? 'AND s.equipment_id = ?' : ''})
        ORDER BY w.started_at DESC, w.id DESC LIMIT 1`,
      userId,
      exerciseId,
      ...(withEquipment ? [equipmentId!] : []),
    );
  const byEquipment = equipmentId !== undefined ? find(true) : undefined;
  const w = byEquipment ?? find(false);
  if (!w) return null;
  const sets = all<{ reps: number | null; weight_kg: number | null; is_warmup: number; equipment_id: number | null; duration_s: number | null }>(
    db,
    `SELECT reps, weight_kg, is_warmup, equipment_id, duration_s FROM workout_sets
      WHERE workout_id = ? AND user_id = ? AND exercise_id = ? AND done = 1 ${byEquipment ? 'AND equipment_id = ?' : ''}
      ORDER BY exercise_order, set_index`,
    w.id,
    userId,
    exerciseId,
    ...(byEquipment ? [equipmentId!] : []),
  );
  return {
    workout_id: w.id,
    date: w.started_at,
    sets: sets.map((s) => ({
      reps: s.reps,
      weight_kg: s.weight_kg,
      is_warmup: s.is_warmup === 1,
      equipment_id: s.equipment_id,
      ...(s.duration_s !== null ? { duration_s: s.duration_s } : {}),
    })),
    ...(equipmentId !== undefined ? { equipment_match: byEquipment !== undefined } : {}),
  };
}

/**
 * Records battus par une séance : pour chaque exercice, comparaison aux séances terminées antérieures
 * (début strictement antérieur). Un exercice jamais pratiqué auparavant ne compte pas de record.
 */
export function recordsBeaten(db: Db, w: WorkoutRow): FinishWorkoutResponse['records'] {
  const current = aggregateSessions(
    all<StatSetRow>(
      db,
      `SELECT s.workout_id, ? AS started_at, s.exercise_id, s.reps, s.weight_kg, s.is_warmup, s.duration_s
         FROM workout_sets s WHERE s.workout_id = ? AND s.user_id = ? AND s.done = 1
        ORDER BY s.exercise_order, s.set_index`,
      w.started_at,
      w.id,
      w.user_id,
    ),
  );
  if (current.length === 0) return [];
  const ids = [...new Set(current.map((c) => c.exercise_id))];
  const previous = aggregateSessions(
    all<StatSetRow>(
      db,
      `SELECT s.workout_id, x.started_at, s.exercise_id, s.reps, s.weight_kg, s.is_warmup, s.duration_s
         FROM workout_sets s JOIN workouts x ON x.id = s.workout_id
        WHERE x.user_id = ? AND s.user_id = ? AND x.status = 'done' AND s.done = 1 AND x.id <> ? AND x.started_at < ?
          AND s.exercise_id IN (${ids.map(() => '?').join(',')})`,
      w.user_id,
      w.user_id,
      w.id,
      w.started_at,
      ...ids,
    ),
  );
  const best = new Map<string, { weight: number; e1rm: number; volume: number; reps: number; duration: number }>();
  for (const p of previous) {
    const b = best.get(p.exercise_id) ?? { weight: 0, e1rm: 0, volume: 0, reps: 0, duration: 0 };
    b.weight = Math.max(b.weight, p.best_weight_kg);
    b.e1rm = Math.max(b.e1rm, p.best_e1rm_kg);
    b.volume = Math.max(b.volume, p.volume_kg);
    b.reps = Math.max(b.reps, p.best_reps);
    b.duration = Math.max(b.duration, p.best_duration_s);
    best.set(p.exercise_id, b);
  }
  const names = exerciseNames(db, w.user_id, ids);
  const out: FinishWorkoutResponse['records'] = [];
  for (const c of current) {
    const b = best.get(c.exercise_id);
    if (!b) continue;
    const name = names.get(c.exercise_id) ?? c.exercise_id;
    if (b.weight > 0 && c.best_weight_kg > b.weight) {
      out.push({ exercise_id: c.exercise_id, exercise_name: name, kind: 'weight', value: c.best_weight_kg });
    }
    if (b.e1rm > 0 && c.best_e1rm_kg > b.e1rm) {
      out.push({ exercise_id: c.exercise_id, exercise_name: name, kind: 'e1rm', value: c.best_e1rm_kg });
    }
    if (b.volume > 0 && c.volume_kg > b.volume) {
      out.push({ exercise_id: c.exercise_id, exercise_name: name, kind: 'volume', value: c.volume_kg });
    }
    // Phase 20 : records au poids du corps (répétitions sans charge, durée tenue).
    if (b.reps > 0 && c.best_reps > b.reps) {
      out.push({ exercise_id: c.exercise_id, exercise_name: name, kind: 'reps', value: c.best_reps });
    }
    if (b.duration > 0 && c.best_duration_s > b.duration) {
      out.push({ exercise_id: c.exercise_id, exercise_name: name, kind: 'duration', value: c.best_duration_s });
    }
  }
  return out;
}

/**
 * GET /api/exercises/:id/history : séances terminées contenant l'exercice, série par série (charge × répétitions,
 * échauffement, cibles du coach), avec lieu et équipements ; de la plus récente à la plus ancienne, paginées par
 * date de début (`before` exclusif). Toutes les jointures sont filtrées par l'utilisateur.
 */
export function exerciseHistory(
  db: Db,
  userId: number,
  exerciseId: string,
  opts: { equipmentId?: number; limit: number; before?: string },
): ExerciseHistoryPage {
  const eq = opts.equipmentId !== undefined;
  const workouts = all<{ id: string; name: string; started_at: string; location_id: number | null; location_name: string | null }>(
    db,
    `SELECT w.id, w.name, w.started_at, l.id AS location_id, l.name AS location_name
       FROM workouts w LEFT JOIN gym_locations l ON l.id = w.location_id AND l.user_id = w.user_id
      WHERE w.user_id = ? AND w.status = 'done' ${opts.before ? 'AND w.started_at < ?' : ''}
        AND EXISTS (SELECT 1 FROM workout_sets s WHERE s.workout_id = w.id AND s.user_id = w.user_id AND s.exercise_id = ?
                    AND s.done = 1 ${eq ? 'AND s.equipment_id = ?' : ''})
      ORDER BY w.started_at DESC, w.id DESC LIMIT ?`,
    userId,
    ...(opts.before ? [opts.before] : []),
    exerciseId,
    ...(eq ? [opts.equipmentId!] : []),
    opts.limit + 1,
  );
  const page = workouts.slice(0, opts.limit);
  const sets = page.length
    ? all<{
        workout_id: string;
        reps: number | null;
        weight_kg: number | null;
        is_warmup: number;
        equipment_id: number | null;
        target_reps: number | null;
        target_weight_kg: number | null;
        duration_s: number | null;
        target_duration_s: number | null;
        eq_name: string | null;
        eq_kind: ExerciseHistorySession['equipment'][number]['kind'] | null;
      }>(
        db,
        `SELECT s.workout_id, s.reps, s.weight_kg, s.is_warmup, e.id AS equipment_id, s.target_reps, s.target_weight_kg,
                s.duration_s, s.target_duration_s, e.name AS eq_name, e.kind AS eq_kind
           FROM workout_sets s LEFT JOIN gym_equipment e ON e.id = s.equipment_id AND e.user_id = s.user_id
          WHERE s.user_id = ? AND s.exercise_id = ? AND s.done = 1 ${eq ? 'AND s.equipment_id = ?' : ''}
            AND s.workout_id IN (${page.map(() => '?').join(',')})
          ORDER BY s.workout_id, s.exercise_order, s.set_index`,
        userId,
        exerciseId,
        ...(eq ? [opts.equipmentId!] : []),
        ...page.map((w) => w.id),
      )
    : [];
  const sessions: ExerciseHistorySession[] = page.map((w) => {
    const mine = sets.filter((s) => s.workout_id === w.id);
    const equipment: ExerciseHistorySession['equipment'] = [];
    for (const s of mine) {
      if (s.equipment_id !== null && s.eq_name !== null && s.eq_kind !== null && !equipment.some((e) => e.id === s.equipment_id)) {
        equipment.push({ id: s.equipment_id, name: s.eq_name, kind: s.eq_kind });
      }
    }
    return {
      workout_id: w.id,
      workout_name: w.name,
      date: w.started_at,
      location: w.location_id !== null && w.location_name !== null ? { id: w.location_id, name: w.location_name } : null,
      equipment,
      sets: mine.map((s, i) => ({
        set_index: i,
        reps: s.reps,
        weight_kg: s.weight_kg,
        is_warmup: s.is_warmup === 1,
        equipment_id: s.equipment_id,
        target_reps: s.target_reps,
        target_weight_kg: s.target_weight_kg,
        duration_s: s.duration_s,
        target_duration_s: s.target_duration_s,
      })),
    };
  });
  return {
    exercise_id: exerciseId,
    equipment_id: opts.equipmentId ?? null,
    sessions,
    next_before: workouts.length > opts.limit ? page[page.length - 1]!.started_at : null,
  };
}
