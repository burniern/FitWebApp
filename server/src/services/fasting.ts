/**
 * Jeûne intermittent (phase 19) : un jeûne en cours au plus par utilisateur, début et fin modifiables a posteriori,
 * historique et série. Aucune donnée médicale ; la fonction est masquée par défaut (préférence `fasting`).
 * Idempotence : le client fournit un `client_id` (UUID) pour pouvoir démarrer hors ligne puis synchroniser.
 */
import { z } from 'zod';
import type { Fast, FastPreset, FastingState } from '../../../shared/types';
import { FAST_MAX_MINUTES, FAST_MIN_MINUTES, fastStreak } from '../../../shared/nutritionPlus';
import { all, get, run, type Db } from '../db/index';
import { AppError, badRequest, notFound } from '../errors';
import { localDate } from './dates';

/** Tolérance d'horloge entre l'appareil et le serveur pour une date « pas dans le futur ». */
export const CLOCK_SKEW_MS = 2 * 60_000;
/** Durée maximale d'un jeûne enregistré (début → fin). */
export const FAST_MAX_DURATION_MS = FAST_MAX_MINUTES * 60_000;
export const FAST_HISTORY_LIMIT = 30;

const isoDateTime = z
  .string({ error: 'Date et heure attendues (ISO 8601).' })
  .refine((s) => /^\d{4}-\d{2}-\d{2}T/.test(s) && Number.isFinite(Date.parse(s)), 'Date et heure invalides (ISO 8601 attendu).')
  .transform((s) => new Date(s).toISOString());

const presetSchema = z.enum(['12:12', '14:10', '16:8', '18:6', 'custom'], { error: 'Préréglage de jeûne invalide.' });
const targetSchema = z
  .number({ error: 'Durée cible : nombre de minutes attendu.' })
  .int('Durée cible : nombre entier de minutes.')
  .min(FAST_MIN_MINUTES, `Durée cible : ${FAST_MIN_MINUTES} minutes au minimum.`)
  .max(FAST_MAX_MINUTES, `Durée cible : ${FAST_MAX_MINUTES} minutes au maximum.`);

export const fastStartSchema = z
  .object({
    client_id: z.string({ error: 'Identifiant du jeûne attendu.' }).uuid('Identifiant du jeûne invalide (UUID).'),
    started_at: isoDateTime.optional(),
    target_minutes: targetSchema,
    preset: presetSchema,
    notify: z.boolean({ error: 'Notification : booléen attendu.' }).optional(),
  })
  .strict();

export const fastUpdateSchema = z
  .object({
    started_at: isoDateTime.optional(),
    ended_at: isoDateTime.optional(),
    target_minutes: targetSchema.optional(),
    preset: presetSchema.optional(),
    notify: z.boolean({ error: 'Notification : booléen attendu.' }).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'Aucune modification fournie.' });

export const fastEndSchema = z.object({ ended_at: isoDateTime.optional() }).strict();

interface FastRow {
  id: number;
  user_id: number;
  client_id: string;
  started_at: string;
  ended_at: string | null;
  target_minutes: number;
  preset: FastPreset;
  notify: number;
  notified: number;
}

function isCompleted(r: Pick<FastRow, 'started_at' | 'ended_at' | 'target_minutes'>): boolean {
  if (!r.ended_at) return false;
  return Date.parse(r.ended_at) - Date.parse(r.started_at) >= r.target_minutes * 60_000;
}

function rowToFast(r: FastRow): Fast {
  return {
    id: r.id,
    client_id: r.client_id,
    started_at: r.started_at,
    ended_at: r.ended_at,
    target_minutes: r.target_minutes,
    preset: r.preset,
    notify: r.notify === 1,
    completed: isCompleted(r),
  };
}

function requireFast(db: Db, userId: number, id: number): FastRow {
  const r = get<FastRow>(db, 'SELECT * FROM fasts WHERE id = ? AND user_id = ?', id, userId);
  if (!r) throw notFound('Jeûne introuvable.');
  return r;
}

function assertTimes(startIso: string, endIso: string | null, now: Date): void {
  const nowMs = now.getTime() + CLOCK_SKEW_MS;
  if (Date.parse(startIso) > nowMs) throw badRequest('Le début du jeûne ne peut pas être dans le futur.');
  if (endIso === null) return;
  if (Date.parse(endIso) > nowMs) throw badRequest('La fin du jeûne ne peut pas être dans le futur.');
  if (Date.parse(endIso) <= Date.parse(startIso)) throw badRequest('La fin du jeûne doit suivre son début.');
  if (Date.parse(endIso) - Date.parse(startIso) > FAST_MAX_DURATION_MS) {
    throw badRequest('Durée de jeûne trop longue (72 heures au maximum).');
  }
}

export function getFast(db: Db, userId: number, id: number): Fast {
  return rowToFast(requireFast(db, userId, id));
}

