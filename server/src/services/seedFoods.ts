import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppLocale, MicroKey, Micros } from '../../../shared/types';
import { getMeta, run, setMeta, transaction, type Db } from '../db/index';
import { SEED_DIR } from '../paths';
import { parseMicros, type FoodI18n } from './foods';

export const SWISS_FOODS_META_KEY = 'swiss_foods_version';
export const SWISS_FOODS_FILE = join(SEED_DIR, 'swiss-foods.json');

interface SwissFood {
  id: string;
  name: string;
  synonyms?: string | null;
  category: string | null;
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g: number | null;
  sugars_g: number | null;
  sat_fat_g: number | null;
  salt_g: number | null;
  micros?: Record<string, number | null>;
  /** Noms, synonymes et catégories des fichiers officiels allemand, italien et anglais (même identifiant OSAV). */
  i18n?: Partial<Record<Exclude<AppLocale, 'fr'>, { name?: string; synonyms?: string | null; category?: string | null }>>;
}

interface SwissFile {
  source?: string;
  version?: string;
  languages?: string[];
  foods: SwissFood[];
}

/** Textes par langue d'un aliment de la base suisse (le français vient des champs principaux). */
export function swissI18n(f: SwissFood): FoodI18n {
  const out: FoodI18n = {
    fr: { name: f.name.trim(), category: lastSegment(f.category), synonyms: f.synonyms?.trim() || null },
  };
  for (const lang of ['de', 'it', 'en'] as const) {
    const t = f.i18n?.[lang];
    const name = t?.name?.trim();
    if (!name) continue;
    out[lang] = { name, category: lastSegment(t?.category ?? null), synonyms: t?.synonyms?.trim() || null };
  }
  return out;
}

export interface SeedResult {
  imported: number;
  version: string;
  skipped: boolean;
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const numOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** « Fruits/Fruits cuits (conserves comprises) » → « Fruits cuits (conserves comprises) ». */
function lastSegment(category: string | null): string | null {
  if (!category) return null;
  const parts = category.split('/').map((s) => s.trim()).filter(Boolean);
  return parts.at(-1) ?? null;
}

/**
 * Importe (ou met à jour) la base suisse des valeurs nutritives si la version du fichier diffère de
 * `meta.swiss_foods_version`. La version est l'empreinte sha256 du fichier (ou son champ `version`).
 * Upsert par (source='swiss', source_id=id) dans une seule transaction : favoris et compteurs conservés.
 */
export function seedSwissFoods(db: Db, nowIso: string, file: string = SWISS_FOODS_FILE): SeedResult {
  const raw = readFileSync(file);
  const data = JSON.parse(raw.toString('utf8')) as SwissFile;
  const version = data.version ?? createHash('sha256').update(raw).digest('hex').slice(0, 16);
  if (getMeta(db, SWISS_FOODS_META_KEY) === version) return { imported: 0, version, skipped: true };

  const stmt = db.prepare(
    `INSERT INTO foods (source, source_id, barcode, name, brand, category, serving_g, serving_label,
       kcal, protein_g, carbs_g, fat_g, fiber_g, sugars_g, sat_fat_g, salt_g, micros, i18n, created_at, updated_at)
     VALUES ('swiss', ?, NULL, ?, NULL, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(source, source_id) DO UPDATE SET
       name = excluded.name, category = excluded.category, i18n = excluded.i18n, kcal = excluded.kcal, protein_g = excluded.protein_g,
       carbs_g = excluded.carbs_g, fat_g = excluded.fat_g, fiber_g = excluded.fiber_g, sugars_g = excluded.sugars_g,
       sat_fat_g = excluded.sat_fat_g, salt_g = excluded.salt_g, micros = excluded.micros, updated_at = excluded.updated_at`,
  );

  transaction(db, () => {
    for (const f of data.foods) {
      if (!f.id || !f.name) continue;
      const micros: Micros = parseMicros(JSON.stringify(f.micros ?? {}));
      for (const k of Object.keys(micros) as MicroKey[]) if (micros[k]! < 0) delete micros[k];
      stmt.run(
        f.id,
        f.name.trim(),
        lastSegment(f.category),
        num(f.kcal),
        num(f.protein_g),
        num(f.carbs_g),
        num(f.fat_g),
        numOrNull(f.fiber_g),
        numOrNull(f.sugars_g),
        numOrNull(f.sat_fat_g),
        numOrNull(f.salt_g),
        JSON.stringify(micros),
        JSON.stringify(swissI18n(f)),
        nowIso,
        nowIso,
      );
    }
    setMeta(db, SWISS_FOODS_META_KEY, version);
  });
  return { imported: data.foods.length, version, skipped: false };
}

/** Pour les tests : force une réimportation au prochain appel. */
export function resetSwissFoodsVersion(db: Db): void {
  run(db, 'DELETE FROM meta WHERE key = ?', SWISS_FOODS_META_KEY);
}
