import { z } from 'zod';
import type { Reminder, ReminderInput, ReminderKind } from '../../../shared/types';
import { all, get, getMeta, run, setMeta, transaction, type Db } from '../db/index';

export interface ReminderRow {
  id: number;
  user_id: number;
  kind: ReminderKind;
  label: string;
  time: string;
  days: string;
  enabled: number;
  last_fired_on: string | null;
}

export function parseReminderDays(json: string): number[] {
  try {
    const v: unknown = JSON.parse(json);
    if (Array.isArray(v)) return v.filter((d): d is number => Number.isInteger(d) && d >= 1 && d <= 7);
  } catch {
    // valeur corrompue : aucun jour
  }
  return [];
}

export function rowToReminder(r: ReminderRow): Reminder {
  return {
    id: r.id,
    kind: r.kind,
    label: r.label,
    time: r.time,
    days: parseReminderDays(r.days),
    enabled: r.enabled === 1,
  };
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export const reminderInputSchema = z.object({
  kind: z.enum(['meal', 'workout', 'water', 'custom'], { error: 'Type de rappel invalide.' }),
  label: z
    .string({ error: 'Libellé obligatoire.' })
    .trim()
    .min(1, 'Libellé obligatoire.')
    .max(60, 'Libellé : 60 caractères au maximum.'),
  time: z.string({ error: 'Heure obligatoire (HH:MM).' }).regex(TIME_RE, 'Heure invalide (format HH:MM attendu).'),
  days: z
    .array(z.number({ error: 'Jour invalide.' }).int('Jour invalide.').min(1, 'Jour : 1 (lundi) à 7 (dimanche).').max(7, 'Jour : 1 (lundi) à 7 (dimanche).'), {
      error: 'Jours obligatoires.',
    })
    .min(1, 'Choisissez au moins un jour.')
    .max(50, 'Trop de jours.')
    .transform((d) => [...new Set(d)].sort((a, b) => a - b)),
  enabled: z.boolean({ error: 'État (activé) obligatoire.' }),
});

/** Heure, minute, date et jour ISO (1 = lundi) de `now` dans le fuseau `timeZone`. */
export interface LocalClock {
  date: string; // YYYY-MM-DD
  minutes: number; // minutes depuis minuit
  isoDay: number; // 1 = lundi … 7 = dimanche
}

const WEEKDAYS: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

export function localClock(now: Date, timeZone: string): LocalClock {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    weekday: 'short',
  }).formatToParts(now);
  const p = (type: Intl.DateTimeFormatPartTypes) => parts.find((x) => x.type === type)?.value ?? '';
  return {
    date: `${p('year')}-${p('month')}-${p('day')}`,
    minutes: Number(p('hour')) * 60 + Number(p('minute')),
    isoDay: WEEKDAYS[p('weekday')] ?? 1,
  };
}

export function timeToMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

/**
 * Valeur de `last_fired_on` à l'enregistrement : si l'heure du rappel est déjà passée aujourd'hui,
 * on le considère comme déjà déclenché pour éviter un envoi immédiat (il partira le prochain jour concerné).
 */
function initialLastFired(time: string, clock: LocalClock): string | null {
  return timeToMinutes(time) <= clock.minutes ? clock.date : null;
}

export function listReminders(db: Db, userId: number): Reminder[] {
  return all<ReminderRow>(db, 'SELECT * FROM reminders WHERE user_id = ? ORDER BY time, id', userId).map(rowToReminder);
}

export function getReminder(db: Db, userId: number, id: number): Reminder | undefined {
  const r = get<ReminderRow>(db, 'SELECT * FROM reminders WHERE id = ? AND user_id = ?', id, userId);
  return r ? rowToReminder(r) : undefined;
}

export function createReminder(db: Db, userId: number, input: ReminderInput, clock: LocalClock): Reminder {
  const { lastInsertRowid } = run(
    db,
    'INSERT INTO reminders (user_id, kind, label, time, days, enabled, last_fired_on) VALUES (?, ?, ?, ?, ?, ?, ?)',
    userId,
    input.kind,
    input.label,
    input.time,
    JSON.stringify(input.days),
    input.enabled ? 1 : 0,
    initialLastFired(input.time, clock),
  );
  return getReminder(db, userId, lastInsertRowid)!;
}

export function updateReminder(
  db: Db,
  userId: number,
  id: number,
  input: ReminderInput,
  clock: LocalClock,
): Reminder | undefined {
  const { changes } = run(
    db,
    `UPDATE reminders SET kind = ?, label = ?, time = ?, days = ?, enabled = ?, last_fired_on = ?
     WHERE id = ? AND user_id = ?`,
    input.kind,
    input.label,
    input.time,
    JSON.stringify(input.days),
    input.enabled ? 1 : 0,
    initialLastFired(input.time, clock),
    id,
    userId,
  );
  return changes ? getReminder(db, userId, id) : undefined;
}

export function deleteReminder(db: Db, userId: number, id: number): boolean {
  return run(db, 'DELETE FROM reminders WHERE id = ? AND user_id = ?', id, userId).changes > 0;
}

const ALL_DAYS = [1, 2, 3, 4, 5, 6, 7];

export const DEFAULT_REMINDERS: ReadonlyArray<ReminderInput> = [
  { kind: 'meal', label: 'Petit-déjeuner', time: '08:00', days: ALL_DAYS, enabled: false },
  // Noms de repas suisses (shared/types.ts MEALS) : dîner = midi, souper = soir.
  { kind: 'meal', label: 'Dîner', time: '12:30', days: ALL_DAYS, enabled: false },
  { kind: 'meal', label: 'Souper', time: '19:30', days: ALL_DAYS, enabled: false },
  { kind: 'water', label: 'Eau', time: '10:00', days: ALL_DAYS, enabled: false },
  { kind: 'water', label: 'Eau', time: '15:00', days: ALL_DAYS, enabled: false },
  { kind: 'workout', label: 'Séance d’entraînement', time: '18:00', days: [1, 3, 5], enabled: false },
];

const defaultsFlag = (userId: number) => `reminders_defaults_seeded:${userId}`;

/**
 * Crée les rappels par défaut (désactivés) d'un utilisateur : une seule fois (drapeau par utilisateur dans
 * `meta`), et seulement s'il n'a encore aucun rappel. Renvoie le nombre de rappels créés.
 */
export function seedDefaultReminders(db: Db, userId: number): number {
  return transaction(db, () => {
    if (getMeta(db, defaultsFlag(userId))) return 0;
    setMeta(db, defaultsFlag(userId), '1');
    const count = get<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM reminders WHERE user_id = ?', userId)?.n ?? 0;
    if (count > 0) return 0;
    for (const r of DEFAULT_REMINDERS) {
      run(
        db,
        'INSERT INTO reminders (user_id, kind, label, time, days, enabled) VALUES (?, ?, ?, ?, ?, 0)',
        userId,
        r.kind,
        r.label,
        r.time,
        JSON.stringify(r.days),
      );
    }
    return DEFAULT_REMINDERS.length;
  });
}

/** Rappels par défaut de tous les utilisateurs qui ne les ont pas encore reçus (démarrage du serveur). */
export function seedDefaultRemindersForAll(db: Db): number {
  let created = 0;
  for (const u of all<{ id: number }>(db, 'SELECT id FROM users ORDER BY id')) created += seedDefaultReminders(db, u.id);
  return created;
}
