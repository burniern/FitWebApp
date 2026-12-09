/**
 * Coach côté client (docs/COACH.md) : libellés des suggestions (préparés pour l'i18n : construits à partir de
 * `reason` / `reason_params` et `why_keys` / `why_params`, jamais de `explanation` brut), sauts de charge selon le
 * matériel réel, suggestions locales hors ligne (`suggestNext`), prochaines cibles du récapitulatif.
 * Aucune dépendance React / réseau.
 */
import type {
  CoachFocus,
  CoachSuggestion,
  CoachWhyKey,
  ExerciseMeasure,
  GymEquipment,
  GymEquipmentConfig,
  GymEquipmentKind,
  GymLocation,
  LastPerformance,
  PlateLoading,
  WorkoutSet,
} from '@shared/types';
import {
  availableLoads,
  defaultLoadSource,
  defaultRepRange,
  DEFAULT_WORK_SETS,
  nextLoad,
  parseDurationRange,
  parseRepRange,
  pickEquipment,
  plateLoading,
  r3,
  suggestNext,
  type CoachHistorySession,
  type CoachTarget,
  type LoadSource,
} from '@shared/coach';
import i18n from '../i18n';
import { formatNumber } from './format';
import { weightDelta, weightNum, weightText, weightUnit } from './weight';
import { normalizeSets } from './workoutLogic';

// ───────────── Formats ─────────────

/** Nombre selon la locale (« 62,5 », sans zéros inutiles) : répétitions, numéros… (pas les charges). */
export const num = (v: number): string => formatNumber(v, 3);
/** Charge dans l'unité de l'utilisateur : « 62,5 kg » ou « 138 lb » (voir `lib/weight.ts`). */
export const kgText = (v: number): string => weightText(v);

/** « 12, 12, 10 » ou « 3 × 12 » si toutes identiques. */
export function repsList(reps: ReadonlyArray<number>): string {
  if (reps.length > 1 && reps.every((r) => r === reps[0])) return `${reps.length} × ${reps[0]}`;
  return reps.join(', ');
}

/** « 60 kg × 12, 12, 10 » (séries de travail : charge commune) ; charges différentes : « 60 kg × 12, 62,5 kg × 8 ». */
export function seriesText(sets: ReadonlyArray<{ reps: number | null; weight_kg: number | null }>): string {
  const list = sets.filter((s) => s.reps !== null || s.weight_kg !== null);
  if (list.length === 0) return '—';
  const w0 = list[0]!.weight_kg;
  const sameWeight = list.every((s) => s.weight_kg === w0);
  const reps = (s: { reps: number | null }) => (s.reps === null ? '–' : String(s.reps));
  if (sameWeight) {
    const head = w0 === null || w0 === 0 ? i18n.t('coach:bodyweight') : kgText(w0);
    return `${head} × ${list.map(reps).join(', ')}`;
  }
  return list.map((s) => `${s.weight_kg === null ? i18n.t('coach:bodyweightShort') : kgText(s.weight_kg)} × ${reps(s)}`).join(', ');
}

// ───────────── Libellés ─────────────

export const KIND_ORDER: GymEquipmentKind[] = ['dumbbells', 'barbell', 'machine', 'kettlebells', 'bands', 'bodyweight'];

/** « Haltères », « Barre et disques »… (langue courante). */
export const kindLabel = (k: GymEquipmentKind): string => i18n.t(`coach:kinds.${k}`);

export const FOCUS_ORDER: ReadonlyArray<CoachFocus | 'auto'> = ['auto', 'full', 'upper', 'lower', 'push', 'pull', 'legs'];
export const focusLabel = (f: CoachFocus | 'auto'): string => i18n.t(`coach:focus.${f}`);

/** Clés de muscles acceptées par le serveur (`avoid_muscles`). */
export const MUSCLE_KEYS = [
  'chest',
  'shoulders',
  'triceps',
  'biceps',
  'forearms',
  'lats',
  'middle back',
  'lower back',
  'traps',
  'neck',
  'abdominals',
  'quadriceps',
  'hamstrings',
  'glutes',
  'calves',
  'adductors',
  'abductors',
] as const;
export type MuscleKey = (typeof MUSCLE_KEYS)[number];
const isMuscleKey = (k: string): k is MuscleKey => (MUSCLE_KEYS as readonly string[]).includes(k);

