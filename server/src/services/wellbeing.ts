/**
 * Bien-être (phase 21) : sommeil, pas, énergie, humeur, fréquence cardiaque au repos (une valeur par jour et par
 * mesure) et tension artérielle (plusieurs mesures par jour). Suivi personnel uniquement, aucun conseil médical.
 * Toutes les requêtes sont filtrées par `user_id` ; les bornes physiologiques sont vérifiées par zod (et par des
 * CHECK en base, filet de sécurité).
 */
import { z } from 'zod';
import type { BloodPressureEntry, WellbeingDay, WellbeingField, WellbeingSettings } from '../../../shared/types';
import { WELLBEING_FIELDS } from '../../../shared/types';
import { all, get, run, type Db } from '../db/index';
import { notFound } from '../errors';

// ───────────── Bornes (docs/DONNEES.md) ─────────────

export const BOUNDS = {
  sleep_min: { min: 0, max: 1440 },
  scale: { min: 1, max: 5 },
  steps: { min: 0, max: 150_000 },
  resting_hr: { min: 25, max: 220 },
  systolic: { min: 60, max: 260 },
  diastolic: { min: 30, max: 160 },
  pulse: { min: 25, max: 220 },
} as const;

const int = (label: string, min: number, max: number, unit = '') =>
  z
    .number({ error: `${label} : nombre attendu.` })
    .refine(Number.isFinite, `${label} : nombre attendu.`)
    .int(`${label} : nombre entier attendu.`)
    .min(min, `${label} : minimum ${min}${unit}.`)
    .max(max, `${label} : maximum ${max}${unit}.`);

export const sleepMinSchema = int('Sommeil', BOUNDS.sleep_min.min, BOUNDS.sleep_min.max, ' min');
export const scaleSchema = (label: string) => int(label, BOUNDS.scale.min, BOUNDS.scale.max);
export const stepsSchema = int('Pas', BOUNDS.steps.min, BOUNDS.steps.max);
export const restingHrSchema = int('Fréquence cardiaque au repos', BOUNDS.resting_hr.min, BOUNDS.resting_hr.max, ' bpm');
export const systolicSchema = int('Tension systolique', BOUNDS.systolic.min, BOUNDS.systolic.max, ' mmHg');
export const diastolicSchema = int('Tension diastolique', BOUNDS.diastolic.min, BOUNDS.diastolic.max, ' mmHg');
export const pulseSchema = int('Pouls', BOUNDS.pulse.min, BOUNDS.pulse.max, ' bpm');

/** Schéma des mesures d'une journée (chaque champ facultatif, null efface). */
export const wellbeingFieldsShape = {
  sleep_min: sleepMinSchema.nullable().optional(),
  sleep_quality: scaleSchema('Qualité du sommeil').nullable().optional(),
  steps: stepsSchema.nullable().optional(),
  energy: scaleSchema('Énergie').nullable().optional(),
  mood: scaleSchema('Humeur').nullable().optional(),
  resting_hr: restingHrSchema.nullable().optional(),
};

export const DIASTOLIC_BELOW_SYSTOLIC = 'La tension diastolique doit être inférieure à la systolique.';

// ───────────── Réglages ─────────────

export const DEFAULT_WELLBEING_SETTINGS: WellbeingSettings = { enabled: true, vitals_enabled: false, today_card: false };

export function getWellbeingSettings(db: Db, userId: number): WellbeingSettings {
  const row = get<{ enabled: number; vitals_enabled: number; today_card: number }>(
    db,
    'SELECT enabled, vitals_enabled, today_card FROM wellbeing_settings WHERE user_id = ?',
    userId,
  );
  if (!row) return { ...DEFAULT_WELLBEING_SETTINGS };
  return { enabled: row.enabled === 1, vitals_enabled: row.vitals_enabled === 1, today_card: row.today_card === 1 };
}

export function saveWellbeingSettings(db: Db, userId: number, s: WellbeingSettings, nowIso: string): WellbeingSettings {
  run(
    db,
    `INSERT INTO wellbeing_settings (user_id, enabled, vitals_enabled, today_card, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET enabled = excluded.enabled, vitals_enabled = excluded.vitals_enabled,
       today_card = excluded.today_card, updated_at = excluded.updated_at`,
    userId,
    s.enabled ? 1 : 0,
    s.vitals_enabled ? 1 : 0,
    s.today_card ? 1 : 0,
    nowIso,
  );
  return getWellbeingSettings(db, userId);
}

