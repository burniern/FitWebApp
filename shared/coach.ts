/**
 * Coach de musculation (docs/COACH.md) — logique pure, déterministe, sans IA et sans dépendance (types seulement) :
 * charges réellement disponibles par équipement, chargement de barre, palier suivant, double progression,
 * stagnation, composition de séance. Utilisée par le serveur et par le client (hors ligne pendant la séance).
 * Toutes les charges sont en kg (haltères : charge par haltère ; poids du corps : lest ajouté).
 */
import type {
  CoachChange,
  CoachFocus,
  CoachReasonKey,
  CoachSuggestion,
  CoachWhyKey,
  ExerciseLevel,
  ExerciseMeasure,
  ExerciseTargetSource,
  GymEquipmentConfig,
  GymEquipmentKind,
  MovementPattern,
  PlateLoading,
  PlatePair,
  ProgressionMethod,
  TemplateExercise,
  TrainingGoal,
} from './types';

// ───────────── Nombres ─────────────

const EPS = 1e-6;
/** Arrondi au gramme (évite les erreurs de virgule flottante : 0,1 + 0,2…). */
export const r3 = (n: number): number => Math.round(n * 1000) / 1000;
const grams = (kg: number): number => Math.round(kg * 1000);
const eq = (a: number, b: number): boolean => Math.abs(a - b) < 1e-4;

/** « 62,5 » (séparateur décimal français, sans zéros inutiles). */
export function fmtNumber(n: number): string {
  return String(r3(n)).replace('.', ',');
}
/** « 62,5 kg ». */
export const fmtKg = (n: number): string => `${fmtNumber(n)} kg`;

/** Liste de poids de `from` à `to` par `step` (générateur d'haltères : 2 à 30 kg par 2 kg). */
export function rangeWeights(from: number, to: number, step: number): number[] {
  if (!(step > 0) || !(from > 0) || to < from) return [];
  const out: number[] = [];
  for (let w = from; w <= to + EPS && out.length < 500; w = r3(w + step)) out.push(r3(w));
  return out;
}

const uniqSorted = (xs: number[]): number[] => {
  const sorted = xs.filter((x) => Number.isFinite(x) && x >= 0).map(r3).sort((a, b) => a - b);
  return sorted.filter((x, i) => i === 0 || !eq(x, sorted[i - 1]!));
};

// ───────────── Disques : combinaisons symétriques par côté ─────────────

/**
 * Toutes les charges réalisables d'UN côté avec les disques disponibles (au plus `pairs` disques de chaque poids
 * par côté), avec pour chacune la combinaison au plus petit nombre de disques (à égalité : disques les plus lourds).
 * Clé : grammes ; valeur : disques du plus lourd au plus léger. Inclut 0 (aucun disque).
 */
export function sideCombinations(plates: ReadonlyArray<PlatePair>): Map<number, number[]> {
  const table = sideTable(plates);
  const out = new Map<number, number[]>();
  for (const sum of [...table.keys()].sort((a, b) => a - b)) out.set(sum, comboOf(table, sum));
  return out;
}

/**
 * Garde-fous contre les configurations exotiques (ex. 20 sortes × 20 paires de poids « premiers » : des millions de
 * sommes possibles) : au plus MAX_SIDE_STATES charges par côté (les plus légères sont gardées) et MAX_SIDE_KG par
 * côté. 2048 × 0,25 kg = 512 kg : toute configuration réelle (disques multiples de 0,25 kg) reste exacte.
 * Complexité : O(sortes × log2(paires) × MAX_SIDE_STATES), mémoïsée.
 */
export const MAX_SIDE_STATES = 2048;
export const MAX_SIDE_KG = 500;

/** Nœud immuable : combinaison = `count` disques de `kg` + combinaison précédente (jamais modifiée ensuite). */
interface SideNode {
  n: number; // nombre total de disques
  prev: SideNode | null;
  kg: number;
  count: number;
}

const sideCache = new Map<string, Map<number, SideNode>>();

/** Table des sommes réalisables d'un côté (grammes) → combinaison au plus petit nombre de disques. Mémoïsée. */
function sideTable(plates: ReadonlyArray<PlatePair>): Map<number, SideNode> {
  const types = plates
    .filter((p) => Number.isFinite(p.kg) && Number.isFinite(p.pairs) && p.kg > 0 && p.pairs > 0)
    .map((p) => ({ kg: r3(p.kg), pairs: Math.min(Math.floor(p.pairs), 100) }))
    .sort((a, b) => b.kg - a.kg);
  // Regroupe les doublons de poids.
  const merged: Array<{ kg: number; pairs: number }> = [];
  for (const t of types) {
    const last = merged[merged.length - 1];
    if (last && eq(last.kg, t.kg)) last.pairs = Math.min(100, last.pairs + t.pairs);
    else merged.push({ ...t });
  }
  const key = merged.map((t) => `${t.kg}x${t.pairs}`).join(',');
  const cached = sideCache.get(key);
  if (cached) return cached;

  const states = new Map<number, SideNode>([[0, { n: 0, prev: null, kg: 0, count: 0 }]]);
  let limit = MAX_SIDE_KG * 1000;
  const prune = (size: number) => {
    const keep = [...states.keys()].sort((a, b) => a - b).slice(0, size);
    limit = Math.min(limit, keep[keep.length - 1]!);
    for (const s of [...states.keys()]) if (s > limit) states.delete(s);
  };
  for (const t of merged) {
    const g = grams(t.kg);
    // Découpage binaire des paires (1, 2, 4… + reste) : toute quantité 0..pairs est une somme de lots, chaque lot
    // n'est utilisé qu'une fois (instantané des sommes avant chaque lot) → nombre minimal de disques exact.
    let rest = t.pairs;
    for (let c = 1; rest > 0; c *= 2) {
      const count = Math.min(c, rest);
      rest -= count;
      for (const [sum, node] of [...states.entries()]) {
        const s = sum + g * count;
        if (s > limit) continue;
        const existing = states.get(s);
        // À égalité de nombre de disques : la combinaison trouvée d'abord (disques plus lourds) est gardée.
        if (!existing || existing.n > node.n + count) states.set(s, { n: node.n + count, prev: node, kg: t.kg, count });
      }
      if (states.size > 2 * MAX_SIDE_STATES) prune(MAX_SIDE_STATES);
    }
  }
  if (states.size > MAX_SIDE_STATES) prune(MAX_SIDE_STATES);
  if (sideCache.size >= 64) sideCache.delete(sideCache.keys().next().value!);
  sideCache.set(key, states);
  return states;
}

/** Disques (du plus lourd au plus léger) d'une somme de la table. */
function comboOf(table: Map<number, SideNode>, sum: number): number[] {
  const out: number[] = [];
  for (let cur = table.get(sum); cur && cur.prev; cur = cur.prev) for (let i = 0; i < cur.count; i++) out.push(cur.kg);
  return out.sort((a, b) => b - a);
}

/** Charges totales réalisables avec une barre et des disques (barre seule comprise), triées. */
export function barbellLoads(barKg: number, plates: ReadonlyArray<PlatePair>): number[] {
  return uniqSorted([...sideTable(plates).keys()].map((g) => barKg + (2 * g) / 1000));
}