export const muscleLabel = (key: string): string => (isMuscleKey(key) ? i18n.t(`coach:muscles.${key}`) : key);

/** Muscles et leurs libellés (langue courante). */
export function muscleOptions(): Array<{ key: MuscleKey; label: string }> {
  return MUSCLE_KEYS.map((key) => ({ key, label: muscleLabel(key) }));
}

const PATTERNS = ['push', 'pull', 'legs', 'core', 'other'] as const;
const patternLabel = (pat: string): string =>
  (PATTERNS as readonly string[]).includes(pat) ? i18n.t(`coach:patterns.${pat as (typeof PATTERNS)[number]}`) : pat;

const p = (params: Record<string, string | number>, key: string): string | number | undefined => params[key];
const pkg = (params: Record<string, string | number>, key: string): string => {
  const v = p(params, key);
  return typeof v === 'number' ? kgText(v) : String(v ?? '');
};
const pstr = (params: Record<string, string | number>, key: string): string => {
  const v = p(params, key);
  return typeof v === 'number' ? num(v) : String(v ?? '');
};

/** Explication d'une suggestion, construite à partir de `reason` et `reason_params` (table de libellés). */
export function reasonText(s: Pick<CoachSuggestion, 'reason' | 'reason_params'>): string {
  const q = s.reason_params;
  switch (s.reason) {
    case 'first_time_loaded':
      return i18n.t('coach:reason.first_time_loaded', { min: pstr(q, 'min'), max: pstr(q, 'max') });
    case 'first_time_bodyweight':
      return i18n.t('coach:reason.first_time_bodyweight', { min: pstr(q, 'min'), max: pstr(q, 'max') });
    case 'increase':
      return i18n.t('coach:reason.increase', { reps: pstr(q, 'reps'), from: pkg(q, 'from'), to: pkg(q, 'to'), delta: pkg(q, 'delta') });
    case 'add_rep':
      return i18n.t('coach:reason.add_rep', { reps: pstr(q, 'reps'), set: pstr(q, 'set'), target: pstr(q, 'target') });
    case 'big_jump':
      return i18n.t('coach:reason.big_jump', { next: pkg(q, 'next'), ceiling: pstr(q, 'ceiling'), weight: pkg(q, 'weight') });
    case 'max_load':
      return i18n.t('coach:reason.max_load', { weight: pkg(q, 'weight') });
    case 'hard_session':
      return i18n.t('coach:reason.hard_session', { min: pstr(q, 'min'), weight: pkg(q, 'weight') });
    case 'bodyweight_variant':
      return i18n.t('coach:reason.bodyweight_variant', { reps: pstr(q, 'reps') });
    case 'band_next_level':
      return i18n.t('coach:reason.band_next_level', { reps: pstr(q, 'reps') });
    case 'adjusted':
      return i18n.t('coach:reason.adjusted', { from: pkg(q, 'from'), to: pkg(q, 'to') });
    // Phase 18 : exercices doux (sans charge) et au temps — progression en répétitions ou en durée, jamais en charge.
    case 'gentle_first_time':
      return i18n.t('coach:reason.gentle_first_time', { min: pstr(q, 'min'), max: pstr(q, 'max') });
    case 'gentle_add_rep':
      return i18n.t('coach:reason.gentle_add_rep', { last: pstr(q, 'last'), set: pstr(q, 'set'), target: pstr(q, 'target') });
    case 'gentle_hold':
      return i18n.t('coach:reason.gentle_hold', { last: pstr(q, 'last'), max: pstr(q, 'max') });
    case 'gentle_hard':
      return i18n.t('coach:reason.gentle_hard', { last: pstr(q, 'last'), min: pstr(q, 'min') });
    case 'time_first_time':
      return i18n.t('coach:reason.time_first_time', { min: pstr(q, 'min'), max: pstr(q, 'max') });
    case 'add_time':
      return i18n.t('coach:reason.add_time', { last: pstr(q, 'last'), set: pstr(q, 'set'), target: pstr(q, 'target'), step: pstr(q, 'step') });
    case 'time_hold':
      return i18n.t('coach:reason.time_hold', { last: pstr(q, 'last'), max: pstr(q, 'max') });
    case 'time_hard':
      return i18n.t('coach:reason.time_hard', { last: pstr(q, 'last'), min: pstr(q, 'min') });
  }
}

