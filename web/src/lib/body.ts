/**
 * Calculs d'affichage pour le poids et les mensurations (tendance, variations, périodes).
 */
import type { Measurement, WeightEntry } from '@shared/types';
import i18n from '../i18n';
import { addDaysISO, formatNumber, formatQuantityValue, parseISODate, todayISO } from './format';
import { displayUnit, type Quantity } from './units';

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
export const PERIOD_VALUES: readonly Period[] = ['1m', '3m', '1y', 'all'];
/** Périodes du graphique avec leur libellé dans la langue courante. */
export function periodOptions(): Array<{ value: Period; label: string }> {
  return PERIOD_VALUES.map((value) => ({ value, label: i18n.t(`progress:periods.${value}`) }));
}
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
/** Mensurations : longueurs (cm, affichées en cm ou en pouces selon les préférences) et masse grasse (%). */
export const MEASUREMENT_FIELDS: ReadonlyArray<{ key: MeasurementKey; unit: 'cm' | '%' }> = [
  { key: 'waist_cm', unit: 'cm' },
  { key: 'hips_cm', unit: 'cm' },
  { key: 'chest_cm', unit: 'cm' },
  { key: 'arm_cm', unit: 'cm' },
  { key: 'thigh_cm', unit: 'cm' },
  { key: 'neck_cm', unit: 'cm' },
  { key: 'body_fat_pct', unit: '%' },
];

/** Nom d'une mensuration dans la langue courante (« Tour de taille »…). */
export function measurementLabel(key: MeasurementKey): string {
  return i18n.t(`progress:measureNames.${key}`);
}

/** Valeur métrique d'une mensuration → valeur d'affichage (cm ou pouces ; % inchangé). */
export function measurementDisplay(unit: 'cm' | '%', metric: number): { value: string; unit: string } {
  if (unit === '%') return { value: formatNumber(metric, 1), unit: '%' };
  return { value: formatQuantityValue('length', metric, 1), unit: displayUnit('length') };
}

/** Points d'une mensuration donnée (valeurs nulles ignorées), triés par date. */
export function measurementSeries(
  items: ReadonlyArray<Measurement>,
  key: MeasurementKey,
): Array<{ date: string; t: number; value: number }> {
  return sortByDate(items)
    .filter((m) => m[key] !== null && m[key] !== undefined)
    .map((m) => ({ date: m.date, t: parseISODate(m.date).getTime(), value: m[key] as number }));
}

/** « +0,4 kg » / « −1,2 kg » / « 0 kg » (ou lb, in selon les préférences ; `v` est métrique). */
export function formatDelta(v: number | null, quantity: Quantity = 'weight'): string {
  if (v === null) return '–';
  const unit = displayUnit(quantity);
  const abs = formatQuantityValue(quantity, Math.abs(v), 1);
  if (/^0([.,]0)?$/.test(abs)) return `0 ${unit}`;
  return `${v > 0 ? '+' : '−'}${abs} ${unit}`;
}
