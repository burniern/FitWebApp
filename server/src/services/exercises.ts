/** Dépôt des exercices : conversion des lignes, index plein texte, recherche, existence. */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Exercise, ExerciseLevel, ExerciseSummary } from '../../../shared/types';
import { all, get, run, type Db } from '../db/index';
import { badRequest } from '../errors';
import { musclesSearchText } from './exerciseLabels';
import { fold, ftsQuery } from './foods';

export interface ExerciseRow {
  id: string;
  /** NULL : catalogue partagé ; propriétaire d'un exercice personnalisé. */
  user_id: number | null;
  name_en: string;
  name_fr: string | null;
  category: string | null;
  level: string | null;
  force: string | null;
  mechanic: string | null;
  equipment: string | null;
  primary_muscles: string;
  secondary_muscles: string;
  instructions_en: string;
  instructions_fr: string | null;
  images: string;
  custom: number;
  sort_name: string;
}

/** Identifiant d'exercice sûr (slug free-exercise-db ou custom-xxx) : sert aussi de nom de dossier d'images. */
export const EXERCISE_ID_RE = /^[A-Za-z0-9_-]{1,120}$/;
/** Chemin relatif d'image accepté : `<id>/<n>.jpg`. */
export const IMAGE_PATH_RE = /^([A-Za-z0-9_-]{1,120})\/(\d{1,2})\.jpg$/;

