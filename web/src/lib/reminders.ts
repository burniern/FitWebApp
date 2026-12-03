import type { Reminder, ReminderInput, ReminderKind } from '@shared/types';
import i18n, { lazyTexts } from '../i18n';

const KINDS = ['meal', 'water', 'workout', 'custom'] as const;
const DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;

/** Ordre d'affichage des groupes. */
export const REMINDER_GROUPS: ReadonlyArray<{ kind: ReminderKind; label: string }> = lazyTexts(() =>
  KINDS.map((kind) => ({ kind, label: i18n.t(`profile:reminders.groups.${kind}`) })),
);

/** Libellés du sélecteur de type (singulier). */
export const REMINDER_KIND_OPTIONS: ReadonlyArray<{ value: ReminderKind; label: string }> = lazyTexts(() =>
  KINDS.map((value) => ({ value, label: i18n.t(`profile:reminders.kinds.${value}`) })),
);

export const REMINDER_LABEL_PLACEHOLDERS: Record<ReminderKind, string> = lazyTexts(() => ({
  meal: i18n.t('profile:reminders.placeholders.meal'),
  water: i18n.t('profile:reminders.placeholders.water'),
  workout: i18n.t('profile:reminders.placeholders.workout'),
  custom: i18n.t('profile:reminders.placeholders.custom'),
}));

/** Jours ISO 1 = lundi … 7 = dimanche (libellés dans la langue de l'interface). */
export const DAY_INITIALS: readonly string[] = lazyTexts(() => DAY_KEYS.map((d) => i18n.t(`profile:reminders.days.${d}.initial`)));
export const DAY_SHORT: readonly string[] = lazyTexts(() => DAY_KEYS.map((d) => i18n.t(`profile:reminders.days.${d}.short`)));
export const DAY_LONG: readonly string[] = lazyTexts(() => DAY_KEYS.map((d) => i18n.t(`profile:reminders.days.${d}.long`)));

export const ALL_DAYS = [1, 2, 3, 4, 5, 6, 7] as const;

export function normalizeDays(days: readonly number[]): number[] {
  return [...new Set(days.filter((d) => Number.isInteger(d) && d >= 1 && d <= 7))].sort((a, b) => a - b);
}

/** « Tous les jours », « En semaine », « Le week-end », « Lun, Mer, Ven »… */
export function formatDays(days: readonly number[]): string {
  const d = normalizeDays(days);
  if (d.length === 0) return i18n.t('profile:reminders.noDay');
  if (d.length === 7) return i18n.t('profile:reminders.everyDay');
  const key = d.join(',');
  if (key === '1,2,3,4,5') return i18n.t('profile:reminders.weekdays');
  if (key === '6,7') return i18n.t('profile:reminders.weekend');
  return d.map((n) => DAY_SHORT[n - 1]).join(', ');
}

/** « 07:30 » → « 7 h 30 » en français (format lisible propre à chaque langue). */
export function formatTime(time: string): string {
  const m = /^(\d{2}):(\d{2})$/.exec(time);
  if (!m) return time;
  return i18n.t('profile:reminders.time', { h: Number(m[1]), m: m[2] });
}

export function toggleDay(days: readonly number[], day: number): number[] {
  return days.includes(day) ? normalizeDays(days.filter((d) => d !== day)) : normalizeDays([...days, day]);
}

export function groupReminders(reminders: readonly Reminder[]): Array<{ kind: ReminderKind; label: string; items: Reminder[] }> {
  return REMINDER_GROUPS.map((g) => ({
    ...g,
    items: reminders.filter((r) => r.kind === g.kind).sort((a, b) => a.time.localeCompare(b.time) || a.id - b.id),
  })).filter((g) => g.items.length > 0);
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Validation locale (mêmes règles que le serveur) : message traduit ou null. */
export function validateReminder(input: ReminderInput): string | null {
  const label = input.label.trim();
  if (!label) return i18n.t('profile:reminders.errors.labelRequired');
  if (label.length > 60) return i18n.t('profile:reminders.errors.labelTooLong', { max: 60 });
  if (!TIME_RE.test(input.time)) return i18n.t('profile:reminders.errors.time');
  if (normalizeDays(input.days).length === 0) return i18n.t('profile:reminders.errors.days');
  return null;
}

export function toReminderInput(r: Reminder): ReminderInput {
  return { kind: r.kind, label: r.label, time: r.time, days: r.days, enabled: r.enabled };
}
