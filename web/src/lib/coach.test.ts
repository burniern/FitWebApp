import { describe, expect, it } from 'vitest';
import type { CoachSuggestion, GymEquipment, GymEquipmentConfig, LastPerformance, WorkoutSet } from '@shared/types';
import {
  applySuggestion,
  badgeFor,
  exerciseOutcome,
  loadSourceFor,
  loadsPreview,
  localSuggestion,
  nextTargetText,
  plateText,
  reasonText,
  seriesText,
  stepDown,
  stepUp,
  targetText,
  whyText,
} from './coach';
import { plateLoading } from '@shared/coach';

const T = '2026-12-01T10:00:00.000Z';
const eq = (id: number, cfg: GymEquipmentConfig, exerciseIds: string[] = []): GymEquipment => ({
  id,
  location_id: 1,
  name: `E${id}`,
  exercise_ids: exerciseIds,
  created_at: T,
  updated_at: T,
  ...cfg,
});

const DUMBBELLS = eq(1, { kind: 'dumbbells', mode: 'fixed', weights_kg: [2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24] });
const MACHINE = eq(2, { kind: 'machine', step_kg: 7, min_kg: 7, max_kg: 98, micro_kg: null }, ['Leg_Press']);
const BAR = eq(3, { kind: 'barbell', bar_kg: 20, plates_kg: [{ kg: 20, pairs: 2 }, { kg: 10, pairs: 1 }, { kg: 5, pairs: 1 }, { kg: 2.5, pairs: 1 }, { kg: 1.25, pairs: 1 }] });

const last = (sets: Array<[number, number | null]>, equipment_id: number | null = null): LastPerformance => ({
  workout_id: 'w0',
  date: '2026-11-28T10:00:00.000Z',
  sets: sets.map(([reps, weight_kg]) => ({ reps, weight_kg, is_warmup: false, equipment_id })),
});

describe('sauts de charge selon le matériel', () => {
  it('haltères fixes : palier suivant / précédent de la liste (2 kg)', () => {
    const src = loadSourceFor(DUMBBELLS, 'dumbbell');
    expect(stepUp(20, src)).toBe(22);
    expect(stepDown(20, src)).toBe(18);
    expect(stepUp(24, src)).toBeNull();
    expect(stepDown(2, src)).toBeNull();
    expect(stepUp(null, src)).toBe(2);
    expect(stepUp(21, src)).toBe(22); // charge hors liste → palier disponible suivant
  });

  it('machine au pas de 7 kg', () => {
    const src = loadSourceFor(MACHINE, 'machine');
    expect(stepUp(35, src)).toBe(42);
    expect(stepDown(35, src)).toBe(28);
    expect(stepUp(98, src)).toBeNull();
  });

  it('sans matériel configuré : pas standard (barre 2,5 kg)', () => {
    const src = loadSourceFor(null, 'barbell');
    expect(stepUp(60, src)).toBe(62.5);
    expect(stepDown(60, src)).toBe(57.5);
    expect(stepDown(0, src)).toBeNull();
  });

  it('barre : plus petite combinaison de disques réalisable', () => {
    const src = loadSourceFor(BAR, 'barbell');
    expect(stepUp(60, src)).toBe(62.5);
    expect(plateText(plateLoading(62.5, 20, BAR.kind === 'barbell' ? BAR.plates_kg : []))).toBe('Barre 20 kg + de chaque côté : 20 + 1,25');
    expect(plateText(plateLoading(20, 20, []))).toBe('Barre seule (20 kg)');
  });

  it('aperçu des charges disponibles', () => {
    expect(loadsPreview({ kind: 'machine', step_kg: 7, min_kg: 7, max_kg: 28 })).toBe('7 – 14 – 21 – 28 kg (4 charges)');
    expect(loadsPreview({ kind: 'dumbbells', mode: 'fixed', weights_kg: [2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24] }, 5)).toBe('2 – 4 – 6 – 8 – … – 24 kg (12 charges)');
    expect(loadsPreview({ kind: 'bands', levels: ['Légère', 'Forte'] })).toBe('Légère – Forte');
  });
});

