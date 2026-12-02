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
  parseRepRange,
  pickEquipment,
  plateLoading,
  r3,
  suggestNext,
  type CoachHistorySession,
  type CoachTarget,
  type LoadSource,
} from '@shared/coach';
import { formatNumber } from './format';
import { normalizeSets } from './workoutLogic';

// ───────────── Formats ─────────────

/** « 62,5 » (Intl fr-CH, au gramme près, sans zéros inutiles). */
export const num = (v: number): string => formatNumber(v, 3);
/** « 62,5 kg ». */
export const kgText = (v: number): string => `${num(v)} kg`;

/** « 12, 12, 10 » ou « 3×12 » si toutes identiques. */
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
    const head = w0 === null || w0 === 0 ? 'Poids du corps' : kgText(w0);
    return `${head} × ${list.map(reps).join(', ')}`;
  }
  return list.map((s) => `${s.weight_kg === null ? 'PdC' : kgText(s.weight_kg)} × ${reps(s)}`).join(', ');
}

// ───────────── Libellés ─────────────

export const KIND_LABELS: Record<GymEquipmentKind, string> = {
  dumbbells: 'Haltères',
  barbell: 'Barre et disques',
  machine: 'Machine / poulie',
  kettlebells: 'Kettlebells',
  bands: 'Élastiques',
  bodyweight: 'Poids du corps',
};

export const KIND_ORDER: GymEquipmentKind[] = ['dumbbells', 'barbell', 'machine', 'kettlebells', 'bands', 'bodyweight'];

export const FOCUS_LABELS: Record<CoachFocus | 'auto', string> = {
  auto: 'Automatique',
  full: 'Tout le corps',
  upper: 'Haut du corps',
  lower: 'Bas du corps',
  push: 'Poussée',
  pull: 'Tirage',
  legs: 'Jambes',
};

/** Clés de muscles acceptées par le serveur (`avoid_muscles`) et leurs libellés. */
export const MUSCLES: ReadonlyArray<{ key: string; label: string }> = [
  { key: 'chest', label: 'Pectoraux' },
  { key: 'shoulders', label: 'Épaules' },
  { key: 'triceps', label: 'Triceps' },
  { key: 'biceps', label: 'Biceps' },
  { key: 'forearms', label: 'Avant-bras' },
  { key: 'lats', label: 'Grand dorsal' },
  { key: 'middle back', label: 'Milieu du dos' },
  { key: 'lower back', label: 'Lombaires' },
  { key: 'traps', label: 'Trapèzes' },
  { key: 'neck', label: 'Nuque' },
  { key: 'abdominals', label: 'Abdominaux' },
  { key: 'quadriceps', label: 'Quadriceps' },
  { key: 'hamstrings', label: 'Ischio-jambiers' },
  { key: 'glutes', label: 'Fessiers' },
  { key: 'calves', label: 'Mollets' },
  { key: 'adductors', label: 'Adducteurs' },
  { key: 'abductors', label: 'Abducteurs' },
];
export const muscleLabel = (key: string): string => MUSCLES.find((m) => m.key === key)?.label ?? key;

const PATTERN_LABELS: Record<string, string> = {
  push: 'poussée',
  pull: 'tirage',
  legs: 'jambes',
  core: 'gainage',
  other: 'complément',
};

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
      return `Première fois : faites une série test avec une charge confortable pour ${pstr(q, 'min')} à ${pstr(q, 'max')} répétitions. Le coach calibrera ensuite.`;
    case 'first_time_bodyweight':
      return `Première fois : série test, visez ${pstr(q, 'min')} à ${pstr(q, 'max')} répétitions propres.`;
    case 'increase':
      return `Vous avez fait ${pstr(q, 'reps')} à ${pkg(q, 'from')} la dernière fois → on monte à ${pkg(q, 'to')} (+${pkg(q, 'delta')}).`;
    case 'add_rep':
      return `Dernière fois : ${pstr(q, 'reps')}. Même charge, +1 répétition sur la série ${pstr(q, 'set')} (${pstr(q, 'target')}).`;
    case 'big_jump':
      return `Toutes les séries au maximum, mais le palier suivant (${pkg(q, 'next')}) est un gros saut : visez d’abord ${pstr(q, 'ceiling')} répétitions à ${pkg(q, 'weight')}.`;
    case 'max_load':
      return `Charge maximale de cet équipement atteinte (${pkg(q, 'weight')}) : visez +1 répétition par série.`;
    case 'hard_session':
      return `Séance difficile la dernière fois (une série sous ${pstr(q, 'min')} répétitions) : on garde ${pkg(q, 'weight')}, visez au moins ${pstr(q, 'min')} répétitions.`;
    case 'bodyweight_variant':
      return `Toutes les séries au maximum (${pstr(q, 'reps')}) : +1 répétition par série, ou passez à une variante plus difficile.`;
    case 'band_next_level':
      return `Vous avez fait ${pstr(q, 'reps')} la dernière fois → passez à l’élastique plus résistant.`;
    case 'adjusted':
      return `${pkg(q, 'from')} n’est pas réalisable avec cet équipement : charge la plus proche ${pkg(q, 'to')}.`;
  }
}