export function parseStringArray(json: string | null): string[] {
  if (!json) return [];
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

const LEVELS: readonly ExerciseLevel[] = ['beginner', 'intermediate', 'expert'];
const asLevel = (v: string | null): ExerciseLevel => (LEVELS.includes(v as ExerciseLevel) ? (v as ExerciseLevel) : 'beginner');

export const displayName = (r: Pick<ExerciseRow, 'name_fr' | 'name_en'>): string => r.name_fr || r.name_en;

/** URLs des images réellement présentes dans DATA_DIR/exercises (sinon tableau vide). */
export function imageUrls(dataDir: string, imagesJson: string): string[] {
  const out: string[] = [];
  for (const rel of parseStringArray(imagesJson)) {
    if (!IMAGE_PATH_RE.test(rel)) continue;
    if (existsSync(join(dataDir, 'exercises', rel))) out.push(`/media/exercises/${rel}`);
  }
  return out;
}

export function rowToExercise(r: ExerciseRow, dataDir: string): Exercise {
  const fr = r.instructions_fr === null ? null : parseStringArray(r.instructions_fr);
  const useFr = fr !== null && fr.length > 0;
  return {
    id: r.id,
    name: displayName(r),
    name_en: r.name_en,
    category: r.category ?? 'strength',
    level: asLevel(r.level),
    force: r.force,
    mechanic: r.mechanic,
    equipment: r.equipment,
    primary_muscles: parseStringArray(r.primary_muscles),
    secondary_muscles: parseStringArray(r.secondary_muscles),
    instructions: useFr ? fr : parseStringArray(r.instructions_en),
    instructions_lang: useFr ? 'fr' : 'en',
    images: imageUrls(dataDir, r.images),
    custom: r.custom === 1,
  };
}

export function rowToSummary(r: ExerciseRow, dataDir: string): ExerciseSummary {
  return {
    id: r.id,
    name: displayName(r),
    equipment: r.equipment,
    primary_muscles: parseStringArray(r.primary_muscles),
    level: asLevel(r.level),
    category: r.category ?? 'strength',
    images: imageUrls(dataDir, r.images),
    custom: r.custom === 1,
  };
}

/** Visibilité d'un exercice : catalogue partagé ou exercice personnalisé de l'utilisateur. Un paramètre : userId. */
export const EXERCISE_VISIBLE = '(user_id IS NULL OR user_id = ?)';

/** Exercice visible par l'utilisateur (catalogue ou à lui), undefined sinon. */
export function getExerciseRow(db: Db, userId: number, id: string): ExerciseRow | undefined {
  return get<ExerciseRow>(db, `SELECT * FROM exercises WHERE id = ? AND ${EXERCISE_VISIBLE}`, id, userId);
}

/** (Ré)indexe un exercice dans exercises_fts. */
export function indexExercise(
  db: Db,
  r: Pick<ExerciseRow, 'id' | 'name_fr' | 'name_en' | 'primary_muscles' | 'secondary_muscles'>,
): void {
  run(db, 'DELETE FROM exercises_fts WHERE exercise_id = ?', r.id);
  run(
    db,
    'INSERT INTO exercises_fts (exercise_id, name_fr, name_en, muscles) VALUES (?, ?, ?, ?)',
    r.id,
    r.name_fr ?? '',
    r.name_en,
    musclesSearchText(parseStringArray(r.primary_muscles), parseStringArray(r.secondary_muscles)),
  );
}

/** Reconstruit tout l'index plein texte des exercices. */
export function rebuildExerciseIndex(db: Db): void {
  run(db, 'DELETE FROM exercises_fts');
  const rows = all<ExerciseRow>(db, 'SELECT id, name_fr, name_en, primary_muscles, secondary_muscles FROM exercises');
  for (const r of rows) indexExercise(db, r);
}

/** Clé de tri : minuscules sans accents. */
export const sortName = (name: string): string => fold(name).trim();

export interface ExerciseSearch {
  q?: string;
  muscle?: string;
  equipment?: string;
  category?: string;
  limit: number;
  offset: number;
}

/**
 * Recherche : plein texte (nom fr/en, muscles ; insensible aux accents, préfixes) + filtres par clés.
 * Tri : proximité du nom (commence par la recherche, puis premier mot), exercice courant d'abord (voir
 * `commonness`), nom le plus court, bm25 (nom français pondéré), puis nom ; sans texte, tri par nom. Le filtre « body only » inclut les exercices sans matériel indiqué.
 */
export function searchExercises(db: Db, userId: number, s: ExerciseSearch): ExerciseRow[] {
  // Catalogue + exercices personnalisés de l'utilisateur uniquement.
  const where: string[] = ['(e.user_id IS NULL OR e.user_id = ?)'];
  const params: (string | number)[] = [userId];
  if (s.muscle) {
    where.push('EXISTS (SELECT 1 FROM json_each(e.primary_muscles) WHERE json_each.value = ?)');
    params.push(s.muscle);
  }
  if (s.equipment) {
    where.push(s.equipment === 'body only' ? "(e.equipment = 'body only' OR e.equipment IS NULL)" : 'e.equipment = ?');
    if (s.equipment !== 'body only') params.push(s.equipment);
  }
  if (s.category) {
    where.push('e.category = ?');
    params.push(s.category);
  }

  const match = s.q ? ftsQuery(s.q) : null;
  if (s.q && !match) return [];
  if (!match) {
    const sql = `SELECT e.* FROM exercises e WHERE ${where.join(' AND ')}
                 ORDER BY e.sort_name ASC, e.id ASC LIMIT ? OFFSET ?`;
    return all<ExerciseRow>(db, sql, ...params, s.limit, s.offset);
  }

  const rows = all<ExerciseRow & { rank: number }>(
    db,
    `SELECT e.*, bm25(exercises_fts, 0.0, 10.0, 4.0, 1.0) AS rank
       FROM exercises_fts JOIN exercises e ON e.id = exercises_fts.exercise_id
      WHERE exercises_fts MATCH ? AND ${where.join(' AND ')}`,
    match,
    ...params,
  );
  const terms = fold(s.q ?? '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const phrase = terms.join(' ');
  const usage = exerciseUsage(db, userId);
  const scored = rows.map((r) => ({ r, t: matchTier(r, terms, phrase), c: commonness(r, usage), len: displayName(r).length }));
  return scored
    .sort(
      (a, b) =>
        a.t - b.t ||
        b.c - a.c ||
        a.len - b.len ||
        a.r.rank - b.r.rank ||
        a.r.sort_name.localeCompare(b.r.sort_name) ||
        a.r.id.localeCompare(b.r.id),
    )
    .slice(s.offset, s.offset + s.limit)
    .map((x) => x.r);
}

/**
 * Proximité du nom avec la recherche : 0 = le nom commence par la phrase cherchée (« squat » → « Squat à la barre »),
 * 1 = premier mot identique au premier terme, 2 = premier mot commençant par le premier terme, 3 = ailleurs.
 */
function matchTier(r: ExerciseRow, terms: string[], phrase: string): number {
  const words = fold(displayName(r)).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const first = terms[0] ?? '';
  if (!first) return 3;
  const name = words.join(' ');
  if (name === phrase || name.startsWith(`${phrase} `)) return 0;
  if (words[0] === first) return 1;
  if (words[0]?.startsWith(first)) return 2;
  return 3;
}

const COMMON_EQUIPMENT = new Set(['barbell', 'dumbbell', 'body only', 'machine', 'cable', 'kettlebells']);

interface ExerciseUsage {
  /** Exercices déjà pratiqués (séances) ou utilisés dans les modèles de l'utilisateur. */
  mine: Set<string>;
  /** Exercices présents dans un programme (tout fait, IA ou perso). */
  programs: Set<string>;
}

function exerciseUsage(db: Db, userId: number): ExerciseUsage {
  const ids = (sql: string, ...params: number[]) =>
    new Set(all<{ id: string | null }>(db, sql, ...params).flatMap((r) => (r.id ? [r.id] : [])));
  return {
    mine: ids(
      `SELECT DISTINCT exercise_id AS id FROM workout_sets WHERE user_id = ?
       UNION SELECT DISTINCT json_extract(e.value, '$.exercise_id')
         FROM workout_templates t, json_each(t.exercises) e WHERE t.user_id = ?`,
      userId,
      userId,
    ),
    programs: ids(
      `SELECT DISTINCT json_extract(e.value, '$.exercise_id') AS id
         FROM programs p, json_each(p.days) d, json_each(d.value, '$.exercises') e
        WHERE p.user_id IS NULL OR p.user_id = ?`,
      userId,
    ),
  };
}

/**
 * Score « exercice courant » (plus haut = plus courant) : exercices perso ou déjà pratiqués, présents dans les
 * programmes, musculation, polyarticulaire, niveau débutant (puis intermédiaire), matériel usuel, avec images.
 * Les variantes exotiques (powerlifting avec chaînes, haltérophilie, niveau expert…) descendent.
 */
function commonness(r: ExerciseRow, usage: ExerciseUsage): number {
  let score = 0;
  if (r.custom === 1 || usage.mine.has(r.id)) score += 8;
  if (usage.programs.has(r.id)) score += 3;
  if ((r.category ?? 'strength') === 'strength') score += 2;
  if (r.mechanic === 'compound') score += 1;
  if (r.level === 'beginner') score += 2;
  else if (r.level === 'intermediate') score += 1;
  if (r.equipment && COMMON_EQUIPMENT.has(r.equipment)) score += 1;
  if (parseStringArray(r.images).length > 0) score += 1;
  return score;
}

/** Vérifie que tous les identifiants d'exercices existent et sont visibles par l'utilisateur (400 VALIDATION sinon). */
export function assertExercisesExist(db: Db, userId: number, ids: Iterable<string>): void {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return;
  const known = existingExerciseIds(db, userId, unique);
  const missing = unique.filter((id) => !known.has(id));
  if (missing.length) {
    throw badRequest(
      `Exercice${missing.length > 1 ? 's' : ''} inconnu${missing.length > 1 ? 's' : ''} : ${missing.slice(0, 5).join(', ')}.`,
      { unknown_exercise_ids: missing },
    );
  }
}

/** Sous-ensemble des identifiants qui existent et sont visibles par l'utilisateur. */
export function existingExerciseIds(db: Db, userId: number, ids: string[]): Set<string> {
  const found = new Set<string>();
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const rows = all<{ id: string }>(
      db,
      `SELECT id FROM exercises WHERE ${EXERCISE_VISIBLE} AND id IN (${chunk.map(() => '?').join(',')})`,
      userId,
      ...chunk,
    );
    for (const r of rows) found.add(r.id);
  }
  return found;
}

/** Noms affichés (fr sinon en) d'un ensemble d'exercices visibles par l'utilisateur. */
export function exerciseNames(db: Db, userId: number, ids: string[]): Map<string, string> {
  const out = new Map<string, string>();
  const unique = [...new Set(ids)];
  for (let i = 0; i < unique.length; i += 500) {
    const chunk = unique.slice(i, i + 500);
    if (!chunk.length) continue;
    const rows = all<{ id: string; name_fr: string | null; name_en: string }>(
      db,
      `SELECT id, name_fr, name_en FROM exercises WHERE ${EXERCISE_VISIBLE} AND id IN (${chunk.map(() => '?').join(',')})`,
      userId,
      ...chunk,
    );
    for (const r of rows) out.set(r.id, displayName(r));
  }
  return out;
}
