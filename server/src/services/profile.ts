import type {
  ActivityLevel,
  Goal,
  NutritionTargets,
  Profile,
  ProfileInput,
  Sex,
  TargetsMode,
  WeightEntry,
} from '../../../shared/types';
import { computeTargets } from '../../../shared/nutrition';
import { get, run, type Db } from '../db/index';

interface ProfileRow {
  sex: Sex;
  birth_date: string;
  height_cm: number;
  weight_kg: number | null;
  activity_level: ActivityLevel;
  goal: Goal;
  weekly_rate_kg: number;
  targets_mode: TargetsMode;
  kcal_target: number | null;
  protein_g: number | null;
  carbs_g: number | null;
  fat_g: number | null;
  fiber_g: number | null;
  water_ml: number | null;
  onboarded: number;
  updated_at: string;
}

/** Pesée la plus récente (date ≤ `today`), ou undefined. */
export function latestWeight(db: Db, userId: number, today: string): WeightEntry | undefined {
  return get<WeightEntry>(
    db,
    'SELECT id, date, weight_kg, note FROM weights WHERE user_id = ? AND date <= ? ORDER BY date DESC LIMIT 1',
    userId,
    today,
  );
}

/** Enregistre (ou remplace) la pesée d'une date, renvoie l'entrée. `note` undefined → conservée. */
export function upsertWeight(db: Db, userId: number, date: string, weightKg: number, note?: string | null): WeightEntry {
  if (note === undefined) {
    run(
      db,
      `INSERT INTO weights (user_id, date, weight_kg) VALUES (?, ?, ?)
       ON CONFLICT(user_id, date) DO UPDATE SET weight_kg = excluded.weight_kg`,
      userId,
      date,
      weightKg,
    );
  } else {
    run(
      db,
      `INSERT INTO weights (user_id, date, weight_kg, note) VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id, date) DO UPDATE SET weight_kg = excluded.weight_kg, note = excluded.note`,
      userId,
      date,
      weightKg,
      note,
    );
  }
  return get<WeightEntry>(
    db,
    'SELECT id, date, weight_kg, note FROM weights WHERE user_id = ? AND date = ?',
    userId,
    date,
  )!;
}

/**
 * Profil complet calculé pour `today` (date locale), ou null si pas encore renseigné.
 * Le poids courant est la pesée la plus récente ; en mode auto les objectifs sont recalculés à partir de celle-ci.
 */
export function loadProfile(db: Db, userId: number, today: string): Profile | null {
  const row = get<ProfileRow>(db, 'SELECT * FROM profile WHERE user_id = ?', userId);
  if (!row || !row.sex || !row.birth_date || row.height_cm === null) return null;
  const weight = latestWeight(db, userId, today)?.weight_kg ?? row.weight_kg;
  if (weight === null || weight === undefined) return null;

  const computed = computeTargets(
    {
      sex: row.sex,
      birth_date: row.birth_date,
      height_cm: row.height_cm,
      weight_kg: weight,
      activity_level: row.activity_level,
      goal: row.goal,
      weekly_rate_kg: row.weekly_rate_kg,
    },
    today,
  );
  const stored: NutritionTargets | null =
    row.kcal_target !== null &&
    row.protein_g !== null &&
    row.carbs_g !== null &&
    row.fat_g !== null &&
    row.fiber_g !== null &&
    row.water_ml !== null
      ? {
          kcal: row.kcal_target,
          protein_g: row.protein_g,
          carbs_g: row.carbs_g,
          fat_g: row.fat_g,
          fiber_g: row.fiber_g,
          water_ml: row.water_ml,
        }
      : null;
  const targets = row.targets_mode === 'manual' && stored ? stored : computed.targets;

  return {
    sex: row.sex,
    birth_date: row.birth_date,
    height_cm: row.height_cm,
    weight_kg: weight,
    activity_level: row.activity_level,
    goal: row.goal,
    weekly_rate_kg: row.weekly_rate_kg,
    targets_mode: row.targets_mode,
    age: computed.age,
    bmr: computed.bmr,
    tdee: computed.tdee,
    targets,
    computed_targets: computed.targets,
    onboarded: row.onboarded === 1,
    updated_at: row.updated_at,
  };
}

/**
 * Objectifs de base (automatiques ou manuels, null si profil absent) = moyenne hebdomadaire visée.
 * Objectifs appliqués à un jour (jour d'entraînement / de repos) : `dayTargets` (services/cycling.ts).
 */
export function baseTargets(db: Db, userId: number, today: string): NutritionTargets | null {
  return loadProfile(db, userId, today)?.targets ?? null;
}

/**
 * Enregistre le profil de l'utilisateur (upsert par user_id, onboarded=1). Les objectifs stockés sont ceux fournis (manuel) ou calculés (auto).
 * Le poids fourni devient la pesée du jour s'il diffère de la dernière pesée connue.
 */
export function saveProfile(db: Db, userId: number, input: ProfileInput, today: string, nowIso: string): void {
  const targets =
    input.targets_mode === 'manual' && input.targets ? input.targets : computeTargets(input, today).targets;
  run(
    db,
    `INSERT INTO profile (user_id, sex, birth_date, height_cm, weight_kg, activity_level, goal, weekly_rate_kg, targets_mode,
       kcal_target, protein_g, carbs_g, fat_g, fiber_g, water_ml, onboarded, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       sex = excluded.sex, birth_date = excluded.birth_date, height_cm = excluded.height_cm,
       weight_kg = excluded.weight_kg, activity_level = excluded.activity_level, goal = excluded.goal,
       weekly_rate_kg = excluded.weekly_rate_kg, targets_mode = excluded.targets_mode,
       kcal_target = excluded.kcal_target, protein_g = excluded.protein_g, carbs_g = excluded.carbs_g,
       fat_g = excluded.fat_g, fiber_g = excluded.fiber_g, water_ml = excluded.water_ml,
       onboarded = 1, updated_at = excluded.updated_at`,
    userId,
    input.sex,
    input.birth_date,
    input.height_cm,
    input.weight_kg,
    input.activity_level,
    input.goal,
    input.weekly_rate_kg,
    input.targets_mode,
    targets.kcal,
    targets.protein_g,
    targets.carbs_g,
    targets.fat_g,
    targets.fiber_g,
    targets.water_ml,
    nowIso,
  );
  // Pesée du jour seulement si le poids saisi diffère de la dernière pesée : modifier son activité ou son
  // objectif (poids pré-rempli avec la dernière pesée) ne doit pas créer une fausse pesée datée d'aujourd'hui.
  if (latestWeight(db, userId, today)?.weight_kg !== input.weight_kg) upsertWeight(db, userId, today, input.weight_kg);
}
