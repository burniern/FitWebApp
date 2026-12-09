/**
 * Affichage du bien-être, du rapport et des imports (phase 21, docs/DONNEES.md). Aucun conseil médical : les
 * repères publics sont des textes neutres et sourcés (espace `health`, `reference.*`).
 */
import {
  REPORT_SECTIONS,
  type ImportLineError,
  type ReportSection,
  type WellbeingDay,
  type WellbeingField,
} from '@shared/types';
import i18n from '../i18n';
import { addDaysISO, formatNumber, parseISODate } from './format';

/** Échelles 1 à 5 (gros boutons). */
export const SCALE_FIELDS = ['sleep_quality', 'energy', 'mood'] as const;
export type ScaleField = (typeof SCALE_FIELDS)[number];
export const SCALE_VALUES = [1, 2, 3, 4, 5] as const;

/** Bornes de saisie (identiques au serveur, server/src/services/wellbeing.ts). */
export const BOUNDS = {
  sleep_min: [0, 1440],
  steps: [0, 150_000],
  resting_hr: [25, 220],
  systolic: [60, 260],
  diastolic: [30, 160],
  pulse: [25, 220],
} as const;

export const inBounds = (field: keyof typeof BOUNDS, v: number | null): boolean =>
  v === null || (Number.isFinite(v) && v >= BOUNDS[field][0] && v <= BOUNDS[field][1]);

/** « 7 h 05 » (durée de sommeil). */
export function formatSleep(min: number | null | undefined): string {
  if (min === null || min === undefined || !Number.isFinite(min)) return '—';
  const total = Math.round(min);
  const h = Math.floor(total / 60);
  const m = total % 60;
  return i18n.t('health:units.hm', { h, m: String(m).padStart(2, '0') });
}

/** Heures et minutes saisies → minutes (null si vide ; NaN si hors limites). */
export function sleepFromInputs(hours: number | null, minutes: number | null): number | null {
  if (hours === null && minutes === null) return null;
  const total = Math.round((hours ?? 0) * 60 + (minutes ?? 0));
  return total >= 0 && total <= 1440 ? total : Number.NaN;
}

export const formatSteps = (n: number | null | undefined): string =>
  n === null || n === undefined ? '—' : i18n.t('health:units.steps', { value: formatNumber(n, 0) });
export const formatBpm = (n: number | null | undefined): string =>
  n === null || n === undefined ? '—' : i18n.t('health:units.bpm', { value: formatNumber(n, 0) });
export const formatMmHg = (n: number): string => i18n.t('health:units.mmHg', { value: formatNumber(n, 0) });
export const formatBp = (sys: number | null | undefined, dia: number | null | undefined): string =>
  sys === null || sys === undefined || dia === null || dia === undefined
    ? '—'
    : i18n.t('health:units.mmHg', { value: `${formatNumber(sys, 0)}/${formatNumber(dia, 0)}` });

/** Libellé d'un niveau d'échelle (« Bonne », « Très basse »…). */
export function scaleLabel(field: ScaleField, value: number): string {
  return i18n.t(`health:levels.${field}.${String(value) as '1'}`);
}

export type WellbeingPeriod = '1m' | '3m' | '1y';
export const PERIOD_DAYS: Record<WellbeingPeriod, number> = { '1m': 30, '3m': 91, '1y': 365 };

/** Points d'une courbe de bien-être (jours renseignés seulement, par date croissante). */
export function wellbeingSeries(
  days: ReadonlyArray<WellbeingDay>,
  field: WellbeingField,
): Array<{ t: number; date: string; value: number }> {
  return days
    .filter((d) => d[field] !== null)
    .map((d) => ({ t: parseISODate(d.date).getTime(), date: d.date, value: d[field] as number }))
    .sort((a, b) => a.t - b.t);
}

/** Moyenne des valeurs renseignées (null si aucune). */
export function averageOf(days: ReadonlyArray<WellbeingDay>, field: WellbeingField): number | null {
  const v = days.map((d) => d[field]).filter((x): x is number => x !== null);
  return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
}

/** Date et heure locales de l'appareil (champs `date` et `time`) → instant ISO (UTC). */
export function localInputToIso(date: string, time: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const d = new Date(`${date}T${time}:00`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** Heure courante « HH:MM » (appareil). */
export function nowTime(now: Date = new Date()): string {
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

// ───────────── Rapport ─────────────

export const REPORT_PRESETS = [30, 90, 180, 365] as const;
export type ReportPreset = (typeof REPORT_PRESETS)[number];

export function presetRange(days: number, today: string): { from: string; to: string } {
  return { from: addDaysISO(today, -(days - 1)), to: today };
}

export interface ReportParams {
  from: string;
  to: string;
  sections: ReportSection[];
}

/** Paramètres de la page imprimable : `?from=&to=&sections=a,b` (valeurs inconnues ignorées). */
export function reportSearch(p: ReportParams): string {
  return new URLSearchParams({ from: p.from, to: p.to, sections: p.sections.join(',') }).toString();
}

export function parseReportSearch(search: string | URLSearchParams, today: string): ReportParams {
  const q = typeof search === 'string' ? new URLSearchParams(search) : search;
  const iso = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  const to = iso(q.get('to')) ?? today;
  const from = iso(q.get('from')) ?? addDaysISO(to, -89);
  const wanted = (q.get('sections') ?? '').split(',');
  const sections = REPORT_SECTIONS.filter((s) => wanted.includes(s));
  return { from: from <= to ? from : to, to, sections: sections.length ? sections : ['weight', 'nutrition'] };
}

// ───────────── Import ─────────────

/** Message traduit d'une erreur de ligne d'import (clé `health:import.errors.<key>`, repli : message français). */
export function importErrorMessage(e: Pick<ImportLineError, 'key' | 'message' | 'params'>): string {
  const key = `health:import.errors.${e.key}`;
  if (!i18n.exists(key)) return e.message;
  const params = { ...(e.params ?? {}) } as Record<string, string | number>;
  if (typeof params.field === 'string') {
    const fieldKey = `health:import.columns.${params.field}`;
    if (i18n.exists(fieldKey)) params.field = i18n.t(fieldKey as 'health:import.columns.date');
  }
  return i18n.t(key as 'health:import.errors.date', params);
}

/** Taille lisible (« 4,2 Mo »). */
export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return i18n.t('health:units.kb', { value: formatNumber(Math.max(1, bytes / 1024), 0) });
  return i18n.t('health:units.mb', { value: formatNumber(bytes / (1024 * 1024), 1) });
}

/** Lit un fichier texte (UTF-8, BOM retiré par le serveur). */
export function readTextFile(file: Blob): Promise<string> {
  if (typeof file.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result ?? ''));
    r.onerror = () => reject(r.error);
    r.readAsText(file);
  });
}
