/** Programmes d'entraînement : dépôt, conversion, import des programmes tout faits. */
import type { Dashboard, ExerciseLevel, Program, ProgramDay, TrainingGoal } from '../../../shared/types';
import { all, get, run, transaction, type Db } from '../db/index';
import { BUILTIN_PROGRAMS, type BuiltinProgram } from '../seed/programs';

/** Programme vu par un utilisateur : `active` et `next_day_index` viennent de user_program_state. */
export interface ProgramRow {
  id: number;
  /** NULL : programme tout fait (catalogue) ; propriétaire d'un programme ai/custom. */
  user_id: number | null;
  name: string;
  description: string;
  source: 'builtin' | 'ai' | 'custom';
  builtin_key: string | null;
  days_per_week: number;
  level: string | null;
  goal: string | null;
  days: string;
  active: number;
  next_day_index: number;
  created_at: string;
  updated_at: string;
}

export function parseDays(json: string): ProgramDay[] {
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) ? (v as ProgramDay[]) : [];
  } catch {
    return [];
  }
}

/** Sélection des programmes vus par un utilisateur. Paramètres : userId (état), puis ceux du WHERE. */
const PROGRAM_SELECT = `SELECT p.*, COALESCE(st.active, 0) AS active, COALESCE(st.next_day_index, 0) AS next_day_index
  FROM programs p LEFT JOIN user_program_state st ON st.program_id = p.id AND st.user_id = ?`;
/** Visibilité : programmes tout faits ou programmes de l'utilisateur. Un paramètre : userId. */
const PROGRAM_VISIBLE = '(p.user_id IS NULL OR p.user_id = ?)';

/** Prochain jour du programme actif de l'utilisateur, null s'il n'y en a pas. */
export function nextProgramDay(db: Db, userId: number): Dashboard['next_program_day'] {
  const p = get<{ id: number; name: string; days: string; next_day_index: number }>(
    db,
    `SELECT p.id, p.name, p.days, st.next_day_index FROM user_program_state st JOIN programs p ON p.id = st.program_id
      WHERE st.user_id = ? AND st.active = 1 AND ${PROGRAM_VISIBLE} LIMIT 1`,
    userId,
    userId,
  );
  if (!p) return null;
  const days = parseDays(p.days);
  if (days.length === 0) return null;
  const idx = ((p.next_day_index % days.length) + days.length) % days.length;
  return { program_id: p.id, program_name: p.name, day_index: idx, day_name: days[idx]?.name ?? `Jour ${idx + 1}` };
}