/** « Pourquoi cet exercice » construit à partir de `why_keys` / `why_params`. */
export function whyText(keys: ReadonlyArray<CoachWhyKey>, params: Record<string, string | number>): string {
  const parts: string[] = [];
  for (const k of keys) {
    switch (k) {
      case 'program':
        parts.push(`Prévu dans « ${pstr(params, 'day')} » de votre programme.`);
        break;
      case 'replaced':
        parts.push(`Remplace « ${pstr(params, 'replaced')} » (matériel, douleur ou récupération).`);
        break;
      case 'compound': {
        const pat = String(params.pattern ?? '');
        parts.push(`Polyarticulaire (${PATTERN_LABELS[pat] ?? pat}) en début de séance.`);
        break;
      }
      case 'isolation': {
        const m = String(params.muscle ?? '');
        parts.push(`Isolation (${muscleLabel(m).toLowerCase()}) pour compléter.`);
        break;
      }
      case 'balance': {
        const pat = String(params.pattern ?? '');
        parts.push(`La ${PATTERN_LABELS[pat] ?? pat} est la moins travaillée cette semaine.`);
        break;
      }
      case 'practiced':
        parts.push('Déjà pratiqué : charges connues.');
        break;
      case 'stable':
        parts.push('Machine stable, adaptée au mode confort.');
        break;
    }
  }
  return parts.join(' ');
}

export type BadgeTone = 'up' | 'reps' | 'same' | 'first';

/** Badge du coach : « +2,5 kg », « +1 rép. », « même charge », « première fois : série test ». */
export function badgeFor(s: CoachSuggestion): { label: string; tone: BadgeTone } {
  switch (s.change) {
    case 'first_time':
      return { label: 'Première fois : série test', tone: 'first' };
    case 'increase':
      if (s.delta_kg !== null && s.delta_kg > 0) return { label: `+${kgText(s.delta_kg)}`, tone: 'up' };
      return { label: s.equipment_kind === 'bands' ? 'Élastique suivant' : 'Palier suivant', tone: 'up' };
    case 'reps': {
      const prev = s.last?.sets.filter((x) => x.reps > 0).map((x) => x.reps) ?? [];
      const gained = s.reps.reduce((t, r, i) => t + Math.max(0, r - (prev[i] ?? r)), 0);
      return { label: gained > 1 ? `+${gained} rép.` : '+1 rép.', tone: 'reps' };
    }
    case 'same':
      return { label: 'Même charge', tone: 'same' };
  }
}

/** Cible lisible : « 62,5 kg × 8, 8, 8 », « Charge à choisir × 12, 12 », « Poids du corps × 10, 10 ». */
export function targetText(s: Pick<CoachSuggestion, 'weight_kg' | 'reps' | 'equipment_kind' | 'change'>): string {
  // « 12, 12, 12 » (et non « 3 × 12 » : « Charge à choisir × 3 × 12 » était ambigu).
  const reps = s.reps.join(', ');
  if (s.weight_kg === null) {
    if (s.equipment_kind === 'bands') return `Élastique × ${reps}`;
    return `Charge à choisir × ${reps}`;
  }
  if (s.weight_kg === 0 && (s.equipment_kind === 'bodyweight' || s.equipment_kind === null)) return `Poids du corps × ${reps}`;
  return `${kgText(s.weight_kg)} × ${reps}`;
}

