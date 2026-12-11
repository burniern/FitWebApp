/**
 * Préférences d'affichage (phase 12) : magasin local synchronisé avec `MeResponse.preferences`.
 *
 * - Avant la connexion (ou hors ligne), les préférences viennent du stockage local, sinon de la détection
 *   (`navigator.languages`, fuseau du système). Une fois connecté, le serveur fait foi.
 * - Les « appliqueurs » (thème, langue, formats, unités : voir `src/app/appearance.ts`) s'abonnent au magasin,
 *   ce qui rend tout changement immédiat (page Préférences, onboarding, inscription).
 */
import { useSyncExternalStore } from 'react';
import type { AppLocale, Meal, MealSlotPreference, UserPreferences } from '@shared/types';

export const STANDARD_MEALS: readonly Meal[] = ['breakfast', 'lunch', 'dinner', 'snack'];
export const DEFAULT_MEAL_SHARES: Readonly<Record<Meal, number>> = { breakfast: 0.25, lunch: 0.35, dinner: 0.3, snack: 0.1 };
export const MAX_MEALS = 8;
export const MEAL_LABEL_MAX = 30;
export const SUPPORTED_LOCALES: readonly AppLocale[] = ['fr', 'de', 'it', 'en'];
export const DEFAULT_REGION = 'CH';

const STORAGE_KEY = 'fitwebapp.preferences';

export function defaultMeals(): MealSlotPreference[] {
  return STANDARD_MEALS.map((key) => ({ key, label: null, enabled: true, share: DEFAULT_MEAL_SHARES[key] }));
}

export function isAppLocale(v: unknown): v is AppLocale {
  return typeof v === 'string' && (SUPPORTED_LOCALES as readonly string[]).includes(v);
}

/** Première langue prise en charge parmi les langues du navigateur (« de-CH » → « de »), sinon « fr ». */
export function detectLocale(languages: readonly string[] = navigatorLanguages()): AppLocale {
  for (const tag of languages) {
    const lang = tag.slice(0, 2).toLowerCase();
    if (isAppLocale(lang)) return lang;
  }
  return 'fr';
}

/** Pays de la première langue qui en précise un (« fr-BE » → « BE »), sinon CH. */
export function detectRegion(languages: readonly string[] = navigatorLanguages()): string {
  for (const tag of languages) {
    const m = /^[a-z]{2,3}[-_]([A-Za-z]{2})\b/.exec(tag);
    if (m?.[1]) return m[1].toUpperCase();
  }
  return DEFAULT_REGION;
}

export function detectTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Zurich';
  } catch {
    return 'Europe/Zurich';
  }
}

function navigatorLanguages(): readonly string[] {
  if (typeof navigator === 'undefined') return [];
  return navigator.languages?.length ? navigator.languages : navigator.language ? [navigator.language] : [];
}

export function defaultPreferences(languages?: readonly string[]): UserPreferences {
  return {
    locale: detectLocale(languages),
    region: detectRegion(languages),
    timezone: detectTimeZone(),
    unit_system: 'metric',
    energy_unit: 'kcal',
    theme: 'auto',
    comfort: false,
    meals: defaultMeals(),
    donation_prompts: true,
    fasting: false,
    activity_to_target: false,
    badges: true,
    voice_input: false,
    tour_done: true,
  };
}