/**
 * Chargement d'une barre pour une charge cible : disques par côté (du plus lourd au plus léger).
 * Si la charge n'est pas réalisable, plus proche charge réalisable inférieure (`exact: false`) ;
 * en dessous du poids de la barre : barre seule.
 */
export function plateLoading(totalKg: number, barKg: number, plates: ReadonlyArray<PlatePair>): PlateLoading {
  const table = sideTable(plates);
  const wanted = grams((totalKg - barKg) / 2);
  let best = 0;
  for (const g of table.keys()) if (g <= wanted && g > best) best = g;
  const perSide = comboOf(table, best);
  const total = r3(barKg + (2 * best) / 1000);
  return { bar_kg: r3(barKg), per_side_kg: perSide, total_kg: total, exact: eq(total, totalKg) };
}

// ───────────── Charges disponibles et paliers ─────────────

/** Pas par défaut sans matériel configuré (barre 2,5 kg, haltères 2 kg, machines 5 kg). */
export interface DefaultStep {
  kind: 'default';
  step_kg: number;
  min_kg: number;
}
/** Source des charges d'un exercice : équipement configuré ou pas par défaut. */
export type LoadSource = GymEquipmentConfig | DefaultStep;

export const DEFAULT_STEPS: Readonly<Record<string, number>> = {
  barbell: 2.5,
  'e-z curl bar': 2.5,
  dumbbell: 2,
  machine: 5,
  cable: 5,
  kettlebells: 4,
  other: 2.5,
  'medicine ball': 1,
  'exercise ball': 1,
  'foam roll': 1,
};

/** Source par défaut selon la clé de matériel du catalogue (poids du corps sans lest, élastiques sans niveaux). */
export function defaultLoadSource(catalogEquipment: string | null): LoadSource {
  if (catalogEquipment === null || catalogEquipment === 'body only') return { kind: 'bodyweight', added_weights_kg: [] };
  if (catalogEquipment === 'bands') return { kind: 'bands', levels: [] };
  return { kind: 'default', step_kg: DEFAULT_STEPS[catalogEquipment] ?? 2.5, min_kg: 0 };
}

/**
 * Charges disponibles d'un équipement, triées (haltères : par haltère ; poids du corps : 0 + lests).
 * null : pas de liste (élastiques, pas par défaut).
 */
export function availableLoads(src: LoadSource): number[] | null {
  switch (src.kind) {
    case 'dumbbells':
      if (src.mode === 'fixed') return uniqSorted(src.weights_kg);
      return uniqSorted([...sideTable(src.plates_kg).keys()].map((g) => src.handle_kg + (2 * g) / 1000));
    case 'barbell':
      return barbellLoads(src.bar_kg, src.plates_kg);
    case 'machine': {
      const out: number[] = [];
      if (!(src.step_kg > 0) || src.max_kg < src.min_kg) return uniqSorted([src.min_kg]);
      const micro = src.micro_kg && src.micro_kg > 0 ? src.micro_kg : 0;
      for (let k = 0; out.length < 5000; k++) {
        const w = r3(src.min_kg + k * src.step_kg);
        if (w > src.max_kg + EPS) break;
        out.push(w);
        if (micro && w + micro <= src.max_kg + EPS) out.push(r3(w + micro));
      }
      return uniqSorted(out);
    }
    case 'kettlebells':
      return uniqSorted(src.weights_kg);
    case 'bodyweight':
      return uniqSorted([0, ...src.added_weights_kg]);
    case 'bands':
    case 'default':
      return null;
  }
}

/** Palier suivant : plus petite charge disponible strictement supérieure ; null s'il n'y en a pas. */
export function nextLoad(current: number, src: LoadSource): number | null {
  if (src.kind === 'default') return r3(Math.max(current + src.step_kg, src.min_kg));
  const loads = availableLoads(src);
  if (!loads) return null;
  return loads.find((w) => w > current + EPS) ?? null;
}

/** Plus grande charge disponible ≤ `weight` (sinon la plus petite) ; pas par défaut : la charge telle quelle. */
export function snapLoad(weight: number, src: LoadSource): number {
  if (src.kind === 'default') return r3(Math.max(weight, src.min_kg));
  const loads = availableLoads(src);
  if (!loads || loads.length === 0) return r3(weight);
  let best: number | null = null;
  for (const w of loads) if (w <= weight + EPS) best = w;
  return best ?? loads[0]!;
}

/** Plus grande charge disponible ≤ `weight`, null s'il n'y en a pas (pas par défaut : multiple du pas). */
export function floorLoad(weight: number, src: LoadSource): number | null {
  if (src.kind === 'default') {
    const w = r3(Math.floor((weight + EPS) / src.step_kg) * src.step_kg);
    return w >= src.min_kg && w > 0 ? w : null;
  }
  const loads = availableLoads(src);
  if (!loads) return null;
  let best: number | null = null;
  for (const w of loads) if (w <= weight + EPS) best = w;
  return best;
}

/** Saut de charge trop grand : > 10 % de la charge actuelle ou > 5 kg (charge actuelle > 0). */
export function isBigJump(current: number, next: number): boolean {
  if (!(current > 0)) return false;
  const jump = next - current;
  // Critère relatif uniquement (décision 2026-12-02) : +7 kg sur une presse à 100 kg n'est pas un « gros saut ».
  return jump > current * 0.1 + EPS;
}

/**
 * Ancien échauffement du coach (phase 11) : ~50 % × 8 puis ~75 % × 4 (charges réalisables).
 * @deprecated Phase 20 : remplacé par `warmupPlan` (shared/warmup.ts), utilisé par la séance proposée et la séance en cours.
 */
export function warmupSets(workKg: number | null, src: LoadSource): Array<{ weight_kg: number; reps: number }> {
  if (workKg === null || workKg < 20) return [];
  const out: Array<{ weight_kg: number; reps: number }> = [];
  for (const [pct, reps] of [
    [0.5, 8],
    [0.75, 4],
  ] as const) {
    const w = floorLoad(workKg * pct, src);
    if (w !== null && w > 0 && w < workKg - EPS && !out.some((o) => eq(o.weight_kg, w))) out.push({ weight_kg: w, reps });
  }
  return out;
}

// ───────────── Équipement ↔ catalogue ─────────────

/** Type d'équipement correspondant à une clé de matériel du catalogue (free-exercise-db), null si aucun. */
export function kindForCatalog(catalogEquipment: string | null): GymEquipmentKind | null {
  switch (catalogEquipment) {
    case 'dumbbell':
      return 'dumbbells';
    case 'barbell':
    case 'e-z curl bar':
      return 'barbell';
    case 'machine':
    case 'cable':
      return 'machine';
    case 'kettlebells':
      return 'kettlebells';
    case 'bands':
      return 'bands';
    case 'body only':
    case null:
      return 'bodyweight';
    default:
      return null;
  }
}

/**
 * Clés de matériel du catalogue utilisables dans un lieu. null : lieu sans équipement configuré (tout est permis,
 * pas par défaut). Le poids du corps est toujours disponible.
 */