/** « Barre 20 kg + de chaque côté : 15 + 2,5 » (barre seule : « Barre seule (20 kg) »). */
export function plateText(l: PlateLoading): string {
  if (l.per_side_kg.length === 0) return `Barre seule (${kgText(l.bar_kg)})`;
  return `Barre ${kgText(l.bar_kg)} + de chaque côté : ${l.per_side_kg.map(num).join(' + ')}`;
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
  if (cfg.kind === 'bands') return cfg.levels.length ? cfg.levels.join(' – ') : 'Aucun niveau';
  const loads = availableLoads(cfg) ?? [];
  if (loads.length === 0) return 'Aucune charge';
  const shown = loads.length > max ? [...loads.slice(0, max - 1).map(num), '…', num(loads[loads.length - 1]!)] : loads.map(num);
  return `${shown.join(' – ')} kg (${loads.length} charge${loads.length > 1 ? 's' : ''})`;
}

/** Résumé court d'un équipement (liste du matériel). */
export function equipmentSummary(e: GymEquipmentConfig): string {
  switch (e.kind) {
    case 'dumbbells':
      return e.mode === 'fixed' ? `Haltères fixes · ${e.weights_kg.length} poids` : `Réglables · poignée ${kgText(e.handle_kg)}`;
    case 'barbell':
      return `Barre ${kgText(e.bar_kg)} · ${e.plates_kg.length} sorte${e.plates_kg.length > 1 ? 's' : ''} de disques`;
    case 'machine':
      return `Pas ${kgText(e.step_kg)} · ${num(e.min_kg)} à ${kgText(e.max_kg)}${e.micro_kg ? ` · micro ${kgText(e.micro_kg)}` : ''}`;
    case 'kettlebells':
      return `${e.weights_kg.length} kettlebell${e.weights_kg.length > 1 ? 's' : ''}`;
    case 'bands':
      return `${e.levels.length} niveau${e.levels.length > 1 ? 'x' : ''}`;
    case 'bodyweight':
      return e.added_weights_kg.length ? `Lests : ${e.added_weights_kg.map(num).join(', ')} kg` : 'Sans lest';
  }
}

export const defaultLocation = (locations: ReadonlyArray<GymLocation> | null | undefined): GymLocation | null =>
  locations?.find((l) => l.is_default) ?? locations?.[0] ?? null;

// ───────────── Suggestions locales (hors ligne) ─────────────

/** Historique du coach à partir de la dernière performance connue (séries de travail faites). */
export function historyFromLast(last: LastPerformance | null | undefined): CoachHistorySession[] {
  if (!last) return [];
  const sets = last.sets
    .filter((s) => !s.is_warmup && s.reps !== null && s.reps > 0)
    .map((s) => ({ reps: s.reps!, weight_kg: s.weight_kg }));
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
}): ExerciseOutcome {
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
    if (topNow > topBefore + 1e-6) progress = `+${kgText(r3(topNow - topBefore))} par rapport à la dernière fois`;
    else if (Math.abs(topNow - topBefore) < 1e-6) {
      const diff = repsAt(done, topNow) - repsAt(before.sets, topBefore);
      if (diff > 0) progress = `+${diff} rép. à la même charge`;
      else if (diff === 0) progress = 'Même performance que la dernière fois';
      else progress = `${diff} rép. par rapport à la dernière fois`;
    } else progress = `Charge plus légère que la dernière fois (${kgText(topBefore)})`;
  }
  return { done, progress, next };
}

/** « La prochaine fois : 62,5 kg × 9, 8, 8 » (cible de chaque série de travail, comme l'historique). */
export function nextTargetText(s: CoachSuggestion): string {
  const reps = (s.reps.length ? s.reps : [s.target.rep_min]).join(', ');
  if (s.weight_kg === null) return `La prochaine fois : ${s.equipment_kind === 'bands' ? 'élastique suivant' : 'charge à choisir'} × ${reps}`;
  if (s.weight_kg === 0 && (s.equipment_kind === 'bodyweight' || s.equipment_kind === null)) return `La prochaine fois : poids du corps × ${reps}`;
  return `La prochaine fois : ${kgText(s.weight_kg)} × ${reps}`;
}

export { plateLoading };
