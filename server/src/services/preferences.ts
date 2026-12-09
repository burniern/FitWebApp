/**
 * Préférences utilisateur (phase 12, docs/LANCEMENT_PUBLIC.md) : langue, pays, fuseau horaire, unités d'affichage,
 * thème, mode « grand confort », repas (noms et parts de l'objectif calorique), cartes de remerciement.
 * Stockage : table `user_preferences` (une ligne par compte). Un compte sans ligne reçoit les valeurs par défaut
 * (fuseau : `config.tz`). Le fuseau sert partout où le « jour » compte (journal, tableau de bord, quotas IA,
 * rappels, limites quotidiennes).
 */
import { z } from 'zod';
import type { AppLocale, Meal, MealKey, MealSlotPreference, ThemePreference, UnitSystem, UserPreferences } from '../../../shared/types';
import { get, run, type Db } from '../db/index';
import { defaultMealLabel, intlLocale, t } from './i18n';

export const DEFAULT_LOCALE: AppLocale = 'fr';
export const DEFAULT_REGION = 'CH';
export const STANDARD_MEALS: readonly Meal[] = ['breakfast', 'lunch', 'dinner', 'snack'];
/** Parts par défaut de l'objectif calorique (docs/BATCH_COOKING.md §2). */
export const DEFAULT_MEAL_SHARES: Readonly<Record<Meal, number>> = { breakfast: 0.25, lunch: 0.35, dinner: 0.3, snack: 0.1 };
export const MAX_MEALS = 8;
export const MEAL_LABEL_MAX = 30;

/** Codes pays ISO 3166-1 alpha-2 attribués (liste embarquée). */
export const REGION_CODES: ReadonlySet<string> = new Set(
  (
    'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ ' +
    'CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO ' +
    'FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE ' +
    'JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO ' +
    'MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW ' +
    'PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM ' +
    'TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'
  ).split(' '),
);

// ───────────── Fuseaux horaires ─────────────

const TZ_NAME_RE = /^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+){0,2}$/;
const tzCache = new Map<string, string | null>();
let supportedZones: Map<string, string> | null = null;

/** Fuseaux connus de `Intl`, indexés en minuscules (casse officielle en valeur). */
function supported(): Map<string, string> {
  supportedZones ??= new Map(Intl.supportedValuesOf('timeZone').map((z) => [z.toLowerCase(), z]));
  return supportedZones;
}

/**
 * Nom IANA à enregistrer, ou null si le fuseau est inconnu de `Intl`. Le nom choisi est conservé (un alias comme
 * « America/Montreal » n'est pas remplacé par « America/Toronto ») ; une casse incorrecte est corrigée
 * (« europe/zurich » → « Europe/Zurich »).
 */
export function canonicalTimeZone(tz: string): string | null {
  if (tz.length > 64 || !TZ_NAME_RE.test(tz)) return null;
  const cached = tzCache.get(tz);
  if (cached !== undefined) return cached;
  let out: string | null;
  try {
    const resolved = new Intl.DateTimeFormat('en-US', { timeZone: tz }).resolvedOptions().timeZone;
    const known = supported().get(tz.toLowerCase());
    // Casse exacte acceptée telle quelle ; sinon la casse officielle (liste Intl), à défaut le nom résolu.
    out = known ?? (resolved.toLowerCase() === tz.toLowerCase() || /[A-Z]/.test(tz) ? tz : resolved);
  } catch {
    out = null;
  }
  if (tzCache.size < 1000) tzCache.set(tz, out);
  return out;
}

// ───────────── Valeurs par défaut ─────────────

export function defaultMeals(): MealSlotPreference[] {
  return STANDARD_MEALS.map((key) => ({ key, label: null, enabled: true, share: DEFAULT_MEAL_SHARES[key] }));
}

export function defaultPreferences(timezone: string): UserPreferences {
  return {
    locale: DEFAULT_LOCALE,
    region: DEFAULT_REGION,
    timezone: canonicalTimeZone(timezone) ?? 'Europe/Zurich',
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
    tour_done: false,
  };
}

/** Langue et pays déduits d'une étiquette « fr-CH » (langue non prise en charge → défauts). */
export function fromLocaleTag(tag: string | null | undefined): { locale: AppLocale; region: string } {
  const m = /^([a-z]{2})(?:-([A-Z]{2}))?$/.exec(tag ?? '');
  const lang = m?.[1];
  const locale: AppLocale = lang === 'fr' || lang === 'de' || lang === 'it' || lang === 'en' ? lang : DEFAULT_LOCALE;
  const region = m?.[2] && REGION_CODES.has(m[2]) ? m[2] : DEFAULT_REGION;
  return { locale, region };
}