export function catalogEquipmentFor(kinds: ReadonlyArray<GymEquipmentKind>): string[] | null {
  if (kinds.length === 0) return null;
  const out = new Set<string>(['body only']);
  for (const k of kinds) {
    if (k === 'dumbbells') out.add('dumbbell');
    if (k === 'barbell') {
      out.add('barbell');
      out.add('e-z curl bar');
    }
    if (k === 'machine') {
      out.add('machine');
      out.add('cable');
    }
    if (k === 'kettlebells') out.add('kettlebells');
    if (k === 'bands') out.add('bands');
  }
  return [...out].sort();
}

/**
 * Équipement retenu pour un exercice dans un lieu : lien explicite, sinon dernier équipement utilisé (du lieu),
 * sinon l'équipement du type correspondant (plusieurs machines sans lien : aucune → pas par défaut).
 */
export function pickEquipment<T extends { id: number; kind: GymEquipmentKind }>(
  catalogEquipment: string | null,
  equipment: ReadonlyArray<T>,
  linkedId: number | null = null,
  lastUsedId: number | null = null,
): T | null {
  const byId = (id: number | null) => (id === null ? undefined : equipment.find((e) => e.id === id));
  const linked = byId(linkedId);
  if (linked) return linked;
  const kind = kindForCatalog(catalogEquipment);
  const last = byId(lastUsedId);
  if (last && (kind === null || last.kind === kind)) return last;
  if (!kind) return null;
  const matching = [...equipment].filter((e) => e.kind === kind).sort((a, b) => a.id - b.id);
  if (matching.length === 0) return null;
  if (kind === 'machine' && matching.length > 1) return null;
  return matching[0]!;
}

// ───────────── Fourchettes de répétitions ─────────────

export interface RepRange {
  rep_min: number;
  rep_max: number;
}

/** « 8-12 », « 8–12 », « 8 à 12 » → {8, 12} ; « 5 » → {5, 5} ; « 30 s », texte libre → null. */
export function parseRepRange(text: string): RepRange | null {
  const t = text.trim();
  const range = /^(\d{1,3})\s*(?:-|–|—|à|to)\s*(\d{1,3})$/i.exec(t);
  if (range) {
    const a = Number(range[1]);
    const b = Number(range[2]);
    if (a < 1 || b < 1) return null;
    return { rep_min: Math.min(a, b), rep_max: Math.max(a, b) };
  }
  const single = /^(\d{1,3})$/.exec(t);
  if (single) {
    const n = Number(single[1]);
    return n >= 1 ? { rep_min: n, rep_max: n } : null;
  }
  return null;
}

/**
 * Fourchette par défaut selon l'objectif : force 4-6, hypertrophie 8-12, perte de gras (endurance) 12-15,
 * forme générale 8-12 ; mode confort (seniors / reprise) : 10-15 (force : 8-12).
 */
export function defaultRepRange(goal: TrainingGoal, comfort = false, compound = true): RepRange {
  if (comfort) return goal === 'strength' ? { rep_min: 8, rep_max: 12 } : { rep_min: 10, rep_max: 15 };
  switch (goal) {
    case 'strength':
      return compound ? { rep_min: 4, rep_max: 6 } : { rep_min: 8, rep_max: 12 };
    case 'hypertrophy':
      return { rep_min: 8, rep_max: 12 };
    case 'fat_loss':
      return { rep_min: 12, rep_max: 15 };
    case 'general':
      return { rep_min: 8, rep_max: 12 };
  }
}

export const DEFAULT_WORK_SETS = 3;

// ───────────── Durées (exercices au temps, phase 18) ─────────────

export interface DurationRange {
  min_s: number;
  max_s: number;
}

/** Pas de progression d'un exercice au temps (secondes ajoutées à la première série sous la durée max). */
export const TIME_STEP_S = 5;
/** Fourchette par défaut d'un exercice au temps sans consigne lisible. */
export const DEFAULT_DURATION_RANGE: DurationRange = { min_s: 20, max_s: 40 };
/** Durée maximale acceptée pour une série (secondes). */
export const MAX_SET_DURATION_S = 3600;

/**
 * « 30 s », « 20-30 s », « 20–40 sec », « 1 min », « 1-2 min » → {min_s, max_s} ; texte sans unité de temps → null.
 * Les bornes sont ramenées entre 1 s et 1 h.
 */
export function parseDurationRange(text: string): DurationRange | null {
  const m = /^(\d{1,4})\s*(?:(?:-|–|—|à|to)\s*(\d{1,4}))?\s*(s|sec|secs|secondes?|seconds?|sek|min|minutes?|minuten?|minuti)\.?$/i.exec(text.trim());
  if (!m) return null;
  const factor = /^m/i.test(m[3]!) ? 60 : 1;
  const a = Number(m[1]) * factor;
  const b = m[2] !== undefined ? Number(m[2]) * factor : a;
  const clamp = (n: number) => Math.min(MAX_SET_DURATION_S, Math.max(1, n));
  if (a < 1 || b < 1) return null;
  return { min_s: clamp(Math.min(a, b)), max_s: clamp(Math.max(a, b)) };
}

// ───────────── Double progression ─────────────

/** Séance passée d'un exercice : séries de travail faites (hors échauffement, reps > 0), dans l'ordre. */
export interface CoachHistorySession {
  workout_id: string;
  date: string;
  /** `duration_s` (phase 18) : durée tenue d'une série d'un exercice au temps (`reps` vaut alors 0). */
  sets: Array<{ reps: number; weight_kg: number | null; duration_s?: number | null }>;
}

export interface CoachTarget {
  rep_min: number;
  rep_max: number;
  work_sets: number;
  method?: ProgressionMethod;
  source: ExerciseTargetSource;
}

export interface SuggestInput {
  exercise_id: string;
  /** Clé de matériel du catalogue (pas par défaut, poids du corps, élastiques). */
  catalog_equipment: string | null;
  equipment: GymEquipmentConfig | null;
  equipment_id: number | null;
  target: CoachTarget;
  /** Séances comparables, ordre chronologique. */
  history: ReadonlyArray<CoachHistorySession>;
  history_match?: 'equipment' | 'exercise';
  /** Phase 18 : mesure de l'exercice (défaut `reps`) ; `time` → progression en durée. */
  measure?: ExerciseMeasure;
  /** Phase 18 : false → exercice sans charge : progression en répétitions seulement, jamais en charge ni en lest. */
  loadable?: boolean;
  /** Phase 18 : fourchette de durée (exercice au temps) ; défaut DEFAULT_DURATION_RANGE. */
  duration_range?: DurationRange | null;
}

type Mode = 'loaded' | 'bodyweight' | 'band';
const modeOf = (src: LoadSource): Mode => (src.kind === 'bands' ? 'band' : src.kind === 'bodyweight' ? 'bodyweight' : 'loaded');