/** Démarre un jeûne ; même `client_id` → jeûne existant renvoyé (rejeu d'une synchronisation hors ligne). */
export function startFast(db: Db, userId: number, input: z.infer<typeof fastStartSchema>, now: Date): { fast: Fast; created: boolean } {
  const existing = get<FastRow>(db, 'SELECT * FROM fasts WHERE user_id = ? AND client_id = ?', userId, input.client_id);
  if (existing) return { fast: rowToFast(existing), created: false };
  if (get(db, 'SELECT id FROM fasts WHERE user_id = ? AND ended_at IS NULL', userId)) {
    throw new AppError(409, 'CONFLICT', 'Un jeûne est déjà en cours : terminez-le d’abord.');
  }
  const started = input.started_at ?? now.toISOString();
  assertTimes(started, null, now);
  const nowIso = now.toISOString();
  const { lastInsertRowid } = run(
    db,
    `INSERT INTO fasts (user_id, client_id, started_at, ended_at, target_minutes, preset, notify, notified, created_at, updated_at)
     VALUES (?, ?, ?, NULL, ?, ?, ?, 0, ?, ?)`,
    userId,
    input.client_id,
    started,
    input.target_minutes,
    input.preset,
    input.notify ? 1 : 0,
    nowIso,
    nowIso,
  );
  return { fast: getFast(db, userId, lastInsertRowid), created: true };
}

export function updateFast(db: Db, userId: number, id: number, patch: z.infer<typeof fastUpdateSchema>, now: Date): Fast {
  const cur = requireFast(db, userId, id);
  if (patch.ended_at !== undefined && cur.ended_at === null) {
    throw badRequest('Terminez d’abord le jeûne en cours pour indiquer sa fin.');
  }
  const started = patch.started_at ?? cur.started_at;
  const ended = patch.ended_at ?? cur.ended_at;
  assertTimes(started, ended, now);
  const target = patch.target_minutes ?? cur.target_minutes;
  // Nouvelle échéance (début ou cible modifiés, notification réactivée) : la notification de fin peut repartir.
  const rescheduled = patch.started_at !== undefined || patch.target_minutes !== undefined || patch.notify === true;
  run(
    db,
    `UPDATE fasts SET started_at = ?, ended_at = ?, target_minutes = ?, preset = ?, notify = ?, notified = ?, updated_at = ?
      WHERE id = ? AND user_id = ?`,
    started,
    ended,
    target,
    patch.preset ?? cur.preset,
    (patch.notify ?? cur.notify === 1) ? 1 : 0,
    rescheduled && cur.ended_at === null ? 0 : cur.notified,
    now.toISOString(),
    id,
    userId,
  );
  return getFast(db, userId, id);
}

export function endFast(db: Db, userId: number, id: number, endedAt: string | undefined, now: Date): Fast {
  const cur = requireFast(db, userId, id);
  if (cur.ended_at !== null) throw new AppError(409, 'CONFLICT', 'Ce jeûne est déjà terminé.');
  let end = endedAt ?? now.toISOString();
  // Jeûne oublié au-delà de la durée maximale : clos à 72 h plutôt que refusé (sinon le jeûne en cours ne pourrait
  // plus jamais être terminé depuis l'appareil, qui rejouerait la fin indéfiniment).
  const maxEnd = Date.parse(cur.started_at) + FAST_MAX_DURATION_MS;
  if (Date.parse(end) > maxEnd) end = new Date(maxEnd).toISOString();
  assertTimes(cur.started_at, end, now);
  run(db, 'UPDATE fasts SET ended_at = ?, updated_at = ? WHERE id = ? AND user_id = ?', end, now.toISOString(), id, userId);
  return getFast(db, userId, id);
}

export function deleteFast(db: Db, userId: number, id: number): void {
  if (run(db, 'DELETE FROM fasts WHERE id = ? AND user_id = ?', id, userId).changes === 0) throw notFound('Jeûne introuvable.');
}

export function fastingState(db: Db, userId: number, tz: string, now: Date): FastingState {
  const active = get<FastRow>(db, 'SELECT * FROM fasts WHERE user_id = ? AND ended_at IS NULL', userId);
  const history = all<FastRow>(
    db,
    'SELECT * FROM fasts WHERE user_id = ? AND ended_at IS NOT NULL ORDER BY started_at DESC, id DESC LIMIT ?',
    userId,
    FAST_HISTORY_LIMIT,
  );
  const finished = all<FastRow>(db, 'SELECT * FROM fasts WHERE user_id = ? AND ended_at IS NOT NULL', userId);
  const success = finished.filter(isCompleted);
  const longest = finished.reduce((m, r) => Math.max(m, (Date.parse(r.ended_at!) - Date.parse(r.started_at)) / 60_000), 0);
  return {
    active: active ? rowToFast(active) : null,
    history: history.map(rowToFast),
    streak_days: fastStreak(
      success.map((r) => localDate(new Date(r.ended_at!), tz)),
      localDate(now, tz),
    ),
    completed_count: success.length,
    longest_minutes: Math.round(longest),
  };
}

/** Jeûnes en cours dont la durée cible est atteinte et qui attendent leur notification (planificateur). */
export function dueFastNotifications(db: Db, now: Date): Array<{ id: number; user_id: number; target_minutes: number }> {
  return all<{ id: number; user_id: number; target_minutes: number; started_at: string }>(
    db,
    `SELECT f.id, f.user_id, f.target_minutes, f.started_at FROM fasts f JOIN users u ON u.id = f.user_id
      WHERE f.ended_at IS NULL AND f.notify = 1 AND f.notified = 0 AND u.status <> 'disabled'`,
  ).filter((r) => Date.parse(r.started_at) + r.target_minutes * 60_000 <= now.getTime());
}
