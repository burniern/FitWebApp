import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getMeta, run, setMeta, transaction, type Db } from '../db/index';
import { SEED_DIR } from '../paths';
import { EXERCISE_LABELS_FILE } from './exerciseLabels';
import { EXERCISE_ID_RE, IMAGE_PATH_RE, rebuildExerciseIndex, sortName } from './exercises';

export const EXERCISES_META_KEY = 'exercises_version';
export const EXERCISES_FILE = join(SEED_DIR, 'exercises.json');
export const EXERCISES_FR_FILE = join(SEED_DIR, 'exercises-fr.json');
export const EXERCISES_DE_FILE = join(SEED_DIR, 'exercises-de.json');
export const EXERCISES_IT_FILE = join(SEED_DIR, 'exercises-it.json');

interface SeedExercise {
  id: string;
  name: string;
  force: string | null;
  level: string;
  mechanic: string | null;
  equipment: string | null;
  primaryMuscles: string[];
  secondaryMuscles: string[];
  instructions: string[];
  category: string;
  images: string[];
}

export interface ExerciseSeedFiles {
  exercises: string;
  fr: string;
  de: string;
  it: string;
  labels: string;
}

export const DEFAULT_EXERCISE_FILES: ExerciseSeedFiles = {
  exercises: EXERCISES_FILE,
  fr: EXERCISES_FR_FILE,
  de: EXERCISES_DE_FILE,
  it: EXERCISES_IT_FILE,
  labels: EXERCISE_LABELS_FILE,
};

export interface ExerciseSeedResult {
  imported: number;
  version: string;
  skipped: boolean;
}

const strArray = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/**
 * Importe (ou met à jour) les exercices free-exercise-db si l'empreinte des fichiers (exercices, noms
 * français, allemands et italiens, libellés) diffère de `meta.exercises_version`. Upsert par id dans une transaction ; les
 * exercices personnalisés (`custom = 1`) ne sont jamais écrasés ; la traduction des consignes mise en
 * cache est conservée tant que les consignes anglaises ne changent pas. L'index plein texte est reconstruit.
 */
export function seedExercises(db: Db, files: ExerciseSeedFiles = DEFAULT_EXERCISE_FILES): ExerciseSeedResult {
  const raw = [files.exercises, files.fr, files.labels, files.de, files.it].map((f) => readFileSync(f));
  const hash = createHash('sha256');
  for (const b of raw) hash.update(b);
  const version = hash.digest('hex').slice(0, 16);
  if (getMeta(db, EXERCISES_META_KEY) === version) return { imported: 0, version, skipped: true };

  const list = JSON.parse(raw[0]!.toString('utf8')) as SeedExercise[];
  const fr = JSON.parse(raw[1]!.toString('utf8')) as Record<string, string>;
  const de = JSON.parse(raw[3]!.toString('utf8')) as Record<string, string>;
  const it = JSON.parse(raw[4]!.toString('utf8')) as Record<string, string>;

  const stmt = db.prepare(
    `INSERT INTO exercises (id, name_en, name_fr, name_de, name_it, category, level, force, mechanic, equipment,
       primary_muscles, secondary_muscles, instructions_en, instructions_fr, images, custom, sort_name)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 0, ?)
     ON CONFLICT(id) DO UPDATE SET
       name_en = excluded.name_en, name_fr = excluded.name_fr, name_de = excluded.name_de, name_it = excluded.name_it,
       category = excluded.category, level = excluded.level,
       force = excluded.force, mechanic = excluded.mechanic, equipment = excluded.equipment,
       primary_muscles = excluded.primary_muscles, secondary_muscles = excluded.secondary_muscles,
       instructions_fr = CASE WHEN exercises.instructions_en = excluded.instructions_en THEN exercises.instructions_fr ELSE NULL END,
       instructions_en = excluded.instructions_en, images = excluded.images, sort_name = excluded.sort_name
     WHERE exercises.custom = 0`,
  );

  let imported = 0;
  transaction(db, () => {
    for (const e of list) {
      if (!e.id || !EXERCISE_ID_RE.test(e.id) || !e.name) continue;
      const nameFr = fr[e.id]?.trim() || null;
      const images = strArray(e.images).filter((p) => IMAGE_PATH_RE.exec(p)?.[1] === e.id);
      stmt.run(
        e.id,
        e.name.trim(),
        nameFr,
        de[e.id]?.trim() || null,
        it[e.id]?.trim() || null,
        e.category ?? 'strength',
        e.level ?? 'beginner',
        e.force ?? null,
        e.mechanic ?? null,
        e.equipment ?? null,
        JSON.stringify(strArray(e.primaryMuscles)),
        JSON.stringify(strArray(e.secondaryMuscles)),
        JSON.stringify(strArray(e.instructions)),
        JSON.stringify(images),
        sortName(nameFr ?? e.name),
      );
      imported++;
    }
    rebuildExerciseIndex(db);
    setMeta(db, EXERCISES_META_KEY, version);
  });
  return { imported, version, skipped: false };
}

/** Pour les tests : force une réimportation au prochain appel. */
export function resetExercisesVersion(db: Db): void {
  run(db, 'DELETE FROM meta WHERE key = ?', EXERCISES_META_KEY);
}
