/**
 * Supersets et circuits (phase 20, docs/ENTRAINEMENT.md). TypeScript pur, aucune dépendance.
 *
 * Un groupe réunit des exercices **consécutifs** (A1, A2, A3…) enchaînés sans repos : un tour = une série de chaque
 * membre, puis le repos du groupe **après le dernier exercice** ; on recommence pour le tour suivant.
 * - Modèles et jours de programme : `TemplateExercise.group` + `groups` (nombre de tours = séries de chaque membre).
 * - Séance : `WorkoutSet.group_key` + `Workout.groups` (les séries réelles de chaque membre font foi).
 */
import {
  EXERCISE_GROUP_KEYS,
  GROUP_MAX_MEMBERS,
  GROUP_MIN_MEMBERS,
  type ExerciseGroup,
  type TemplateExercise,
} from './types';

/** « A1 », « A2 »… : lettre du groupe + rang du membre (1…n). */
export const groupLabel = (key: string, index: number): string => `${key}${index + 1}`;

/** Première lettre libre (null : 26 groupes déjà utilisés). */
export function nextGroupKey(used: Iterable<string>): string | null {
  const taken = new Set(used);
  for (const k of EXERCISE_GROUP_KEYS) if (!taken.has(k)) return k;
  return null;
}

// ───────────── Modèles et jours de programme ─────────────

export type GroupIssue =
  | { code: 'duplicate_key'; key: string }
  | { code: 'unknown_group'; key: string; index: number }
  | { code: 'not_contiguous'; key: string }
  | { code: 'too_few'; key: string }
  | { code: 'too_many'; key: string };

/** Positions (indices) des membres de chaque groupe, dans l'ordre de la liste. */
function membersOf(exercises: ReadonlyArray<Pick<TemplateExercise, 'group'>>): Map<string, number[]> {
  const out = new Map<string, number[]>();
  exercises.forEach((e, i) => {
    if (!e.group) return;
    const list = out.get(e.group) ?? [];
    list.push(i);
    out.set(e.group, list);
  });
  return out;
}

/**
 * Vérifie les groupes d'une liste d'exercices : clés uniques et connues, membres consécutifs, 2 à 12 membres par
 * groupe. Renvoie le premier problème (null : valide). Un groupe déclaré sans membre est ignoré (pas une erreur).
 */
export function checkTemplateGroups(
  exercises: ReadonlyArray<Pick<TemplateExercise, 'group'>>,
  groups: ReadonlyArray<Pick<ExerciseGroup, 'key'>>,
): GroupIssue | null {
  const keys = new Set<string>();
  for (const g of groups) {
    if (keys.has(g.key)) return { code: 'duplicate_key', key: g.key };
    keys.add(g.key);
  }
  for (let i = 0; i < exercises.length; i++) {
    const k = exercises[i]!.group;
    if (k && !keys.has(k)) return { code: 'unknown_group', key: k, index: i };
  }
  for (const [key, idx] of membersOf(exercises)) {
    if (idx[idx.length - 1]! - idx[0]! !== idx.length - 1) return { code: 'not_contiguous', key };
    if (idx.length < GROUP_MIN_MEMBERS) return { code: 'too_few', key };
    if (idx.length > GROUP_MAX_MEMBERS) return { code: 'too_many', key };
  }
  return null;
}

/**
 * Normalise une liste valide : groupes sans membre retirés (dans l'ordre d'apparition), séries de chaque membre =
 * nombre de tours du groupe. Les exercices hors groupe ne sont pas modifiés (pas de clé `group`).
 */
export function normalizeTemplateGroups<E extends TemplateExercise>(
  exercises: ReadonlyArray<E>,
  groups: ReadonlyArray<ExerciseGroup>,
): { exercises: E[]; groups: ExerciseGroup[] } {
  const members = membersOf(exercises);
  const byKey = new Map(groups.map((g) => [g.key, g]));
  const used: ExerciseGroup[] = [];
  for (const e of exercises) {
    if (e.group && byKey.has(e.group) && !used.some((g) => g.key === e.group)) used.push({ ...byKey.get(e.group)! });
  }
  const out = exercises.map((e) => {
    if (!e.group) {
      if ('group' in e) {
        const { group: _drop, ...rest } = e;
        return rest as E;
      }
      return e;
    }
    const g = byKey.get(e.group);
    return g && (members.get(e.group)?.length ?? 0) > 0 ? { ...e, sets: g.rounds } : e;
  });
  return { exercises: out, groups: used };
}

