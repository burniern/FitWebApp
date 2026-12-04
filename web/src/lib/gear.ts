/**
 * Formulaires « Mon matériel » (docs/COACH.md §3) : brouillon d'équipement, valeurs par défaut sensées,
 * validation et conversion vers `GymEquipmentInput`. Logique pure, testée.
 */
import type { GymEquipment, GymEquipmentConfig, GymEquipmentInput, GymEquipmentKind, PlatePair } from '@shared/types';
import { r3, rangeWeights } from '@shared/coach';
import i18n from '../i18n';
import { weightText } from './weight';

export interface PlateDraft {
  kg: number | null;
  pairs: number | null;
}

export interface EquipmentDraft {
  id: number | null;
  kind: GymEquipmentKind;
  name: string;
  dumbbellMode: 'fixed' | 'adjustable';
  /** Haltères fixes, kettlebells, lests du poids du corps. */
  weights: number[];
  from: number | null;
  to: number | null;
  step: number | null;
  handle: number | null;
  bar: number | null;
  plates: PlateDraft[];
  machineStep: number | null;
  machineMin: number | null;
  machineMax: number | null;
  micro: number | null;
  levels: string[];
  exerciseIds: string[];
}

/** Nom proposé pour un nouvel équipement (langue courante ; enregistré tel quel, modifiable). */
export const defaultName = (kind: GymEquipmentKind): string => i18n.t(`coach:gear.defaultNames.${kind}`);

/** Choix rapides du poids de barre : olympique, femme, EZ. */
export const BAR_PRESETS: ReadonlyArray<{ kg: number; key: 'olympic' | 'women' | 'ez' }> = [
  { kg: 20, key: 'olympic' },
  { kg: 15, key: 'women' },
  { kg: 10, key: 'ez' },
];
/** « Olympique 20 kg » (unité de l'utilisateur). */
export const barPresetLabel = (b: { kg: number; key: 'olympic' | 'women' | 'ez' }): string =>
  i18n.t(`coach:gear.barPresets.${b.key}`, { weight: weightText(b.kg) });

export const DEFAULT_BAR_PLATES: PlatePair[] = [
  { kg: 20, pairs: 2 },
  { kg: 10, pairs: 2 },
  { kg: 5, pairs: 2 },
  { kg: 2.5, pairs: 2 },
  { kg: 1.25, pairs: 2 },
];
export const DEFAULT_DUMBBELL_PLATES: PlatePair[] = [
  { kg: 5, pairs: 2 },
  { kg: 2.5, pairs: 2 },
  { kg: 1.25, pairs: 2 },
];

const sortUniq = (xs: number[]): number[] => [...new Set(xs.filter((x) => Number.isFinite(x) && x > 0).map(r3))].sort((a, b) => a - b);

export function newDraft(kind: GymEquipmentKind): EquipmentDraft {
  const base: EquipmentDraft = {
    id: null,
    kind,
    name: defaultName(kind),
    dumbbellMode: 'fixed',
    weights: [],
    from: 2,
    to: 30,
    step: 2,
    handle: 2,
    bar: 20,
    plates: [],
    machineStep: 5,
    machineMin: 5,
    machineMax: 100,
    micro: null,
    levels: [],
    exerciseIds: [],
  };
  switch (kind) {
    case 'dumbbells':
      return { ...base, weights: rangeWeights(2, 30, 2), plates: DEFAULT_DUMBBELL_PLATES.map((p) => ({ ...p })) };
    case 'barbell':
      return { ...base, plates: DEFAULT_BAR_PLATES.map((p) => ({ ...p })) };
    case 'kettlebells':
      return { ...base, weights: [8, 12, 16, 20, 24] };
    case 'bands':
      return { ...base, levels: [i18n.t('coach:gear.bandLevels.light'), i18n.t('coach:gear.bandLevels.medium'), i18n.t('coach:gear.bandLevels.heavy')] };
    default:
      return base;
  }
}

export function draftFromEquipment(e: GymEquipment): EquipmentDraft {
  const d = { ...newDraft(e.kind), id: e.id, name: e.name, exerciseIds: [...e.exercise_ids], weights: [] as number[], plates: [] as PlateDraft[] };
  switch (e.kind) {
    case 'dumbbells':
      if (e.mode === 'fixed') {
        const w = sortUniq(e.weights_kg);
        return { ...d, dumbbellMode: 'fixed', weights: w, from: w[0] ?? 2, to: w[w.length - 1] ?? 30, step: w.length > 1 ? r3(w[1]! - w[0]!) : 2 };
      }
      return { ...d, dumbbellMode: 'adjustable', handle: e.handle_kg, plates: e.plates_kg.map((p) => ({ ...p })) };
    case 'barbell':
      return { ...d, bar: e.bar_kg, plates: e.plates_kg.map((p) => ({ ...p })) };
    case 'machine':
      return { ...d, machineStep: e.step_kg, machineMin: e.min_kg, machineMax: e.max_kg, micro: e.micro_kg ?? null };
    case 'kettlebells':
      return { ...d, weights: sortUniq(e.weights_kg) };
    case 'bands':
      return { ...d, levels: [...e.levels] };
    case 'bodyweight':
      return { ...d, weights: sortUniq(e.added_weights_kg) };
  }
}

