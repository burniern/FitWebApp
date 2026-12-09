/**
 * Santé et données (phase 21) : calculs partagés, sans dépendance.
 * - statistiques simples (moyenne, minimum, maximum) des rapports ;
 * - lecture tolérante des nombres et des dates d'un fichier importé (« 1,5 » / « 1.5 », « 1'234 », « 31.12.2026 ») ;
 * - conversion d'un total nutritionnel (sans quantité connue, ex. MyFitnessPal) en entrée de journal valide.
 * Aucun conseil médical : les repères publics affichés sont documentés dans docs/DONNEES.md.
 */
import type { Macros, ReportStat } from './types';

/** Arrondi à n décimales (0,5 arrondi vers le haut). */
export function round(value: number, decimals = 1): number {
  const f = 10 ** decimals;
  return Math.round(value * f) / f;
}

/** Moyenne, minimum, maximum et nombre de valeurs (valeurs non finies ignorées). */
export function statOf(values: ReadonlyArray<number | null | undefined>, decimals = 1): ReportStat {
  const v = values.filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
  if (v.length === 0) return { avg: null, min: null, max: null, count: 0 };
  const sum = v.reduce((s, x) => s + x, 0);
  return { avg: round(sum / v.length, decimals), min: Math.min(...v), max: Math.max(...v), count: v.length };
}

// ───────────── Nombres et dates d'un fichier importé ─────────────

/**
 * Nombre écrit à la française, à l'anglaise ou à la suisse : « 72,5 », « 72.5 », « 1'234 », « 1 234,5 »,
 * « 1,234.5 ». Une seule virgule sans point = virgule décimale. Renvoie null si ce n'est pas un nombre.
 */