/**
 * Réparation tolérante (éditeur, séance) : retire la clé des exercices dont le groupe est inconnu, non consécutif
 * (seul le premier bloc est gardé) ou réduit à un seul membre ; groupes sans membre supprimés.
 */
export function repairTemplateGroups<E extends TemplateExercise>(
  exercises: ReadonlyArray<E>,
  groups: ReadonlyArray<ExerciseGroup>,
): { exercises: E[]; groups: ExerciseGroup[] } {
  const keys = new Set(groups.map((g) => g.key));
  const keep = new Array<boolean>(exercises.length).fill(false);
  const seen = new Set<string>();
  let i = 0;
  while (i < exercises.length) {
    const k = exercises[i]!.group;
    if (!k || !keys.has(k) || seen.has(k)) {
      i++;
      continue;
    }
    let j = i;
    while (j < exercises.length && exercises[j]!.group === k) j++;
    // Premier bloc d'au moins 2 membres gardé (un membre isolé avant lui est dégroupé).
    if (j - i >= GROUP_MIN_MEMBERS) {
      seen.add(k);
      for (let x = i; x < Math.min(j, i + GROUP_MAX_MEMBERS); x++) keep[x] = true;
    }
    i = j;
  }
  const cleaned = exercises.map((e, x) => {
    if (keep[x] || !('group' in e)) return e;
    const { group: _drop, ...rest } = e;
    return rest as E;
  });
  return normalizeTemplateGroups(cleaned, groups.filter((g) => cleaned.some((e) => e.group === g.key)));
}

// ───────────── Séance : ordre d'enchaînement et repos ─────────────

/** Champs d'une série utiles à l'enchaînement (sous-ensemble de `WorkoutSet`). */
export interface SequencedSet {
  id: string;
  exercise_order: number;
  set_index: number;
  is_warmup: boolean;
  group_key?: string | null;
}

/** Membres (ordres d'exercice, croissants) d'un groupe dans une séance. */
export function groupOrders(sets: ReadonlyArray<SequencedSet>, key: string): number[] {
  return [...new Set(sets.filter((s) => s.group_key === key).map((s) => s.exercise_order))].sort((a, b) => a - b);
}

/** Index de travail (0…k, échauffements exclus) de chaque série. */
function workingIndex(sets: ReadonlyArray<SequencedSet>): Map<string, number> {
  const counters = new Map<number, number>();
  const out = new Map<string, number>();
  for (const s of [...sets].sort((a, b) => a.exercise_order - b.exercise_order || a.set_index - b.set_index)) {
    if (s.is_warmup) continue;
    const n = counters.get(s.exercise_order) ?? 0;
    out.set(s.id, n);
    counters.set(s.exercise_order, n + 1);
  }
  return out;
}

/**
 * Ordre d'enchaînement des séries : exercice par exercice, sauf dans un groupe où l'on alterne les membres tour par
 * tour (échauffements des membres d'abord, puis A1 série 1, A2 série 1, A1 série 2…).
 */
export function workoutSequence<T extends SequencedSet>(sets: ReadonlyArray<T>): T[] {
  const sorted = [...sets].sort((a, b) => a.exercise_order - b.exercise_order || a.set_index - b.set_index);
  const work = workingIndex(sorted);
  const out: T[] = [];
  let i = 0;
  while (i < sorted.length) {
    const key = sorted[i]!.group_key;
    if (!key) {
      out.push(sorted[i]!);
      i++;
      continue;
    }
    let j = i;
    while (j < sorted.length && sorted[j]!.group_key === key) j++;
    const block = sorted.slice(i, j);
    const orders = [...new Set(block.map((s) => s.exercise_order))];
    out.push(...block.filter((s) => s.is_warmup));
    const rounds = Math.max(0, ...block.filter((s) => !s.is_warmup).map((s) => work.get(s.id)! + 1));
    for (let r = 0; r < rounds; r++) {
      for (const o of orders) {
        const s = block.find((x) => x.exercise_order === o && !x.is_warmup && work.get(x.id) === r);
        if (s) out.push(s);
      }
    }
    i = j;
  }
  return out;
}