// ───────────── Validation ─────────────

export const CUSTOM_KEY_RE = /^custom_[1-9]\d{0,2}$/;
// Caractères de contrôle et chevrons interdits dans les libellés.
const LABEL_FORBIDDEN_RE = /[<>\p{Cc}\p{Cf}]/u;

const mealSlotSchema = z
  .object({
    key: z
      .string({ error: 'Clé de repas obligatoire.' })
      .refine(
        (k) => (STANDARD_MEALS as readonly string[]).includes(k) || CUSTOM_KEY_RE.test(k),
        'Clé de repas invalide (breakfast, lunch, dinner, snack ou custom_<n>).',
      ),
    label: z
      .string({ error: 'Libellé invalide.' })
      .trim()
      .max(MEAL_LABEL_MAX, `Nom de repas : ${MEAL_LABEL_MAX} caractères au maximum.`)
      .refine((s) => !LABEL_FORBIDDEN_RE.test(s), 'Nom de repas : caractères < > et caractères de contrôle interdits.')
      .nullable()
      .transform((s) => (s === null || s === '' ? null : s)),
    enabled: z.boolean({ error: 'État du repas (activé) : booléen attendu.' }),
    share: z
      .number({ error: 'Part du repas : nombre attendu.' })
      .min(0, 'Part du repas : valeur positive ou nulle attendue.')
      .max(100, 'Part du repas : 100 au maximum.'),
  })
  .strict();

/**
 * Repas : 1 à 8 prises, clés uniques, au moins une prise activée avec une part non nulle. Les parts des prises
 * activées sont normalisées (somme = 1, 4 décimales) ; celles des prises désactivées valent 0.
 */
export const mealsSchema = z
  .array(mealSlotSchema, { error: 'Liste de repas attendue.' })
  .min(1, 'Au moins un repas est nécessaire.')
  .max(MAX_MEALS, `${MAX_MEALS} repas au maximum.`)
  .superRefine((meals, ctx) => {
    const keys = new Set<string>();
    for (const [i, m] of meals.entries()) {
      if (keys.has(m.key)) ctx.addIssue({ code: 'custom', message: `Repas en double : ${m.key}.`, path: [i, 'key'] });
      keys.add(m.key);
    }
    if (!meals.some((m) => m.enabled)) ctx.addIssue({ code: 'custom', message: 'Activez au moins un repas.' });
    else if (!meals.some((m) => m.enabled && m.share > 0)) {
      ctx.addIssue({ code: 'custom', message: 'Les parts des repas activés ne peuvent pas être toutes nulles.' });
    }
  })
  .transform((meals): MealSlotPreference[] => normalizeShares(meals as MealSlotPreference[]));

function normalizeShares(meals: MealSlotPreference[]): MealSlotPreference[] {
  const total = meals.reduce((s, m) => s + (m.enabled ? m.share : 0), 0);
  if (!(total > 0)) return defaultMeals();
  const out = meals.map((m) => ({ ...m, share: m.enabled ? Math.round((m.share / total) * 10_000) / 10_000 : 0 }));
  // Arrondi : l'écart résiduel va à la plus grande part (somme exacte à 4 décimales).
  const diff = Math.round((1 - out.reduce((s, m) => s + m.share, 0)) * 10_000) / 10_000;
  if (diff !== 0) {
    const biggest = out.reduce((a, b) => (b.share > a.share ? b : a));
    biggest.share = Math.round((biggest.share + diff) * 10_000) / 10_000;
  }
  return out;
}

const timezoneSchema = z
  .string({ error: 'Fuseau horaire : texte attendu.' })
  .trim()
  .transform((tz, ctx) => {
    const canonical = canonicalTimeZone(tz);
    if (!canonical) {
      ctx.addIssue({ code: 'custom', message: 'Fuseau horaire inconnu (nom IANA attendu, ex. Europe/Zurich).' });
      return z.NEVER;
    }
    return canonical;
  });

export const regionSchema = z
  .string({ error: 'Pays : code ISO à deux lettres attendu.' })
  .trim()
  .toUpperCase()
  .refine((r) => REGION_CODES.has(r), 'Pays inconnu (code ISO 3166-1 alpha-2 attendu, ex. CH).');