/** Complète / corrige des préférences partielles ou anciennes (champ manquant → valeur de `base`). */
export function normalizePreferences(p: Partial<UserPreferences> | null | undefined, base: UserPreferences): UserPreferences {
  if (!p || typeof p !== 'object') return base;
  const meals = Array.isArray(p.meals) && p.meals.length > 0 ? p.meals : base.meals;
  return {
    locale: isAppLocale(p.locale) ? p.locale : base.locale,
    region: typeof p.region === 'string' && /^[A-Z]{2}$/i.test(p.region) ? p.region.toUpperCase() : base.region,
    timezone: typeof p.timezone === 'string' && p.timezone ? p.timezone : base.timezone,
    unit_system: p.unit_system === 'imperial' || p.unit_system === 'metric' ? p.unit_system : base.unit_system,
    energy_unit: p.energy_unit === 'kj' || p.energy_unit === 'kcal' ? p.energy_unit : base.energy_unit,
    theme: p.theme === 'light' || p.theme === 'dark' || p.theme === 'auto' ? p.theme : base.theme,
    comfort: typeof p.comfort === 'boolean' ? p.comfort : base.comfort,
    fasting: typeof p.fasting === 'boolean' ? p.fasting : base.fasting,
    meals,
    donation_prompts: typeof p.donation_prompts === 'boolean' ? p.donation_prompts : base.donation_prompts,
    activity_to_target: typeof p.activity_to_target === 'boolean' ? p.activity_to_target : base.activity_to_target,
    badges: typeof p.badges === 'boolean' ? p.badges : base.badges,
    voice_input: typeof p.voice_input === 'boolean' ? p.voice_input : base.voice_input,
    tour_done: typeof p.tour_done === 'boolean' ? p.tour_done : base.tour_done,
  };
}

/** Étiquette BCP 47 pour `Intl` (« fr » + « CH » → « fr-CH »), repli « fr-CH ». */
export function intlLocale(p: Pick<UserPreferences, 'locale' | 'region'>): string {
  try {
    return Intl.getCanonicalLocales(`${p.locale}-${p.region}`)[0] ?? 'fr-CH';
  } catch {
    return 'fr-CH';
  }
}

// ───────────── Magasin ─────────────

type Listener = (p: UserPreferences, previous: UserPreferences) => void;

function readStored(): Partial<UserPreferences> | null {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
    return raw ? (JSON.parse(raw) as Partial<UserPreferences>) : null;
  } catch {
    return null;
  }
}

let current: UserPreferences = normalizePreferences(readStored(), defaultPreferences());
const listeners = new Set<Listener>();

export function getPreferences(): UserPreferences {
  return current;
}

/** Remplace (ou complète) les préférences courantes, les mémorise localement et notifie les appliqueurs. */
export function setPreferences(next: Partial<UserPreferences>): UserPreferences {
  const previous = current;
  const merged = normalizePreferences({ ...current, ...next }, current);
  if (JSON.stringify(merged) === JSON.stringify(previous)) return previous;
  current = merged;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  } catch {
    /* stockage indisponible (navigation privée) : préférences de session seulement */
  }
  listeners.forEach((l) => l(current, previous));
  return current;
}

export function subscribePreferences(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Tests : réinitialise le magasin (sans stockage local) puis notifie les appliqueurs. */
export function resetPreferences(p: Partial<UserPreferences> = {}): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignoré */
  }
  const previous = current;
  current = normalizePreferences(p, defaultPreferences());
  listeners.forEach((l) => l(current, previous));
}

const subscribeReact = (cb: () => void) => subscribePreferences(() => cb());

/** Préférences courantes (réactif). */
export function usePreferences(): UserPreferences {
  return useSyncExternalStore(subscribeReact, getPreferences, getPreferences);
}

/** Mode « grand confort » actif (texte ×1,25, cibles 56–64 px, contraste élevé, animations coupées, interface simplifiée). */
export function useComfort(): boolean {
  return useSyncExternalStore(subscribeReact, () => current.comfort, () => current.comfort);
}

/** Parts normalisées (somme = 1) des repas activés ; les autres valent 0. */
export function normalizeMealShares(meals: MealSlotPreference[]): MealSlotPreference[] {
  const total = meals.reduce((s, m) => s + (m.enabled ? Math.max(0, m.share) : 0), 0);
  if (!(total > 0)) return meals.map((m) => ({ ...m, share: m.enabled ? 1 / Math.max(1, meals.filter((x) => x.enabled).length) : 0 }));
  return meals.map((m) => ({ ...m, share: m.enabled ? Math.max(0, m.share) / total : 0 }));
}

/** Prochaine clé libre pour une prise supplémentaire (`custom_1`, `custom_2`…). */
export function nextCustomMealKey(meals: MealSlotPreference[]): `custom_${number}` {
  let n = 1;
  const keys = new Set(meals.map((m) => m.key));
  while (keys.has(`custom_${n}`)) n++;
  return `custom_${n}`;
}
