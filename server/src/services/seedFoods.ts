import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppLocale, MicroKey, Micros } from '../../../shared/types';
import { getMeta, run, setMeta, transaction, type Db } from '../db/index';
import { SEED_DIR } from '../paths';
import { parseMicros, type FoodI18n } from './foods';

export const SWISS_FOODS_META_KEY = 'swiss_foods_version';
export const SWISS_FOODS_FILE = join(SEED_DIR, 'swiss-foods.json');
export const CIQUAL_FOODS_META_KEY = 'ciqual_foods_version';
export const CIQUAL_FOODS_FILE = join(SEED_DIR, 'ciqual-foods.json');
export const MENUCH_PORTIONS_FILE = join(SEED_DIR, 'portions-menuch.json');

// ───────────── Portions types documentées (menuCH, OSAV) ─────────────

interface PortionRule {
  id: string;
  grams: number;
  ciqual_subgroups?: string[];
  name_prefixes?: string[];
}

let portionRules: PortionRule[] | null = null;
function loadPortionRules(): PortionRule[] {
  portionRules ??= (JSON.parse(readFileSync(MENUCH_PORTIONS_FILE, 'utf8')) as { rules: PortionRule[] }).rules;
  return portionRules;
}

const foldName = (s: string) => s.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().trim();

/**
 * Portion type d'un plat composé, uniquement si une catégorie de menuCH (Bulletin nutritionnel suisse 2021) le
 * désigne sans ambiguïté (sous-groupe Ciqual ou début du nom français) ; sinon null (saisie en grammes).
 */
export function menuchPortion(food: { name: string; ciqualSubgroup?: string | null }): number | null {
  const name = foldName(food.name);
  for (const r of loadPortionRules()) {
    if (food.ciqualSubgroup && r.ciqual_subgroups?.includes(food.ciqualSubgroup)) return r.grams;
    if (r.name_prefixes?.some((p) => name.startsWith(foldName(p)))) return r.grams;
  }
  return null;
}