/** « Pourquoi cet exercice » construit à partir de `why_keys` / `why_params`. */
export function whyText(keys: ReadonlyArray<CoachWhyKey>, params: Record<string, string | number>): string {
  const parts: string[] = [];
  for (const k of keys) {
    switch (k) {
      case 'program':
        parts.push(i18n.t('coach:why.program', { day: pstr(params, 'day') }));
        break;
      case 'replaced':
        parts.push(i18n.t('coach:why.replaced', { name: pstr(params, 'replaced') }));
        break;
      case 'compound':
        parts.push(i18n.t('coach:why.compound', { pattern: patternLabel(String(params.pattern ?? '')) }));
        break;
      case 'isolation':
        parts.push(i18n.t('coach:why.isolation', { muscle: muscleLabel(String(params.muscle ?? '')).toLocaleLowerCase() }));
        break;
      case 'balance':
        parts.push(i18n.t('coach:why.balance', { pattern: patternLabel(String(params.pattern ?? '')) }));
        break;
      case 'practiced':
        parts.push(i18n.t('coach:why.practiced'));
        break;
      case 'stable':
        parts.push(i18n.t('coach:why.stable'));
        break;
    }
  }
  return parts.join(' ');
}

export type BadgeTone = 'up' | 'reps' | 'same' | 'first';

/** Badge du coach : « +2,5 kg », « +1 rép. », « même charge », « première fois : série test ». */
export function badgeFor(s: CoachSuggestion): { label: string; tone: BadgeTone } {
  // Phase 18 : exercices au temps / sans charge — progression en durée ou en répétitions, jamais en charge.
  if (s.measure === 'time' && s.change === 'reps') return { label: i18n.t('coach:badge.time', { seconds: pstr(s.reason_params, 'step') || '5' }), tone: 'reps' };
  if ((s.measure === 'time' || s.loadable === false) && s.change === 'same') return { label: i18n.t('coach:badge.sameGoal'), tone: 'same' };
  switch (s.change) {
    case 'first_time':
      return { label: i18n.t('coach:badge.first'), tone: 'first' };
    case 'increase':
      if (s.delta_kg !== null && s.delta_kg > 0) return { label: weightDelta(s.delta_kg), tone: 'up' };
      return { label: s.equipment_kind === 'bands' ? i18n.t('coach:badge.nextBand') : i18n.t('coach:badge.nextLevel'), tone: 'up' };
    case 'reps': {
      const prev = s.last?.sets.filter((x) => x.reps > 0).map((x) => x.reps) ?? [];
      const gained = s.reps.reduce((t, r, i) => t + Math.max(0, r - (prev[i] ?? r)), 0);
      return { label: i18n.t('coach:badge.reps', { count: Math.max(1, gained) }), tone: 'reps' };
    }
    case 'same':
      return { label: i18n.t('coach:badge.same'), tone: 'same' };
  }
}

type TargetLike = Pick<CoachSuggestion, 'weight_kg' | 'reps' | 'equipment_kind' | 'change'>;
const targetKind = (s: Pick<CoachSuggestion, 'weight_kg' | 'equipment_kind'>): 'band' | 'choose' | 'bodyweight' | 'weight' => {
  if (s.weight_kg === null) return s.equipment_kind === 'bands' ? 'band' : 'choose';
  if (s.weight_kg === 0 && (s.equipment_kind === 'bodyweight' || s.equipment_kind === null)) return 'bodyweight';
  return 'weight';
};

