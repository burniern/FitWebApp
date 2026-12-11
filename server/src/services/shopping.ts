/**
 * Liste de courses manuelle (phase 22), imprimable en grands caractères. Articles fusionnés par nom et famille
 * d'unité (`shared/shopping.ts`) ; 300 articles au plus ; isolation stricte par user_id (404 sinon).
 */
import { z } from 'zod';
import type { ShoppingListItem, ShoppingUnit } from '../../../shared/types';
import { mergeIndex, mergeLines, recipeLines, SHOPPING_LABEL_MAX, SHOPPING_MAX_ITEMS, SHOPPING_QUANTITY_MAX, type ShoppingLine } from '../../../shared/shopping';
import { all, get, run, transaction, type Db } from '../db/index';
import { AppError, notFound } from '../errors';

const UNITS = ['g', 'kg', 'ml', 'l', 'piece'] as const;
const FORBIDDEN_RE = /[<>\p{Cc}\p{Cf}]/u;
const labelSchema = z
  .string({ error: 'Article : texte attendu.' })
  .trim()
  .min(1, 'Article : 1 à 80 caractères, sans < ni >.')
  .max(SHOPPING_LABEL_MAX, 'Article : 1 à 80 caractères, sans < ni >.')
  .refine((s) => !FORBIDDEN_RE.test(s), 'Article : 1 à 80 caractères, sans < ni >.');
const quantitySchema = z
  .number({ error: 'Quantité : nombre attendu.' })
  .positive('Quantité : valeur positive attendue.')
  .max(SHOPPING_QUANTITY_MAX, 'Quantité trop grande.')
  .nullable();
const unitSchema = z.enum(UNITS, { error: 'Unité inconnue (g, kg, ml, l, piece).' }).nullable();

export const shoppingItemSchema = z.object({ label: labelSchema, quantity: quantitySchema.optional(), unit: unitSchema.optional() }).strict();
export const shoppingUpdateSchema = z
  .object({ label: labelSchema.optional(), quantity: quantitySchema.optional(), unit: unitSchema.optional(), checked: z.boolean().optional() })
  .strict();
export const fromRecipeSchema = z
  .object({
    recipe_id: z.number({ error: 'Recette invalide.' }).int().positive(),
    servings: z.number({ error: 'Portions : nombre attendu.' }).positive().max(100).optional(),
  })
  .strict();
export const clearSchema = z.object({ checked_only: z.boolean() }).strict();

interface Row {
  id: number;
  label: string;
  quantity: number | null;
  unit: ShoppingUnit | null;
  checked: number;
  position: number;
}
const toItem = (r: Row): ShoppingListItem => ({ id: r.id, label: r.label, quantity: r.quantity, unit: r.unit, checked: r.checked === 1, position: r.position });
const itemNotFound = () => notFound('Article introuvable.');

export function listShopping(db: Db, userId: number): ShoppingListItem[] {
  return all<Row>(db, 'SELECT * FROM shopping_items WHERE user_id = ? ORDER BY checked, position, id', userId).map(toItem);
}

/** Ajoute une ligne (fusionnée avec un article non coché de même nom et même famille d'unité). */
function addLine(db: Db, userId: number, line: ShoppingLine, nowIso: string): ShoppingListItem {
  const open = all<Row>(db, 'SELECT * FROM shopping_items WHERE user_id = ? AND checked = 0 ORDER BY position, id', userId);
  const idx = mergeIndex(open, line);
  if (idx >= 0) {
    const target = open[idx]!;
    const merged = mergeLines(target, line);
    if (merged.quantity !== null && merged.quantity > SHOPPING_QUANTITY_MAX) throw new AppError(400, 'VALIDATION', 'Quantité trop grande.');
    run(db, 'UPDATE shopping_items SET quantity = ?, unit = ? WHERE id = ?', merged.quantity, merged.unit, target.id);
    return toItem(get<Row>(db, 'SELECT * FROM shopping_items WHERE id = ?', target.id)!);
  }
  const n = get<{ n: number; pos: number | null }>(db, 'SELECT COUNT(*) AS n, MAX(position) AS pos FROM shopping_items WHERE user_id = ?', userId)!;
  if (n.n >= SHOPPING_MAX_ITEMS) throw new AppError(409, 'CONFLICT', 'Liste de courses pleine (300 articles au plus).');
  const { lastInsertRowid } = run(
    db,
    'INSERT INTO shopping_items (user_id, label, quantity, unit, position, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    userId,
    line.label,
    line.quantity,
    line.quantity === null ? null : line.unit,
    (n.pos ?? 0) + 1,
    nowIso,
  );
  return toItem(get<Row>(db, 'SELECT * FROM shopping_items WHERE id = ?', lastInsertRowid)!);
}

export function addShoppingItem(db: Db, userId: number, input: z.infer<typeof shoppingItemSchema>, now: Date): ShoppingListItem {
  return transaction(db, () =>
    addLine(db, userId, { label: input.label, quantity: input.quantity ?? null, unit: input.unit ?? null }, now.toISOString()),
  );
}

export function updateShoppingItem(db: Db, userId: number, id: number, patch: z.infer<typeof shoppingUpdateSchema>): ShoppingListItem {
  const r = get<Row>(db, 'SELECT * FROM shopping_items WHERE id = ? AND user_id = ?', id, userId);
  if (!r) throw itemNotFound();
  const quantity = patch.quantity === undefined ? r.quantity : patch.quantity;
  run(
    db,
    'UPDATE shopping_items SET label = ?, quantity = ?, unit = ?, checked = ? WHERE id = ? AND user_id = ?',
    patch.label ?? r.label,
    quantity,
    quantity === null ? null : patch.unit === undefined ? r.unit : patch.unit,
    patch.checked === undefined ? r.checked : patch.checked ? 1 : 0,
    id,
    userId,
  );
  return toItem(get<Row>(db, 'SELECT * FROM shopping_items WHERE id = ?', id)!);
}

export function deleteShoppingItem(db: Db, userId: number, id: number): void {
  const { changes } = run(db, 'DELETE FROM shopping_items WHERE id = ? AND user_id = ?', id, userId);
  if (changes === 0) throw itemNotFound();
}

export function clearShopping(db: Db, userId: number, checkedOnly: boolean): void {
  run(db, `DELETE FROM shopping_items WHERE user_id = ? ${checkedOnly ? 'AND checked = 1' : ''}`, userId);
}

/** Ajoute les ingrédients d'une recette personnelle (recette d'autrui → 404). */
export function addRecipeToShopping(db: Db, userId: number, input: z.infer<typeof fromRecipeSchema>, now: Date): ShoppingListItem[] {
  const recipe = get<{ servings: number; items: string }>(db, 'SELECT servings, items FROM recipes WHERE id = ? AND user_id = ?', input.recipe_id, userId);
  if (!recipe) throw notFound('Recette introuvable.');
  let items: Array<{ name: string; quantity_g: number }> = [];
  try {
    const parsed = JSON.parse(recipe.items) as unknown;
    if (Array.isArray(parsed)) {
      items = parsed.filter(
        (i): i is { name: string; quantity_g: number } =>
          typeof i === 'object' && i !== null && typeof (i as { name?: unknown }).name === 'string' && typeof (i as { quantity_g?: unknown }).quantity_g === 'number',
      );
    }
  } catch {
    items = [];
  }
  const lines = recipeLines(items, recipe.servings, input.servings ?? recipe.servings);
  return transaction(db, () => lines.map((l) => addLine(db, userId, l, now.toISOString())));
}