describe('suggestions locales (hors ligne)', () => {
  it('toutes les séries au max → palier suivant des haltères, libellés construits depuis reason_params', () => {
    const s = localSuggestion({
      exercise_id: 'Dumbbell_Curl',
      catalog_equipment: 'dumbbell',
      equipment: [DUMBBELLS],
      last: last([[12, 20], [12, 20], [12, 20]]),
      reps_text: '8-12',
      work_sets: 3,
    });
    expect(s).toMatchObject({ change: 'increase', weight_kg: 22, reps: [8, 8, 8], equipment_id: 1, delta_kg: 2 });
    expect(badgeFor(s)).toEqual({ label: '+2 kg', tone: 'up' });
    expect(reasonText(s)).toBe('Vous avez fait 3×12 à 20 kg la dernière fois → on monte à 22 kg (+2 kg).');
    expect(targetText(s)).toBe('22 kg × 8, 8, 8');
  });

  it('saut de charge trop grand (12 → 14 kg) : d’abord des répétitions en plus', () => {
    const s = localSuggestion({ exercise_id: 'c', catalog_equipment: 'dumbbell', equipment: [DUMBBELLS], last: last([[12, 12], [12, 12], [12, 12]]), reps_text: '8-12' });
    expect(s).toMatchObject({ change: 'reps', reason: 'big_jump', weight_kg: 12, reps: [13, 13, 13], big_jump: true });
    expect(badgeFor(s).label).toBe('+3 rép.');
    expect(reasonText(s)).toContain('le palier suivant (14 kg) est un gros saut : visez d’abord 14 répétitions à 12 kg');
  });

  it('machine liée à l’exercice : même charge, +1 rép.', () => {
    const s = localSuggestion({ exercise_id: 'Leg_Press', catalog_equipment: 'machine', equipment: [DUMBBELLS, MACHINE], last: last([[10, 70], [9, 70]]), reps_text: '8-12', work_sets: 2 });
    expect(s).toMatchObject({ equipment_id: 2, weight_kg: 70, reps: [11, 9], change: 'reps', reason: 'add_rep' });
    expect(badgeFor(s).label).toBe('+1 rép.');
    expect(reasonText(s)).toContain('+1 répétition sur la série 1 (11)');
  });

  it('première fois : série test', () => {
    const s = localSuggestion({ exercise_id: 'x', catalog_equipment: 'barbell', equipment: [], last: null });
    expect(s).toMatchObject({ change: 'first_time', test_set: true, weight_kg: null, reps: [8, 8, 8], default_steps: true });
    expect(badgeFor(s).label).toBe('Première fois : série test');
    expect(reasonText(s)).toContain('série test');
  });

  it('exercice inconnu (hors ligne, sans fiche) : pas standard, pas de « poids du corps »', () => {
    const s = localSuggestion({ exercise_id: 'x', catalog_equipment: undefined, equipment: [], last: null, reps_text: '5' });
    expect(s.weight_kg).toBeNull();
    expect(s.reps).toEqual([5, 5, 5]);
  });
});

describe('libellés « pourquoi »', () => {
  it('construits à partir de why_keys / why_params', () => {
    expect(whyText(['compound', 'practiced'], { pattern: 'push' })).toBe('Polyarticulaire (poussée) en début de séance. Déjà pratiqué : charges connues.');
    expect(whyText(['isolation'], { muscle: 'biceps' })).toBe('Isolation (biceps) pour compléter.');
    expect(whyText(['program'], { day: 'Jour A' })).toBe('Prévu dans « Jour A » de votre programme.');
  });
});

const set = (o: Partial<WorkoutSet>): WorkoutSet => ({
  id: Math.random().toString(36).slice(2),
  exercise_id: 'bench',
  exercise_order: 0,
  set_index: 0,
  reps: null,
  weight_kg: null,
  rest_s: 90,
  done: false,
  is_warmup: false,
  completed_at: null,
  ...o,
});

describe('application aux séries', () => {
  const sg = localSuggestion({ exercise_id: 'bench', catalog_equipment: 'barbell', equipment: [BAR], last: last([[12, 60], [12, 60], [12, 60]]), reps_text: '8-12' });

  it('pré-remplit charge, reps, cibles et équipement des séries non validées', () => {
    const sets = [set({ set_index: 0, done: true, reps: 12, weight_kg: 60 }), set({ set_index: 1 }), set({ set_index: 2 })];
    const out = applySuggestion(sets, 0, sg);
    expect(out[0]).toMatchObject({ done: true, reps: 12, weight_kg: 60 });
    expect(out.slice(1).map((s) => [s.weight_kg, s.reps, s.target_weight_kg, s.target_reps, s.equipment_id])).toEqual([
      [62.5, 8, 62.5, 8, 3],
      [62.5, 8, 62.5, 8, 3],
    ]);
  });

  it('ajuste le nombre de séries d’un exercice ajouté', () => {
    let n = 0;
    const out = applySuggestion([set({}), set({ set_index: 1 }), set({ set_index: 2 }), set({ set_index: 3 })], 0, { ...sg, target: { ...sg.target, work_sets: 2 }, reps: [8, 8] }, { resize: true, makeId: () => `n${n++}` });
    expect(out).toHaveLength(2);
    const grown = applySuggestion([set({})], 0, sg, { resize: true, makeId: () => `n${n++}` });
    expect(grown.map((s) => s.set_index)).toEqual([0, 1, 2]);
  });
});

describe('récapitulatif', () => {
  it('progrès et prochaine cible : 3 × 12 à 60 kg (fourchette 8-12) → 62,5 kg × 8', () => {
    const suggestion: CoachSuggestion = localSuggestion({ exercise_id: 'bench', catalog_equipment: 'barbell', equipment: [BAR], last: last([[11, 60], [10, 60], [10, 60]], 3), reps_text: '8-12' });
    const sets = [12, 12, 12].map((reps, i) => set({ set_index: i, reps, weight_kg: 60, done: true, equipment_id: 3 }));
    const o = exerciseOutcome({ exercise_id: 'bench', sets, suggestion, equipment: [BAR], catalog_equipment: 'barbell', workout_id: 'w1', date: T });
    expect(o.progress).toBe('+5 rép. à la même charge');
    expect(o.next).toMatchObject({ weight_kg: 62.5, reps: [8, 8, 8] });
    expect(nextTargetText(o.next!)).toBe('La prochaine fois : 62,5 kg × 8, 8, 8');
  });

  it('aucune série faite : pas de cible', () => {
    expect(exerciseOutcome({ exercise_id: 'b', sets: [set({})], equipment: [], workout_id: 'w', date: T }).next).toBeNull();
  });

  it('historique « charge × répétitions »', () => {
    expect(seriesText([{ reps: 12, weight_kg: 60 }, { reps: 12, weight_kg: 60 }, { reps: 10, weight_kg: 60 }])).toBe('60 kg × 12, 12, 10');
    expect(seriesText([{ reps: 10, weight_kg: null }])).toBe('Poids du corps × 10');
  });
});
