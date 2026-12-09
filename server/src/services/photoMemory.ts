/**
 * Mémoire des corrections de l'analyse photo (phase 19), par utilisateur.
 *
 * Apprentissage (`learnCorrections`) : à l'enregistrement d'une analyse, chaque aliment dont l'utilisateur a changé
 * le libellé (remplacement, éventuellement par un aliment du catalogue) ou la quantité est mémorisé :
 * `libellé IA (replié) → aliment choisi + facteur de quantité moyen`. Une correction annulée par l'utilisateur
 * (« Annuler » sur « corrigé d'après vos habitudes ») est oubliée.
 *
 * Application (`applyCorrections`) : après la réponse de l'IA, côté serveur, sans nouvel appel : le libellé est
 * remplacé par l'aliment mémorisé (valeurs actuelles de l'aliment s'il est toujours visible, sinon instantané) et la
 * quantité multipliée par le facteur moyen ; la proposition d'origine reste jointe pour l'annulation.
 *
 * Plafond : `PHOTO_MEMORY_MAX` entrées par utilisateur (les moins récemment utilisées sont supprimées).
 */
import { z } from 'zod';
import type { AppLocale, Macros, PhotoAnalysis, PhotoLearnResponse, PhotoMemoryEntry } from '../../../shared/types';
import { PHOTO_FACTOR_EPSILON, averageFactor, clampFactor, foldLabel, photoLabelKey } from '../../../shared/nutritionPlus';
import { all, get, run, type Db } from '../db/index';
import { notFound } from '../errors';
import { foodPer100, getFood, macrosShape, nameSchema, quantitySchema } from './foods';

export const PHOTO_MEMORY_MAX = 200;

const per100Schema = z.object(macrosShape, { error: 'Valeurs nutritionnelles pour 100 g obligatoires.' });

export const photoLearnSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            // Libellé produit par l'IA : tronqué plutôt que refusé (l'apprentissage ne doit pas échouer en silence).
            ai_name: z
              .string({ error: 'Libellé proposé par l’IA obligatoire.' })
              .trim()
              .min(1, 'Libellé proposé par l’IA obligatoire.')
              .max(2000, 'Libellé proposé par l’IA trop long.')
              .transform((v) => v.slice(0, 200)),
            ai_quantity_g: quantitySchema,
            name: nameSchema(),
            quantity_g: quantitySchema,
            food_id: z.number().int().positive().nullable().optional(),
            per100: per100Schema,
            undone: z.boolean().optional(),
          })
          .strict(),
        { error: 'Liste d’aliments attendue.' },
      )
      .min(1, 'Au moins un aliment est requis.')
      .max(50, '50 aliments au maximum.'),
  })
  .strict();

interface MemoryRow {
  id: number;
  label_key: string;
  label: string;
  food_id: number | null;
  food_name: string | null;
  per100: string | null;
  quantity_factor: number;
  uses: number;
  applied_count: number;
  updated_at: string;
}

function parsePer100(json: string | null): Macros | null {
  if (!json) return null;
  try {
    const p = per100Schema.safeParse(JSON.parse(json));
    return p.success ? p.data : null;
  } catch {
    return null;
  }
}

/** Macros seules (l'analyse photo ne porte pas de micronutriments). */
function toMacros(p: Macros): Macros {
  return {
    kcal: p.kcal,
    protein_g: p.protein_g,
    carbs_g: p.carbs_g,
    fat_g: p.fat_g,
    fiber_g: p.fiber_g,
    sugars_g: p.sugars_g,
    sat_fat_g: p.sat_fat_g,
    salt_g: p.salt_g,
  };
}

function prune(db: Db, userId: number): void {
  run(
    db,
    `DELETE FROM photo_corrections WHERE user_id = ? AND id NOT IN (
       SELECT id FROM photo_corrections WHERE user_id = ? ORDER BY updated_at DESC, id DESC LIMIT ?)`,
    userId,
    userId,
    PHOTO_MEMORY_MAX,
  );
}

