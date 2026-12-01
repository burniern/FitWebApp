/** Programmes d'entraînement : dépôt, conversion, import des programmes tout faits. */
import type { Dashboard, ExerciseLevel, Program, ProgramDay, TrainingGoal } from '../../../shared/types';
import { all, get, run, transaction, type Db } from '../db/index';
import { BUILTIN_PROGRAMS, type BuiltinProgram } from '../seed/programs';

export interface ProgramRow {
  id: number;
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

/** Prochain jour du programme actif (le plus récemment modifié), null s'il n'y en a pas. */
export function nextProgramDay(db: Db): Dashboard['next_program_day'] {
  const p = get<{ id: number; name: string; days: string; next_day_index: number }>(
    db,
    'SELECT id, name, days, next_day_index FROM programs WHERE active = 1 ORDER BY updated_at DESC LIMIT 1',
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

export function getProgramRow(db: Db, id: number): ProgramRow | undefined {
  return get<ProgramRow>(db, 'SELECT * FROM programs WHERE id = ?', id);
}

export function listPrograms(db: Db): Program[] {
  return all<ProgramRow>(
    db,
    "SELECT * FROM programs ORDER BY active DESC, CASE source WHEN 'builtin' THEN 1 ELSE 0 END, updated_at DESC, id",
  ).map(rowToProgram);
}

export interface SeedProgramsResult {
  inserted: number;
  updated: number;
}

const definitionOf = (p: Pick<BuiltinProgram, 'name' | 'description' | 'days_per_week' | 'level' | 'goal' | 'days'>) =>
  JSON.stringify([p.name, p.description, p.days_per_week, p.level, p.goal, p.days]);

/**
 * Importe les programmes tout faits (upsert par builtin_key). Un programme existant n'est modifié que si sa
 * définition a changé ; l'état (actif, prochain jour) est conservé (prochain jour ramené à 0 s'il n'existe plus).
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
      const existing = get<ProgramRow>(db, 'SELECT * FROM programs WHERE builtin_key = ?', p.key);
      const days = JSON.stringify(p.days);
      if (!existing) {
        run(
          db,
          `INSERT INTO programs (name, description, source, builtin_key, days_per_week, level, goal, days, active,
             next_day_index, created_at, updated_at) VALUES (?, ?, 'builtin', ?, ?, ?, ?, ?, 0, 0, ?, ?)`,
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
        `UPDATE programs SET name = ?, description = ?, source = 'builtin', days_per_week = ?, level = ?, goal = ?, days = ?,
           next_day_index = CASE WHEN next_day_index < ? THEN next_day_index ELSE 0 END, updated_at = ?
         WHERE id = ?`,
        p.name,
        p.description,
        p.days_per_week,
        p.level,
        p.goal,
        days,
        p.days.length,
        nowIso,
        existing.id,
      );
      updated++;
    }
  });
  return { inserted, updated };
}
