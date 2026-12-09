/**
 * Liste de courses manuelle (phase 22) : regroupement des articles, sans dépendance.
 * Stockage métrique : g, kg, ml, l ou pièces. Deux articles de même nom (casse, accents et espaces ignorés) et de
 * même famille d'unité (masse, volume, pièces) sont fusionnés ; masses et volumes sont additionnés dans l'unité de
 * base (g, ml) puis réexprimés en kg / l à partir de 1000.
 */
import type { ShoppingUnit } from './types';

export const SHOPPING_LABEL_MAX = 80;
export const SHOPPING_MAX_ITEMS = 300;
export const SHOPPING_QUANTITY_MAX = 100_000;

/** Clé de regroupement d'un libellé : minuscules, sans accents ni espaces superflus. */
export const shoppingKey = (label: string): string =>
  label
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

type Family = 'mass' | 'volume' | 'piece' | 'none';
const family = (u: ShoppingUnit | null): Family =>
  u === 'g' || u === 'kg' ? 'mass' : u === 'ml' || u === 'l' ? 'volume' : u === 'piece' ? 'piece' : 'none';
const toBase = (q: number, u: ShoppingUnit | null): number => (u === 'kg' || u === 'l' ? q * 1000 : q);

/** Quantité exprimée dans l'unité la plus lisible (≥ 1000 g → kg, ≥ 1000 ml → l), arrondie. */
export function readableQuantity(q: number, u: ShoppingUnit | null): { quantity: number; unit: ShoppingUnit | null } {
  const f = family(u);
  if (f === 'mass' || f === 'volume') {
    const base = toBase(q, u);
    if (base >= 1000) return { quantity: Math.round(base / 10) / 100, unit: f === 'mass' ? 'kg' : 'l' };
    return { quantity: Math.round(base), unit: f === 'mass' ? 'g' : 'ml' };
  }
  return { quantity: Math.round(q * 100) / 100, unit: u };
}

export interface ShoppingLine {
  label: string;
  quantity: number | null;
  unit: ShoppingUnit | null;
}

/**
 * Fusionne `incoming` dans `existing` (même clé et même famille d'unité) ; renvoie l'index de la ligne fusionnée, ou
 * -1 si `incoming` doit être ajoutée comme nouvelle ligne. Sans quantité d'un côté : fusion sans quantité ajoutée.
 */
export function mergeIndex(existing: readonly ShoppingLine[], incoming: ShoppingLine): number {
  const key = shoppingKey(incoming.label);
  return existing.findIndex((e) => shoppingKey(e.label) === key && family(e.unit) === family(incoming.unit));
}

/** Somme de deux lignes fusionnables (voir `mergeIndex`). */
export function mergeLines(a: ShoppingLine, b: ShoppingLine): ShoppingLine {
  if (a.quantity === null || b.quantity === null) {
    return { label: a.label, quantity: a.quantity ?? b.quantity, unit: a.quantity !== null ? a.unit : b.unit };
  }
  const f = family(a.unit);
  if (f === 'mass' || f === 'volume') {
    const r = readableQuantity(toBase(a.quantity, a.unit) + toBase(b.quantity, b.unit), f === 'mass' ? 'g' : 'ml');
    return { label: a.label, ...r };
  }
  return { label: a.label, quantity: Math.round((a.quantity + b.quantity) * 100) / 100, unit: a.unit };
}

/** Lignes d'une recette personnelle (grammes par portion × portions voulues / portions de la recette). */
export function recipeLines(
  items: ReadonlyArray<{ name: string; quantity_g: number }>,
  recipeServings: number,
  wantedServings: number,
): ShoppingLine[] {
  const factor = recipeServings > 0 ? wantedServings / recipeServings : 1;
  const out: ShoppingLine[] = [];
  for (const it of items) {
    const label = it.name.trim().slice(0, SHOPPING_LABEL_MAX);
    if (!label) continue;
    const line = { label, ...readableQuantity(it.quantity_g * factor, 'g') };
    const idx = mergeIndex(out, line);
    if (idx === -1) out.push(line);
    else out[idx] = mergeLines(out[idx]!, line);
  }
  return out;
}
