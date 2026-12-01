import type { Goal, Sex } from '../../../shared/types';
import { get, type Db } from '../db/index';

/** Données du profil transmises à l'IA (tout est facultatif). */
export interface ProfileForAi {
  sex: Sex | null;
  birth_date: string | null;
  height_cm: number | null;
  weight_kg: number | null;
  goal: Goal | null;
}

/** Profil pour l'IA : poids = pesée la plus récente, sinon poids du profil. null si aucun profil. */
export function profileForAi(db: Db, userId: number): ProfileForAi | null {
  const p = get<{ sex: Sex | null; birth_date: string | null; height_cm: number | null; weight_kg: number | null; goal: Goal | null }>(
    db,
    'SELECT sex, birth_date, height_cm, weight_kg, goal FROM profile WHERE user_id = ?',
    userId,
  );
  if (!p) return null;
  const w = get<{ weight_kg: number }>(
    db,
    'SELECT weight_kg FROM weights WHERE user_id = ? ORDER BY date DESC LIMIT 1',
    userId,
  );
  return { ...p, weight_kg: w?.weight_kg ?? p.weight_kg };
}
