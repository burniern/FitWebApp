import type { Reminder, ReminderInput, ReminderKind } from '@shared/types';

/** Ordre d'affichage des groupes. */
export const REMINDER_GROUPS: ReadonlyArray<{ kind: ReminderKind; label: string }> = [
  { kind: 'meal', label: 'Repas' },
  { kind: 'water', label: 'Eau' },
  { kind: 'workout', label: 'Séances' },
  { kind: 'custom', label: 'Personnalisés' },
];

/** Libellés du sélecteur de type (singulier). */
export const REMINDER_KIND_OPTIONS: ReadonlyArray<{ value: ReminderKind; label: string }> = [
  { value: 'meal', label: 'Repas' },
  { value: 'water', label: 'Eau' },
  { value: 'workout', label: 'Séance' },
  { value: 'custom', label: 'Autre' },
];

export const REMINDER_LABEL_PLACEHOLDERS: Record<ReminderKind, string> = {
  meal: 'Ex. Déjeuner',
  water: 'Ex. Boire un verre d’eau',
  workout: 'Ex. Séance du jour',
  custom: 'Ex. Peser',
};

/** Jours ISO 1 = lundi … 7 = dimanche. */
export const DAY_INITIALS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'] as const;
export const DAY_SHORT = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'] as const;
export const DAY_LONG = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'] as const;

export const ALL_DAYS = [1, 2, 3, 4, 5, 6, 7] as const;

export function normalizeDays(days: readonly number[]): number[] {
  return [...new Set(days.filter((d) => Number.isInteger(d) && d >= 1 && d <= 7))].sort((a, b) => a - b);
}

/** « Tous les jours », « En semaine », « Le week-end », « Lun, Mer, Ven »… */
export function formatDays(days: readonly number[]): string {
  const d = normalizeDays(days);
  if (d.length === 0) return 'Aucun jour';
  if (d.length === 7) return 'Tous les jours';
  const key = d.join(',');
  if (key === '1,2,3,4,5') return 'En semaine';
  if (key === '6,7') return 'Le week-end';
  return d.map((n) => DAY_SHORT[n - 1]).join(', ');
}

/** « 07:30 » → « 7 h 30 » (format suisse romand lisible). */
export function formatTime(time: string): string {
  const m = /^(\d{2}):(\d{2})$/.exec(time);
  if (!m) return time;
  return `${Number(m[1])} h ${m[2]}`;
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

/** Validation locale (mêmes règles que le serveur) : message français ou null. */
export function validateReminder(input: ReminderInput): string | null {
  const label = input.label.trim();
  if (!label) return 'Libellé obligatoire.';
  if (label.length > 60) return 'Libellé : 60 caractères au maximum.';
  if (!TIME_RE.test(input.time)) return 'Heure invalide.';
  if (normalizeDays(input.days).length === 0) return 'Choisissez au moins un jour.';
  return null;
}

export function toReminderInput(r: Reminder): ReminderInput {
  return { kind: r.kind, label: r.label, time: r.time, days: r.days, enabled: r.enabled };
}
