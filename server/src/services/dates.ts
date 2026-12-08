import { z } from 'zod';

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Vrai si `s` est une date calendaire valide au format 'YYYY-MM-DD'. */
export function isValidIsoDate(s: string): boolean {
  const m = ISO_DATE_RE.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** Date du jour 'YYYY-MM-DD' dans le fuseau horaire du serveur (config TZ). */
export function localDate(now: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** Schéma zod d'une date jour 'YYYY-MM-DD'. */
export const isoDateSchema = z
  .string({ error: 'Date obligatoire (format AAAA-MM-JJ).' })
  .refine(isValidIsoDate, 'Date invalide (format AAAA-MM-JJ attendu).');

/** Identifiant numérique dans l'URL (`/:id`). */
export const idParamSchema = z.object({
  id: z.coerce.number({ error: 'Identifiant invalide.' }).int('Identifiant invalide.').positive('Identifiant invalide.'),
});

/** 'YYYY-MM-DD' ± n jours (calendrier, sans fuseau). */
export function addDaysIso(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/** Jour ISO de la semaine d'une date 'YYYY-MM-DD' : 1 = lundi … 7 = dimanche. */
export function isoWeekday(date: string): number {
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay(); // 0 = dimanche
  return dow === 0 ? 7 : dow;
}
