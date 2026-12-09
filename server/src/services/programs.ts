/** Programmes d'entraînement : dépôt, conversion, import des programmes tout faits. */
import type { AppLocale, Dashboard, ExerciseLevel, Program, ProgramDay, TrainingGoal } from '../../../shared/types';
import { normalizeTemplateGroups } from '../../../shared/groups';
import { all, get, run, transaction, type Db } from '../db/index';
import { BUILTIN_PROGRAMS, type BuiltinProgram } from '../seed/programs';
import { BUILTIN_NOTE_TEXTS, BUILTIN_PROGRAM_TEXTS } from '../seed/programsI18n';
import { userLocale } from './preferences';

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
  /** Phase 18 (migration 016) : programme doux (seniors). */
  gentle?: number;
  /** Phase 20 (migration 020) : programme à la maison, sans matériel. */
  home?: number;
}

/**
 * Jours tels qu'enregistrés (phase 20) : groupes normalisés (séries des membres = tours, groupes vides retirés) ;
 * pas de clé `groups` pour un jour sans superset ni circuit.
 */
export function storedDays(days: ReadonlyArray<ProgramDay>): ProgramDay[] {
  return days.map((d) => {
    const { exercises, groups } = normalizeTemplateGroups(d.exercises, d.groups ?? []);
    return groups.length ? { name: d.name, exercises, groups } : { name: d.name, exercises };
  });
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

const DAY_FALLBACK: Readonly<Record<AppLocale, string>> = { fr: 'Jour {n}', de: 'Tag {n}', it: 'Giorno {n}', en: 'Day {n}' };
const dayFallback = (lang: AppLocale, idx: number) => DAY_FALLBACK[lang].replace('{n}', String(idx + 1));

/**
 * Textes d'un programme dans la langue de l'utilisateur : traduction des programmes tout faits (`seed/programsI18n.ts`)
 * — nom, description, noms des séances et notes des exercices ; les programmes IA et personnels restent tels quels.
 */
export function localizeProgramTexts(
  r: Pick<ProgramRow, 'source' | 'builtin_key' | 'name' | 'description'>,
  days: ProgramDay[],
  lang: AppLocale,
): { name: string; description: string; days: ProgramDay[] } {
  const t = r.source === 'builtin' && r.builtin_key && lang !== 'fr' ? BUILTIN_PROGRAM_TEXTS[r.builtin_key]?.[lang] : undefined;
  if (!t || lang === 'fr') return { name: r.name, description: r.description, days };
  return {
    name: t.name,
    description: t.description,
    days: days.map((d, i) => ({
      ...d,
      name: t.days[i] ?? d.name,
      exercises: d.exercises.map((e) => {
        const note = e.notes ? BUILTIN_NOTE_TEXTS[e.notes]?.[lang] : undefined;
        return note ? { ...e, notes: note } : e;
      }),
    })),
  };
}

/** Prochain jour du programme actif de l'utilisateur (textes dans sa langue), null s'il n'y en a pas. */
export function nextProgramDay(db: Db, userId: number): Dashboard['next_program_day'] {
  const p = get<Pick<ProgramRow, 'id' | 'name' | 'description' | 'source' | 'builtin_key' | 'days' | 'next_day_index'>>(
    db,
    `SELECT p.id, p.name, p.description, p.source, p.builtin_key, p.days, st.next_day_index
       FROM user_program_state st JOIN programs p ON p.id = st.program_id
      WHERE st.user_id = ? AND st.active = 1 AND ${PROGRAM_VISIBLE} LIMIT 1`,
    userId,
    userId,
  );
  if (!p) return null;
  const lang = userLocale(db, userId);
  const texts = localizeProgramTexts(p, parseDays(p.days), lang);
  const days = texts.days;
  if (days.length === 0) return null;
  const idx = ((p.next_day_index % days.length) + days.length) % days.length;
  return { program_id: p.id, program_name: texts.name, day_index: idx, day_name: days[idx]?.name ?? dayFallback(lang, idx) };
}

export function rowToProgram(r: ProgramRow, lang: AppLocale = 'fr'): Program {
  const texts = localizeProgramTexts(r, parseDays(r.days), lang);
  const days = texts.days;
  return {
    id: r.id,
    name: texts.name,
    description: texts.description,
    source: r.source,
    days_per_week: r.days_per_week,
    level: (r.level ?? 'beginner') as ExerciseLevel,
    goal: (r.goal ?? 'general') as TrainingGoal,
    days,
    active: r.active === 1,
    next_day_index: days.length ? r.next_day_index % days.length : 0,
    gentle: r.gentle === 1,
    home: r.home === 1,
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
  ).map((r) => rowToProgram(r, userLocale(db, userId)));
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

const definitionOf = (p: Pick<BuiltinProgram, 'name' | 'description' | 'days_per_week' | 'level' | 'goal' | 'days' | 'gentle' | 'home'>) =>
  JSON.stringify([p.name, p.description, p.days_per_week, p.level, p.goal, storedDays(p.days), p.gentle === true, p.home === true]);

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
      const days = JSON.stringify(storedDays(p.days));
      if (!existing) {
        run(
          db,
          `INSERT INTO programs (user_id, name, description, source, builtin_key, days_per_week, level, goal, days,
             created_at, updated_at, gentle, home) VALUES (NULL, ?, ?, 'builtin', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          p.name,
          p.description,
          p.key,
          p.days_per_week,
          p.level,
          p.goal,
          days,
          nowIso,
          nowIso,
          p.gentle ? 1 : 0,
          p.home ? 1 : 0,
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
        gentle: existing.gentle === 1,
        home: existing.home === 1,
      });
      if (current === definitionOf(p) && existing.source === 'builtin') continue;
      run(
        db,
        `UPDATE programs SET name = ?, description = ?, source = 'builtin', user_id = NULL, days_per_week = ?, level = ?,
           goal = ?, days = ?, updated_at = ?, gentle = ?, home = ?
         WHERE id = ?`,
        p.name,
        p.description,
        p.days_per_week,
        p.level,
        p.goal,
        days,
        nowIso,
        p.gentle ? 1 : 0,
        p.home ? 1 : 0,
        existing.id,
      );
      clampProgramState(db, existing.id, p.days.length);
      updated++;
    }
  });
  return { inserted, updated };
}