/** Charge de travail d'une séance (charge max des séries) et séries faites à cette charge ; null si inexploitable. */
export function workingPerformance(
  session: CoachHistorySession,
  mode: Mode,
): { weight: number | null; reps: number[] } | null {
  const sets = session.sets.filter((s) => s.reps > 0);
  if (sets.length === 0) return null;
  if (mode === 'band') return { weight: null, reps: sets.map((s) => s.reps) };
  const weights = sets.map((s) => (s.weight_kg === null ? (mode === 'bodyweight' ? 0 : null) : s.weight_kg));
  const known = weights.filter((w): w is number => w !== null);
  if (known.length === 0) return null;
  const top = Math.max(...known);
  return { weight: r3(top), reps: sets.filter((_, i) => weights[i] !== null && eq(weights[i]!, top)).map((s) => s.reps) };
}

/**
 * Stagnation (signal seulement) : sur les 3 dernières séances comparables, ni la charge ni le total de répétitions
 * (à la charge de travail) n'ont progressé par rapport à la meilleure séance précédente de la fenêtre.
 */
export function detectStagnation(history: ReadonlyArray<CoachHistorySession>, mode: Mode = 'loaded'): boolean {
  const perf = history.map((s) => workingPerformance(s, mode)).filter((p): p is NonNullable<typeof p> => p !== null);
  if (perf.length < 3) return false;
  const window = perf.slice(-3).map((p) => ({ w: p.weight ?? 0, reps: p.reps.reduce((a, b) => a + b, 0) }));
  const first = window[0]!;
  // Toute séance meilleure que la première de la fenêtre (charge plus haute, ou même charge et plus de répétitions)
  // est un progrès : la meilleure reste donc la première tant qu'il n'y a pas de progrès.
  return window.slice(1).every((s) => !(s.w > first.w + EPS || (eq(s.w, first.w) && s.reps > first.reps)));
}

const repsText = (reps: number[]): string =>
  reps.length > 1 && reps.every((r) => r === reps[0]) ? `${reps.length}×${reps[0]}` : reps.join(', ');

const loadText = (w: number | null, mode: Mode): string => {
  if (mode === 'bodyweight') return w && w > 0 ? `poids du corps + ${fmtKg(w)}` : 'poids du corps';
  return w === null ? '' : fmtKg(w);
};

const fill = (n: number, v: number): number[] => Array.from({ length: Math.max(1, n) }, () => v);

const secondsText = (n: number): string => `${n} s`;

/**
 * Exercices doux (sans charge) et au temps (phase 18) : la progression se fait en répétitions (+1 sur la première
 * série sous le max) ou en durée (+5 s), jamais en charge ; au maximum, l'objectif est conservé (le coach ne pousse
 * pas au-delà : ajouter une série reste un choix de l'utilisateur).
 */
function suggestGentle(input: SuggestInput): CoachSuggestion {
  const { target } = input;
  const timed = input.measure === 'time';
  const workSets = Math.max(1, Math.floor(target.work_sets));
  const repMin = Math.max(1, Math.floor(target.rep_min));
  const repMax = Math.max(repMin, Math.floor(target.rep_max));
  const dr = input.duration_range ?? DEFAULT_DURATION_RANGE;
  const min = timed ? Math.max(1, Math.round(dr.min_s)) : repMin;
  const max = timed ? Math.max(min, Math.round(dr.max_s)) : repMax;
  const valueOf = (s: CoachHistorySession['sets'][number]): number => (timed ? Math.max(0, Math.round(s.duration_s ?? 0)) : s.reps);
  const perfOf = (h: CoachHistorySession): number[] => h.sets.map(valueOf).filter((v) => v > 0);

  let lastIdx = -1;
  for (let i = input.history.length - 1; i >= 0; i--) {
    if (perfOf(input.history[i]!).length) {
      lastIdx = i;
      break;
    }
  }
  const lastSession = lastIdx >= 0 ? input.history[lastIdx]! : null;
  const window = input.history
    .slice(0, lastIdx + 1)
    .map(perfOf)
    .filter((p) => p.length > 0)
    .slice(-3)
    .map((p) => p.reduce((a, b) => a + b, 0));
  const stagnation = window.length === 3 && window.slice(1).every((v) => v <= window[0]!);
  const text = (v: number[]) => (timed ? v.map(secondsText).join(', ') : repsText(v));

  const finish = (values: number[], change: CoachChange, reason: CoachReasonKey, params: Record<string, string | number>, explanation: string, flags: { test_set?: boolean; hard_session?: boolean } = {}): CoachSuggestion => ({
    exercise_id: input.exercise_id,
    equipment_id: null,
    equipment_kind: null,
    default_steps: false,
    target: { rep_min: repMin, rep_max: repMax, work_sets: workSets, method: target.method ?? 'double_progression', source: target.source },
    weight_kg: null,
    previous_weight_kg: null,
    delta_kg: null,
    reps: timed ? [] : values,
    change,
    reason,
    reason_params: params,
    explanation,
    test_set: flags.test_set ?? false,
    hard_session: flags.hard_session ?? false,
    big_jump: false,
    stagnation,
    history_match: lastSession ? (input.history_match ?? 'exercise') : 'none',
    last: lastSession
      ? {
          workout_id: lastSession.workout_id,
          date: lastSession.date,
          sets: lastSession.sets.map((s) => (timed ? { reps: s.reps, weight_kg: null, duration_s: s.duration_s ?? null } : { reps: s.reps, weight_kg: null })),
        }
      : null,
    plate_loading: null,
    next_weight_kg: null,
    measure: timed ? 'time' : 'reps',
    loadable: false,
    ...(timed ? { durations_s: values, duration_range: { min_s: min, max_s: max } } : {}),
  });

  if (!lastSession) {
    return timed
      ? finish(fill(workSets, min), 'first_time', 'time_first_time', { min, max }, `Première fois : tenez ${secondsText(min)} (jusqu'à ${secondsText(max)} si c'est confortable), avec un appui à portée de main.`, { test_set: true })
      : finish(fill(workSets, min), 'first_time', 'gentle_first_time', { min, max }, `Première fois : visez ${min} à ${max} rép. lentes et contrôlées, sans forcer.`, { test_set: true });
  }
  const last = perfOf(lastSession).slice(0, workSets);
  const padded = Array.from({ length: workSets }, (_, i) => last[i] ?? min);
  const allMax = last.length >= workSets && last.every((v) => v >= max);
  if (allMax) {
    return finish(
      fill(workSets, max),
      'same',
      timed ? 'time_hold' : 'gentle_hold',
      { last: text(last), max },
      timed
        ? `Objectif atteint (${text(last)}) : gardez ${secondsText(max)} ; ajoutez une série si c'est confortable.`
        : `Objectif atteint (${text(last)}) : gardez ${max} rép. ; ajoutez une série si c'est confortable.`,
    );
  }
  if (last.some((v) => v < min)) {
    return finish(
      padded.map((v) => Math.min(max, Math.max(v, min))),
      'same',
      timed ? 'time_hard' : 'gentle_hard',
      { last: text(last), min },
      timed
        ? `Dernière fois : ${text(last)}. Même objectif (${secondsText(min)}), sans forcer.`
        : `Dernière fois : ${text(last)}. Même objectif (${min} rép.), sans forcer.`,
      { hard_session: true },
    );
  }
  const values = padded.map((v) => Math.min(max, v));
  const idx = values.findIndex((v) => v < max);
  const step = timed ? TIME_STEP_S : 1;
  if (idx >= 0) values[idx] = Math.min(max, values[idx]! + step);
  return timed
    ? finish(values, 'reps', 'add_time', { last: text(last), set: idx + 1, target: values[idx] ?? max, step }, `Dernière fois : ${text(last)}. +${secondsText(step)} sur la série ${idx + 1} (${secondsText(values[idx] ?? max)}).`)
    : finish(values, 'reps', 'gentle_add_rep', { last: text(last), set: idx + 1, target: values[idx] ?? max }, `Dernière fois : ${text(last)}. +1 rép. sur la série ${idx + 1} (${values[idx] ?? max}).`);
}

