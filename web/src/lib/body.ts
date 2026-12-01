/**
 * Calculs d'affichage pour le poids et les mensurations (tendance, variations, périodes).
 */
import type { Measurement, WeightEntry } from '@shared/types';
import { addDaysISO, formatNumber, parseISODate, todayISO } from './format';

const DAY_MS = 86_400_000;

/** Nombre de jours entre deux dates 'YYYY-MM-DD' (b − a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((parseISODate(b).getTime() - parseISODate(a).getTime()) / DAY_MS);
}

export function sortByDate<T extends { date: string }>(items: ReadonlyArray<T>): T[] {
  return [...items].sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0));
}

/** Moyenne mobile sur `windowDays` jours calendaires (fenêtre glissante se terminant à chaque pesée). */
export function movingAverage(entries: ReadonlyArray<WeightEntry>, windowDays = 7): Array<{ date: string; value: number }> {
  const sorted = sortByDate(entries);
  return sorted.map((e, i) => {
    let sum = 0;
    let n = 0;
    for (let j = i; j >= 0; j--) {
      const other = sorted[j]!;
      if (daysBetween(other.date, e.date) >= windowDays) break;
      sum += other.weight_kg;
      n++;
    }
    return { date: e.date, value: Math.round((sum / n) * 100) / 100 };
  });
}

/**
 * Variation du dernier poids par rapport à `days` jours avant : on prend la pesée la plus proche
 * de la date cible parmi celles d'au moins `days / 2` jours plus anciennes. null si aucune.
 */
export function weightChange(entries: ReadonlyArray<WeightEntry>, days: number): number | null {
  const sorted = sortByDate(entries);
  const latest = sorted[sorted.length - 1];
  if (!latest) return null;
  const target = addDaysISO(latest.date, -days);
  let best: WeightEntry | null = null;
  let bestDist = Infinity;
  for (const e of sorted) {
    const age = daysBetween(e.date, latest.date);
    if (age < Math.ceil(days / 2)) continue;
    const dist = Math.abs(daysBetween(e.date, target));
    if (dist < bestDist) {
      best = e;
      bestDist = dist;
    }
  }
  if (!best) return null;
  return Math.round((latest.weight_kg - best.weight_kg) * 100) / 100;
}

export type Period = '1m' | '3m' | '1y' | 'all';
export const PERIODS: ReadonlyArray<{ value: Period; label: string }> = [
  { value: '1m', label: '1 mois' },
  { value: '3m', label: '3 mois' },
  { value: '1y', label: '1 an' },
  { value: 'all', label: 'Tout' },
];
const PERIOD_DAYS: Record<Exclude<Period, 'all'>, number> = { '1m': 30, '3m': 91, '1y': 365 };

/** Date de début (incluse) d'une période, ou null pour « Tout ». */
export function periodStart(period: Period, today: string = todayISO()): string | null {
  return period === 'all' ? null : addDaysISO(today, -PERIOD_DAYS[period]);
}

export function filterPeriod<T extends { date: string }>(items: ReadonlyArray<T>, period: Period, today?: string): T[] {
  const start = periodStart(period, today);
  return sortByDate(start ? items.filter((i) => i.date >= start) : items);
}

/** Séries pour le graphique du poids : poids brut + tendance (calculée sur tout l'historique). */
export function weightChartData(
  entries: ReadonlyArray<WeightEntry>,
  period: Period,
  today?: string,
): Array<{ date: string; t: number; weight: number; trend: number }> {
  const trend = new Map(movingAverage(entries).map((p) => [p.date, p.value]));
  return filterPeriod(entries, period, today).map((e) => ({
    date: e.date,
    t: parseISODate(e.date).getTime(),
    weight: e.weight_kg,
    trend: trend.get(e.date) ?? e.weight_kg,
  }));
}

export type MeasurementKey = Exclude<keyof Measurement, 'id' | 'date'>;
export const MEASUREMENT_FIELDS: ReadonlyArray<{ key: MeasurementKey; label: string; unit: 'cm' | '%' }> = [
  { key: 'waist_cm', label: 'Tour de taille', unit: 'cm' },
  { key: 'hips_cm', label: 'Hanches', unit: 'cm' },
  { key: 'chest_cm', label: 'Poitrine', unit: 'cm' },
  { key: 'arm_cm', label: 'Bras', unit: 'cm' },
  { key: 'thigh_cm', label: 'Cuisse', unit: 'cm' },
  { key: 'neck_cm', label: 'Cou', unit: 'cm' },
  { key: 'body_fat_pct', label: 'Masse grasse', unit: '%' },
];

/** Points d'une mensuration donnée (valeurs nulles ignorées), triés par date. */
export function measurementSeries(
  items: ReadonlyArray<Measurement>,
  key: MeasurementKey,
): Array<{ date: string; t: number; value: number }> {
  return sortByDate(items)
    .filter((m) => m[key] !== null && m[key] !== undefined)
    .map((m) => ({ date: m.date, t: parseISODate(m.date).getTime(), value: m[key] as number }));
}

/** « +0,4 kg » / « −1,2 kg » / « 0 kg ». */
export function formatDelta(v: number | null): string {
  if (v === null) return '–';
  const abs = formatNumber(Math.abs(v), 1);
  if (abs === '0') return '0 kg';
  return `${v > 0 ? '+' : '−'}${abs} kg`;
}