// ───────────── Journées ─────────────

const DAY_COLUMNS = `date, ${WELLBEING_FIELDS.join(', ')}`;

export function getWellbeingDay(db: Db, userId: number, date: string): WellbeingDay | null {
  return get<WellbeingDay>(db, `SELECT ${DAY_COLUMNS} FROM wellbeing_days WHERE user_id = ? AND date = ?`, userId, date) ?? null;
}

export function listWellbeingDays(db: Db, userId: number, from: string, to: string): WellbeingDay[] {
  return all<WellbeingDay>(
    db,
    `SELECT ${DAY_COLUMNS} FROM wellbeing_days WHERE user_id = ? AND date BETWEEN ? AND ? ORDER BY date ASC`,
    userId,
    from,
    to,
  );
}

export type WellbeingPatch = Partial<Record<WellbeingField, number | null>>;

/**
 * Enregistre les mesures fournies d'une journée (les autres restent inchangées ; null efface). Une journée sans
 * aucune mesure est supprimée. Renvoie la journée ou null.
 */
export function upsertWellbeingDay(db: Db, userId: number, date: string, patch: WellbeingPatch, nowIso: string): WellbeingDay | null {
  const fields = WELLBEING_FIELDS.filter((f) => patch[f] !== undefined);
  if (fields.length > 0) {
    run(
      db,
      `INSERT INTO wellbeing_days (user_id, date, ${fields.join(', ')}, created_at, updated_at)
       VALUES (?, ?, ${fields.map(() => '?').join(', ')}, ?, ?)
       ON CONFLICT(user_id, date) DO UPDATE SET ${fields.map((f) => `${f} = excluded.${f}`).join(', ')}, updated_at = excluded.updated_at`,
      userId,
      date,
      ...fields.map((f) => patch[f] ?? null),
      nowIso,
      nowIso,
    );
  }
  run(
    db,
    `DELETE FROM wellbeing_days WHERE user_id = ? AND date = ? AND ${WELLBEING_FIELDS.map((f) => `${f} IS NULL`).join(' AND ')}`,
    userId,
    date,
  );
  return getWellbeingDay(db, userId, date);
}

// ───────────── Tension artérielle ─────────────

const BP_COLUMNS = 'id, measured_at, date, systolic, diastolic, pulse, note';

export function listBloodPressure(db: Db, userId: number, from: string, to: string): BloodPressureEntry[] {
  return all<BloodPressureEntry>(
    db,
    `SELECT ${BP_COLUMNS} FROM blood_pressure WHERE user_id = ? AND date BETWEEN ? AND ? ORDER BY measured_at ASC`,
    userId,
    from,
    to,
  );
}

export interface BloodPressureValues {
  measured_at: string; // ISO UTC à la minute
  date: string;
  systolic: number;
  diastolic: number;
  pulse: number | null;
  note: string | null;
}

/** Ajoute (ou remplace, même instant) une mesure. */
export function upsertBloodPressure(db: Db, userId: number, v: BloodPressureValues, nowIso: string): BloodPressureEntry {
  run(
    db,
    `INSERT INTO blood_pressure (user_id, measured_at, date, systolic, diastolic, pulse, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, measured_at) DO UPDATE SET date = excluded.date, systolic = excluded.systolic,
       diastolic = excluded.diastolic, pulse = excluded.pulse, note = excluded.note`,
    userId,
    v.measured_at,
    v.date,
    v.systolic,
    v.diastolic,
    v.pulse,
    v.note,
    nowIso,
  );
  return get<BloodPressureEntry>(db, `SELECT ${BP_COLUMNS} FROM blood_pressure WHERE user_id = ? AND measured_at = ?`, userId, v.measured_at)!;
}

export function deleteBloodPressure(db: Db, userId: number, id: number): void {
  const { changes } = run(db, 'DELETE FROM blood_pressure WHERE id = ? AND user_id = ?', id, userId);
  if (changes === 0) throw notFound('Mesure de tension introuvable.');
}