/** Cible lisible : « 62,5 kg × 8, 8, 8 », « Charge à choisir × 12, 12 », « Poids du corps × 10, 10 ». */
export function targetText(s: TargetLike & Partial<Pick<CoachSuggestion, 'measure' | 'durations_s' | 'loadable'>>): string {
  if (s.measure === 'time') return i18n.t('coach:target.time', { list: (s.durations_s ?? []).map((d) => `${d} s`).join(', ') });
  if (s.loadable === false) return i18n.t('coach:target.gentle', { reps: s.reps.join(', ') });
  // « 12, 12, 12 » (et non « 3 × 12 » : « Charge à choisir × 3 × 12 » était ambigu).
  const reps = s.reps.join(', ');
  return i18n.t(`coach:target.${targetKind(s)}`, { reps, weight: s.weight_kg !== null ? kgText(s.weight_kg) : '' });
}

/** « Barre 20 kg + de chaque côté : 15 + 2,5 » (barre seule : « Barre seule (20 kg) »). */
export function plateText(l: PlateLoading): string {
  if (l.per_side_kg.length === 0) return i18n.t('coach:plates.barOnly', { bar: kgText(l.bar_kg) });
  return i18n.t('coach:plates.loaded', { bar: kgText(l.bar_kg), plates: l.per_side_kg.map((x) => weightNum(x)).join(' + ') });
}

// ───────────── Matériel ─────────────

/** Réglages purs d'un équipement (sans identifiants ni nom). */
export function configOf(e: GymEquipment): GymEquipmentConfig {
  switch (e.kind) {
    case 'dumbbells':
      return e.mode === 'fixed'
        ? { kind: 'dumbbells', mode: 'fixed', weights_kg: e.weights_kg }
        : { kind: 'dumbbells', mode: 'adjustable', handle_kg: e.handle_kg, plates_kg: e.plates_kg };
    case 'barbell':
      return { kind: 'barbell', bar_kg: e.bar_kg, plates_kg: e.plates_kg };
    case 'machine':
      return { kind: 'machine', step_kg: e.step_kg, min_kg: e.min_kg, max_kg: e.max_kg, micro_kg: e.micro_kg ?? null };
    case 'kettlebells':
      return { kind: 'kettlebells', weights_kg: e.weights_kg };
    case 'bands':
      return { kind: 'bands', levels: e.levels };
    case 'bodyweight':
      return { kind: 'bodyweight', added_weights_kg: e.added_weights_kg };
  }
}

/** Source de charges : équipement configuré, sinon pas par défaut selon le matériel du catalogue. */
export function loadSourceFor(equipment: GymEquipment | null | undefined, catalogEquipment: string | null | undefined): LoadSource {
  return equipment ? configOf(equipment) : defaultLoadSource(catalogEquipment ?? null);
}

/** Palier suivant réellement disponible (null : aucun). Sans charge : première charge disponible > 0. */
export function stepUp(weight: number | null, src: LoadSource): number | null {
  const w = weight ?? 0;
  if (src.kind === 'default') return r3(Math.max(w + src.step_kg, src.min_kg));
  if (src.kind === 'bands') return null;
  const loads = availableLoads(src);
  if (!loads) return null;
  return nextLoad(w, src) ?? null;
}

/** Palier précédent réellement disponible (null : aucun ; pas par défaut : plancher 0). */
export function stepDown(weight: number | null, src: LoadSource): number | null {
  if (weight === null || weight <= 0) return null;
  if (src.kind === 'default') return r3(Math.max(0, weight - src.step_kg));
  const loads = availableLoads(src);
  if (!loads) return null;
  let best: number | null = null;
  for (const l of loads) if (l < weight - 1e-6) best = l;
  return best ?? (src.kind === 'bodyweight' ? 0 : null);
}

