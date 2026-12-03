/**
 * Noms des repas : libellé personnalisé de l'utilisateur, sinon nom par défaut selon la langue ET le pays
 * (fr-CH/BE/CA : petit-déjeuner, dîner = midi, souper = soir ; fr-FR : déjeuner = midi, dîner = soir…).
 * Les clés techniques (`breakfast`, `lunch`, `dinner`, `snack`, `custom_<n>`) ne changent jamais.
 */
import type { Meal, MealSlotPreference, UserPreferences } from '@shared/types';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../i18n';
import { getPreferences, STANDARD_MEALS, usePreferences } from './preferences';

export type MealKey = MealSlotPreference['key'];
type MealPrefs = Pick<UserPreferences, 'region' | 'meals'> & { locale?: UserPreferences['locale'] };

const isStandard = (key: string): key is Meal => (STANDARD_MEALS as readonly string[]).includes(key);
const rank = (key: string): number => {
  const i = (STANDARD_MEALS as readonly string[]).indexOf(key);
  return i === -1 ? STANDARD_MEALS.length : i;
};

/**
 * Nom affiché d'un repas. `prefs.locale` force une langue (sinon langue courante de l'interface) ;
 * sans `prefs`, utilise les préférences courantes.
 */
export function mealLabel(key: MealKey | string, prefs: MealPrefs = getPreferences()): string {
  const custom = prefs.meals.find((m) => m.key === key)?.label?.trim();
  if (custom) return custom;
  return defaultMealLabel(key, prefs);
}

/** Nom par défaut (sans personnalisation) selon la langue et le pays. */
export function defaultMealLabel(key: MealKey | string, prefs: Pick<MealPrefs, 'region' | 'locale'> = getPreferences()): string {
  const lng = prefs.locale;
  // Contexte = pays (`lunch_CH`…) ; pays sans variante → clé de base (repli d'i18next).
  if (isStandard(key)) return String(i18n.t(`common:meals.${key}` as 'common:meals.lunch', { context: prefs.region.toUpperCase() as 'CH', lng }));
  const n = /^custom_(\d+)$/.exec(key)?.[1] ?? '?';
  return i18n.t('common:meals.custom', { n, lng });
}

/** « au petit-déjeuner », « au dîner », « aux collations », « dans « Goûter » » (message après un ajout). */
export function mealDestinationLabel(key: MealKey | string, prefs: MealPrefs = getPreferences()): string {
  const custom = prefs.meals.find((m) => m.key === key)?.label?.trim();
  if (custom || !isStandard(key)) return i18n.t('common:meals.intoCustom', { meal: mealLabel(key, prefs), lng: prefs.locale });
  return String(i18n.t(`common:meals.into.${key}` as 'common:meals.into.lunch', { context: prefs.region.toUpperCase() as 'CH', lng: prefs.locale }));
}

/** Repas standards affichés dans l'ordre, avec leur nom (remplace `MEALS` de `@shared/types` à l'affichage). */
export function standardMeals(prefs: MealPrefs = getPreferences()): Array<{ key: Meal; label: string }> {
  return STANDARD_MEALS.map((key) => ({ key, label: mealLabel(key, prefs) }));
}

/** Clé de repas utilisable dans le journal : repas standard, ou prise supplémentaire présente dans les préférences. */
export function isMealKey(v: unknown, prefs: Pick<UserPreferences, 'meals'> = getPreferences()): v is MealKey {
  if (typeof v !== 'string') return false;
  return isStandard(v) || prefs.meals.some((m) => m.key === v);
}

/**
 * Repas affichés dans le journal, dans l'ordre des préférences : les repas activés, plus ceux (même désactivés ou
 * retirés des préférences) qui ont des entrées ce jour-là (`alsoKeys`). Prises supplémentaires comprises.
 */
export function journalMeals(
  prefs: MealPrefs = getPreferences(),
  alsoKeys: ReadonlyArray<string> = [],
): Array<{ key: MealKey; label: string }> {
  const keys: MealKey[] = prefs.meals.filter((m) => m.enabled || alsoKeys.includes(m.key)).map((m) => m.key);
  // Clés absentes des préférences (prise supprimée depuis) : à la fin, repas standard d'abord.
  const extra = [...alsoKeys].filter((k) => !keys.includes(k as MealKey));
  extra.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  for (const k of extra) if (!keys.includes(k as MealKey)) keys.push(k as MealKey);
  return keys.map((key) => ({ key, label: mealLabel(key, prefs) }));
}

/**
 * Hook : fonction de nommage des repas, re-rendue quand la langue ou les préférences changent.
 * `const mealName = useMealLabel(); mealName('lunch')` ; `useMealLabel().standard()` pour la liste.
 */
export function useMealLabel(): ((key: MealKey | string) => string) & {
  standard: () => Array<{ key: Meal; label: string }>;
  journal: (alsoKeys?: ReadonlyArray<string>) => Array<{ key: MealKey; label: string }>;
} {
  const prefs = usePreferences();
  const { i18n: instance } = useTranslation();
  const lng = instance.language;
  return useMemo(() => {
    const p = { ...prefs, locale: undefined };
    const fn = (key: MealKey | string) => mealLabel(key, p);
    return Object.assign(fn, {
      standard: () => standardMeals(p),
      journal: (alsoKeys: ReadonlyArray<string> = []) => journalMeals(p, alsoKeys),
    });
    // `lng` : recalcul au changement de langue.
  }, [prefs, lng]);
}
