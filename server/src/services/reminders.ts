import { z } from 'zod';
import type { Reminder, ReminderInput, ReminderKind } from '../../../shared/types';
import { all, get, getMeta, run, setMeta, transaction, type Db } from '../db/index';

export interface ReminderRow {
  id: number;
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

export function listReminders(db: Db): Reminder[] {
  return all<ReminderRow>(db, 'SELECT * FROM reminders ORDER BY time, id').map(rowToReminder);
}

export function getReminder(db: Db, id: number): Reminder | undefined {
  const r = get<ReminderRow>(db, 'SELECT * FROM reminders WHERE id = ?', id);
  return r ? rowToReminder(r) : undefined;
}

export function createReminder(db: Db, input: ReminderInput, clock: LocalClock): Reminder {
  const { lastInsertRowid } = run(
    db,
    'INSERT INTO reminders (kind, label, time, days, enabled, last_fired_on) VALUES (?, ?, ?, ?, ?, ?)',
    input.kind,
    input.label,
    input.time,
    JSON.stringify(input.days),
    input.enabled ? 1 : 0,
    initialLastFired(input.time, clock),
  );
  return getReminder(db, lastInsertRowid)!;
}

export function updateReminder(db: Db, id: number, input: ReminderInput, clock: LocalClock): Reminder | undefined {
  const { changes } = run(
    db,
    'UPDATE reminders SET kind = ?, label = ?, time = ?, days = ?, enabled = ?, last_fired_on = ? WHERE id = ?',
    input.kind,
    input.label,
    input.time,
    JSON.stringify(input.days),
    input.enabled ? 1 : 0,
    initialLastFired(input.time, clock),
    id,
  );
  return changes ? getReminder(db, id) : undefined;
}

export function deleteReminder(db: Db, id: number): boolean {
  return run(db, 'DELETE FROM reminders WHERE id = ?', id).changes > 0;
}

const ALL_DAYS = [1, 2, 3, 4, 5, 6, 7];

export const DEFAULT_REMINDERS: ReadonlyArray<ReminderInput> = [
  { kind: 'meal', label: 'Petit-déjeuner', time: '08:00', days: ALL_DAYS, enabled: false },
  { kind: 'meal', label: 'Déjeuner', time: '12:30', days: ALL_DAYS, enabled: false },
  { kind: 'meal', label: 'Dîner', time: '19:30', days: ALL_DAYS, enabled: false },
  { kind: 'water', label: 'Eau', time: '10:00', days: ALL_DAYS, enabled: false },
  { kind: 'water', label: 'Eau', time: '15:00', days: ALL_DAYS, enabled: false },
  { kind: 'workout', label: 'Séance d’entraînement', time: '18:00', days: [1, 3, 5], enabled: false },
];

const DEFAULTS_FLAG = 'reminders_defaults_seeded';

/**
 * Crée les rappels par défaut (désactivés) au premier démarrage : une seule fois (drapeau dans `meta`),
 * et seulement si la table est vide. Renvoie le nombre de rappels créés.
 */
export function seedDefaultReminders(db: Db): number {
  return transaction(db, () => {
    if (getMeta(db, DEFAULTS_FLAG)) return 0;
    setMeta(db, DEFAULTS_FLAG, '1');
    const count = get<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM reminders')?.n ?? 0;
    if (count > 0) return 0;
    for (const r of DEFAULT_REMINDERS) {
      run(
        db,
        'INSERT INTO reminders (kind, label, time, days, enabled) VALUES (?, ?, ?, ?, 0)',
        r.kind,
        r.label,
        r.time,
        JSON.stringify(r.days),
      );
    }
    return DEFAULT_REMINDERS.length;
  });
}