/** Aperçu des charges disponibles : « 2 – 4 – 6 … 30 kg (15 charges) ». */
export function loadsPreview(cfg: GymEquipmentConfig, max = 10): string {
  if (cfg.kind === 'bands') return cfg.levels.length ? cfg.levels.join(' – ') : i18n.t('coach:loads.noLevel');
  const loads = availableLoads(cfg) ?? [];
  if (loads.length === 0) return i18n.t('coach:loads.none');
  const w = (x: number) => weightNum(x);
  const shown = loads.length > max ? [...loads.slice(0, max - 1).map(w), '…', w(loads[loads.length - 1]!)] : loads.map(w);
  return i18n.t('coach:loads.preview', { list: shown.join(' – '), unit: weightUnit(), count: loads.length });
}

/** Résumé court d'un équipement (liste du matériel). */
export function equipmentSummary(e: GymEquipmentConfig): string {
  switch (e.kind) {
    case 'dumbbells':
      return e.mode === 'fixed'
        ? i18n.t('coach:equipmentSummary.dumbbellsFixed', { count: e.weights_kg.length })
        : i18n.t('coach:equipmentSummary.dumbbellsAdjustable', { handle: kgText(e.handle_kg) });
    case 'barbell':
      return i18n.t('coach:equipmentSummary.barbell', { bar: kgText(e.bar_kg), count: e.plates_kg.length });
    case 'machine':
      return e.micro_kg
        ? i18n.t('coach:equipmentSummary.machineMicro', { step: kgText(e.step_kg), min: weightNum(e.min_kg), max: kgText(e.max_kg), micro: kgText(e.micro_kg) })
        : i18n.t('coach:equipmentSummary.machine', { step: kgText(e.step_kg), min: weightNum(e.min_kg), max: kgText(e.max_kg) });
    case 'kettlebells':
      return i18n.t('coach:equipmentSummary.kettlebells', { count: e.weights_kg.length });
    case 'bands':
      return i18n.t('coach:equipmentSummary.bands', { count: e.levels.length });
    case 'bodyweight':
      return e.added_weights_kg.length
        ? i18n.t('coach:equipmentSummary.bodyweightLoaded', { list: e.added_weights_kg.map((x) => weightNum(x)).join(', '), unit: weightUnit() })
        : i18n.t('coach:equipmentSummary.bodyweight');
  }
}

export const defaultLocation = (locations: ReadonlyArray<GymLocation> | null | undefined): GymLocation | null =>
  locations?.find((l) => l.is_default) ?? locations?.[0] ?? null;

// ───────────── Suggestions locales (hors ligne) ─────────────

/** Historique du coach à partir de la dernière performance connue (séries de travail faites). */
export function historyFromLast(last: LastPerformance | null | undefined): CoachHistorySession[] {
  if (!last) return [];
  const sets = last.sets
    .filter((s) => !s.is_warmup && ((s.reps !== null && s.reps > 0) || (s.duration_s ?? 0) > 0))
    .map((s) => (s.duration_s != null ? { reps: s.reps ?? 0, weight_kg: s.weight_kg, duration_s: s.duration_s } : { reps: s.reps!, weight_kg: s.weight_kg }));
  return sets.length ? [{ workout_id: last.workout_id, date: last.date, sets }] : [];
}

export interface LocalSuggestInput {
  exercise_id: string;
  /** Clé de matériel du catalogue ; undefined = exercice inconnu (hors ligne) → pas standard. */
  catalog_equipment: string | null | undefined;
  /** Équipements du lieu courant (cache). */
  equipment: ReadonlyArray<GymEquipment>;
  /** Équipement imposé (sélecteur), sinon choix automatique (lien, dernier utilisé, unique du type). */
  equipment_id?: number | null;
  last: LastPerformance | null | undefined;
  /** Fourchette du modèle / programme (« 8-12 »), sinon défaut. */
  reps_text?: string | null;
  work_sets?: number | null;
  /** Fourchette connue (réglage de l'exercice). */
  target?: Pick<CoachTarget, 'rep_min' | 'rep_max' | 'work_sets'> | null;
  /** Phase 18 : exercice au temps / sans charge. */
  measure?: ExerciseMeasure;
  loadable?: boolean;
}