/** PUT /api/account/preferences : mise à jour partielle (champs absents inchangés). */
export const preferencesUpdateSchema = z
  .object({
    locale: z.enum(['fr', 'de', 'it', 'en'], { error: 'Langue invalide (fr, de, it ou en).' }).optional(),
    region: regionSchema.optional(),
    timezone: timezoneSchema.optional(),
    unit_system: z.enum(['metric', 'imperial'], { error: 'Système d’unités invalide (metric ou imperial).' }).optional(),
    energy_unit: z.enum(['kcal', 'kj'], { error: 'Unité d’énergie invalide (kcal ou kj).' }).optional(),
    theme: z.enum(['auto', 'light', 'dark'], { error: 'Thème invalide (auto, light ou dark).' }).optional(),
    comfort: z.boolean({ error: 'Mode grand confort : booléen attendu.' }).optional(),
    meals: mealsSchema.optional(),
    donation_prompts: z.boolean({ error: 'Cartes de remerciement : booléen attendu.' }).optional(),
    fasting: z.boolean({ error: 'Jeûne intermittent : booléen attendu.' }).optional(),
    activity_to_target: z.boolean({ error: 'Ajout de l’activité à l’objectif : booléen attendu.' }).optional(),
    badges: z.boolean({ error: 'Régularité et badges : booléen attendu.' }).optional(),
    voice_input: z.boolean({ error: 'Saisie vocale : booléen attendu.' }).optional(),
    tour_done: z.boolean({ error: 'Visite guidée : booléen attendu.' }).optional(),
  })
  .strict();

/** Fuseau envoyé à l'inscription : invalide → ignoré (défaut), jamais bloquant. */
export function signupTimeZone(tz: string | undefined): string | null {
  return tz === undefined ? null : canonicalTimeZone(tz.trim());
}

// ───────────── Lecture / écriture ─────────────

interface PreferencesRow {
  user_id: number;
  locale: string;
  region: string;
  timezone: string;
  unit_system: string;
  energy_unit: string;
  theme: string;
  comfort: number;
  meals: string;
  donation_prompts: number;
  fasting: number;
  activity_to_target?: number;
  badges?: number;
  voice_input?: number;
  tour_done?: number;
}

function parseMeals(raw: string): MealSlotPreference[] {
  try {
    const parsed = mealsSchema.safeParse(JSON.parse(raw));
    if (parsed.success) return parsed.data;
  } catch {
    // JSON corrompu : défauts
  }
  return defaultMeals();
}

/** Préférences du compte (valeurs par défaut si aucune ligne ; valeurs corrompues remplacées par les défauts). */
export function getPreferences(db: Db, userId: number, defaultTimeZone: string): UserPreferences {
  const row = get<PreferencesRow>(db, 'SELECT * FROM user_preferences WHERE user_id = ?', userId);
  const d = defaultPreferences(defaultTimeZone);
  if (!row) return d;
  const locale = (['fr', 'de', 'it', 'en'] as const).find((l) => l === row.locale) ?? d.locale;
  return {
    locale,
    region: REGION_CODES.has(row.region) ? row.region : d.region,
    timezone: canonicalTimeZone(row.timezone) ?? d.timezone,
    unit_system: (row.unit_system === 'imperial' ? 'imperial' : 'metric') satisfies UnitSystem,
    energy_unit: row.energy_unit === 'kj' ? 'kj' : 'kcal',
    theme: (row.theme === 'light' || row.theme === 'dark' ? row.theme : 'auto') satisfies ThemePreference,
    comfort: row.comfort === 1,
    meals: parseMeals(row.meals),
    donation_prompts: row.donation_prompts === 1,
    fasting: row.fasting === 1,
    activity_to_target: row.activity_to_target === 1,
    badges: row.badges !== 0,
    voice_input: row.voice_input === 1,
    tour_done: row.tour_done === 1,
  };
}

