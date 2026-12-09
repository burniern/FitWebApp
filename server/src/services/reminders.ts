import { z } from 'zod';
import type { Meal, Reminder, ReminderInput, ReminderKind, UserPreferences } from '../../../shared/types';
import { all, get, getMeta, run, setMeta, transaction, type Db } from '../db/index';
import { t } from './i18n';
import { getPreferences, mealLabel } from './preferences';

export interface ReminderRow {
  id: number;
  user_id: number;
  kind: ReminderKind;
  label: string;
  time: string;
  days: string;
  enabled: number;
  last_fired_on: string | null;
  /** Rappel de repas standard : libellé par défaut selon les préférences (noms de repas, langue, pays). */
  meal_key: Meal | null;
}

type LabelPrefs = Pick<UserPreferences, 'locale' | 'region' | 'meals'>;

/** Libellé affiché : nom du repas associé (préférences), sinon le libellé saisi. */
export function reminderLabel(r: Pick<ReminderRow, 'kind' | 'label' | 'meal_key'>, prefs: LabelPrefs): string {
  return r.kind === 'meal' && r.meal_key ? mealLabel(prefs, r.meal_key) : r.label;
}

/** Préférences utiles aux libellés (le fuseau n'intervient pas). */
const labelPrefs = (db: Db, userId: number): LabelPrefs => getPreferences(db, userId, 'UTC');

export function parseReminderDays(json: string): number[] {
  try {
    const v: unknown = JSON.parse(json);
    if (Array.isArray(v)) return v.filter((d): d is number => Number.isInteger(d) && d >= 1 && d <= 7);
  } catch {
    // valeur corrompue : aucun jour
  }
  return [];
}

export function rowToReminder(r: ReminderRow, prefs: LabelPrefs): Reminder {
  return {
    id: r.id,
    kind: r.kind,
    label: reminderLabel(r, prefs),
    time: r.time,
    days: parseReminderDays(r.days),
    enabled: r.enabled === 1,
  };
}

export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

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
  const prefs = labelPrefs(db, userId);
  return all<ReminderRow>(db, 'SELECT * FROM reminders WHERE user_id = ? ORDER BY time, id', userId).map((r) => rowToReminder(r, prefs));
}

export function getReminder(db: Db, userId: number, id: number): Reminder | undefined {
  const r = get<ReminderRow>(db, 'SELECT * FROM reminders WHERE id = ? AND user_id = ?', id, userId);
  return r ? rowToReminder(r, labelPrefs(db, userId)) : undefined;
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
  const current = get<ReminderRow>(db, 'SELECT * FROM reminders WHERE id = ? AND user_id = ?', id, userId);
  if (!current) return undefined;
  // Le rappel reste associé à son repas tant que le libellé affiché n'est pas modifié.
  const keepMeal = input.kind === 'meal' && current.meal_key !== null && input.label === reminderLabel(current, labelPrefs(db, userId));
  const { changes } = run(
    db,
    `UPDATE reminders SET kind = ?, label = ?, time = ?, days = ?, enabled = ?, last_fired_on = ?, meal_key = ?
     WHERE id = ? AND user_id = ?`,
    input.kind,
    input.label,
    input.time,
    JSON.stringify(input.days),
    input.enabled ? 1 : 0,
    initialLastFired(input.time, clock),
    keepMeal ? current.meal_key : null,
    id,
    userId,
  );
  return changes ? getReminder(db, userId, id) : undefined;
}

export function deleteReminder(db: Db, userId: number, id: number): boolean {
  return run(db, 'DELETE FROM reminders WHERE id = ? AND user_id = ?', id, userId).changes > 0;
}

const ALL_DAYS = [1, 2, 3, 4, 5, 6, 7];

/** Rappels par défaut (désactivés). Libellés : nom du repas (préférences) ou texte traduit dans la langue du compte. */
export const DEFAULT_REMINDERS: ReadonlyArray<Omit<ReminderInput, 'label' | 'enabled'> & { meal?: Meal; text?: 'reminder.water' | 'reminder.workout' }> = [
  { kind: 'meal', meal: 'breakfast', time: '08:00', days: ALL_DAYS },
  { kind: 'meal', meal: 'lunch', time: '12:30', days: ALL_DAYS },
  { kind: 'meal', meal: 'dinner', time: '19:30', days: ALL_DAYS },
  { kind: 'water', text: 'reminder.water', time: '10:00', days: ALL_DAYS },
  { kind: 'water', text: 'reminder.water', time: '15:00', days: ALL_DAYS },
  { kind: 'workout', text: 'reminder.workout', time: '18:00', days: [1, 3, 5] },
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
    const prefs = labelPrefs(db, userId);
    for (const r of DEFAULT_REMINDERS) {
      run(
        db,
        'INSERT INTO reminders (user_id, kind, label, time, days, enabled, meal_key) VALUES (?, ?, ?, ?, ?, 0, ?)',
        userId,
        r.kind,
        r.meal ? mealLabel(prefs, r.meal) : t(prefs.locale, r.text!),
        r.time,
        JSON.stringify(r.days),
        r.meal ?? null,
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