/** Suggestion calculée localement avec `suggestNext` (mêmes règles que le serveur, historique limité à la dernière séance). */
export function localSuggestion(input: LocalSuggestInput): CoachSuggestion {
  const catalog = input.catalog_equipment === undefined ? 'other' : input.catalog_equipment;
  const linked = input.equipment.find((e) => e.exercise_ids.includes(input.exercise_id))?.id ?? null;
  const lastUsed = input.last?.sets.find((s) => s.equipment_id != null)?.equipment_id ?? null;
  const chosen =
    input.equipment_id != null
      ? (input.equipment.find((e) => e.id === input.equipment_id) ?? null)
      : pickEquipment(catalog, input.equipment, linked, lastUsed);
  const parsed = input.reps_text ? parseRepRange(input.reps_text) : null;
  const range = parsed ?? input.target ?? defaultRepRange('general');
  const source: CoachTarget['source'] = parsed ? 'template' : input.target ? 'custom' : 'goal';
  const workSets = input.work_sets ?? input.target?.work_sets ?? DEFAULT_WORK_SETS;
  // Historique comparable : même équipement si l'on sait avec quoi la dernière séance a été faite.
  const lastEq = input.last?.sets.find((s) => !s.is_warmup)?.equipment_id;
  const match = chosen && lastEq != null && lastEq === chosen.id ? 'equipment' : 'exercise';
  return suggestNext({
    exercise_id: input.exercise_id,
    catalog_equipment: catalog,
    equipment: chosen ? configOf(chosen) : null,
    equipment_id: chosen?.id ?? null,
    target: { rep_min: range.rep_min, rep_max: range.rep_max, work_sets: Math.max(1, workSets), source },
    history: historyFromLast(input.last),
    history_match: match,
    ...(input.measure === 'time' || input.loadable === false
      ? { measure: input.measure ?? 'reps', loadable: false, duration_range: input.reps_text ? parseDurationRange(input.reps_text) : null }
      : {}),
  });
}

// ───────────── Application aux séries ─────────────

/**
 * Pré-remplit les séries de travail non validées d'un exercice (ordre `order`) avec la suggestion :
 * charge cible (si connue), répétitions cibles, `target_*` et `equipment_id`. Ajuste le nombre de séries de travail
 * non validées à `work_sets` si `resize` (exercice tout juste ajouté).
 */
export function applySuggestion(
  sets: ReadonlyArray<WorkoutSet>,
  order: number,
  s: CoachSuggestion,
  opts: { resize?: boolean; makeId?: () => string } = {},
): WorkoutSet[] {
  const block = normalizeSets(sets).filter((x) => x.exercise_order === order);
  if (block.length === 0) return normalizeSets(sets);
  const warm = block.filter((x) => x.is_warmup);
  let working = block.filter((x) => !x.is_warmup);
  if (opts.resize && opts.makeId) {
    const target = Math.max(1, s.target.work_sets);
    const ref = working[working.length - 1] ?? block[block.length - 1]!;
    while (working.length < target) {
      working = [...working, { ...ref, id: opts.makeId(), done: false, completed_at: null, is_warmup: false }];
    }
    while (working.length > target) {
      let idx = -1;
      for (let k = working.length - 1; k >= 0; k--) if (!working[k]!.done) { idx = k; break; }
      if (idx < 0) break;
      working = working.filter((_, k) => k !== idx);
    }
  }
  const patched = working.map((w, idx) => {
    if (w.done) return w;
    if (s.measure === 'time') {
      // Exercice au temps (phase 18) : durée cible, jamais de charge.
      const list = s.durations_s ?? [];
      const d = list[idx] ?? list[list.length - 1] ?? w.target_duration_s ?? w.duration_s ?? s.duration_range?.min_s ?? null;
      return { ...w, reps: null, weight_kg: null, target_reps: null, target_weight_kg: null, duration_s: d, target_duration_s: d, equipment_id: null };
    }
    const reps = s.reps[idx] ?? s.reps[s.reps.length - 1] ?? w.reps;
    return {
      ...w,
      reps: reps ?? null,
      // Poids du corps sans lest : on laisse la charge vide (« poids du corps »).
      weight_kg: s.weight_kg === null || s.weight_kg === 0 ? w.weight_kg : s.weight_kg,
      target_reps: reps ?? null,
      target_weight_kg: s.weight_kg,
      equipment_id: s.equipment_id,
    };
  });
  const warmPatched = warm.map((x) => (x.done ? x : { ...x, equipment_id: s.equipment_id }));
  const newBlock = [...warmPatched, ...patched].map((x, k) => ({ ...x, exercise_order: order, set_index: k }));
  return normalizeSets([...sets.filter((x) => x.exercise_order !== order), ...newBlock]);
}

