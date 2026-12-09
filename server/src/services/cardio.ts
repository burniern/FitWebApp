/**
 * Cardio (phase 18) : séances (stockage métrique, m et s), estimation d'énergie MET, records et résumés.
 * Toutes les requêtes sont filtrées par `user_id` ; une séance d'autrui est traitée comme inexistante (404).
 * Calculs (MET, allures, records, semaines) : shared/cardio.ts — voir docs/CARDIO.md.
 */
import { z } from 'zod';
import {
  MAX_CARDIO_DISTANCE_M,
  MAX_CARDIO_DURATION_S,
  MAX_CARDIO_ELEVATION_M,
  cardioRecords,
  estimateEnergyKcal,
  metFor,
  paceSecondsPerKm,
  recordsBeatenBy,
  weeklySummary,
} from '../../../shared/cardio';
import { CARDIO_ACTIVITIES, type CardioActivity, type CardioDay, type CardioSession, type CardioStats } from '../../../shared/types';
import { all, get, run, type Db } from '../db/index';
import { notFound } from '../errors';
import { localDate } from './dates';
import { latestWeight } from './profile';
import { dateTimeSchema } from './trainingSchemas';

export const cardioNotFound = () => notFound('Séance de cardio introuvable.');

export const cardioActivitySchema = z.enum(CARDIO_ACTIVITIES as [CardioActivity, ...CardioActivity[]], {
  error: 'Activité cardio invalide.',
});

const nullableInt = (min: number, max: number, label: string) =>
  z
    .number({ error: `${label} invalide.` })
    .int(`${label} : nombre entier attendu.`)
    .min(min, `${label} : minimum ${min}.`)
    .max(max, `${label} : maximum ${max}.`)
    .nullable()
    .optional()
    .default(null);

export const cardioInputSchema = z
  .object({
    activity: cardioActivitySchema,
    // Bornée : une séance future ferait d'un jour à venir un jour d'entraînement.
    started_at: dateTimeSchema.refine((v) => {
      const t = Date.parse(v);
      return t >= Date.UTC(2000, 0, 1) && t <= Date.now() + 24 * 3600 * 1000;
    }, 'Date de séance : entre l’an 2000 et demain au plus tard.'),
    duration_s: z
      .number({ error: 'Durée invalide.' })
      .int('Durée en secondes entières.')
      .min(1, 'Durée : au moins 1 seconde.')
      .max(MAX_CARDIO_DURATION_S, 'Durée : 24 heures au maximum.'),
    distance_m: z
      .number({ error: 'Distance invalide.' })
      .min(0, 'Distance : minimum 0.')
      .max(MAX_CARDIO_DISTANCE_M, 'Distance : 1000 km au maximum.')
      .nullable()
      .optional()
      .default(null)
      .transform((v) => (v === null || v === 0 ? null : Math.round(v * 10) / 10)),
    elevation_m: z
      .number({ error: 'Dénivelé invalide.' })
      .min(0, 'Dénivelé : minimum 0.')
      .max(MAX_CARDIO_ELEVATION_M, 'Dénivelé : 20 000 m au maximum.')
      .nullable()
      .optional()
      .default(null)
      .transform((v) => (v === null ? null : Math.round(v))),
    avg_hr: nullableInt(30, 250, 'Fréquence cardiaque'),
    rpe: nullableInt(1, 10, 'Effort ressenti'),
    notes: z
      .string({ error: 'Remarque invalide.' })
      .trim()
      .max(1000, 'Remarque trop longue (1000 caractères au maximum).')
      .nullable()
      .optional()
      .default(null)
      .transform((v) => (v ? v : null)),
  })
  .strict();
export type CardioInputParsed = z.infer<typeof cardioInputSchema>;

export const cardioListQuerySchema = z.object({
  activity: cardioActivitySchema.optional(),
  limit: z.coerce.number({ error: 'Limite invalide.' }).int('Limite invalide.').min(1, 'Limite : minimum 1.').max(200, 'Limite : maximum 200.').optional().default(50),
  before: z.iso.datetime({ offset: true, error: 'Paramètre « before » invalide (horodatage ISO 8601).' }).optional(),
});

export const cardioStatsQuerySchema = z.object({
  activity: cardioActivitySchema.optional(),
  weeks: z.coerce.number({ error: 'Nombre de semaines invalide.' }).int('Nombre de semaines invalide.').min(1, 'Semaines : minimum 1.').max(104, 'Semaines : maximum 104.').optional().default(12),
});

export interface CardioRow {
  id: string;
  user_id: number;
  activity: CardioActivity;
  started_at: string;
  date: string;
  duration_s: number;
  distance_m: number | null;
  elevation_m: number | null;
  avg_hr: number | null;
  rpe: number | null;
  notes: string | null;
  met: number;
  energy_kcal: number | null;
  created_at: string;
  updated_at: string;
}