/** Suggestion de la prochaine séance d'un exercice (docs/COACH.md §2), déterministe. */
export function suggestNext(input: SuggestInput): CoachSuggestion {
  if (input.measure === 'time' || input.loadable === false) return suggestGentle(input);
  const { target } = input;
  const src: LoadSource = input.equipment ?? defaultLoadSource(input.catalog_equipment);
  const mode = modeOf(src);
  const workSets = Math.max(1, Math.floor(target.work_sets));
  const min = Math.max(1, Math.floor(target.rep_min));
  const max = Math.max(min, Math.floor(target.rep_max));
  const base = {
    exercise_id: input.exercise_id,
    equipment_id: input.equipment ? input.equipment_id : null,
    equipment_kind: input.equipment ? input.equipment.kind : null,
    default_steps: input.equipment === null && src.kind === 'default',
    target: { rep_min: min, rep_max: max, work_sets: workSets, method: target.method ?? 'double_progression', source: target.source },
  } as const;

  // Dernière séance exploitable.
  let lastIdx = -1;
  let perf: ReturnType<typeof workingPerformance> = null;
  for (let i = input.history.length - 1; i >= 0; i--) {
    perf = workingPerformance(input.history[i]!, mode);
    if (perf) {
      lastIdx = i;
      break;
    }
  }
  const lastSession = lastIdx >= 0 ? input.history[lastIdx]! : null;
  const stagnation = detectStagnation(input.history.slice(0, lastIdx + 1), mode);

  const finish = (
    weight: number | null,
    reps: number[],
    change: CoachChange,
    reason: CoachReasonKey,
    params: Record<string, string | number>,
    explanation: string,
    flags: Partial<Pick<CoachSuggestion, 'test_set' | 'hard_session' | 'big_jump'>> = {},
  ): CoachSuggestion => {
    const previous = perf?.weight ?? null;
    const w = weight === null ? null : r3(weight);
    return {
      ...base,
      weight_kg: w,
      previous_weight_kg: previous,
      delta_kg: w !== null && previous !== null ? r3(w - previous) : null,
      reps,
      change,
      reason,
      reason_params: params,
      explanation,
      test_set: flags.test_set ?? false,
      hard_session: flags.hard_session ?? false,
      big_jump: flags.big_jump ?? false,
      stagnation,
      history_match: lastSession ? (input.history_match ?? 'exercise') : 'none',
      last: lastSession
        ? { workout_id: lastSession.workout_id, date: lastSession.date, sets: lastSession.sets.map((s) => ({ reps: s.reps, weight_kg: s.weight_kg })) }
        : null,
      plate_loading: w !== null && src.kind === 'barbell' ? plateLoading(w, src.bar_kg, src.plates_kg) : null,
      next_weight_kg: w !== null && mode !== 'band' ? nextLoad(w, src) : null,
    };
  };

  // Première fois (ou historique sans données exploitables).
  if (!perf) {
    if (mode === 'loaded') {
      return finish(
        null,
        fill(workSets, min),
        'first_time',
        'first_time_loaded',
        { min, max },
        `Première fois : faites une série test avec une charge confortable pour ${min} à ${max} rép. ; le coach calibrera ensuite.`,
        { test_set: true },
      );
    }
    return finish(
      mode === 'bodyweight' ? 0 : null,
      fill(workSets, min),
      'first_time',
      'first_time_bodyweight',
      { min, max },
      `Première fois : série test${mode === 'bodyweight' ? ' au poids du corps' : ''}, visez ${min} à ${max} rép. propres.`,
      { test_set: true },
    );
  }

  const lastReps = perf.reps.slice(0, workSets);
  const done = lastReps.length;
  const padded = Array.from({ length: workSets }, (_, i) => lastReps[i] ?? min);
  const w = perf.weight;

  // Charge précédente non réalisable avec l'équipement retenu → charge réalisable la plus proche.
  if (mode === 'loaded' && w !== null && input.equipment) {
    const snapped = snapLoad(w, src);
    if (!eq(snapped, w)) {
      return finish(
        snapped,
        padded.map((r) => Math.min(max, Math.max(min, r))),
        'same',
        'adjusted',
        { from: w, to: snapped },
        `${fmtKg(w)} n'est pas réalisable avec cet équipement : charge la plus proche ${fmtKg(snapped)}.`,
      );
    }
  }

  const allMax = done >= workSets && lastReps.every((r) => r >= max);
  const below = lastReps.some((r) => r < min);
  const lastText = `${repsText(lastReps)}${mode === 'band' ? '' : ` à ${loadText(w, mode)}`}`;

  if (allMax) {
    if (mode === 'band') {
      return finish(
        null,
        fill(workSets, min),
        'increase',
        'band_next_level',
        { reps: repsText(lastReps) },
        `Vous avez fait ${repsText(lastReps)} la dernière fois → passez à l'élastique plus résistant (${min} rép.).`,
      );
    }
    const current = w ?? 0;
    const next = nextLoad(current, src);
    if (next === null) {
      const reps = padded.map((r) => r + 1);
      if (mode === 'bodyweight') {
        return finish(
          current,
          reps,
          'reps',
          'bodyweight_variant',
          { reps: repsText(lastReps) },
          `Toutes les séries au maximum (${repsText(lastReps)}) : +1 rép. par série, ou passez à une variante plus difficile.`,
        );
      }
      return finish(
        current,
        reps,
        'reps',
        'max_load',
        { weight: current },
        `Charge maximale de cet équipement atteinte (${fmtKg(current)}) : visez +1 rép. par série.`,
      );
    }
    const ceiling = max + 2;
    if (isBigJump(current, next) && !lastReps.every((r) => r >= ceiling)) {
      const reps = padded.map((r) => Math.min(ceiling, Math.max(r + 1, max + 1)));
      return finish(
        current,
        reps,
        'reps',
        'big_jump',
        { weight: current, next, ceiling },
        `Toutes les séries au maximum, mais le palier suivant (${fmtKg(next)}) est un gros saut : visez d'abord ${ceiling} rép. à ${loadText(current, mode)}.`,
        { big_jump: true },
      );
    }
    return finish(
      next,
      fill(workSets, min),
      'increase',
      'increase',
      { reps: repsText(lastReps), from: current, to: next, delta: r3(next - current) },
      `Vous avez fait ${lastText} la dernière fois → on monte à ${loadText(next, mode)} (+${fmtKg(r3(next - current))}).`,
      { big_jump: isBigJump(current, next) },
    );
  }

  if (below) {
    return finish(
      w,
      padded.map((r) => Math.max(r, min)),
      'same',
      'hard_session',
      { weight: w ?? 0, min },
      `Séance difficile la dernière fois (${lastText}, série sous ${min} rép.) : on garde la même charge, visez au moins ${min} rép.`,
      { hard_session: true },
    );
  }

  const reps = [...padded];
  const idx = reps.findIndex((r) => r < max);
  if (idx >= 0) reps[idx] = Math.min(max, reps[idx]! + 1);
  return finish(
    w,
    reps,
    'reps',
    'add_rep',
    { reps: repsText(lastReps), set: idx + 1, target: reps[idx] ?? max },
    `Dernière fois : ${lastText}. Même charge, +1 rép. sur la série ${idx + 1} (${reps[idx] ?? max}).`,
  );
}

