/**
 * Libellés, validation et calculs d'affichage du profil et des objectifs nutritionnels.
 */
import type { ActivityLevel, Goal, NutritionTargets, ProfileInput, Sex } from '@shared/types';
import { ageFromBirthDate, MAX_GAIN_RATE_KG, MAX_LOSS_RATE_KG } from '@shared/nutrition';
import i18n, { lazyTexts } from '../i18n';
import { formatQuantity, todayISO } from './format';

const SEXES: readonly Sex[] = ['male', 'female'];
const ACTIVITIES: readonly ActivityLevel[] = ['sedentary', 'light', 'moderate', 'active', 'very_active'];
const GOALS: readonly Goal[] = ['lose', 'maintain', 'gain'];

/** Options traduites (évaluées à chaque lecture, dans la langue courante). */
export const SEX_OPTIONS: ReadonlyArray<{ value: Sex; label: string }> = lazyTexts(() =>
  SEXES.map((value) => ({ value, label: i18n.t(`profile:options.sex.${value}`) })),
);

export const ACTIVITY_OPTIONS: ReadonlyArray<{ value: ActivityLevel; label: string; description: string }> = lazyTexts(() =>
  ACTIVITIES.map((value) => ({
    value,
    label: i18n.t(`profile:options.activity.${value}.label`),
    description: i18n.t(`profile:options.activity.${value}.description`),
  })),
);

export const GOAL_OPTIONS: ReadonlyArray<{ value: Goal; label: string; description: string }> = lazyTexts(() =>
  GOALS.map((value) => ({
    value,
    label: i18n.t(`profile:options.goal.${value}.label`),
    description: i18n.t(`profile:options.goal.${value}.description`),
  })),
);

export const RATE_OPTIONS: Readonly<Record<Goal, ReadonlyArray<number>>> = {
  lose: [0.25, 0.5, 0.75, 1],
  maintain: [],
  gain: [0.1, 0.25, 0.5],
};

export const DEFAULT_RATE: Readonly<Record<Goal, number>> = { lose: 0.5, maintain: 0, gain: 0.25 };

export const labelOf = <T extends string>(options: ReadonlyArray<{ value: T; label: string }>, v: T): string =>
  options.find((o) => o.value === v)?.label ?? v;

/** « 0,5 kg / semaine » (ou « 1,1 lb / semaine » en impérial). */
export function formatRate(rate: number): string {
  return i18n.t('profile:options.perWeek', { value: formatQuantity('weight', rate, 2) });
}

/** Brouillon de formulaire : champs encore incomplets possibles. */
export interface ProfileDraft {
  sex: Sex | null;
  birth_date: string;
  height_cm: number | null;
  weight_kg: number | null;
  activity_level: ActivityLevel | null;
  goal: Goal | null;
  weekly_rate_kg: number;
}

export const EMPTY_DRAFT: ProfileDraft = {
  sex: null,
  birth_date: '',
  height_cm: null,
  weight_kg: null,
  activity_level: null,
  goal: null,
  weekly_rate_kg: 0,
};

export type DraftErrors = Partial<Record<keyof ProfileDraft, string>>;

export const MIN_AGE = 14;
export const MAX_AGE = 100;

export function validateSexBirth(d: ProfileDraft, today: string = todayISO()): DraftErrors {
  const e: DraftErrors = {};
  if (!d.sex) e.sex = i18n.t('profile:validation.sex');
  if (!d.birth_date || !/^\d{4}-\d{2}-\d{2}$/.test(d.birth_date)) {
    e.birth_date = i18n.t('profile:validation.birthDate');
  } else if (d.birth_date > today) {
    e.birth_date = i18n.t('profile:validation.birthFuture');
  } else {
    const age = ageFromBirthDate(d.birth_date, today);
    if (age < MIN_AGE) e.birth_date = i18n.t('profile:validation.ageMin', { n: MIN_AGE });
    else if (age > MAX_AGE) e.birth_date = i18n.t('profile:validation.ageMax', { n: MAX_AGE });
  }
  return e;
}

export function validateBody(d: ProfileDraft): DraftErrors {
  const e: DraftErrors = {};
  if (d.height_cm === null) e.height_cm = i18n.t('profile:validation.height');
  else if (d.height_cm < 100 || d.height_cm > 250)
    e.height_cm = i18n.t('profile:validation.heightRange', { min: formatQuantity('height', 100, 0), max: formatQuantity('height', 250, 0) });
  if (d.weight_kg === null) e.weight_kg = i18n.t('profile:validation.weight');
  else if (d.weight_kg < 30 || d.weight_kg > 300)
    e.weight_kg = i18n.t('profile:validation.weightRange', { min: formatQuantity('weight', 30, 0), max: formatQuantity('weight', 300, 0) });
  return e;
}

export function validateActivity(d: ProfileDraft): DraftErrors {
  return d.activity_level ? {} : { activity_level: i18n.t('profile:validation.activity') };
}