/** Générateur d'haltères : « de X à Y kg par Z kg » (liste vide si les valeurs sont invalides). */
export function generateWeights(from: number | null, to: number | null, step: number | null): number[] {
  if (from === null || to === null || step === null) return [];
  return rangeWeights(from, to, step);
}

export const addWeight = (list: number[], kg: number | null): number[] => (kg !== null && kg > 0 ? sortUniq([...list, kg]) : list);
export const removeWeight = (list: number[], kg: number): number[] => list.filter((w) => Math.abs(w - kg) > 1e-6);

function platesOf(plates: PlateDraft[]): PlatePair[] | string {
  const out: PlatePair[] = [];
  for (const p of plates) {
    if (p.kg === null && p.pairs === null) continue;
    if (p.kg === null || !(p.kg > 0)) return i18n.t('coach:gear.errors.plateWeight');
    if (p.pairs === null || !Number.isInteger(p.pairs) || p.pairs < 1 || p.pairs > 20) return i18n.t('coach:gear.errors.platePairs');
    out.push({ kg: r3(p.kg), pairs: p.pairs });
  }
  if (out.length > 20) return i18n.t('coach:gear.errors.plateKinds');
  return out;
}

/** Réglages valides du brouillon, ou message d'erreur. */
export function draftConfig(d: EquipmentDraft): GymEquipmentConfig | string {
  switch (d.kind) {
    case 'dumbbells': {
      if (d.dumbbellMode === 'fixed') {
        const w = sortUniq(d.weights);
        if (w.length === 0) return i18n.t('coach:gear.errors.dumbbellNone');
        if (w.length > 100) return i18n.t('coach:gear.errors.dumbbellMax');
        return { kind: 'dumbbells', mode: 'fixed', weights_kg: w };
      }
      if (d.handle === null || d.handle < 0 || d.handle > 50) return i18n.t('coach:gear.errors.handle', { max: weightText(50) });
      const plates = platesOf(d.plates);
      if (typeof plates === 'string') return plates;
      return { kind: 'dumbbells', mode: 'adjustable', handle_kg: r3(d.handle), plates_kg: plates };
    }
    case 'barbell': {
      if (d.bar === null || d.bar < 0 || d.bar > 50) return i18n.t('coach:gear.errors.bar', { max: weightText(50) });
      const plates = platesOf(d.plates);
      if (typeof plates === 'string') return plates;
      return { kind: 'barbell', bar_kg: r3(d.bar), plates_kg: plates };
    }
    case 'machine': {
      if (d.machineStep === null || !(d.machineStep > 0)) return i18n.t('coach:gear.errors.machineStep', { example: weightText(5) });
      if (d.machineMin === null || d.machineMin < 0) return i18n.t('coach:gear.errors.machineMin');
      if (d.machineMax === null || d.machineMax < d.machineMin) return i18n.t('coach:gear.errors.machineMax');
      if ((d.machineMax - d.machineMin) / d.machineStep > 2000) return i18n.t('coach:gear.errors.machineRange');
      if (d.micro !== null && (d.micro < 0.25 || d.micro > 10)) return i18n.t('coach:gear.errors.micro', { min: weightText(0.25), max: weightText(10) });
      return { kind: 'machine', step_kg: r3(d.machineStep), min_kg: r3(d.machineMin), max_kg: r3(d.machineMax), micro_kg: d.micro !== null ? r3(d.micro) : null };
    }
    case 'kettlebells': {
      const w = sortUniq(d.weights);
      if (w.length === 0) return i18n.t('coach:gear.errors.kettlebellNone');
      return { kind: 'kettlebells', weights_kg: w };
    }
    case 'bands': {
      const levels = d.levels.map((l) => l.trim()).filter(Boolean);
      if (levels.length === 0) return i18n.t('coach:gear.errors.bandNone');
      return { kind: 'bands', levels };
    }
    case 'bodyweight':
      return { kind: 'bodyweight', added_weights_kg: sortUniq(d.weights) };
  }
}

/** Corps de `POST/PUT /api/coach/equipment`, ou message d'erreur. */
export function draftToInput(d: EquipmentDraft, locationId: number): GymEquipmentInput | string {
  const name = d.name.trim();
  if (!name) return i18n.t('coach:gear.errors.name');
  const cfg = draftConfig(d);
  if (typeof cfg === 'string') return cfg;
  return { ...cfg, location_id: locationId, name: name.slice(0, 80) };
}

/** Liens à créer / supprimer pour passer des exercices associés actuels à la nouvelle liste. */
export function linkDiff(
  current: ReadonlyArray<{ id: number; exercise_id: string }>,
  wanted: ReadonlyArray<string>,
): { create: string[]; remove: number[] } {
  const have = new Set(current.map((l) => l.exercise_id));
  const want = new Set(wanted);
  return {
    create: [...want].filter((id) => !have.has(id)),
    remove: current.filter((l) => !want.has(l.exercise_id)).map((l) => l.id),
  };
}