// ───────────── Composition de séance (docs/COACH.md §4) ─────────────

/** Exercice candidat (catalogue ou personnel) avec ce que le coach sait de l'utilisateur. */
export interface CoachCandidate {
  id: string;
  name: string;
  equipment: string | null;
  mechanic: string | null;
  force: string | null;
  level: ExerciseLevel;
  category: string;
  primary_muscles: string[];
  secondary_muscles: string[];
  practiced: boolean; // déjà pratiqué (charges connues)
  in_programs: boolean; // présent dans un programme / modèle (exercice courant)
  /** Phase 18 : exercice doux du catalogue maison (seniors) — jamais exclu par le mode confort. */
  gentle?: boolean;
}

export interface ComposeInput {
  minutes: number; // 20..120
  goal: TrainingGoal;
  level: ExerciseLevel;
  comfort: boolean;
  avoid_muscles: ReadonlyArray<string>;
  focus: CoachFocus | null;
  /** Clés de matériel disponibles (catalogEquipmentFor), null = tout. */
  available_equipment: ReadonlyArray<string> | null;
  /** Heures depuis le dernier travail lourd de chaque muscle (muscles principaux). */
  hours_since_muscle: Readonly<Record<string, number>>;
  /** Séries faites sur 7 jours par type de mouvement (équilibre de la semaine). */
  week_sets: Readonly<Record<'push' | 'pull' | 'legs', number>>;
  candidates: ReadonlyArray<CoachCandidate>;
  seed: number;
  allow_risky?: boolean;
}

export interface ComposedExercise {
  exercise_id: string;
  pattern: MovementPattern;
  compound: boolean;
  sets: number;
  rest_s: number;
  rep_min: number;
  rep_max: number;
  warmup: boolean; // échauffement proposé (premier exercice lourd)
  why_keys: CoachWhyKey[];
  why_params: Record<string, string | number>;
  why: string;
}

export interface ComposedSession {
  exercises: ComposedExercise[];
  estimated_minutes: number;
  recovering_muscles: string[];
}

export const RECOVERY_HOURS = 48;
const LEG_MUSCLES = new Set(['quadriceps', 'hamstrings', 'glutes', 'calves', 'adductors', 'abductors']);
const PULL_MUSCLES = new Set(['lats', 'middle back', 'biceps', 'traps', 'lower back', 'forearms']);

export const MUSCLE_LABELS_FR: Readonly<Record<string, string>> = {
  abdominals: 'abdominaux',
  abductors: 'abducteurs',
  adductors: 'adducteurs',
  biceps: 'biceps',
  calves: 'mollets',
  chest: 'pectoraux',
  forearms: 'avant-bras',
  glutes: 'fessiers',
  hamstrings: 'ischio-jambiers',
  lats: 'grand dorsal',
  'lower back': 'lombaires',
  'middle back': 'milieu du dos',
  neck: 'nuque',
  quadriceps: 'quadriceps',
  shoulders: 'épaules',
  traps: 'trapèzes',
  triceps: 'triceps',
};
const PATTERN_LABELS_FR: Record<MovementPattern, string> = {
  push: 'poussée',
  pull: 'tirage',
  legs: 'jambes',
  core: 'gainage',
  other: 'complément',
};

/** Type de mouvement : jambes (muscles des membres inférieurs), gainage, poussée, tirage. */
export function movementPattern(c: Pick<CoachCandidate, 'primary_muscles' | 'force'>): MovementPattern {
  const p = c.primary_muscles;
  if (p.some((m) => LEG_MUSCLES.has(m))) return 'legs';
  if (p.includes('abdominals')) return 'core';
  if (p.includes('chest') || p.includes('triceps')) return 'push';
  if (p.some((m) => PULL_MUSCLES.has(m))) return 'pull';
  if (p.includes('shoulders')) return c.force === 'pull' ? 'pull' : 'push';
  if (c.force === 'push') return 'push';
  if (c.force === 'pull') return 'pull';
  return 'other';
}

export const isCompound = (c: Pick<CoachCandidate, 'mechanic'>): boolean => c.mechanic === 'compound';

/** Exercice déconseillé en mode confort (sauts, haltérophilie, soulevés de terre, niveau expert…). */
export function isRiskyForComfort(c: Pick<CoachCandidate, 'id' | 'category' | 'level'> & { gentle?: boolean }): boolean {
  if (c.gentle) return false;
  if (c.category !== 'strength' || c.level === 'expert') return true;
  return /deadlift|good_?morning|jump|clean|snatch|swing|plyo|burpee|box/i.test(c.id);
}

/** Exercice stable (machine, poulie) : privilégié en mode confort. */
export const isStable = (c: Pick<CoachCandidate, 'equipment'>): boolean => c.equipment === 'machine' || c.equipment === 'cable';

/** Générateur pseudo-aléatoire déterministe (mulberry32). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Repos (s) selon l'objectif, polyarticulaire ou isolation ; +30 s en mode confort. */
export function restSeconds(goal: TrainingGoal, compound: boolean, comfort = false): number {
  const table: Record<TrainingGoal, [number, number]> = {
    strength: [150, 90],
    hypertrophy: [90, 60],
    fat_loss: [60, 45],
    general: [90, 60],
  };
  return table[goal][compound ? 0 : 1] + (comfort ? 30 : 0);
}

/** Séries de travail par défaut : polyarticulaire 3 (force : 4), isolation 3 ; mode confort : 3 / 2. */
export function defaultSets(goal: TrainingGoal, compound: boolean, comfort = false): number {
  if (comfort) return compound ? 3 : 2;
  return compound && goal === 'strength' ? 4 : 3;
}

const SET_WORK_S = 40;
const EXERCISE_SETUP_S = 60;
const GENERAL_WARMUP_S = 300;
const WARMUP_SETS_S = 180;

/** Durée estimée d'un exercice (s) : séries × (effort + repos) + installation (+ échauffement spécifique). */
export function exerciseSeconds(sets: number, restS: number, warmup = false): number {
  return sets * (SET_WORK_S + restS) + EXERCISE_SETUP_S + (warmup ? WARMUP_SETS_S : 0);
}

/** Durée utile (min) : mode confort → séance plus courte (80 %, 60 min au plus). */
export function effectiveMinutes(minutes: number, comfort: boolean): number {
  return comfort ? Math.min(60, Math.round(minutes * 0.8)) : minutes;
}