export function parseLocaleNumber(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  let s = raw.trim().replace(/[\s  '’]/g, '');
  if (s === '') return null;
  if (s.includes(',') && s.includes('.')) {
    // Le dernier séparateur est le séparateur décimal.
    s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (s.includes(',')) {
    if ((s.match(/,/g) ?? []).length > 1) return null;
    s = s.replace(',', '.');
  }
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

function validYmd(y: number, m: number, d: number): string | null {
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

/**
 * Date d'un fichier importé → « AAAA-MM-JJ ». Formats acceptés : ISO (« 2026-12-31 », suivi ou non d'une heure),
 * européen « 31.12.2026 », « 31/12/2026 », « 31-12-2026 ». Le format américain MM/JJ/AAAA n'est pas accepté
 * (ambigu) : documenté dans docs/DONNEES.md.
 */
export function parseFlexibleDate(raw: string | null | undefined): string | null {
  const s = (raw ?? '').trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:$|[T\s])/.exec(s);
  if (m) return validYmd(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})(?:$|\s)/.exec(s);
  if (m) return validYmd(Number(m[3]), Number(m[2]), Number(m[1]));
  return null;
}

/**
 * Instant d'une mesure → ISO UTC à la minute. Accepte l'ISO 8601 (« 2026-12-01T07:30:00Z », « …+01:00 »),
 * le format d'Apple Santé (« 2026-12-01 07:30:00 +0100 ») et une date + heure locale sans fuseau
 * (« 2026-12-01 07:30 », « 01.12.2026 07:30 »), interprétée dans le fuseau `timeZone`.
 */
export function parseInstant(raw: string | null | undefined, timeZone: string): string | null {
  const s = (raw ?? '').trim();
  // Apple Santé : « AAAA-MM-JJ HH:MM:SS +HHMM ».
  let m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?\s*([+-])(\d{2}):?(\d{2})$/.exec(s);
  if (m) {
    const iso = `${m[1]}T${m[2]}:${m[3]}:${m[4] ?? '00'}${m[5]}${m[6]}:${m[7]}`;
    return toMinuteIso(Date.parse(iso));
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(s)) return toMinuteIso(Date.parse(s));
  m = /^(.+?)[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (m) {
    const date = parseFlexibleDate(m[1]);
    const h = Number(m[2]);
    const min = Number(m[3]);
    if (!date || h > 23 || min > 59) return null;
    return toMinuteIso(zonedToUtc(date, h, min, timeZone));
  }
  return null;
}

function toMinuteIso(ms: number): string | null {
  if (!Number.isFinite(ms)) return null;
  const d = new Date(Math.floor(ms / 60_000) * 60_000);
  return d.toISOString();
}

/** Instant UTC (ms) d'une heure locale dans un fuseau IANA (deux passes : changements d'heure compris). */
export function zonedToUtc(date: string, hour: number, minute: number, timeZone: string): number {
  const [y, mo, d] = date.split('-').map(Number) as [number, number, number];
  const guess = Date.UTC(y, mo - 1, d, hour, minute);
  const offset = (t: number) => {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).formatToParts(new Date(t));
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
    return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute')) - t;
  };
  const first = guess - offset(guess);
  return guess - offset(first);
}

/** Jour local (« AAAA-MM-JJ ») d'un instant dans un fuseau IANA. */
export function localDateOf(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
}

// ───────────── Journal : total d'un repas sans quantité connue ─────────────

export interface NutritionTotals {
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
}

/**
 * Entrée de journal « ajout rapide » équivalente à un total (repas MyFitnessPal, ligne de CSV sans quantité) :
 * quantité fictive choisie pour que les valeurs pour 100 g restent dans les bornes du serveur (≤ 1000 kcal et
 * ≤ 100 g de chaque macronutriment pour 100 g, ≤ 5000 g au total). Renvoie null si le total est hors bornes.
 */
export function quickEntryFromTotals(t: NutritionTotals): { quantity_g: number; per100: Macros } | null {
  const values = [t.kcal, t.protein_g, t.carbs_g, t.fat_g];
  if (values.some((v) => !Number.isFinite(v) || v < 0)) return null;
  const quantity = Math.max(100, Math.ceil(t.kcal / 10), Math.ceil(t.protein_g + t.carbs_g + t.fat_g));
  if (quantity > 5000) return null;
  const per = (v: number) => round((v * 100) / quantity, 4);
  return {
    quantity_g: quantity,
    per100: {
      kcal: per(t.kcal),
      protein_g: per(t.protein_g),
      carbs_g: per(t.carbs_g),
      fat_g: per(t.fat_g),
      fiber_g: null,
      sugars_g: null,
      sat_fat_g: null,
      salt_g: null,
    },
  };
}

// ───────────── Bien-être ─────────────

/** « 7 h 30 » → minutes ; accepte aussi « 7:30 », « 7.5 » / « 7,5 » (heures) et un nombre de minutes (> 24). */
export function parseSleepDuration(raw: string): number | null {
  const s = raw.trim().toLowerCase();
  let m = /^(\d{1,2})\s*(?:h|:)\s*(\d{1,2})?\s*(?:min)?$/.exec(s);
  if (m) {
    const h = Number(m[1]);
    const min = Number(m[2] ?? 0);
    return h <= 24 && min < 60 ? Math.min(1440, h * 60 + min) : null;
  }
  m = /^(\d+)\s*min$/.exec(s);
  if (m) return Number(m[1]) <= 1440 ? Number(m[1]) : null;
  const n = parseLocaleNumber(s);
  if (n === null || n < 0) return null;
  if (n <= 24) return Math.round(n * 60);
  return n <= 1440 ? Math.round(n) : null;
}

/** Heures et minutes d'une durée en minutes (affichage « 7 h 30 »). */
export function splitMinutes(total: number): { h: number; min: number } {
  const t = Math.max(0, Math.round(total));
  return { h: Math.floor(t / 60), min: t % 60 };
}

/** Moyenne mobile sur `window` jours d'une série datée (pour lisser les pas). */
export function movingAverage(points: ReadonlyArray<{ date: string; value: number }>, window = 7): Array<{ date: string; value: number }> {
  const sorted = [...points].sort((a, b) => a.date.localeCompare(b.date));
  return sorted.map((p) => {
    const from = Date.parse(`${p.date}T00:00:00Z`) - (window - 1) * 86_400_000;
    const inWindow = sorted.filter((q) => q.date <= p.date && Date.parse(`${q.date}T00:00:00Z`) >= from);
    return { date: p.date, value: round(inWindow.reduce((s, q) => s + q.value, 0) / inWindow.length, 0) };
  });
}