/** Plat composé de la base suisse : catégorie principale « Plats » (chemin officiel « Plats/… »). */
export function isSwissDish(category: string | null | undefined): boolean {
  return /^Plats\s*\//.test(category ?? '');
}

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
    `INSERT INTO foods (source, source_id, barcode, name, brand, category, serving_g, serving_label, serving_source, dish,
       kcal, protein_g, carbs_g, fat_g, fiber_g, sugars_g, sat_fat_g, salt_g, micros, i18n, created_at, updated_at)
     VALUES ('swiss', ?, NULL, ?, NULL, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(source, source_id) DO UPDATE SET
       name = excluded.name, category = excluded.category, i18n = excluded.i18n, serving_g = excluded.serving_g,
       serving_source = excluded.serving_source, dish = excluded.dish, kcal = excluded.kcal, protein_g = excluded.protein_g,
       carbs_g = excluded.carbs_g, fat_g = excluded.fat_g, fiber_g = excluded.fiber_g, sugars_g = excluded.sugars_g,
       sat_fat_g = excluded.sat_fat_g, salt_g = excluded.salt_g, micros = excluded.micros, updated_at = excluded.updated_at`,
  );

  transaction(db, () => {
    for (const f of data.foods) {
      if (!f.id || !f.name) continue;
      const micros: Micros = parseMicros(JSON.stringify(f.micros ?? {}));
      for (const k of Object.keys(micros) as MicroKey[]) if (micros[k]! < 0) delete micros[k];
      const dish = isSwissDish(f.category);
      const portion = dish ? menuchPortion({ name: f.name }) : null;
      stmt.run(
        f.id,
        f.name.trim(),
        lastSegment(f.category),
        portion,
        portion ? 'menuch' : null,
        dish ? 1 : 0,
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

// ───────────── Table Ciqual 2025 (ANSES) : plats composés et pâtisseries ─────────────

interface CiqualFood {
  id: string;
  name: string;
  category: string | null;
  ssgrp: string;
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g: number | null;
  sugars_g: number | null;
  sat_fat_g: number | null;
  salt_g: number | null;
  micros?: Record<string, number | null>;
  /** Nom et catégorie officiels en anglais (aucune traduction allemande ou italienne publiée). */
  i18n?: { en?: { name?: string; category?: string | null } };
}

interface CiqualFile {
  version?: string;
  foods: CiqualFood[];
}

/** Textes par langue d'un aliment Ciqual : français et anglais officiels (allemand et italien : repli sur le français). */
export function ciqualI18n(f: CiqualFood): FoodI18n {
  const out: FoodI18n = { fr: { name: f.name.trim(), category: f.category, synonyms: null } };
  const en = f.i18n?.en;
  if (en?.name?.trim()) out.en = { name: en.name.trim(), category: en.category ?? null, synonyms: null };
  return out;
}

/**
 * Importe (ou met à jour) la sélection Ciqual 2025 (plats composés, pâtisseries) si la version du fichier diffère
 * de `meta.ciqual_foods_version`. Catalogue partagé (user_id NULL), source 'ciqual', `dish` = 1, portion menuCH si
 * documentée. Aucun téléchargement : le fichier est produit au développement (scripts/convert-ciqual.py).
 */
export function seedCiqualFoods(db: Db, nowIso: string, file: string = CIQUAL_FOODS_FILE): SeedResult {
  const raw = readFileSync(file);
  const data = JSON.parse(raw.toString('utf8')) as CiqualFile;
  const version = data.version ?? createHash('sha256').update(raw).digest('hex').slice(0, 16);
  if (getMeta(db, CIQUAL_FOODS_META_KEY) === version) return { imported: 0, version, skipped: true };

  const stmt = db.prepare(
    `INSERT INTO foods (source, source_id, barcode, name, brand, category, serving_g, serving_label, serving_source, dish,
       kcal, protein_g, carbs_g, fat_g, fiber_g, sugars_g, sat_fat_g, salt_g, micros, i18n, created_at, updated_at)
     VALUES ('ciqual', ?, NULL, ?, NULL, ?, ?, NULL, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(source, source_id) DO UPDATE SET
       name = excluded.name, category = excluded.category, i18n = excluded.i18n, serving_g = excluded.serving_g,
       serving_source = excluded.serving_source, dish = 1, kcal = excluded.kcal, protein_g = excluded.protein_g,
       carbs_g = excluded.carbs_g, fat_g = excluded.fat_g, fiber_g = excluded.fiber_g, sugars_g = excluded.sugars_g,
       sat_fat_g = excluded.sat_fat_g, salt_g = excluded.salt_g, micros = excluded.micros, updated_at = excluded.updated_at`,
  );
  transaction(db, () => {
    for (const f of data.foods) {
      if (!f.id || !f.name) continue;
      const micros: Micros = parseMicros(JSON.stringify(f.micros ?? {}));
      for (const k of Object.keys(micros) as MicroKey[]) if (micros[k]! < 0) delete micros[k];
      const portion = menuchPortion({ name: f.name, ciqualSubgroup: f.ssgrp });
      stmt.run(
        f.id,
        f.name.trim(),
        f.category,
        portion,
        portion ? 'menuch' : null,
        num(f.kcal),
        num(f.protein_g),
        num(f.carbs_g),
        num(f.fat_g),
        numOrNull(f.fiber_g),
        numOrNull(f.sugars_g),
        numOrNull(f.sat_fat_g),
        numOrNull(f.salt_g),
        JSON.stringify(micros),
        JSON.stringify(ciqualI18n(f)),
        nowIso,
        nowIso,
      );
    }
    setMeta(db, CIQUAL_FOODS_META_KEY, version);
  });
  return { imported: data.foods.length, version, skipped: false };
}

/** Pour les tests : force une réimportation au prochain appel. */
export function resetSwissFoodsVersion(db: Db): void {
  run(db, 'DELETE FROM meta WHERE key = ?', SWISS_FOODS_META_KEY);
}
