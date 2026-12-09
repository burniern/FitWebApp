/**
 * Étirements après séance (phase 20, docs/ENTRAINEMENT.md §Étirements). TypeScript pur, aucune dépendance.
 *
 * À la fin d'une séance, un court bloc d'étirements statiques est proposé pour les muscles travaillés (facultatif,
 * chaque étirement est passable). Repères : ACSM's Guidelines for Exercise Testing and Prescription (11e éd., 2021) —
 * étirement statique tenu 10 à 30 s (30 à 60 s chez les personnes âgées), jusqu'à une légère tension, sans douleur.
 * On retient 30 s par étirement (et par côté pour les étirements unilatéraux), 6 étirements au plus (≈ 5 min).
 */

/** Étirement du catalogue maison (`FWA_…`, mesure au temps) et muscles visés (clés free-exercise-db). */
export interface StretchDef {
  exercise_id: string;
  muscles: readonly string[];
  /** 2 : unilatéral (à faire de chaque côté). */
  sides: 1 | 2;
}

/** Ordre = priorité à muscle égal (le premier étirement qui couvre un muscle est choisi). */
export const STRETCHES: readonly StretchDef[] = [
  { exercise_id: 'FWA_Quad_Stretch_Standing', muscles: ['quadriceps'], sides: 2 },
  { exercise_id: 'FWA_Seated_Hamstring_Stretch', muscles: ['hamstrings'], sides: 2 },
  { exercise_id: 'FWA_Figure_Four_Stretch', muscles: ['glutes', 'abductors'], sides: 2 },
  { exercise_id: 'FWA_Butterfly_Stretch', muscles: ['adductors'], sides: 1 },
  { exercise_id: 'FWA_Calf_Stretch_Wall', muscles: ['calves'], sides: 2 },
  { exercise_id: 'FWA_Hip_Flexor_Stretch', muscles: ['quadriceps', 'abdominals'], sides: 2 },
  { exercise_id: 'FWA_Chest_Doorway_Stretch', muscles: ['chest', 'shoulders'], sides: 1 },
  { exercise_id: 'FWA_Cross_Body_Shoulder_Stretch', muscles: ['shoulders', 'middle back'], sides: 2 },
  { exercise_id: 'FWA_Overhead_Triceps_Stretch', muscles: ['triceps', 'lats'], sides: 2 },
  { exercise_id: 'FWA_Biceps_Wall_Stretch', muscles: ['biceps', 'forearms'], sides: 2 },
  { exercise_id: 'FWA_Child_Pose', muscles: ['lats', 'lower back', 'middle back'], sides: 1 },
  { exercise_id: 'FWA_Cobra_Stretch', muscles: ['abdominals'], sides: 1 },
  { exercise_id: 'FWA_Neck_Side_Stretch', muscles: ['neck', 'traps'], sides: 2 },
];

export const STRETCH_HOLD_S = 30;
export const STRETCH_MAX = 6;

export interface StretchStep {
  exercise_id: string;
  hold_s: number;
  sides: 1 | 2;
  /** Muscles travaillés pendant la séance que cet étirement couvre. */
  muscles: string[];
}

/**
 * Bloc d'étirements pour les muscles travaillés (`muscle → nombre de séries faites`, ou liste de muscles) : muscles
 * triés du plus au moins sollicité, un étirement par muscle non encore couvert, `max` étirements au plus.
 * Liste vide si aucun muscle connu n'a été travaillé.
 */
export function stretchBlock(worked: Readonly<Record<string, number>> | ReadonlyArray<string>, max = STRETCH_MAX): StretchStep[] {
  const counts: Record<string, number> = Array.isArray(worked)
    ? Object.fromEntries((worked as ReadonlyArray<string>).map((m) => [m, 1]))
    : { ...(worked as Record<string, number>) };
  const muscles = Object.keys(counts)
    .filter((m) => (counts[m] ?? 0) > 0)
    .sort((a, b) => counts[b]! - counts[a]! || a.localeCompare(b));
  const out: StretchStep[] = [];
  const covered = new Set<string>();
  for (const m of muscles) {
    if (out.length >= max) break;
    if (covered.has(m)) continue;
    const def = STRETCHES.find((s) => s.muscles.includes(m) && !out.some((o) => o.exercise_id === s.exercise_id));
    if (!def) continue;
    const hits = def.muscles.filter((x) => (counts[x] ?? 0) > 0);
    hits.forEach((x) => covered.add(x));
    out.push({ exercise_id: def.exercise_id, hold_s: STRETCH_HOLD_S, sides: def.sides, muscles: hits });
  }
  return out;
}

/** Durée totale d'un bloc (s). */
export const stretchBlockSeconds = (block: ReadonlyArray<StretchStep>): number => block.reduce((t, s) => t + s.hold_s * s.sides, 0);
