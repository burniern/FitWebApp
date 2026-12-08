/**
 * Formateurs selon la locale de l'utilisateur (langue + pays : « fr-CH » par défaut) et ses unités
 * (métrique / impérial, kcal / kJ : voir `lib/units.ts`), et analyse de saisies décimales.
 * Toutes les dates « jour » sont manipulées en heure locale (pas d'UTC implicite).
 *
 * La locale et les unités sont posées par les préférences (`src/app/appearance.ts`) ; les valeurs reçues sont
 * TOUJOURS métriques (kg, cm, ml, kcal).
 */
import i18n from '../i18n';
import { getPreferences } from './preferences';
import { defaultDecimals, displayUnit, getUnitPreferences, toDisplay, type Quantity } from './units';

const NBSP = '\u00a0';

let LOCALE = 'fr-CH';

/** Locale `Intl` courante (« fr-CH », « de-CH », « en-GB »…). */
export function getFormatLocale(): string {
  return LOCALE;
}

/** Change la locale des formats (appelé à chaque changement de langue ou de pays). */
export function setFormatLocale(locale: string): void {
  if (locale === LOCALE) return;
  LOCALE = locale;
  numberFormatCache.clear();
  dateFormatCache.clear();
}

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

const dateFormatCache = new Map<string, Intl.DateTimeFormat>();
/** Formateur de dates mis en cache pour la locale courante. */
export function dateFormat(options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = JSON.stringify(options);
  let f = dateFormatCache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(LOCALE, options);
    dateFormatCache.set(key, f);
  }
  return f;
}

/** Nombre formaté selon la locale (fr-CH : séparateur décimal « , »). `decimals` = nombre max de décimales. */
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

/**
 * Grandeur métrique affichée dans l'unité de l'utilisateur : `formatQuantity('weight', 72.5)` → « 72,5 kg »
 * ou « 159,8 lb ». La taille (`height`) en impérial s'affiche en pieds et pouces (« 5 ft 11 in »).
 */
export function formatQuantity(q: Quantity, metric: number | null | undefined, decimals?: number): string {
  const units = getUnitPreferences();
  if (q === 'height' && units.system === 'imperial' && metric !== null && metric !== undefined && Number.isFinite(metric)) {
    const totalIn = Math.round(toDisplay('height', metric, units));
    return `${formatNumber(Math.floor(totalIn / 12), 0)}${NBSP}ft ${formatNumber(totalIn % 12, 0)}${NBSP}in`;
  }
  const unit = displayUnit(q, units);
  const d = decimals ?? defaultDecimals(q, units);
  if (metric === null || metric === undefined || !Number.isFinite(metric)) return withUnit(null, unit, d);
  return withUnit(toDisplay(q, metric, units), unit, d);
}

/** Valeur seule (sans unité) dans l'unité de l'utilisateur, pour les gros chiffres. */
export function formatQuantityValue(q: Quantity, metric: number, decimals?: number): string {
  const units = getUnitPreferences();
  return formatNumber(toDisplay(q, metric, units), decimals ?? defaultDecimals(q, units));
}

/** « 1'850 kcal » (arrondi à l'unité), ou « 7'740 kJ » selon la préférence. */
export const formatKcal = (v: number | null | undefined): string => formatQuantity('energy', v, 0);
/** « 12,5 g » (1 décimale max). Les nutriments restent en grammes dans tous les systèmes. */
export const formatGrams = (v: number | null | undefined, decimals = 1): string => withUnit(v, 'g', decimals);
/** « 72,5 kg » ou « 159,8 lb » (1 décimale max). */
export const formatKg = (v: number | null | undefined, decimals = 1): string => formatQuantity('weight', v, decimals);
/** Portion d'aliment : « 150 g » ou « 5,3 oz ». */
export const formatMass = (g: number | null | undefined, decimals?: number): string => formatQuantity('mass', g, decimals);
/** « 250 ml » ou « 8,5 fl oz ». */
export const formatMl = (v: number | null | undefined): string => formatQuantity('volume', v);
/** Distance (stockée en mètres) : « 5,02 km » ou « 3,12 mi » (phase 18). */
export const formatDistance = (m: number | null | undefined, decimals = 2): string => formatQuantity('distance', m, decimals);
/** Dénivelé : « 420 m » ou « 1'378 ft ». */
export const formatElevation = (m: number | null | undefined): string => formatQuantity('elevation', m, 0);
/** « 180 cm » ou « 70,9 in » (mensurations). */
export const formatCm = (v: number | null | undefined, decimals = 1): string => formatQuantity('length', v, decimals);