export interface GroupPosition {
  key: string;
  kind: ExerciseGroup['kind'];
  /** Rang du membre (0…n-1) et nombre de membres. */
  member: number;
  members: number;
  /** Tour de la série (1…k, null pour un échauffement) et nombre de tours (séries de travail du membre le plus long). */
  round: number | null;
  rounds: number;
  /** « A2 ». */
  label: string;
}

/** Position d'une série dans son groupe (null : série hors groupe ou groupe inconnu). */
export function groupPosition(
  sets: ReadonlyArray<SequencedSet>,
  groups: ReadonlyArray<ExerciseGroup> | undefined,
  setId: string,
): GroupPosition | null {
  const s = sets.find((x) => x.id === setId);
  if (!s || !s.group_key) return null;
  const g = groups?.find((x) => x.key === s.group_key);
  if (!g) return null;
  const orders = groupOrders(sets, g.key);
  const work = workingIndex(sets);
  const member = orders.indexOf(s.exercise_order);
  const rounds = Math.max(
    0,
    ...orders.map((o) => sets.filter((x) => x.exercise_order === o && !x.is_warmup).length),
  );
  return {
    key: g.key,
    kind: g.kind,
    member,
    members: orders.length,
    round: s.is_warmup ? null : (work.get(s.id) ?? 0) + 1,
    rounds,
    label: groupLabel(g.key, member),
  };
}

/**
 * Repos à lancer après la validation d'une série (secondes, null : aucun). Hors groupe et pour un échauffement :
 * `fallback` (repos de la série). Dans un groupe : aucun repos tant qu'un membre suivant a une série dans le même
 * tour, sinon le repos du groupe (« après le dernier exercice du groupe »).
 */
export function restAfterSet(
  sets: ReadonlyArray<SequencedSet>,
  groups: ReadonlyArray<ExerciseGroup> | undefined,
  setId: string,
  fallback: number | null,
): number | null {
  const pos = groupPosition(sets, groups, setId);
  if (!pos || pos.round === null) return fallback !== null && fallback > 0 ? fallback : null;
  const orders = groupOrders(sets, pos.key);
  const work = workingIndex(sets);
  const laterInRound = orders
    .slice(pos.member + 1)
    .some((o) => sets.some((x) => x.exercise_order === o && !x.is_warmup && work.get(x.id) === pos.round! - 1));
  if (laterInRound) return null;
  const g = groups!.find((x) => x.key === pos.key)!;
  return g.rest_s > 0 ? g.rest_s : null;
}

/**
 * Réparation des groupes d'une séance (après déplacement / suppression d'exercice) : la clé est retirée des séries
 * dont le groupe est inconnu, non consécutif (premier bloc gardé) ou réduit à un seul exercice ; groupes sans membre
 * supprimés. Les séries doivent être normalisées (ordres 0…n).
 */
export function repairWorkoutGroups<T extends SequencedSet>(
  sets: ReadonlyArray<T>,
  groups: ReadonlyArray<ExerciseGroup> | undefined,
): { sets: T[]; groups: ExerciseGroup[] } {
  const list = groups ?? [];
  const keys = new Set(list.map((g) => g.key));
  const orders = [...new Set(sets.map((s) => s.exercise_order))].sort((a, b) => a - b);
  const keyOf = new Map<number, string | null>();
  for (const o of orders) {
    const k = sets.find((s) => s.exercise_order === o && s.group_key)?.group_key ?? null;
    keyOf.set(o, k && keys.has(k) ? k : null);
  }
  const keepKey = new Map<number, string | null>();
  const seen = new Set<string>();
  let i = 0;
  while (i < orders.length) {
    const k = keyOf.get(orders[i]!) ?? null;
    if (!k || seen.has(k)) {
      keepKey.set(orders[i]!, null);
      i++;
      continue;
    }
    let j = i;
    while (j < orders.length && keyOf.get(orders[j]!) === k) j++;
    const ok = j - i >= GROUP_MIN_MEMBERS;
    if (ok) seen.add(k);
    for (let x = i; x < j; x++) keepKey.set(orders[x]!, ok && x - i < GROUP_MAX_MEMBERS ? k : null);
    i = j;
  }
  const outSets = sets.map((s) => {
    const k = keepKey.get(s.exercise_order) ?? null;
    return (s.group_key ?? null) === k ? s : { ...s, group_key: k };
  });
  const usedKeys = new Set(outSets.flatMap((s) => (s.group_key ? [s.group_key] : [])));
  return { sets: outSets, groups: list.filter((g) => usedKeys.has(g.key)) };
}