export function validateGoal(d: ProfileDraft): DraftErrors {
  const e: DraftErrors = {};
  if (!d.goal) e.goal = i18n.t('profile:validation.goal');
  else if (d.goal === 'lose' && (d.weekly_rate_kg <= 0 || d.weekly_rate_kg > MAX_LOSS_RATE_KG))
    e.weekly_rate_kg = i18n.t('profile:validation.rateLose');
  else if (d.goal === 'gain' && (d.weekly_rate_kg <= 0 || d.weekly_rate_kg > MAX_GAIN_RATE_KG))
    e.weekly_rate_kg = i18n.t('profile:validation.rateGain');
  return e;
}

export function validateDraft(d: ProfileDraft, today?: string): DraftErrors {
  return { ...validateSexBirth(d, today), ...validateBody(d), ...validateActivity(d), ...validateGoal(d) };
}

export const hasErrors = (e: Readonly<Record<string, string | undefined>>): boolean => Object.keys(e).length > 0;

/** Convertit un brouillon valide en données d'API (sans objectifs). Retourne null si incomplet. */
export function draftToInput(d: ProfileDraft): Omit<ProfileInput, 'targets' | 'targets_mode'> | null {
  if (hasErrors(validateDraft(d))) return null;
  return {
    sex: d.sex!,
    birth_date: d.birth_date,
    height_cm: d.height_cm!,
    weight_kg: d.weight_kg!,
    activity_level: d.activity_level!,
    goal: d.goal!,
    weekly_rate_kg: d.goal === 'maintain' ? 0 : d.weekly_rate_kg,
  };
}

export function profileToDraft(p: Omit<ProfileInput, 'targets' | 'targets_mode'>): ProfileDraft {
  return {
    sex: p.sex,
    birth_date: p.birth_date,
    height_cm: p.height_cm,
    weight_kg: p.weight_kg,
    activity_level: p.activity_level,
    goal: p.goal,
    weekly_rate_kg: p.weekly_rate_kg,
  };
}

// ───────────── Répartition des macros ─────────────

export const KCAL_PER_G = { protein: 4, carbs: 4, fat: 9 } as const;

export interface MacroSplit {
  /** kcal issues des macros (P×4 + G×4 + L×9). */
  macroKcal: number;
  protein_pct: number;
  carbs_pct: number;
  fat_pct: number;
  /** Écart entre l'objectif kcal et les kcal des macros (positif : macros sous l'objectif). */
  diff_kcal: number;
}

/**
 * Part de chaque macro dans les kcal (4 / 4 / 9 kcal par g).
 * Les pourcentages sont rapportés à l'objectif kcal s'il est > 0, sinon au total des macros. Arrondis à l'unité.
 */
export function macroSplit(t: Pick<NutritionTargets, 'kcal' | 'protein_g' | 'carbs_g' | 'fat_g'>): MacroSplit {
  const p = Math.max(0, t.protein_g) * KCAL_PER_G.protein;
  const c = Math.max(0, t.carbs_g) * KCAL_PER_G.carbs;
  const f = Math.max(0, t.fat_g) * KCAL_PER_G.fat;
  const macroKcal = p + c + f;
  const base = t.kcal > 0 ? t.kcal : macroKcal;
  const pct = (v: number) => (base > 0 ? Math.round((v / base) * 100) : 0);
  return {
    macroKcal: Math.round(macroKcal),
    protein_pct: pct(p),
    carbs_pct: pct(c),
    fat_pct: pct(f),
    diff_kcal: Math.round(t.kcal - macroKcal),
  };
}

export type TargetsDraft = { [K in keyof NutritionTargets]: number | null };

export function validateTargets(t: TargetsDraft): Partial<Record<keyof NutritionTargets, string>> {
  const e: Partial<Record<keyof NutritionTargets, string>> = {};
  if (t.kcal === null) e.kcal = i18n.t('profile:validation.kcal');
  else if (t.kcal < 800 || t.kcal > 6000)
    e.kcal = i18n.t('profile:validation.between', { min: formatQuantity('energy', 800), max: formatQuantity('energy', 6000) });
  const grams: Array<[keyof NutritionTargets, number]> = [
    ['protein_g', 500],
    ['carbs_g', 1000],
    ['fat_g', 400],
    ['fiber_g', 150],
  ];
  for (const [k, max] of grams) {
    const v = t[k];
    if (v === null) e[k] = i18n.t('profile:validation.required');
    else if (v < 0 || v > max) e[k] = i18n.t('profile:validation.between', { min: '0', max: `${max}\u00a0g` });
  }
  if (t.water_ml === null) e.water_ml = i18n.t('profile:validation.required');
  else if (t.water_ml < 500 || t.water_ml > 8000)
    e.water_ml = i18n.t('profile:validation.between', { min: formatQuantity('volume', 500), max: formatQuantity('volume', 8000) });
  return e;
}