export function learnCorrections(
  db: Db,
  userId: number,
  items: z.infer<typeof photoLearnSchema>['items'],
  nowIso: string,
): PhotoLearnResponse {
  let learned = 0;
  let forgotten = 0;
  for (const it of items) {
    const key = photoLabelKey(it.ai_name);
    if (!key) continue;
    if (it.undone) {
      forgotten += run(db, 'DELETE FROM photo_corrections WHERE user_id = ? AND label_key = ?', userId, key).changes;
      continue;
    }
    // Aliment de référence : seulement s'il est visible par l'utilisateur (jamais l'aliment personnel d'autrui).
    const food = it.food_id ? getFood(db, userId, it.food_id) : undefined;
    const replaced = !!food || foldLabel(it.name) !== foldLabel(it.ai_name);
    const factor = clampFactor(it.quantity_g / it.ai_quantity_g);
    const quantityChanged = Math.abs(factor - 1) >= PHOTO_FACTOR_EPSILON;
    if (!replaced && !quantityChanged) continue;

    const cur = get<MemoryRow>(db, 'SELECT * FROM photo_corrections WHERE user_id = ? AND label_key = ?', userId, key);
    const targetName = replaced ? it.name.trim().slice(0, 200) : null;
    const per100 = replaced ? JSON.stringify(food ? foodPer100(food) : it.per100) : null;
    const sameTarget = cur && (cur.food_id ?? null) === (food?.id ?? null) && foldLabel(cur.food_name ?? '') === foldLabel(targetName ?? '');
    if (cur && sameTarget) {
      run(
        db,
        `UPDATE photo_corrections SET quantity_factor = ?, uses = uses + 1, per100 = COALESCE(?, per100), label = ?, updated_at = ?
          WHERE id = ? AND user_id = ?`,
        averageFactor(cur.quantity_factor, cur.uses, factor),
        per100,
        it.ai_name.slice(0, 200),
        nowIso,
        cur.id,
        userId,
      );
    } else {
      // Nouvelle correction, ou autre aliment choisi : la mémoire repart de cette correction.
      run(
        db,
        `INSERT INTO photo_corrections (user_id, label_key, label, food_id, food_name, per100, quantity_factor, uses, applied_count,
           created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?)
         ON CONFLICT(user_id, label_key) DO UPDATE SET label = excluded.label, food_id = excluded.food_id,
           food_name = excluded.food_name, per100 = excluded.per100, quantity_factor = excluded.quantity_factor, uses = 1,
           updated_at = excluded.updated_at`,
        userId,
        key,
        it.ai_name.slice(0, 200),
        food?.id ?? null,
        targetName,
        per100,
        factor,
        nowIso,
        nowIso,
      );
    }
    learned++;
  }
  prune(db, userId);
  return { learned, forgotten };
}

/** Applique la mémoire de l'utilisateur à une analyse (aucun appel à l'IA). */
export function applyCorrections(db: Db, userId: number, analysis: PhotoAnalysis, lang: AppLocale, nowIso: string): PhotoAnalysis {
  const keys = [...new Set(analysis.items.map((i) => photoLabelKey(i.name)).filter(Boolean))];
  if (keys.length === 0) return analysis;
  const rows = all<MemoryRow>(
    db,
    `SELECT * FROM photo_corrections WHERE user_id = ? AND label_key IN (${keys.map(() => '?').join(',')})`,
    userId,
    ...keys,
  );
  if (rows.length === 0) return analysis;
  const byKey = new Map(rows.map((r) => [r.label_key, r]));
  const items = analysis.items.map((it) => {
    const m = byKey.get(photoLabelKey(it.name));
    if (!m) return { ...it, food_id: null, memory: null };
    const replaced = m.food_name !== null;
    const food = m.food_id !== null ? getFood(db, userId, m.food_id, lang) : undefined;
    const storedPer100 = parsePer100(m.per100);
    const factor = clampFactor(m.quantity_factor);
    const quantity = Math.abs(factor - 1) >= PHOTO_FACTOR_EPSILON ? Math.min(5000, Math.max(1, Math.round(it.quantity_g * factor))) : it.quantity_g;
    if (replaced && !food && !storedPer100 && quantity === it.quantity_g) return { ...it, food_id: null, memory: null };
    run(db, 'UPDATE photo_corrections SET applied_count = applied_count + 1, updated_at = ? WHERE id = ? AND user_id = ?', nowIso, m.id, userId);
    const per100: Macros = replaced ? toMacros(food ? foodPer100(food) : (storedPer100 ?? it.per100)) : it.per100;
    return {
      ...it,
      name: replaced ? (food?.name ?? m.food_name!) : it.name,
      quantity_g: quantity,
      per100,
      food_id: replaced ? (food?.id ?? null) : null,
      memory: { original: { name: it.name, quantity_g: it.quantity_g, per100: it.per100 }, replaced, quantity_factor: Math.round(factor * 100) / 100 },
    };
  });
  return { ...analysis, items };
}

export function listMemory(db: Db, userId: number): PhotoMemoryEntry[] {
  return all<MemoryRow>(db, 'SELECT * FROM photo_corrections WHERE user_id = ? ORDER BY updated_at DESC, id DESC', userId).map((r) => ({
    id: r.id,
    label: r.label,
    food_id: r.food_id,
    food_name: r.food_name,
    quantity_factor: Math.round(r.quantity_factor * 100) / 100,
    uses: r.uses,
    applied_count: r.applied_count,
    updated_at: r.updated_at,
  }));
}

export function deleteMemory(db: Db, userId: number, id: number): void {
  if (run(db, 'DELETE FROM photo_corrections WHERE id = ? AND user_id = ?', id, userId).changes === 0) {
    throw notFound('Correction mémorisée introuvable.');
  }
}

export function clearMemory(db: Db, userId: number): number {
  return run(db, 'DELETE FROM photo_corrections WHERE user_id = ?', userId).changes;
}