export function rowToCardio(r: CardioRow): CardioSession {
  return {
    id: r.id,
    activity: r.activity,
    started_at: r.started_at,
    date: r.date,
    duration_s: r.duration_s,
    distance_m: r.distance_m,
    elevation_m: r.elevation_m,
    avg_hr: r.avg_hr,
    rpe: r.rpe,
    notes: r.notes,
    energy_kcal: r.energy_kcal,
    met: r.met,
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

/** Propriétaire d'un identifiant de séance cardio (identifiants globaux : UUID client). */
export function cardioOwner(db: Db, id: string): number | undefined {
  return get<{ user_id: number }>(db, 'SELECT user_id FROM cardio_sessions WHERE id = ?', id)?.user_id;
}

export function getCardio(db: Db, userId: number, id: string): CardioSession | null {
  const r = get<CardioRow>(db, 'SELECT * FROM cardio_sessions WHERE id = ? AND user_id = ?', id, userId);
  return r ? rowToCardio(r) : null;
}

export function listCardio(db: Db, userId: number, q: { activity?: CardioActivity; limit: number; before?: string }): CardioSession[] {
  const where = ['user_id = ?'];
  const params: Array<string | number> = [userId];
  if (q.activity) {
    where.push('activity = ?');
    params.push(q.activity);
  }
  if (q.before) {
    where.push('started_at < ?');
    params.push(new Date(q.before).toISOString());
  }
  return all<CardioRow>(
    db,
    `SELECT * FROM cardio_sessions WHERE ${where.join(' AND ')} ORDER BY started_at DESC, id DESC LIMIT ?`,
    ...params,
    q.limit,
  ).map(rowToCardio);
}

/**
 * Upsert idempotent d'une séance (synchronisation hors ligne : rejouer la même requête donne le même résultat).
 * La date locale découle de `started_at` dans le fuseau de l'utilisateur ; le MET et l'énergie sont recalculés
 * (poids : dernière pesée à cette date). L'appelant a vérifié que l'identifiant n'appartient pas à autrui.
 */
export function upsertCardio(db: Db, userId: number, id: string, input: CardioInputParsed, tz: string, nowIso: string): CardioSession {
  const date = localDate(new Date(input.started_at), tz);
  const met = metFor(input);
  const weight = latestWeight(db, userId, date)?.weight_kg ?? null;
  const energy = estimateEnergyKcal(met, weight, input.duration_s);
  run(
    db,
    `INSERT INTO cardio_sessions (id, user_id, activity, started_at, date, duration_s, distance_m, elevation_m, avg_hr, rpe,
       notes, met, energy_kcal, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET activity = excluded.activity, started_at = excluded.started_at, date = excluded.date,
       duration_s = excluded.duration_s, distance_m = excluded.distance_m, elevation_m = excluded.elevation_m,
       avg_hr = excluded.avg_hr, rpe = excluded.rpe, notes = excluded.notes, met = excluded.met,
       energy_kcal = excluded.energy_kcal, updated_at = excluded.updated_at
     WHERE cardio_sessions.user_id = excluded.user_id`,
    id,
    userId,
    input.activity,
    input.started_at,
    date,
    input.duration_s,
    input.distance_m,
    input.elevation_m,
    input.avg_hr,
    input.rpe,
    input.notes,
    met,
    energy,
    nowIso,
    nowIso,
  );
  return getCardio(db, userId, id)!;
}

export function deleteCardio(db: Db, userId: number, id: string): boolean {
  return run(db, 'DELETE FROM cardio_sessions WHERE id = ? AND user_id = ?', id, userId).changes > 0;
}

/** Records battus par une séance (comparée aux séances antérieures ou simultanées de l'utilisateur, même activité). */
export function cardioRecordsBeaten(db: Db, userId: number, session: CardioSession): string[] {
  const previous = all<CardioRow>(
    db,
    'SELECT * FROM cardio_sessions WHERE user_id = ? AND activity = ? AND id <> ? AND started_at <= ?',
    userId,
    session.activity,
    session.id,
    session.started_at,
  );
  return recordsBeatenBy(session, previous);
}

/** Statistiques : semaines (résumé), records par activité, points de progression. */
export function cardioStats(db: Db, userId: number, today: string, q: { activity?: CardioActivity; weeks: number }): CardioStats {
  const rows = all<CardioRow>(
    db,
    `SELECT * FROM cardio_sessions WHERE user_id = ?${q.activity ? ' AND activity = ?' : ''} ORDER BY started_at, id`,
    ...(q.activity ? [userId, q.activity] : [userId]),
  );
  return {
    weeks: weeklySummary(rows, today, q.weeks),
    records: cardioRecords(rows),
    progress: rows.map((r) => {
      const pace = paceSecondsPerKm(r.distance_m, r.duration_s);
      return {
        session_id: r.id,
        date: r.date,
        activity: r.activity,
        distance_m: r.distance_m,
        duration_s: r.duration_s,
        pace_s_per_km: pace === null ? null : Math.round(pace * 10) / 10,
      };
    }),
  };
}

/** Cardio d'un jour local (tableau de bord). `addToTarget` : préférence `activity_to_target`. */
export function cardioDay(db: Db, userId: number, date: string, addToTarget: boolean): CardioDay {
  const sessions = all<CardioRow>(db, 'SELECT * FROM cardio_sessions WHERE user_id = ? AND date = ? ORDER BY started_at, id', userId, date).map(rowToCardio);
  const energy = sessions.reduce((sum, s) => sum + (s.energy_kcal ?? 0), 0);
  return {
    sessions,
    duration_s: sessions.reduce((sum, s) => sum + s.duration_s, 0),
    distance_m: Math.round(sessions.reduce((sum, s) => sum + (s.distance_m ?? 0), 0)),
    energy_kcal: energy,
    added_to_target_kcal: addToTarget ? energy : 0,
  };
}