interface Slot {
  pattern: MovementPattern;
  compound: boolean | null;
  muscles: string[];
}
const S = (pattern: MovementPattern, compound: boolean | null, ...muscles: string[]): Slot => ({ pattern, compound, muscles });

const FOCUS_SLOTS: Record<CoachFocus, Slot[]> = {
  full: [
    S('legs', true, 'quadriceps'),
    S('push', true, 'chest'),
    S('pull', true, 'lats', 'middle back'),
    S('legs', true, 'hamstrings', 'glutes'),
    S('push', true, 'shoulders'),
    S('pull', true, 'middle back', 'lats'),
    S('push', false, 'shoulders'),
    S('pull', false, 'biceps'),
    S('push', false, 'triceps'),
    S('core', null, 'abdominals'),
    S('legs', false, 'calves'),
  ],
  upper: [
    S('push', true, 'chest'),
    S('pull', true, 'lats'),
    S('push', true, 'shoulders'),
    S('pull', true, 'middle back'),
    S('push', false, 'shoulders'),
    S('pull', false, 'biceps'),
    S('push', false, 'triceps'),
    S('pull', false, 'shoulders'),
  ],
  lower: [
    S('legs', true, 'quadriceps'),
    S('legs', true, 'hamstrings', 'glutes'),
    S('legs', true, 'quadriceps', 'glutes'),
    S('legs', false, 'hamstrings'),
    S('legs', false, 'quadriceps'),
    S('legs', false, 'calves'),
    S('core', null, 'abdominals'),
  ],
  push: [
    S('push', true, 'chest'),
    S('push', true, 'shoulders'),
    S('push', true, 'chest'),
    S('push', false, 'shoulders'),
    S('push', false, 'triceps'),
    S('push', false, 'chest'),
  ],
  pull: [
    S('pull', true, 'lats'),
    S('pull', true, 'middle back'),
    S('pull', true, 'lats', 'middle back'),
    S('pull', false, 'shoulders'),
    S('pull', false, 'biceps'),
    S('pull', false, 'biceps'),
  ],
  legs: [
    S('legs', true, 'quadriceps'),
    S('legs', true, 'hamstrings', 'glutes'),
    S('legs', true, 'quadriceps', 'glutes'),
    S('legs', false, 'hamstrings'),
    S('legs', false, 'quadriceps'),
    S('legs', false, 'calves'),
    S('core', null, 'abdominals'),
  ],
};

const touches = (c: CoachCandidate, muscles: ReadonlySet<string>): boolean =>
  c.primary_muscles.some((m) => muscles.has(m)) || c.secondary_muscles.some((m) => muscles.has(m));

/** Muscles en récupération (travaillés lourdement il y a moins de 48 h), triés. */
export function recoveringMuscles(hours: Readonly<Record<string, number>>): string[] {
  return Object.entries(hours)
    .filter(([, h]) => h >= 0 && h < RECOVERY_HOURS)
    .map(([m]) => m)
    .sort();
}

interface Context {
  input: ComposeInput;
  avoid: ReadonlySet<string>;
  recovering: ReadonlySet<string>;
  rng: () => number;
}

/** Exercice utilisable : musculation, matériel disponible, muscles à éviter, niveau, mode confort, récupération. */
function eligible(c: CoachCandidate, ctx: Context, checkRecovery: boolean): boolean {
  const { input } = ctx;
  if (c.category !== 'strength' && !c.practiced) return false;
  if (c.force === 'static') return false;
  if (input.available_equipment && !input.available_equipment.includes(c.equipment ?? 'body only')) return false;
  if (touches(c, ctx.avoid)) return false;
  if (c.level === 'expert' && input.level !== 'expert' && !c.practiced) return false;
  if (input.comfort && !input.allow_risky && isRiskyForComfort(c)) return false;
  if (checkRecovery && c.primary_muscles.some((m) => ctx.recovering.has(m))) return false;
  return true;
}

function score(c: CoachCandidate, slot: Slot | null, ctx: Context, chosen: ReadonlyArray<CoachCandidate>): number {
  const { input } = ctx;
  let s = 0;
  if (slot && slot.muscles.length && c.primary_muscles.some((m) => slot.muscles.includes(m))) s += 4;
  if (c.practiced) s += 6;
  if (c.in_programs) s += 3;
  if (input.comfort) {
    if (isStable(c)) s += 3;
    else if (c.equipment === 'dumbbell') s += 1;
    else if (c.equipment === 'barbell') s -= 2;
  }
  if (input.level === 'beginner') s += c.level === 'beginner' ? 2 : -1;
  if (c.secondary_muscles.some((m) => ctx.recovering.has(m))) s -= 3;
  if (chosen.some((x) => x.primary_muscles.some((m) => c.primary_muscles.includes(m)))) s -= 4;
  return s + ctx.rng() * 2.5;
}

function whyText(keys: CoachWhyKey[], params: Record<string, string | number>): string {
  const parts: string[] = [];
  for (const k of keys) {
    if (k === 'program') parts.push(`Prévu dans « ${params.day ?? ''} » de votre programme.`);
    if (k === 'replaced') parts.push(`Remplace « ${params.replaced ?? ''} » (matériel, douleur ou récupération).`);
    if (k === 'compound') parts.push(`Polyarticulaire (${params.pattern ?? ''}) en début de séance.`);
    if (k === 'isolation') parts.push(`Isolation (${params.muscle ?? ''}) pour compléter.`);
    if (k === 'balance') parts.push(`La ${params.pattern ?? ''} est la moins travaillée cette semaine.`);
    if (k === 'practiced') parts.push('Déjà pratiqué : charges connues.');
    if (k === 'stable') parts.push('Machine stable, adaptée au mode confort.');
  }
  return parts.join(' ');
}

function describe(c: CoachCandidate, ctx: Context, extra: CoachWhyKey[] = [], params: Record<string, string | number> = {}) {
  const pattern = movementPattern(c);
  const compound = isCompound(c);
  const keys: CoachWhyKey[] = [...extra];
  const p: Record<string, string | number> = { ...params };
  if (!keys.includes('program')) {
    if (compound) {
      keys.push('compound');
      p.pattern = PATTERN_LABELS_FR[pattern];
    } else {
      keys.push('isolation');
      p.muscle = MUSCLE_LABELS_FR[c.primary_muscles[0] ?? ''] ?? c.primary_muscles[0] ?? '';
    }
  }
  if (c.practiced) keys.push('practiced');
  if (ctx.input.comfort && isStable(c)) keys.push('stable');
  return { pattern, compound, why_keys: keys, why_params: p, why: whyText(keys, p) };
}

/**
 * Compose une séance (sans programme) : récupération 48 h, équilibre poussée/tirage/jambes, matériel du lieu,
 * polyarticulaires puis isolation, volume selon la durée et l'objectif, exercices déjà pratiqués privilégiés.
 * Déterministe pour une graine donnée.
 */
