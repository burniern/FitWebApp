/**
 * Calculs purs de la phase 19 « Nutrition + » (sans dépendance, partagés serveur / client) :
 * repas habituels, bilan hebdomadaire (semaine, jours dans la cible, constats), jeûne (préréglages, progression,
 * série) et clé de la mémoire des corrections photo.
 */
import type { FastPreset, ISODate, ReviewInsight } from './types';

// ───────────── Dates (jours ISO, sans fuseau) ─────────────

const DAY_MS = 86_400_000;

export function addDays(date: ISODate, n: number): ISODate {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

/** Jour ISO de la semaine : 1 = lundi … 7 = dimanche. */
export function isoWeekday(date: ISODate): number {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

/** Lundi de la semaine (lundi → dimanche) contenant `date`. */
export function weekStart(date: ISODate): ISODate {
  return addDays(date, 1 - isoWeekday(date));
}

export function daysBetween(from: ISODate, to: ISODate): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

// ───────────── Copie : repas habituels ─────────────

/** Nombre minimal de jours où le même ensemble d'aliments revient (sur la fenêtre) pour parler d'habitude. */
export const USUAL_MIN_OCCURRENCES = 3;
/** Fenêtre d'observation des repas habituels (jours précédant la date). */
export const USUAL_WINDOW_DAYS = 14;
/** Recherche du dernier repas saisi (« Comme hier », « Comme mardi »). */
export const PREVIOUS_WINDOW_DAYS = 7;
/** Copie de repas / journée : au plus une semaine à l'avance. */
export const COPY_MAX_FUTURE_DAYS = 7;

/** Repli « sans accents ni casse ni ponctuation » d'un libellé (comparaisons de noms). */
export function foldLabel(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Identité d'un aliment dans un repas : l'aliment de référence s'il existe, sinon son nom replié. */
export function itemIdentity(item: { food_id: number | null; name: string }): string {
  return item.food_id !== null ? `f${item.food_id}` : `n${foldLabel(item.name)}`;
}

/** Signature d'un repas : ensemble des aliments (sans les quantités), indépendant de l'ordre. */
export function mealSignature(items: ReadonlyArray<{ food_id: number | null; name: string }>): string {
  return [...new Set(items.map(itemIdentity))].sort().join('|');
}

/**
 * Repas habituel : signature la plus fréquente (au moins `min` jours distincts) ; à égalité, la plus récente.
 * `days` : un repas par jour (date + aliments). Renvoie la date la plus récente de cette signature et son nombre de jours.
 */
export function usualMeal<T extends { food_id: number | null; name: string }>(
  days: ReadonlyArray<{ date: ISODate; items: readonly T[] }>,
  min = USUAL_MIN_OCCURRENCES,
): { date: ISODate; occurrences: number } | null {
  const bySig = new Map<string, { count: number; last: ISODate }>();
  for (const d of days) {
    if (d.items.length === 0) continue;
    const sig = mealSignature(d.items);
    const cur = bySig.get(sig);
    if (cur) {
      cur.count += 1;
      if (d.date > cur.last) cur.last = d.date;
    } else bySig.set(sig, { count: 1, last: d.date });
  }
  let best: { count: number; last: ISODate } | null = null;
  for (const v of bySig.values()) {
    if (v.count < min) continue;
    if (!best || v.count > best.count || (v.count === best.count && v.last > best.last)) best = v;
  }
  return best ? { date: best.last, occurrences: best.count } : null;
}

// ───────────── Bilan hebdomadaire ─────────────

/** Tolérance « dans la cible » : énergie à ±10 % de l'objectif du jour. */
export const IN_TARGET_TOLERANCE = 0.1;

export function isInTarget(kcal: number, targetKcal: number | null | undefined): boolean | null {
  if (!targetKcal || targetKcal <= 0) return null;
  return Math.abs(kcal - targetKcal) <= targetKcal * IN_TARGET_TOLERANCE;
}

export interface ReviewFacts {
  daysElapsed: number;
  loggedDays: number;
  inTargetDays: number;
  /** Jours saisis ayant un objectif (base du « jours dans la cible »). */
  daysWithTarget: number;
  avgKcal: number | null;
  avgTargetKcal: number | null;
  avgProtein: number | null;
  avgTargetProtein: number | null;
  avgWaterMl: number;
  targetWaterMl: number | null;
  sessions: number;
  weightChangeKg: number | null;
}

/** Nombre maximal de constats affichés. */
export const MAX_INSIGHTS = 3;

/**
 * Constats simples et bienveillants (règles, sans IA, sans jugement) : on commence par ce qui va bien, puis au plus
 * une piste concrète. Les énergies et masses restent en unités métriques (le client convertit).
 */
export function reviewInsights(f: ReviewFacts): ReviewInsight[] {
  const positive: ReviewInsight[] = [];
  const tips: ReviewInsight[] = [];
  const neutral: ReviewInsight[] = [];
  const r = (n: number) => Math.round(n);

  if (f.daysElapsed > 0) {
    if (f.loggedDays === 0) return [{ key: 'logging_none', tone: 'neutral', params: {} }];
    if (f.loggedDays >= f.daysElapsed) positive.push({ key: 'logging_full', tone: 'positive', params: { days: f.loggedDays } });
    else if (f.loggedDays >= Math.min(4, f.daysElapsed)) {
      positive.push({ key: 'logging_good', tone: 'positive', params: { days: f.loggedDays, total: f.daysElapsed } });
    } else tips.push({ key: 'logging_some', tone: 'tip', params: { days: f.loggedDays, total: f.daysElapsed } });
  }

  if (f.daysWithTarget > 0 && f.inTargetDays >= Math.ceil(f.daysWithTarget / 2)) {
    positive.push({ key: 'target_days', tone: 'positive', params: { days: f.inTargetDays, total: f.daysWithTarget } });
  } else if (f.avgKcal !== null && f.avgTargetKcal) {
    const ratio = f.avgKcal / f.avgTargetKcal;
    if (ratio > 1 + IN_TARGET_TOLERANCE) tips.push({ key: 'energy_above', tone: 'tip', params: { kcal: r(f.avgKcal - f.avgTargetKcal) } });
    else if (ratio < 0.8) tips.push({ key: 'energy_below', tone: 'tip', params: { kcal: r(f.avgTargetKcal - f.avgKcal) } });
  }

  if (f.avgProtein !== null && f.avgTargetProtein) {
    const ratio = f.avgProtein / f.avgTargetProtein;
    if (ratio >= 0.9) positive.push({ key: 'protein_good', tone: 'positive', params: { grams: r(f.avgProtein) } });
    else if (ratio < 0.75) tips.push({ key: 'protein_low', tone: 'tip', params: { grams: r(f.avgProtein), target: r(f.avgTargetProtein) } });
  }

  if (f.targetWaterMl && f.loggedDays > 0) {
    const ratio = f.avgWaterMl / f.targetWaterMl;
    if (ratio >= 1) positive.push({ key: 'water_good', tone: 'positive', params: { ml: r(f.avgWaterMl) } });
    else if (ratio < 0.7) tips.push({ key: 'water_low', tone: 'tip', params: { ml: r(f.avgWaterMl), target: r(f.targetWaterMl) } });
  }

  if (f.sessions > 0) positive.push({ key: 'activity', tone: 'positive', params: { sessions: f.sessions } });
  if (f.weightChangeKg !== null) neutral.push({ key: 'weight_change', tone: 'neutral', params: { kg: Math.round(f.weightChangeKg * 10) / 10 } });

  // Au plus deux points positifs, puis une seule piste, puis l'information neutre (poids) s'il reste de la place.
  const out = [...positive.slice(0, tips.length > 0 ? 2 : MAX_INSIGHTS), ...tips.slice(0, 1)];
  for (const n of neutral) if (out.length < MAX_INSIGHTS) out.push(n);
  for (const p of positive.slice(2)) if (out.length < MAX_INSIGHTS && !out.includes(p)) out.push(p);
  return out.slice(0, MAX_INSIGHTS);
}

// ───────────── Jeûne intermittent ─────────────

/** Durée de jeûne (minutes) des préréglages « jeûne:fenêtre ». */
export const FAST_PRESETS: Readonly<Record<Exclude<FastPreset, 'custom'>, number>> = {
  '12:12': 12 * 60,
  '14:10': 14 * 60,
  '16:8': 16 * 60,
  '18:6': 18 * 60,
};
export const FAST_MIN_MINUTES = 60;
export const FAST_MAX_MINUTES = 72 * 60;

export interface FastProgress {
  elapsedMinutes: number;
  remainingMinutes: number;
  /** 0 → 1 (plafonné). */
  ratio: number;
  reached: boolean;
  /** Heure de fin prévue (ms depuis l'époque). */
  endsAt: number;
}

/** Progression d'un jeûne, calculée à partir des horodatages (survit au rechargement, fonctionne hors ligne). */
export function fastProgress(startedAt: string, targetMinutes: number, now: number, endedAt?: string | null): FastProgress {
  const start = Date.parse(startedAt);
  const end = endedAt ? Date.parse(endedAt) : now;
  const elapsed = Math.max(0, (end - start) / 60_000);
  const target = Math.max(1, targetMinutes);
  return {
    elapsedMinutes: elapsed,
    remainingMinutes: Math.max(0, target - elapsed),
    ratio: Math.min(1, elapsed / target),
    reached: elapsed >= target,
    endsAt: start + target * 60_000,
  };
}

/**
 * Série : nombre de jours consécutifs, en remontant depuis aujourd'hui (ou hier si rien aujourd'hui), ayant au moins
 * un jeûne réussi terminé ce jour-là (`successDays` : dates locales de fin des jeûnes ayant atteint leur cible).
 */
export function fastStreak(successDays: Iterable<ISODate>, today: ISODate): number {
  const set = new Set(successDays);
  let day = set.has(today) ? today : addDays(today, -1);
  let n = 0;
  while (set.has(day)) {
    n += 1;
    day = addDays(day, -1);
  }
  return n;
}

// ───────────── Mémoire des corrections photo ─────────────

/** Bornes du facteur de quantité mémorisé. */
export const PHOTO_FACTOR_MIN = 0.25;
export const PHOTO_FACTOR_MAX = 4;
/** En dessous de cet écart (5 %), une quantité n'est pas considérée comme corrigée. */
export const PHOTO_FACTOR_EPSILON = 0.05;

/** Clé de mémoire d'un libellé proposé par l'IA (« Riz basmati, cuit » = « riz basmati cuit »). */
export function photoLabelKey(label: string): string {
  return foldLabel(label).replace(/\s+/g, ' ').slice(0, 200);
}

export function clampFactor(f: number): number {
  if (!Number.isFinite(f) || f <= 0) return 1;
  return Math.min(PHOTO_FACTOR_MAX, Math.max(PHOTO_FACTOR_MIN, f));
}

/** Moyenne glissante du facteur de quantité (toutes les corrections ont le même poids). */
export function averageFactor(previous: number, uses: number, next: number): number {
  const n = Math.max(0, uses);
  return clampFactor((previous * n + clampFactor(next)) / (n + 1));
}
