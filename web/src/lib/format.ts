/**
 * Formateurs fr-CH (nombres, unités métriques, dates) et analyse de saisies décimales.
 * Toutes les dates « jour » sont manipulées en heure locale (pas d'UTC implicite).
 */

const LOCALE = 'fr-CH';
const NBSP = ' ';

const numberFormatCache = new Map<string, Intl.NumberFormat>();
function nf(minFrac: number, maxFrac: number): Intl.NumberFormat {
  const key = `${minFrac}-${maxFrac}`;
  let f = numberFormatCache.get(key);
  if (!f) {
    f = new Intl.NumberFormat(LOCALE, { minimumFractionDigits: minFrac, maximumFractionDigits: maxFrac });
    numberFormatCache.set(key, f);
  }
  return f;
}

/** Nombre formaté fr-CH (séparateur décimal « , »). `decimals` = nombre max de décimales. */
export function formatNumber(value: number, decimals = 1, minDecimals = 0): string {
  if (!Number.isFinite(value)) return '–';
  // Évite « -0 » quand la valeur arrondie est nulle.
  const v = Math.round(value * 10 ** decimals) === 0 ? 0 : value;
  return nf(Math.min(minDecimals, decimals), decimals).format(v);
}

function withUnit(value: number | null | undefined, unit: string, decimals: number): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return `–${NBSP}${unit}`;
  return `${formatNumber(value, decimals)}${NBSP}${unit}`;
}

/** « 1'850 kcal » (arrondi à l'unité). */
export const formatKcal = (v: number | null | undefined): string => withUnit(v, 'kcal', 0);
/** « 12,5 g » (1 décimale max). */
export const formatGrams = (v: number | null | undefined, decimals = 1): string => withUnit(v, 'g', decimals);
/** « 72,5 kg » (1 décimale max). */
export const formatKg = (v: number | null | undefined, decimals = 1): string => withUnit(v, 'kg', decimals);
/** « 250 ml ». */
export const formatMl = (v: number | null | undefined): string => withUnit(v, 'ml', 0);
/** « 180 cm ». */
export const formatCm = (v: number | null | undefined, decimals = 1): string => withUnit(v, 'cm', decimals);

/**
 * Analyse une saisie numérique : accepte « 72,5 », « 72.5 », « 1'234,5 », « 1 234 », espaces autour.
 * Retourne null si la saisie est vide ou invalide.
 */
export function parseDecimal(input: string | null | undefined): number | null {
  if (input === null || input === undefined) return null;
  const cleaned = input
    .trim()
    .replace(/[\s  '’]/g, '')
    .replace(',', '.');
  if (cleaned === '' || !/^[-+]?(\d+\.?\d*|\.\d+)$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

/** Date locale → 'YYYY-MM-DD'. */
export function toISODate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Date du jour en heure locale, 'YYYY-MM-DD'. */
export function todayISO(now: Date = new Date()): string {
  return toISODate(now);
}

/** 'YYYY-MM-DD' → Date à minuit heure locale (et non UTC). */
export function parseISODate(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
}

/** Ajoute n jours à une date 'YYYY-MM-DD'. */
export function addDaysISO(iso: string, n: number): string {
  const d = parseISODate(iso);
  d.setDate(d.getDate() + n);
  return toISODate(d);
}

const dayMonthFmt = new Intl.DateTimeFormat(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' });
const shortDateFmt = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short' });
const timeFmt = new Intl.DateTimeFormat(LOCALE, { hour: '2-digit', minute: '2-digit' });

function toDate(value: string | Date): Date {
  if (value instanceof Date) return value;
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? parseISODate(value) : new Date(value);
}

/** « lundi 1 décembre » (accepte 'YYYY-MM-DD', ISO date-heure ou Date). */
export function formatDate(value: string | Date): string {
  return dayMonthFmt.format(toDate(value));
}

/** « lundi 1 décembre 2025 ». */
export function formatDateWithYear(value: string | Date): string {
  // Construit à la main : l'ICU fr-CH insère une virgule (« lundi, 1 décembre 2025 »).
  const d = toDate(value);
  return `${dayMonthFmt.format(d)} ${d.getFullYear()}`;
}

/** « 1 déc. ». */
export function formatShortDate(value: string | Date): string {
  return shortDateFmt.format(toDate(value));
}

/** « 08:05 » (heure locale). */
export function formatTime(value: string | Date): string {
  return timeFmt.format(toDate(value));
}

/** « Aujourd'hui », « Hier », « Demain » ou « lundi 1 décembre ». */
export function formatRelativeDay(iso: string, today: string = todayISO()): string {
  if (iso === today) return "Aujourd'hui";
  if (iso === addDaysISO(today, -1)) return 'Hier';
  if (iso === addDaysISO(today, 1)) return 'Demain';
  return formatDate(iso);
}

/** Durée en secondes → « 1:05 » ou « 1:02:03 ». */
export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}