export function composeSession(input: ComposeInput): ComposedSession {
  const ctx: Context = {
    input,
    avoid: new Set(input.avoid_muscles),
    recovering: new Set(recoveringMuscles(input.hours_since_muscle)),
    rng: seededRandom(input.seed),
  };
  const focus = input.focus ?? 'full';
  let slots = [...FOCUS_SLOTS[focus]];
  const balanceFirst: MovementPattern | null = (() => {
    if (focus !== 'full') return null;
    // Corps entier : les trois premiers polyarticulaires dans l'ordre du moins travaillé cette semaine.
    const order = (['legs', 'push', 'pull'] as const)
      .map((p, i) => ({ p, n: input.week_sets[p] ?? 0, i }))
      .sort((a, b) => a.n - b.n || a.i - b.i);
    const head = order.map((o) => slots.slice(0, 3).find((s) => s.pattern === o.p)!);
    slots = [...head, ...slots.slice(3)];
    const max = Math.max(...order.map((o) => o.n));
    return max - order[0]!.n >= 6 ? order[0]!.p : null;
  })();

  const budget = effectiveMinutes(input.minutes, input.comfort) * 60 - GENERAL_WARMUP_S;
  const maxExercises = input.comfort ? 6 : 8;
  const pool = input.candidates.filter((c) => eligible(c, ctx, true));
  const chosen: CoachCandidate[] = [];
  const out: ComposedExercise[] = [];
  let used = 0;

  for (const slot of slots) {
    if (out.length >= maxExercises) break;
    const options = pool.filter(
      (c) =>
        !chosen.some((x) => x.id === c.id) &&
        movementPattern(c) === slot.pattern &&
        (slot.compound === null || isCompound(c) === slot.compound),
    );
    if (options.length === 0) continue;
    const scored = options
      .map((c) => ({ c, s: score(c, slot, ctx, chosen) }))
      .sort((a, b) => b.s - a.s || a.c.id.localeCompare(b.c.id));
    const pick = scored[0]!.c;
    const compound = isCompound(pick);
    const warmup = compound && !out.some((o) => o.warmup) && pick.equipment !== 'body only' && pick.equipment !== null && pick.equipment !== 'bands';
    let sets = defaultSets(input.goal, compound, input.comfort);
    if (pick.secondary_muscles.some((m) => ctx.recovering.has(m))) sets = Math.max(2, sets - 1);
    const rest = restSeconds(input.goal, compound, input.comfort);
    const t = exerciseSeconds(sets, rest, warmup);
    if (used + t > budget && out.length >= 2) continue;
    used += t;
    chosen.push(pick);
    const range = defaultRepRange(input.goal, input.comfort, compound);
    const extra: CoachWhyKey[] = [];
    const params: Record<string, string | number> = {};
    if (balanceFirst && out.length === 0 && movementPattern(pick) === balanceFirst) {
      extra.push('balance');
      params.pattern = PATTERN_LABELS_FR[balanceFirst];
    }
    const d = describe(pick, ctx, [], params);
    const keys = [...d.why_keys, ...extra];
    out.push({
      exercise_id: pick.id,
      pattern: d.pattern,
      compound,
      sets,
      rest_s: rest,
      rep_min: range.rep_min,
      rep_max: range.rep_max,
      warmup,
      why_keys: keys,
      why_params: d.why_params,
      why: whyText(keys, d.why_params),
    });
  }
  return {
    exercises: out,
    estimated_minutes: Math.round((GENERAL_WARMUP_S + used) / 60),
    recovering_muscles: [...ctx.recovering],
  };
}

/**
 * Adapte le jour d'un programme : exercices incompatibles (matériel, muscles à éviter, mode confort) remplacés par
 * un équivalent (même type de mouvement, muscle principal commun) ou retirés ; volume réduit d'une série pour un
 * muscle en récupération ; isolation retirée en fin de séance si le temps manque.
 */
export function adaptProgramDay(
  day: { name: string; exercises: ReadonlyArray<TemplateExercise> },
  input: ComposeInput,
): ComposedSession {
  const ctx: Context = {
    input,
    avoid: new Set(input.avoid_muscles),
    recovering: new Set(recoveringMuscles(input.hours_since_muscle)),
    rng: seededRandom(input.seed),
  };
  const byId = new Map(input.candidates.map((c) => [c.id, c]));
  const chosen: CoachCandidate[] = [];
  const out: ComposedExercise[] = [];
  for (const te of day.exercises) {
    const original = byId.get(te.exercise_id);
    let pick: CoachCandidate | undefined = original;
    const extra: CoachWhyKey[] = ['program'];
    const params: Record<string, string | number> = { day: day.name };
    if (original && !eligible(original, ctx, false)) {
      const pattern = movementPattern(original);
      const options = input.candidates.filter(
        (c) =>
          c.id !== original.id &&
          !chosen.some((x) => x.id === c.id) &&
          !day.exercises.some((e) => e.exercise_id === c.id) &&
          eligible(c, ctx, false) &&
          movementPattern(c) === pattern &&
          isCompound(c) === isCompound(original) &&
          c.primary_muscles.some((m) => original.primary_muscles.includes(m)),
      );
      const slot: Slot = { pattern, compound: isCompound(original), muscles: original.primary_muscles };
      pick = options
        .map((c) => ({ c, s: score(c, slot, ctx, chosen) }))
        .sort((a, b) => b.s - a.s || a.c.id.localeCompare(b.c.id))[0]?.c;
      if (!pick) continue;
      extra.push('replaced');
      params.replaced = original.name;
    }
    const compound = pick ? isCompound(pick) : false;
    const parsed = parseRepRange(te.reps);
    const range = parsed ?? defaultRepRange(input.goal, input.comfort, compound);
    let sets = te.sets;
    if (pick && pick.primary_muscles.some((m) => ctx.recovering.has(m))) sets = Math.max(2, sets - 1);
    if (pick) chosen.push(pick);
    const d = pick
      ? describe(pick, ctx, extra, params)
      : { pattern: 'other' as MovementPattern, compound: false, why_keys: extra, why_params: params, why: whyText(extra, params) };
    out.push({
      exercise_id: pick ? pick.id : te.exercise_id,
      pattern: d.pattern,
      compound,
      sets,
      rest_s: te.rest_s,
      rep_min: range.rep_min,
      rep_max: range.rep_max,
      warmup: false,
      why_keys: d.why_keys,
      why_params: d.why_params,
      why: d.why,
    });
  }
  const first = out.find((o) => o.compound && byId.get(o.exercise_id)?.equipment !== 'body only' && byId.get(o.exercise_id)?.equipment != null);
  if (first) first.warmup = true;
  // Durée : retire l'isolation en partant de la fin (puis le dernier exercice) tant que le budget est dépassé.
  const budget = effectiveMinutes(input.minutes, input.comfort) * 60 - GENERAL_WARMUP_S;
  const total = () => out.reduce((t, o) => t + exerciseSeconds(o.sets, o.rest_s, o.warmup), 0);
  while (out.length > 2 && total() > budget) {
    let idx = -1;
    for (let i = out.length - 1; i >= 0; i--) {
      if (!out[i]!.compound) {
        idx = i;
        break;
      }
    }
    out.splice(idx >= 0 ? idx : out.length - 1, 1);
  }
  return {
    exercises: out,
    estimated_minutes: Math.round((GENERAL_WARMUP_S + total()) / 60),
    recovering_muscles: [...ctx.recovering],
  };
}
