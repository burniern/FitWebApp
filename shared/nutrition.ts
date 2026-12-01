/**
 * Calculs nutritionnels partagés (docs/ARCHITECTURE.md §7). TypeScript pur, aucune dépendance.
 * Unités : kg, cm, kcal, g, ml.
 */
import type {
  ActivityLevel,
  Goal,
  Macros,
  Micros,
  MicroKey,
  NutritionTargets,
  ProfileInput,
  ProfilePreview,
  Sex,
} from './types';

export const ACTIVITY_FACTORS: Readonly<Record<ActivityLevel, number>> = {
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  active: 1.725,
  very_active: 1.9,
};

/** kcal par kg de masse corporelle (variation de poids). */
export const KCAL_PER_KG = 7700;
export const MAX_GAIN_RATE_KG = 0.5;
export const MAX_LOSS_RATE_KG = 1;
const PROTEIN_G_PER_KG: Readonly<Record<Goal, number>> = { lose: 2.0, maintain: 1.8, gain: 1.8 };

const round = (n: number, step = 1): number => Math.round(n / step) * step;
const round2 = (n: number): number => Math.round(n * 100) / 100;

/** Âge en années révolues à la date `today` (Date ou 'YYYY-MM-DD'). */
export function ageFromBirthDate(birthDate: string, today: Date | string = new Date()): number {
  const [by, bm, bd] = birthDate.split('-').map(Number) as [number, number, number];
  let ty: number, tm: number, td: number;
  if (typeof today === 'string') {
    [ty, tm, td] = today.split('-').map(Number) as [number, number, number];
  } else {
    ty = today.getFullYear();
    tm = today.getMonth() + 1;
    td = today.getDate();
  }
  let age = ty - by;
  if (tm < bm || (tm === bm && td < bd)) age -= 1;
  return Math.max(0, age);
}

/** Métabolisme de base, Mifflin-St Jeor (kcal/jour). */
export function bmr(sex: Sex, weightKg: number, heightCm: number, age: number): number {
  const base = 10 * weightKg + 6.25 * heightCm - 5 * age;
  return sex === 'male' ? base + 5 : base - 161;
}

/** Dépense énergétique totale = BMR × facteur d'activité. */
export function tdee(bmrKcal: number, activity: ActivityLevel): number {
  return bmrKcal * ACTIVITY_FACTORS[activity];
}

/** Objectif calorique (arrondi à 10 kcal) et avertissements éventuels. */
export function calorieTarget(
  input: { sex: Sex; goal: Goal; weekly_rate_kg: number },
  bmrKcal: number,
  tdeeKcal: number,
): { kcal: number; warnings: string[] } {
  const warnings: string[] = [];
  let kcal = tdeeKcal;
  if (input.goal === 'lose') {
    const rate = Math.min(Math.max(input.weekly_rate_kg, 0), MAX_LOSS_RATE_KG);
    if (rate > 0.75) warnings.push('Rythme de perte élevé : 0,5 à 0,75 kg par semaine est plus facile à tenir.');
    kcal = tdeeKcal - (rate * KCAL_PER_KG) / 7;
    const floor = Math.max(bmrKcal, input.sex === 'female' ? 1200 : 1500);
    if (kcal < floor) {
      kcal = floor;
      warnings.push('Objectif calorique relevé au minimum recommandé : le rythme de perte sera plus lent.');
    }
  } else if (input.goal === 'gain') {
    let rate = Math.max(input.weekly_rate_kg, 0);
    if (rate > MAX_GAIN_RATE_KG) {
      rate = MAX_GAIN_RATE_KG;
      warnings.push('Rythme de prise plafonné à 0,5 kg par semaine pour limiter la prise de graisse.');
    }
    kcal = tdeeKcal + (rate * KCAL_PER_KG) / 7;
  }
  return { kcal: round(kcal, 10), warnings };
}

/** Répartition des macros, fibres et eau pour un objectif calorique donné. */
export function macroTargets(kcal: number, weightKg: number, goal: Goal): NutritionTargets {
  const protein = round(weightKg * PROTEIN_G_PER_KG[goal]);
  const fat = round(Math.max((kcal * 0.25) / 9, 0.6 * weightKg));
  const carbs = Math.max(0, round((kcal - protein * 4 - fat * 9) / 4));
  return {
    kcal,
    protein_g: protein,
    carbs_g: carbs,
    fat_g: fat,
    fiber_g: round((kcal / 1000) * 14),
    water_ml: round(weightKg * 35, 250),
  };
}

/** Calcul complet (âge, BMR, TDEE, objectifs) à partir des données du profil. */
export function computeTargets(
  input: Pick<ProfileInput, 'sex' | 'birth_date' | 'height_cm' | 'weight_kg' | 'activity_level' | 'goal' | 'weekly_rate_kg'>,
  today: Date | string = new Date(),
): ProfilePreview {
  const age = ageFromBirthDate(input.birth_date, today);
  const b = bmr(input.sex, input.weight_kg, input.height_cm, age);
  const t = tdee(b, input.activity_level);
  const { kcal, warnings } = calorieTarget(input, b, t);
  return { age, bmr: round(b), tdee: round(t), targets: macroTargets(kcal, input.weight_kg, input.goal), warnings };
}

// ───────────── Nutriments ─────────────

const NULLABLE_KEYS = ['fiber_g', 'sugars_g', 'sat_fat_g', 'salt_g'] as const;
const REQUIRED_KEYS = ['kcal', 'protein_g', 'carbs_g', 'fat_g'] as const;

export type MacrosWithMicros = Macros & { micros: Micros };

export function emptyMacros(): MacrosWithMicros {
  return { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: null, sugars_g: null, sat_fat_g: null, salt_g: null, micros: {} };
}

/** Valeurs pour `quantityG` grammes à partir des valeurs pour 100 g (arrondies au centième). */
export function scaleMacros(per100: Macros & { micros?: Micros }, quantityG: number): MacrosWithMicros {
  const f = quantityG / 100;
  const out = emptyMacros();
  for (const k of REQUIRED_KEYS) out[k] = round2(per100[k] * f);
  for (const k of NULLABLE_KEYS) {
    const v = per100[k];
    out[k] = v === null || v === undefined ? null : round2(v * f);
  }
  for (const [k, v] of Object.entries(per100.micros ?? {}) as Array<[MicroKey, number | undefined]>) {
    if (typeof v === 'number') out.micros[k] = round2(v * f);
  }
  return out;
}

/** Somme de valeurs nutritionnelles. Un champ facultatif reste null seulement si toutes les valeurs sont null. */
export function sumMacros(items: ReadonlyArray<Macros & { micros?: Micros }>): MacrosWithMicros {
  const out = emptyMacros();
  for (const item of items) {
    for (const k of REQUIRED_KEYS) out[k] += item[k];
    for (const k of NULLABLE_KEYS) {
      const v = item[k];
      if (v !== null && v !== undefined) out[k] = (out[k] ?? 0) + v;
    }
    for (const [k, v] of Object.entries(item.micros ?? {}) as Array<[MicroKey, number | undefined]>) {
      if (typeof v === 'number') out.micros[k] = (out.micros[k] ?? 0) + v;
    }
  }
  for (const k of REQUIRED_KEYS) out[k] = round2(out[k]);
  for (const k of NULLABLE_KEYS) if (out[k] !== null) out[k] = round2(out[k]);
  for (const k of Object.keys(out.micros) as MicroKey[]) out.micros[k] = round2(out.micros[k]!);
  return out;
}