// ───────────── Récapitulatif : progrès et prochaines cibles ─────────────

export interface ExerciseOutcome {
  /** Séries de travail faites (charge × reps). */
  done: Array<{ reps: number; weight_kg: number | null }>;
  /** Progrès réalisé par rapport à la dernière fois (null : rien à comparer). */
  progress: string | null;
  /** Prochaine cible (null : aucune série de travail faite). */
  next: CoachSuggestion | null;
}

/**
 * Bilan d'un exercice en fin de séance : progrès (charge ou répétitions par rapport à la dernière fois) et prochaine
 * cible calculée par la double progression à partir de cette séance.
 */
export function exerciseOutcome(args: {
  exercise_id: string;
  sets: ReadonlyArray<WorkoutSet>;
  suggestion?: CoachSuggestion | null;
  last?: LastPerformance | null;
  catalog_equipment?: string | null;
  equipment: ReadonlyArray<GymEquipment>;
  reps_text?: string | null;
  workout_id: string;
  date: string;
  /** Phase 18 : exercice au temps / sans charge. */
  measure?: ExerciseMeasure;
  loadable?: boolean;
}): ExerciseOutcome {
  if (args.measure === 'time' || args.loadable === false) return gentleOutcome(args);
  const done = args.sets
    .filter((s) => s.done && !s.is_warmup && s.reps !== null && s.reps > 0)
    .map((s) => ({ reps: s.reps!, weight_kg: s.weight_kg }));
  if (done.length === 0) return { done, progress: null, next: null };
  const eqId = args.sets.find((s) => s.equipment_id != null)?.equipment_id ?? args.suggestion?.equipment_id ?? null;
  const equipment = eqId != null ? (args.equipment.find((e) => e.id === eqId) ?? null) : null;
  const target = args.suggestion?.target;
  const prev = args.suggestion?.last
    ? [{ workout_id: args.suggestion.last.workout_id, date: args.suggestion.last.date, sets: args.suggestion.last.sets.filter((x) => x.reps > 0) }]
    : historyFromLast(args.last);
  const current: CoachHistorySession = { workout_id: args.workout_id, date: args.date, sets: done };
  const parsed = args.reps_text ? parseRepRange(args.reps_text) : null;
  const range = target ?? parsed ?? defaultRepRange('general');
  const next = suggestNext({
    exercise_id: args.exercise_id,
    catalog_equipment: args.catalog_equipment ?? null,
    equipment: equipment ? configOf(equipment) : null,
    equipment_id: equipment?.id ?? null,
    target: {
      rep_min: range.rep_min,
      rep_max: range.rep_max,
      work_sets: target?.work_sets ?? done.length,
      source: target?.source ?? (parsed ? 'template' : 'goal'),
    },
    history: [...prev.filter((h) => h.sets.length > 0), current],
    history_match: equipment ? 'equipment' : 'exercise',
  });

  let progress: string | null = null;
  const before = prev[prev.length - 1];
  if (before && before.sets.length) {
    const topNow = Math.max(...done.map((s) => s.weight_kg ?? 0));
    const topBefore = Math.max(...before.sets.map((s) => s.weight_kg ?? 0));
    const repsAt = (list: ReadonlyArray<{ reps: number; weight_kg: number | null }>, w: number) =>
      list.filter((s) => (s.weight_kg ?? 0) === w).reduce((t, s) => t + s.reps, 0);
    if (topNow > topBefore + 1e-6) progress = i18n.t('coach:outcome.heavier', { delta: weightDelta(r3(topNow - topBefore)) });
    else if (Math.abs(topNow - topBefore) < 1e-6) {
      const diff = repsAt(done, topNow) - repsAt(before.sets, topBefore);
      if (diff > 0) progress = i18n.t('coach:outcome.moreReps', { count: diff });
      else if (diff === 0) progress = i18n.t('coach:outcome.same');
      else progress = i18n.t('coach:outcome.fewerReps', { count: diff });
    } else progress = i18n.t('coach:outcome.lighter', { weight: kgText(topBefore) });
  }
  return { done, progress, next };
}

