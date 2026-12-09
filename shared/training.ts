/** Calculs d'entraînement partagés (docs/ARCHITECTURE.md §7). TypeScript pur, aucune dépendance. */

export interface VolumeSet {
  reps: number | null;
  weight_kg: number | null;
  is_warmup: boolean;
  /** Si fourni et false, la série n'est pas comptée (série prévue mais non faite). */
  done?: boolean;
}

/** 1RM estimé (formule d'Epley) : charge × (1 + reps/30) ; reps = 1 → charge. 0 si données invalides. */
export function epley1RM(weightKg: number, reps: number): number {
  if (!(weightKg > 0) || !(reps > 0)) return 0;
  if (reps === 1) return weightKg;
  return weightKg * (1 + reps / 30);
}

/** Série comptée dans les statistiques : faite (si précisé), hors échauffement, reps et charge renseignées. */
export function isWorkingSet(s: VolumeSet): boolean {
  return !s.is_warmup && s.done !== false && (s.reps ?? 0) > 0 && s.weight_kg !== null;
}

/** Volume = Σ reps × charge (kg), séries d'échauffement exclues. */
export function volume(sets: ReadonlyArray<VolumeSet>): number {
  let total = 0;
  for (const s of sets) if (isWorkingSet(s)) total += s.reps! * s.weight_kg!;
  return Math.round(total * 100) / 100;
}

/** Meilleur 1RM estimé parmi les séries de travail. */
export function best1RM(sets: ReadonlyArray<VolumeSet>): number {
  let best = 0;
  for (const s of sets) if (isWorkingSet(s)) best = Math.max(best, epley1RM(s.weight_kg!, s.reps!));
  return Math.round(best * 100) / 100;
}

// ───────────── Records au poids du corps (phase 20) ─────────────

/** Série comptée pour un record au poids du corps : faite, hors échauffement, répétitions sans charge (null ou 0 kg). */
export interface BodyweightSet extends VolumeSet {
  duration_s?: number | null;
}

/** Série de répétitions sans charge (poids du corps) : faite, hors échauffement, reps > 0, charge nulle ou absente. */
export function isBodyweightRepSet(s: BodyweightSet): boolean {
  return !s.is_warmup && s.done !== false && (s.reps ?? 0) > 0 && (s.weight_kg === null || s.weight_kg === 0) && !((s.duration_s ?? 0) > 0);
}

/** Série tenue (exercice au temps : gainage…) : faite, hors échauffement, durée > 0. */
export function isHoldSet(s: BodyweightSet): boolean {
  return !s.is_warmup && s.done !== false && (s.duration_s ?? 0) > 0;
}

/** Meilleure série au poids du corps (répétitions), 0 si aucune. */
export function bestBodyweightReps(sets: ReadonlyArray<BodyweightSet>): number {
  let best = 0;
  for (const s of sets) if (isBodyweightRepSet(s)) best = Math.max(best, s.reps!);
  return best;
}

/** Plus longue durée tenue (s), 0 si aucune. */
export function bestHold(sets: ReadonlyArray<BodyweightSet>): number {
  let best = 0;
  for (const s of sets) if (isHoldSet(s)) best = Math.max(best, s.duration_s!);
  return best;
}
