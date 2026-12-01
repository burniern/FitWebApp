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