/** Bilan d'un exercice doux (sans charge) ou au temps : progrès en répétitions ou en durée, prochaine cible. */
function gentleOutcome(args: Parameters<typeof exerciseOutcome>[0]): ExerciseOutcome {
  const timed = args.measure === 'time';
  const sets = args.sets.filter((s) => s.done && !s.is_warmup && (timed ? (s.duration_s ?? 0) > 0 : (s.reps ?? 0) > 0));
  const done = sets.map((s) => (timed ? { reps: 0, weight_kg: null, duration_s: s.duration_s ?? 0 } : { reps: s.reps ?? 0, weight_kg: null }));
  if (done.length === 0) return { done: [], progress: null, next: null };
  const prev = historyFromLast(args.last);
  const parsed = args.reps_text ? parseRepRange(args.reps_text) : null;
  const target = args.suggestion?.target ?? parsed ?? defaultRepRange('general');
  const next = suggestNext({
    exercise_id: args.exercise_id,
    catalog_equipment: args.catalog_equipment ?? null,
    equipment: null,
    equipment_id: null,
    target: { rep_min: target.rep_min, rep_max: target.rep_max, work_sets: args.suggestion?.target.work_sets ?? done.length, source: args.suggestion?.target.source ?? 'goal' },
    history: [...prev, { workout_id: args.workout_id, date: args.date, sets: done }],
    history_match: 'exercise',
    measure: args.measure ?? 'reps',
    loadable: false,
    duration_range: args.suggestion?.duration_range ?? (args.reps_text ? parseDurationRange(args.reps_text) : null),
  });
  let progress: string | null = null;
  const before = prev[prev.length - 1];
  if (before && before.sets.length) {
    const sum = (list: ReadonlyArray<{ reps: number; duration_s?: number | null }>) => list.reduce((t, s) => t + (timed ? (s.duration_s ?? 0) : s.reps), 0);
    const diff = sum(done) - sum(before.sets);
    if (timed) progress = diff > 0 ? i18n.t('coach:outcome.moreTime', { seconds: diff }) : diff === 0 ? i18n.t('coach:outcome.same') : i18n.t('coach:outcome.lessTime', { seconds: -diff });
    else progress = diff > 0 ? i18n.t('coach:outcome.moreRepsGentle', { count: diff }) : diff === 0 ? i18n.t('coach:outcome.same') : i18n.t('coach:outcome.fewerReps', { count: diff });
  }
  return { done: done.map((d) => ({ reps: d.reps, weight_kg: null })), progress, next };
}

/** « La prochaine fois : 62,5 kg × 9, 8, 8 » (cible de chaque série de travail, comme l'historique). */
export function nextTargetText(s: CoachSuggestion): string {
  if (s.measure === 'time') return i18n.t('coach:next.time', { list: (s.durations_s ?? []).map((d) => `${d} s`).join(', ') });
  if (s.loadable === false) return i18n.t('coach:next.gentle', { reps: (s.reps.length ? s.reps : [s.target.rep_min]).join(', ') });
  const reps = (s.reps.length ? s.reps : [s.target.rep_min]).join(', ');
  return i18n.t(`coach:next.${targetKind(s)}`, { reps, weight: s.weight_kg !== null ? kgText(s.weight_kg) : '' });
}

export { plateLoading };
