/**
 * Échauffement calculé avant la première série lourde (phase 20, docs/ENTRAINEMENT.md §Échauffement).
 * TypeScript pur, aucune dépendance (hors `shared/coach.ts` pour les charges réalisables).
 *
 * Schéma « en rampe » à répétitions décroissantes (charges croissantes, fatigue minimale) :
 * - barre (développé, squat, soulevé…) : barre vide × 10, 40 % × 5, 60 % × 3, 80 % × 1 ;
 * - autres charges (haltères, machine, kettlebell) : 40 % × 10, 60 % × 3, 80 % × 1.
 * Chaque charge est arrondie au matériel réellement disponible (disques, pas de la machine…) ou, sans matériel
 * configuré, au pas de l'unité affichée (2,5 kg en métrique, 5 lb en impérial). Stockage toujours en kg.
 * Une étape est omise si sa charge arrondie n'est pas strictement comprise entre l'étape précédente et la charge de
 * travail. Pas d'échauffement sous 20 kg (hors barre) ni pour une barre chargée à vide.
 */
import { availableLoads, r3, type LoadSource } from './coach';
import type { UnitSystem } from './types';

/** 1 lb en kg (définition exacte). */
export const LB_IN_KG = 0.45359237;

export interface WarmupStep {
  weight_kg: number;
  reps: number;
  /** Pourcentage de la charge de travail (0.4…0.8), ou null pour « barre vide ». */
  pct: number | null;
}

/** Étapes du schéma (pourcentage de la charge de travail × répétitions). `null` = barre vide. */
export const WARMUP_SCHEME_BARBELL: ReadonlyArray<{ pct: number | null; reps: number }> = [
  { pct: null, reps: 10 },
  { pct: 0.4, reps: 5 },
  { pct: 0.6, reps: 3 },
  { pct: 0.8, reps: 1 },
];
export const WARMUP_SCHEME_OTHER: ReadonlyArray<{ pct: number | null; reps: number }> = [
  { pct: 0.4, reps: 10 },
  { pct: 0.6, reps: 3 },
  { pct: 0.8, reps: 1 },
];
/** Charge de travail minimale (hors barre) pour proposer un échauffement. */
export const WARMUP_MIN_WORK_KG = 20;
/** Barre par défaut sans matériel configuré : 20 kg (métrique) ou 45 lb (impérial). */
export const DEFAULT_BAR_KG = 20;
export const DEFAULT_BAR_LB = 45;
/** Pas d'arrondi sans matériel configuré, en impérial : 5 lb (paire de disques de 2,5 lb). */
export const IMPERIAL_STEP_LB = 5;

export interface WarmupOptions {
  /** Unité d'affichage : fixe le pas d'arrondi quand aucun matériel n'est configuré. */
  unit: UnitSystem;
  /** Exercice à la barre (barre configurée ou catalogue « barbell » / « e-z curl bar »). */
  barbell: boolean;
}

const EPS = 1e-6;

/** Charge arrondie la plus proche (à égalité : la plus légère) parmi une liste triée. */
function nearest(weight: number, loads: ReadonlyArray<number>): number | null {
  let best: number | null = null;
  for (const w of loads) if (best === null || Math.abs(w - weight) < Math.abs(best - weight) - EPS) best = w;
  return best;
}

/** Arrondi au pas (en kg) de l'unité affichée : multiple de 2,5 kg (ou du pas) en métrique, de 5 lb en impérial. */
export function roundToUnitStep(weightKg: number, stepKg: number, unit: UnitSystem): number {
  if (unit === 'imperial') {
    const lb = Math.round(weightKg / LB_IN_KG / IMPERIAL_STEP_LB) * IMPERIAL_STEP_LB;
    return r3(lb * LB_IN_KG);
  }
  const step = stepKg > 0 ? stepKg : 2.5;
  return r3(Math.round(weightKg / step) * step);
}

/** Poids de la barre (kg) : barre configurée, sinon 20 kg / 45 lb selon l'unité. */
export function barWeightKg(src: LoadSource, unit: UnitSystem): number {
  if (src.kind === 'barbell') return src.bar_kg;
  return unit === 'imperial' ? r3(DEFAULT_BAR_LB * LB_IN_KG) : DEFAULT_BAR_KG;
}

/**
 * Séries d'échauffement pour une charge de travail (kg). Liste vide si la charge est trop légère, sans charge
 * (poids du corps, élastiques) ou si aucune étape ne tombe entre la barre et la charge de travail.
 */
export function warmupPlan(workKg: number | null, src: LoadSource, opts: WarmupOptions): WarmupStep[] {
  if (workKg === null || !(workKg > 0)) return [];
  if (src.kind === 'bodyweight' || src.kind === 'bands') return [];
  const barbell = opts.barbell || src.kind === 'barbell';
  const bar = barbell ? barWeightKg(src, opts.unit) : 0;
  if (barbell ? workKg <= bar + EPS : workKg < WARMUP_MIN_WORK_KG - EPS) return [];
  const loads = src.kind === 'default' ? null : availableLoads(src);
  const round = (w: number): number | null => {
    if (loads) return nearest(w, loads);
    return roundToUnitStep(w, src.kind === 'default' ? src.step_kg : 2.5, opts.unit);
  };
  const out: WarmupStep[] = [];
  for (const step of barbell ? WARMUP_SCHEME_BARBELL : WARMUP_SCHEME_OTHER) {
    const raw = step.pct === null ? bar : round(workKg * step.pct);
    if (raw === null) continue;
    const w = r3(raw);
    const prev = out[out.length - 1]?.weight_kg ?? 0;
    if (step.pct !== null && barbell && w <= bar + EPS) continue;
    if (w <= prev + EPS || w >= workKg - EPS || w <= 0) continue;
    out.push({ weight_kg: w, reps: step.reps, pct: step.pct });
  }
  return out;
}