export function rowToProgram(r: ProgramRow): Program {
  const days = parseDays(r.days);
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    source: r.source,
    days_per_week: r.days_per_week,
    level: (r.level ?? 'beginner') as ExerciseLevel,
    goal: (r.goal ?? 'general') as TrainingGoal,
    days,
    active: r.active === 1,
    next_day_index: days.length ? r.next_day_index % days.length : 0,
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

/** Programme visible par l'utilisateur (tout fait ou à lui) avec son état, undefined sinon. */
export function getProgramRow(db: Db, userId: number, id: number): ProgramRow | undefined {
  return get<ProgramRow>(db, `${PROGRAM_SELECT} WHERE p.id = ? AND ${PROGRAM_VISIBLE}`, userId, id, userId);
}

export function listPrograms(db: Db, userId: number): Program[] {
  return all<ProgramRow>(
    db,
    `${PROGRAM_SELECT} WHERE ${PROGRAM_VISIBLE}
      ORDER BY active DESC, CASE p.source WHEN 'builtin' THEN 1 ELSE 0 END, p.updated_at DESC, p.id`,
    userId,
    userId,
  ).map(rowToProgram);
}

/** Active un programme pour l'utilisateur (un seul actif) en repartant du premier jour. */
export function activateProgram(db: Db, userId: number, programId: number, nowIso: string): void {
  transaction(db, () => {
    run(
      db,
      'UPDATE user_program_state SET active = 0, updated_at = ? WHERE user_id = ? AND active = 1 AND program_id <> ?',
      nowIso,
      userId,
      programId,
    );
    run(
      db,
      `INSERT INTO user_program_state (user_id, program_id, active, next_day_index, updated_at) VALUES (?, ?, 1, 0, ?)
       ON CONFLICT(user_id, program_id) DO UPDATE SET active = 1, next_day_index = 0, updated_at = excluded.updated_at`,
      userId,
      programId,
      nowIso,
    );
  });
}

export function deactivateProgram(db: Db, userId: number, programId: number, nowIso: string): void {
  run(
    db,
    'UPDATE user_program_state SET active = 0, updated_at = ? WHERE user_id = ? AND program_id = ?',
    nowIso,
    userId,
    programId,
  );
}

/** Fait avancer la rotation d'un programme pour l'utilisateur (prochain jour = `nextIndex`). */
export function advanceProgram(db: Db, userId: number, programId: number, nextIndex: number, nowIso: string): void {
  run(
    db,
    `INSERT INTO user_program_state (user_id, program_id, active, next_day_index, updated_at) VALUES (?, ?, 0, ?, ?)
     ON CONFLICT(user_id, program_id) DO UPDATE SET next_day_index = excluded.next_day_index, updated_at = excluded.updated_at`,
    userId,
    programId,
    nextIndex,
    nowIso,
  );
}

/** Après modification des jours d'un programme : rotation ramenée à 0 si le prochain jour n'existe plus. */
export function clampProgramState(db: Db, programId: number, dayCount: number): void {
  run(db, 'UPDATE user_program_state SET next_day_index = 0 WHERE program_id = ? AND next_day_index >= ?', programId, dayCount);
}

export interface SeedProgramsResult {
  inserted: number;
  updated: number;
}

const definitionOf = (p: Pick<BuiltinProgram, 'name' | 'description' | 'days_per_week' | 'level' | 'goal' | 'days'>) =>
  JSON.stringify([p.name, p.description, p.days_per_week, p.level, p.goal, p.days]);

/**
 * Importe les programmes tout faits (upsert par builtin_key). Un programme existant n'est modifié que si sa
 * définition a changé ; l'état des utilisateurs (actif, prochain jour) est conservé (prochain jour ramené à 0
 * s'il n'existe plus).
 */
export function seedPrograms(
  db: Db,
  nowIso: string,
  programs: readonly BuiltinProgram[] = BUILTIN_PROGRAMS,
): SeedProgramsResult {
  let inserted = 0;
  let updated = 0;
  transaction(db, () => {
    for (const p of programs) {
      const existing = get<Omit<ProgramRow, 'active' | 'next_day_index'>>(
        db,
        'SELECT * FROM programs WHERE builtin_key = ?',
        p.key,
      );
      const days = JSON.stringify(p.days);
      if (!existing) {
        run(
          db,
          `INSERT INTO programs (user_id, name, description, source, builtin_key, days_per_week, level, goal, days,
             created_at, updated_at) VALUES (NULL, ?, ?, 'builtin', ?, ?, ?, ?, ?, ?, ?)`,
          p.name,
          p.description,
          p.key,
          p.days_per_week,
          p.level,
          p.goal,
          days,
          nowIso,
          nowIso,
        );
        inserted++;
        continue;
      }
      const current = definitionOf({
        name: existing.name,
        description: existing.description,
        days_per_week: existing.days_per_week,
        level: existing.level as ExerciseLevel,
        goal: existing.goal as TrainingGoal,
        days: parseDays(existing.days),
      });
      if (current === definitionOf(p) && existing.source === 'builtin') continue;
      run(
        db,
        `UPDATE programs SET name = ?, description = ?, source = 'builtin', user_id = NULL, days_per_week = ?, level = ?,
           goal = ?, days = ?, updated_at = ?
         WHERE id = ?`,
        p.name,
        p.description,
        p.days_per_week,
        p.level,
        p.goal,
        days,
        nowIso,
        existing.id,
      );
      clampProgramState(db, existing.id, p.days.length);
      updated++;
    }
  });
  return { inserted, updated };
}