/** Enregistre (insère ou remplace) les préférences complètes du compte. */
export function savePreferences(db: Db, userId: number, p: UserPreferences, nowIso: string): void {
  run(
    db,
    `INSERT INTO user_preferences (user_id, locale, region, timezone, unit_system, energy_unit, theme, comfort, meals,
       donation_prompts, fasting, updated_at, activity_to_target, badges, voice_input, tour_done)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (user_id) DO UPDATE SET locale = excluded.locale, region = excluded.region, timezone = excluded.timezone,
       unit_system = excluded.unit_system, energy_unit = excluded.energy_unit, theme = excluded.theme,
       comfort = excluded.comfort, meals = excluded.meals, donation_prompts = excluded.donation_prompts,
       fasting = excluded.fasting, updated_at = excluded.updated_at, activity_to_target = excluded.activity_to_target,
       badges = excluded.badges, voice_input = excluded.voice_input, tour_done = excluded.tour_done`,
    userId,
    p.locale,
    p.region,
    p.timezone,
    p.unit_system,
    p.energy_unit,
    p.theme,
    p.comfort ? 1 : 0,
    JSON.stringify(p.meals),
    p.donation_prompts ? 1 : 0,
    p.fasting ? 1 : 0,
    nowIso,
    p.activity_to_target ? 1 : 0,
    p.badges ? 1 : 0,
    p.voice_input ? 1 : 0,
    p.tour_done ? 1 : 0,
  );
}

/** Repas de l'utilisateur (préférences ; repas par défaut sans ligne). */
export function userMeals(db: Db, userId: number): MealSlotPreference[] {
  const row = get<{ meals: string }>(db, 'SELECT meals FROM user_preferences WHERE user_id = ?', userId);
  return row ? parseMeals(row.meals) : defaultMeals();
}

/**
 * Clé de repas autorisée pour le journal de l'utilisateur : un des 4 repas standard (toujours, même désactivé :
 * les anciennes entrées restent modifiables) ou une prise supplémentaire `custom_<n>` présente dans ses préférences.
 */
export function isUserMealKey(db: Db, userId: number, key: string): key is MealKey {
  if ((STANDARD_MEALS as readonly string[]).includes(key)) return true;
  return CUSTOM_KEY_RE.test(key) && userMeals(db, userId).some((m) => m.key === key);
}

/** Fuseau horaire du compte (`fallback` = `config.tz` si aucune préférence valide). */
export function userTimeZone(db: Db, userId: number, fallback: string): string {
  const row = get<{ timezone: string }>(db, 'SELECT timezone FROM user_preferences WHERE user_id = ?', userId);
  return (row && canonicalTimeZone(row.timezone)) ?? canonicalTimeZone(fallback) ?? 'Europe/Zurich';
}

/** Langue du compte (catalogue : noms d'aliments et d'exercices, programmes, libellés) ; français par défaut. */
export function userLocale(db: Db, userId: number): AppLocale {
  const row = get<{ locale: string }>(db, 'SELECT locale FROM user_preferences WHERE user_id = ?', userId);
  return (['fr', 'de', 'it', 'en'] as const).find((l) => l === row?.locale) ?? DEFAULT_LOCALE;
}

// ───────────── Repas ─────────────

/** Nom affiché d'un repas : libellé personnalisé, sinon nom par défaut selon la langue et le pays. */
export function mealLabel(p: Pick<UserPreferences, 'locale' | 'region' | 'meals'>, key: string): string {
  const slot = p.meals.find((m) => m.key === key);
  if (slot?.label) return slot.label;
  if ((STANDARD_MEALS as readonly string[]).includes(key)) return defaultMealLabel(key as Meal, p.locale, p.region);
  const n = /^custom_(\d+)$/.exec(key)?.[1];
  return t(p.locale, 'meal.custom', { n: n ?? '?' });
}

/**
 * Part de l'objectif quotidien de chaque repas standard : celle des préférences si le repas est activé, sinon la
 * part par défaut (un repas désactivé peut tout de même être demandé, par ex. au batch cooking).
 */
export function mealShares(p: Pick<UserPreferences, 'meals'>): Record<Meal, number> {
  const out = { ...DEFAULT_MEAL_SHARES };
  for (const m of p.meals) {
    if (m.enabled && (STANDARD_MEALS as readonly string[]).includes(m.key)) out[m.key as Meal] = m.share;
  }
  return out;
}

// ───────────── Formats ─────────────

/** Formatage selon la langue + le pays du compte. */
export function formatterFor(p: Pick<UserPreferences, 'locale' | 'region'>): {
  locale: string;
  number: (n: number) => string;
  energy: (kcal: number, unit: UserPreferences['energy_unit']) => string;
} {
  const locale = intlLocale(p.locale, p.region);
  const nf = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
  const number = (n: number) => nf.format(Math.round(n));
  return {
    locale,
    number,
    // Stockage en kcal ; affichage en kJ si choisi (1 kcal = 4,184 kJ).
    energy: (kcal, unit) => (unit === 'kj' ? `${number(kcal * 4.184)} kJ` : `${number(kcal)} kcal`),
  };
}