/**
 * Analyse une saisie numérique : accepte « 72,5 », « 72.5 », « 1'234,5 », « 1 234 », espaces autour.
 * Retourne null si la saisie est vide ou invalide.
 */
export function parseDecimal(input: string | null | undefined): number | null {
  if (input === null || input === undefined) return null;
  const cleaned = input
    .trim()
    .replace(/[\s\u00a0\u202f'’]/g, '')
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

const tzDayFormatCache = new Map<string, Intl.DateTimeFormat | null>();
/** Formateur 'YYYY-MM-DD' (en-CA) dans le fuseau donné ; null si le fuseau est inconnu de `Intl`. */
function dayFormatIn(timeZone: string): Intl.DateTimeFormat | null {
  if (!tzDayFormatCache.has(timeZone)) {
    let f: Intl.DateTimeFormat | null;
    try {
      f = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
    } catch {
      f = null;
    }
    tzDayFormatCache.set(timeZone, f);
  }
  return tzDayFormatCache.get(timeZone) ?? null;
}

/**
 * Date du jour 'YYYY-MM-DD' dans le fuseau de l'utilisateur (préférences, comme le serveur), à défaut celui de
 * l'appareil. `timeZone: null` force l'heure de l'appareil.
 */
export function todayISO(now: Date = new Date(), timeZone: string | null = getPreferences().timezone): string {
  const f = timeZone ? dayFormatIn(timeZone) : null;
  if (f) {
    const parts = Object.fromEntries(f.formatToParts(now).map((p) => [p.type, p.value]));
    if (parts.year && parts.month && parts.day) return `${parts.year}-${parts.month}-${parts.day}`;
  }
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

function toDate(value: string | Date): Date {
  if (value instanceof Date) return value;
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? parseISODate(value) : new Date(value);
}

/** « lundi 1 décembre » (accepte 'YYYY-MM-DD', ISO date-heure ou Date). */
export function formatDate(value: string | Date): string {
  return dateFormat({ weekday: 'long', day: 'numeric', month: 'long' }).format(toDate(value));
}

/** « lundi 1 décembre 2025 ». */
export function formatDateWithYear(value: string | Date): string {
  const d = toDate(value);
  // En français, construit à la main : l'ICU fr-CH insère une virgule (« lundi, 1 décembre 2025 »).
  if (LOCALE.startsWith('fr')) return `${formatDate(d)} ${d.getFullYear()}`;
  return dateFormat({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(d);
}

/** « 1 déc. ». */
export function formatShortDate(value: string | Date): string {
  return dateFormat({ day: 'numeric', month: 'short' }).format(toDate(value));
}

/** « 08:05 » : heure d'un horodatage dans le fuseau de l'utilisateur (celui de l'appareil si inconnu). */
export function formatTime(value: string | Date): string {
  const timeZone = getPreferences().timezone;
  const d = toDate(value);
  if (timeZone && dayFormatIn(timeZone)) return dateFormat({ hour: '2-digit', minute: '2-digit', timeZone }).format(d);
  return dateFormat({ hour: '2-digit', minute: '2-digit' }).format(d);
}

/** « Aujourd'hui », « Hier », « Demain » ou « lundi 1 décembre ». */
export function formatRelativeDay(iso: string, today: string = todayISO()): string {
  if (iso === today) return i18n.t('common:relativeDay.today');
  if (iso === addDaysISO(today, -1)) return i18n.t('common:relativeDay.yesterday');
  if (iso === addDaysISO(today, 1)) return i18n.t('common:relativeDay.tomorrow');
  return formatDate(iso);
}

/** Durée en secondes → « 1:05 » ou « 1:02:03 » (chronomètre). */
export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

/** Durée lisible selon la locale : « 1 h 5 min », « 45 min », « 30 s ». */
export function formatDurationText(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const unit = (value: number, u: 'hour' | 'minute' | 'second') =>
    new Intl.NumberFormat(LOCALE, { style: 'unit', unit: u, unitDisplay: 'short' }).format(value);
  if (h > 0) return m > 0 ? `${unit(h, 'hour')} ${unit(m, 'minute')}` : unit(h, 'hour');
  if (m > 0) return unit(m, 'minute');
  return unit(s, 'second');
}

/** Liste selon la locale : « pommes, poires et kiwis » (`conjunction`) ou « … ou … » (`disjunction`). */
export function formatList(items: readonly string[], type: 'conjunction' | 'disjunction' = 'conjunction'): string {
  if (typeof Intl.ListFormat === 'function') return new Intl.ListFormat(LOCALE, { style: 'long', type }).format(items);
  return items.join(', ');
}
