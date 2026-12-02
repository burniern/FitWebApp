import { describe, expect, it } from 'vitest';
import {
  adaptProgramDay,
  availableLoads,
  barbellLoads,
  catalogEquipmentFor,
  composeSession,
  defaultLoadSource,
  defaultRepRange,
  defaultSets,
  detectStagnation,
  effectiveMinutes,
  exerciseSeconds,
  floorLoad,
  fmtKg,
  isBigJump,
  isRiskyForComfort,
  kindForCatalog,
  MAX_SIDE_STATES,
  movementPattern,
  nextLoad,
  parseRepRange,
  pickEquipment,
  plateLoading,
  rangeWeights,
  recoveringMuscles,
  restSeconds,
  seededRandom,
  sideCombinations,
  snapLoad,
  suggestNext,
  warmupSets,
  type CoachCandidate,
  type CoachHistorySession,
  type ComposeInput,
  type SuggestInput,
} from './coach';
import type { GymEquipmentConfig } from './types';

const OLY_PLATES = [
  { kg: 20, pairs: 2 },
  { kg: 15, pairs: 1 },
  { kg: 10, pairs: 1 },
  { kg: 5, pairs: 1 },
  { kg: 2.5, pairs: 1 },
  { kg: 1.25, pairs: 1 },
];
const BARBELL: GymEquipmentConfig = { kind: 'barbell', bar_kg: 20, plates_kg: OLY_PLATES };
const DB_FIXED: GymEquipmentConfig = { kind: 'dumbbells', mode: 'fixed', weights_kg: rangeWeights(2, 30, 2) };
const MACHINE: GymEquipmentConfig = { kind: 'machine', step_kg: 5, min_kg: 5, max_kg: 100 };

// ───────────── Disques et charges ─────────────

describe('rangeWeights / fmtKg', () => {
  it('2 à 30 kg par 2 kg', () => {
    const w = rangeWeights(2, 30, 2);
    expect(w).toHaveLength(15);
    expect(w[0]).toBe(2);
    expect(w.at(-1)).toBe(30);
  });
  it('pas décimaux sans erreur flottante', () => {
    expect(rangeWeights(1, 2, 0.25)).toEqual([1, 1.25, 1.5, 1.75, 2]);
  });
  it('paramètres invalides → vide', () => {
    expect(rangeWeights(2, 1, 1)).toEqual([]);
    expect(rangeWeights(2, 10, 0)).toEqual([]);
  });
  it('format français', () => {
    expect(fmtKg(62.5)).toBe('62,5 kg');
    expect(fmtKg(60)).toBe('60 kg');
    expect(fmtKg(0.1 + 0.2)).toBe('0,3 kg');
  });
});

describe('sideCombinations / barbellLoads / plateLoading', () => {
  it('combinaisons d’un côté avec les paires disponibles', () => {
    const c = sideCombinations([
      { kg: 10, pairs: 1 },
      { kg: 5, pairs: 2 },
    ]);
    expect([...c.keys()].sort((a, b) => a - b)).toEqual([0, 5000, 10000, 15000, 20000]);
  });
  it('minimise le nombre de disques (10 plutôt que 5 + 5)', () => {
    const c = sideCombinations([
      { kg: 10, pairs: 1 },
      { kg: 5, pairs: 2 },
    ]);
    expect(c.get(10000)).toEqual([10]);
    expect(c.get(20000)).toEqual([10, 5, 5]);
  });
  it('respecte le nombre de paires (une seule paire de 2,5)', () => {
    const c = sideCombinations([{ kg: 2.5, pairs: 1 }]);
    expect([...c.keys()]).toEqual([0, 2500]);
  });
  it('fusionne les doublons de poids', () => {
    const c = sideCombinations([
      { kg: 5, pairs: 1 },
      { kg: 5, pairs: 1 },
    ]);
    expect(c.has(10000)).toBe(true);
  });
  it('ignore les disques invalides', () => {
    expect([...sideCombinations([{ kg: 0, pairs: 3 }, { kg: 5, pairs: 0 }]).keys()]).toEqual([0]);
  });
  it('barre olympique : barre seule, pas de 2,5 kg', () => {
    const loads = barbellLoads(20, OLY_PLATES);
    expect(loads[0]).toBe(20);
    expect(loads[1]).toBe(22.5);
    expect(loads).toContain(62.5);
    expect(loads.at(-1)).toBe(20 + 2 * (40 + 15 + 10 + 5 + 2.5 + 1.25));
  });
  it('plateLoading 62,5 kg = 20 + (20 + 1,25) par côté', () => {
    expect(plateLoading(62.5, 20, OLY_PLATES)).toEqual({ bar_kg: 20, per_side_kg: [20, 1.25], total_kg: 62.5, exact: true });
  });
  it('plateLoading 60 kg = 20 + 20 par côté', () => {
    expect(plateLoading(60, 20, OLY_PLATES).per_side_kg).toEqual([20]);
  });
  it('plateLoading 37,5 kg = 15 + 2,5 … non : 5 + 2,5 + 1,25 ? → combinaison exacte minimale', () => {
    const p = plateLoading(37.5, 20, OLY_PLATES);
    expect(p.exact).toBe(true);
    expect(p.per_side_kg.reduce((a, b) => a + b, 0)).toBe(8.75);
    expect(p.per_side_kg).toEqual([5, 2.5, 1.25]);
  });
  it('charge non réalisable → plus proche inférieure, exact = false', () => {
    const p = plateLoading(21, 20, OLY_PLATES);
    expect(p).toMatchObject({ total_kg: 20, exact: false, per_side_kg: [] });
  });
  it('sous le poids de la barre → barre seule', () => {
    expect(plateLoading(10, 20, OLY_PLATES)).toMatchObject({ total_kg: 20, exact: false });
  });
  it('paires multiples : nombre minimal de disques et jamais plus de paires que disponibles', () => {
    const plates = [
      { kg: 20, pairs: 7 },
      { kg: 15, pairs: 3 },
      { kg: 2.5, pairs: 5 },
    ];
    const c = sideCombinations(plates);
    for (const [g, combo] of c) {
      expect(Math.round(combo.reduce((a, b) => a + b, 0) * 1000)).toBe(g);
      for (const p of plates) expect(combo.filter((x) => x === p.kg).length).toBeLessThanOrEqual(p.pairs);
    }
    expect(c.get(140000)).toEqual([20, 20, 20, 20, 20, 20, 20]);
    expect(c.get(35000)).toEqual([20, 15]);
    expect(c.get(12500)).toEqual([2.5, 2.5, 2.5, 2.5, 2.5]);
    expect(c.has(197500)).toBe(true); // tout
    expect(c.has(200000)).toBe(false);
  });
  it('anti-DoS : 20 sortes × 20 paires de poids exotiques → borné et rapide', () => {
    const exotic = Array.from({ length: 20 }, (_, i) => ({ kg: Math.round((49.999 - i * 0.997 - 0.001 * i * i) * 1000) / 1000, pairs: 20 }));
    const tiny = Array.from({ length: 20 }, (_, i) => ({ kg: Math.round((0.25 + i * 0.014) * 1000) / 1000, pairs: 20 }));
    const t = Date.now();
    for (const plates of [exotic, tiny]) {
      const loads = barbellLoads(20, plates);
      expect(loads.length).toBeLessThanOrEqual(MAX_SIDE_STATES);
      expect(loads[0]).toBe(20);
      const p = plateLoading(100, 20, plates);
      expect(p.total_kg).toBeLessThanOrEqual(100);
      const next = nextLoad(60, { kind: 'barbell', bar_kg: 20, plates_kg: plates });
      expect(next === null || next > 60).toBe(true); // charges exotiques au-delà du plafond : simplement indisponibles
    }
    expect(Date.now() - t).toBeLessThan(2000);
  });
  it('au-delà du maximum → charge maximale', () => {
    const p = plateLoading(500, 20, OLY_PLATES);
    expect(p.total_kg).toBe(167.5);
    expect(p.exact).toBe(false);
  });
});

describe('availableLoads', () => {
  it('haltères fixes triés, sans doublon', () => {
    expect(availableLoads({ kind: 'dumbbells', mode: 'fixed', weights_kg: [10, 4, 4, 6] })).toEqual([4, 6, 10]);
  });
  it('haltère réglable : poignée + disques des deux côtés', () => {
    const loads = availableLoads({
      kind: 'dumbbells',
      mode: 'adjustable',
      handle_kg: 2,
      plates_kg: [
        { kg: 2.5, pairs: 2 },
        { kg: 1.25, pairs: 1 },
      ],
    });
    expect(loads).toEqual([2, 4.5, 7, 9.5, 12, 14.5]);
  });
  it('machine : min, pas, max', () => {
    expect(availableLoads({ kind: 'machine', step_kg: 7, min_kg: 7, max_kg: 35 })).toEqual([7, 14, 21, 28, 35]);
  });
  it('machine avec micro-plaque', () => {
    expect(availableLoads({ kind: 'machine', step_kg: 5, min_kg: 5, max_kg: 15, micro_kg: 2.5 })).toEqual([5, 7.5, 10, 12.5, 15]);
  });
  it('machine au pas invalide → minimum seul', () => {
    expect(availableLoads({ kind: 'machine', step_kg: 0, min_kg: 10, max_kg: 50 })).toEqual([10]);
  });
  it('kettlebells', () => {
    expect(availableLoads({ kind: 'kettlebells', weights_kg: [16, 8, 12] })).toEqual([8, 12, 16]);
  });
  it('poids du corps : 0 + lests', () => {
    expect(availableLoads({ kind: 'bodyweight', added_weights_kg: [10, 5] })).toEqual([0, 5, 10]);
  });
  it('élastiques et pas par défaut : pas de liste', () => {
    expect(availableLoads({ kind: 'bands', levels: ['léger'] })).toBeNull();
    expect(availableLoads({ kind: 'default', step_kg: 2, min_kg: 0 })).toBeNull();
  });
});

describe('nextLoad / snapLoad / floorLoad / isBigJump', () => {
  it('haltères : poids suivant de la liste', () => {
    expect(nextLoad(12, DB_FIXED)).toBe(14);
    expect(nextLoad(13, DB_FIXED)).toBe(14);
  });
  it('haltères : plus lourd atteint → null', () => {
    expect(nextLoad(30, DB_FIXED)).toBeNull();
  });
  it('barre : plus petite combinaison réalisable supérieure', () => {
    expect(nextLoad(60, BARBELL)).toBe(62.5);
    expect(nextLoad(20, { kind: 'barbell', bar_kg: 20, plates_kg: [{ kg: 5, pairs: 2 }] })).toBe(30);
  });
  it('machine : + pas', () => {
    expect(nextLoad(40, MACHINE)).toBe(45);
    expect(nextLoad(100, MACHINE)).toBeNull();
  });
  it('pas par défaut : + pas', () => {
    expect(nextLoad(17, { kind: 'default', step_kg: 2.5, min_kg: 0 })).toBe(19.5);
  });
  it('poids du corps sans lest : rien au-dessus', () => {
    expect(nextLoad(0, { kind: 'bodyweight', added_weights_kg: [] })).toBeNull();
    expect(nextLoad(0, { kind: 'bodyweight', added_weights_kg: [5] })).toBe(5);
  });
  it('snapLoad : plus grande charge ≤, sinon la plus petite', () => {
    expect(snapLoad(13, DB_FIXED)).toBe(12);
    expect(snapLoad(1, DB_FIXED)).toBe(2);
    expect(snapLoad(61, BARBELL)).toBe(60);
  });
  it('floorLoad pas par défaut : multiple du pas', () => {
    expect(floorLoad(31, { kind: 'default', step_kg: 2.5, min_kg: 0 })).toBe(30);
    expect(floorLoad(1, MACHINE)).toBeNull();
  });
  it('saut trop grand : > 10 %', () => {
    expect(isBigJump(20, 22.5)).toBe(true);
    expect(isBigJump(60, 62.5)).toBe(false);
  });
  it('critère relatif uniquement : +7 kg à 100 kg n’est pas un gros saut, +7 kg à 50 kg oui', () => {
    expect(isBigJump(100, 107)).toBe(false);
    expect(isBigJump(50, 57)).toBe(true);
  });
  it('depuis 0 (lest) : jamais un « gros saut »', () => {
    expect(isBigJump(0, 10)).toBe(false);
  });
});

describe('defaultLoadSource / kindForCatalog / catalogEquipmentFor / pickEquipment', () => {
  it('pas par défaut : barre 2,5, haltères 2, machines 5', () => {
    expect(defaultLoadSource('barbell')).toEqual({ kind: 'default', step_kg: 2.5, min_kg: 0 });
    expect(defaultLoadSource('dumbbell')).toEqual({ kind: 'default', step_kg: 2, min_kg: 0 });
    expect(defaultLoadSource('machine')).toEqual({ kind: 'default', step_kg: 5, min_kg: 0 });
    expect(defaultLoadSource('cable')).toEqual({ kind: 'default', step_kg: 5, min_kg: 0 });
  });
  it('poids du corps / élastiques', () => {
    expect(defaultLoadSource(null).kind).toBe('bodyweight');
    expect(defaultLoadSource('body only').kind).toBe('bodyweight');
    expect(defaultLoadSource('bands').kind).toBe('bands');
  });
  it('correspondance catalogue → type', () => {
    expect(kindForCatalog('e-z curl bar')).toBe('barbell');
    expect(kindForCatalog('cable')).toBe('machine');
    expect(kindForCatalog('foam roll')).toBeNull();
  });
  it('clés de matériel d’un lieu', () => {
    expect(catalogEquipmentFor([])).toBeNull();
    expect(catalogEquipmentFor(['dumbbells'])).toEqual(['body only', 'dumbbell']);
    expect(catalogEquipmentFor(['machine', 'barbell'])).toEqual(['barbell', 'body only', 'cable', 'e-z curl bar', 'machine']);
  });
  const eqs = [
    { id: 3, kind: 'machine' as const },
    { id: 1, kind: 'dumbbells' as const },
    { id: 2, kind: 'machine' as const },
  ];
  it('lien explicite prioritaire', () => {
    expect(pickEquipment('dumbbell', eqs, 3)?.id).toBe(3);
  });
  it('dernier équipement utilisé, puis type correspondant', () => {
    expect(pickEquipment('machine', eqs, null, 2)?.id).toBe(2);
    expect(pickEquipment('dumbbell', eqs)?.id).toBe(1);
  });
  it('plusieurs machines sans lien → aucune (pas par défaut)', () => {
    expect(pickEquipment('machine', eqs)).toBeNull();
  });
  it('lien vers un équipement absent du lieu ignoré', () => {
    expect(pickEquipment('dumbbell', eqs, 99)?.id).toBe(1);
  });
});

describe('fourchettes', () => {
  it('parseRepRange', () => {
    expect(parseRepRange('8-12')).toEqual({ rep_min: 8, rep_max: 12 });
    expect(parseRepRange('8–12')).toEqual({ rep_min: 8, rep_max: 12 });
    expect(parseRepRange('10 à 15')).toEqual({ rep_min: 10, rep_max: 15 });
    expect(parseRepRange('12-8')).toEqual({ rep_min: 8, rep_max: 12 });
    expect(parseRepRange('5')).toEqual({ rep_min: 5, rep_max: 5 });
    expect(parseRepRange('30 s')).toBeNull();
    expect(parseRepRange('0')).toBeNull();
  });
  it('par objectif et mode confort', () => {
    expect(defaultRepRange('strength')).toEqual({ rep_min: 4, rep_max: 6 });
    expect(defaultRepRange('strength', false, false)).toEqual({ rep_min: 8, rep_max: 12 });
    expect(defaultRepRange('hypertrophy')).toEqual({ rep_min: 8, rep_max: 12 });
    expect(defaultRepRange('fat_loss')).toEqual({ rep_min: 12, rep_max: 15 });
    expect(defaultRepRange('general', true)).toEqual({ rep_min: 10, rep_max: 15 });
  });
});

// ───────────── Double progression ─────────────

const session = (id: string, sets: Array<[number, number | null]>): CoachHistorySession => ({
  workout_id: id,
  date: `2026-11-${id.padStart(2, '0')}T08:00:00.000Z`,
  sets: sets.map(([reps, weight_kg]) => ({ reps, weight_kg })),
});
const base = (over: Partial<SuggestInput> = {}): SuggestInput => ({
  exercise_id: 'Barbell_Bench_Press_-_Medium_Grip',
  catalog_equipment: 'barbell',
  equipment: BARBELL,
  equipment_id: 7,
  target: { rep_min: 8, rep_max: 12, work_sets: 3, source: 'goal' },
  history: [],
  history_match: 'equipment',
  ...over,
});

describe('suggestNext — double progression', () => {
  it('toutes les séries au max → palier suivant, cible = min', () => {
    const s = suggestNext(base({ history: [session('1', [[12, 60], [12, 60], [12, 60]])] }));
    expect(s).toMatchObject({ change: 'increase', reason: 'increase', weight_kg: 62.5, reps: [8, 8, 8], delta_kg: 2.5, previous_weight_kg: 60 });
    expect(s.explanation).toBe('Vous avez fait 3×12 à 60 kg la dernière fois → on monte à 62,5 kg (+2,5 kg).');
    expect(s.plate_loading).toEqual({ bar_kg: 20, per_side_kg: [20, 1.25], total_kg: 62.5, exact: true });
    expect(s.next_weight_kg).toBe(65);
  });
  it('pas toutes au max → même charge, +1 rép. sur la première série sous le max', () => {
    const s = suggestNext(base({ history: [session('1', [[12, 60], [11, 60], [10, 60]])] }));
    expect(s).toMatchObject({ change: 'reps', reason: 'add_rep', weight_kg: 60, reps: [12, 12, 10], delta_kg: 0 });
    expect(s.explanation).toContain('série 2');
  });
  it('+1 sans dépasser le max', () => {
    const s = suggestNext(base({ history: [session('1', [[9, 60], [8, 60], [8, 60]])] }));
    expect(s.reps).toEqual([10, 8, 8]);
  });
  it('une série sous le min → même charge, séance difficile', () => {
    const s = suggestNext(base({ history: [session('1', [[10, 60], [8, 60], [6, 60]])] }));
    expect(s).toMatchObject({ change: 'same', reason: 'hard_session', hard_session: true, weight_kg: 60, reps: [10, 8, 8] });
  });
  it('jamais de baisse automatique', () => {
    const s = suggestNext(base({ history: [session('1', [[3, 80], [2, 80], [2, 80]])] }));
    expect(s.weight_kg).toBe(80);
  });
  it('moins de séries que prévu → pas de hausse', () => {
    const s = suggestNext(base({ history: [session('1', [[12, 60], [12, 60]])] }));
    expect(s.change).toBe('reps');
    expect(s.reps).toEqual([12, 12, 9]);
  });
  it('séries supplémentaires ignorées (seules les séries de travail prévues comptent)', () => {
    const s = suggestNext(base({ history: [session('1', [[12, 60], [12, 60], [12, 60], [6, 60]])] }));
    expect(s.change).toBe('increase');
  });
  it('séries de retour plus légères ignorées (charge de travail = charge max)', () => {
    const s = suggestNext(base({ history: [session('1', [[12, 60], [12, 60], [12, 60], [15, 40]])] }));
    expect(s.weight_kg).toBe(62.5);
  });
  it('utilise la dernière séance de l’historique', () => {
    const s = suggestNext(base({ history: [session('1', [[12, 50], [12, 50], [12, 50]]), session('2', [[8, 52.5], [8, 52.5], [8, 52.5]])] }));
    expect(s).toMatchObject({ weight_kg: 52.5, reps: [9, 8, 8], previous_weight_kg: 52.5 });
    expect(s.last?.workout_id).toBe('2');
  });
  it('saut trop grand (> 10 %) → +1/+2 rép. au-delà du max avant de monter', () => {
    const s = suggestNext(base({ equipment: DB_FIXED, catalog_equipment: 'dumbbell', history: [session('1', [[12, 10], [12, 10], [12, 10]])] }));
    expect(s).toMatchObject({ change: 'reps', reason: 'big_jump', big_jump: true, weight_kg: 10, reps: [13, 13, 13] });
    expect(s.reason_params).toMatchObject({ next: 12, ceiling: 14 });
  });
  it('saut trop grand : progression jusqu’à max + 2', () => {
    const s = suggestNext(base({ equipment: DB_FIXED, catalog_equipment: 'dumbbell', history: [session('1', [[13, 10], [13, 10], [12, 10]])] }));
    expect(s.reps).toEqual([14, 14, 13]);
  });
  it('saut trop grand : max + 2 atteint partout → on monte quand même', () => {
    const s = suggestNext(base({ equipment: DB_FIXED, catalog_equipment: 'dumbbell', history: [session('1', [[14, 10], [14, 10], [14, 10]])] }));
    expect(s).toMatchObject({ change: 'increase', weight_kg: 12, reps: [8, 8, 8], big_jump: true });
  });
  it('machine au pas de 7 kg : à 100 kg on monte (7 %), à 49 kg on ajoute d’abord des répétitions (14 %)', () => {
    const m: GymEquipmentConfig = { kind: 'machine', step_kg: 7, min_kg: 0, max_kg: 200 };
    const heavy = suggestNext(base({ equipment: m, catalog_equipment: 'machine', history: [session('1', [[12, 98], [12, 98], [12, 98]])] }));
    expect(heavy.change).toBe('increase');
    const light = suggestNext(base({ equipment: m, catalog_equipment: 'machine', history: [session('1', [[12, 49], [12, 49], [12, 49]])] }));
    expect(light.reason).toBe('big_jump');
  });
  it('charge maximale de l’équipement → +1 rép. par série', () => {
    const s = suggestNext(base({ equipment: DB_FIXED, catalog_equipment: 'dumbbell', history: [session('1', [[12, 30], [12, 30], [12, 30]])] }));
    expect(s).toMatchObject({ change: 'reps', reason: 'max_load', weight_kg: 30, reps: [13, 13, 13], next_weight_kg: null });
  });
  it('première fois (chargé) : série test, charge à choisir', () => {
    const s = suggestNext(base());
    expect(s).toMatchObject({ change: 'first_time', reason: 'first_time_loaded', test_set: true, weight_kg: null, reps: [8, 8, 8], history_match: 'none', last: null });
  });
  it('première fois au poids du corps : charge 0, série test', () => {
    const s = suggestNext(base({ equipment: null, catalog_equipment: 'body only', equipment_id: null }));
    expect(s).toMatchObject({ change: 'first_time', reason: 'first_time_bodyweight', weight_kg: 0, test_set: true });
  });
  it('historique sans charge (exercice chargé) → première fois', () => {
    const s = suggestNext(base({ history: [session('1', [[10, null]])] }));
    expect(s.change).toBe('first_time');
  });
  it('poids du corps : progression en répétitions', () => {
    const s = suggestNext(base({ equipment: null, equipment_id: null, catalog_equipment: 'body only', history: [session('1', [[10, null], [9, null], [8, 0]])] }));
    expect(s).toMatchObject({ change: 'reps', weight_kg: 0, reps: [11, 9, 8] });
    expect(s.explanation).toContain('poids du corps');
  });
  it('poids du corps au max sans lest → variante plus difficile', () => {
    const s = suggestNext(base({ equipment: null, equipment_id: null, catalog_equipment: 'body only', history: [session('1', [[12, 0], [12, 0], [12, 0]])] }));
    expect(s).toMatchObject({ change: 'reps', reason: 'bodyweight_variant', reps: [13, 13, 13] });
  });
  it('poids du corps au max avec lest → lestage', () => {
    const s = suggestNext(base({ equipment: { kind: 'bodyweight', added_weights_kg: [5, 10] }, catalog_equipment: 'body only', history: [session('1', [[12, 0], [12, 0], [12, 0]])] }));
    expect(s).toMatchObject({ change: 'increase', weight_kg: 5, reps: [8, 8, 8], big_jump: false });
  });
  it('élastiques au max → niveau suivant', () => {
    const s = suggestNext(base({ equipment: { kind: 'bands', levels: ['léger', 'moyen'] }, catalog_equipment: 'bands', history: [session('1', [[12, null], [12, null], [12, null]])] }));
    expect(s).toMatchObject({ change: 'increase', reason: 'band_next_level', weight_kg: null });
  });
  it('sans matériel configuré : pas par défaut signalé', () => {
    const s = suggestNext(base({ equipment: null, equipment_id: null, history: [session('1', [[12, 60], [12, 60], [12, 60]])] }));
    expect(s).toMatchObject({ default_steps: true, weight_kg: 62.5, equipment_id: null, plate_loading: null, history_match: 'equipment' });
  });
  it('charge précédente impossible avec l’équipement → charge réalisable la plus proche', () => {
    const s = suggestNext(base({ equipment: DB_FIXED, catalog_equipment: 'dumbbell', history_match: 'exercise', history: [session('1', [[10, 13], [10, 13], [10, 13]])] }));
    expect(s).toMatchObject({ change: 'same', reason: 'adjusted', weight_kg: 12, history_match: 'exercise' });
  });
  it('fourchette réduite à une valeur (« 5 »)', () => {
    const s = suggestNext(base({ target: { rep_min: 5, rep_max: 5, work_sets: 5, source: 'program' }, history: [session('1', [[5, 100], [5, 100], [5, 100], [5, 100], [5, 100]])] }));
    expect(s).toMatchObject({ change: 'increase', weight_kg: 102.5, reps: [5, 5, 5, 5, 5] });
  });
  it('déterministe', () => {
    const input = base({ history: [session('1', [[12, 60], [11, 60], [10, 60]])] });
    expect(suggestNext(input)).toEqual(suggestNext(input));
  });
});

describe('stagnation', () => {
  it('3 séances sans hausse de charge ni de répétitions → signalée', () => {
    const h = [session('1', [[10, 60], [10, 60], [9, 60]]), session('2', [[10, 60], [9, 60], [9, 60]]), session('3', [[10, 60], [10, 60], [9, 60]])];
    expect(detectStagnation(h)).toBe(true);
    const s = suggestNext(base({ history: h }));
    expect(s.stagnation).toBe(true);
    expect(s.weight_kg).toBe(60); // aucune modification automatique
  });
  it('total de répétitions en hausse → pas de stagnation', () => {
    const h = [session('1', [[10, 60], [10, 60], [9, 60]]), session('2', [[10, 60], [10, 60], [9, 60]]), session('3', [[10, 60], [10, 60], [10, 60]])];
    expect(detectStagnation(h)).toBe(false);
  });
  it('charge en hausse → pas de stagnation', () => {
    const h = [session('1', [[12, 60], [12, 60], [12, 60]]), session('2', [[8, 62.5], [8, 62.5], [8, 62.5]]), session('3', [[8, 62.5], [8, 62.5], [8, 62.5]])];
    expect(detectStagnation(h)).toBe(false);
  });
  it('moins de 3 séances → jamais', () => {
    expect(detectStagnation([session('1', [[10, 60]]), session('2', [[10, 60]])])).toBe(false);
  });
  it('seules les 3 dernières séances comptent', () => {
    const h = [session('1', [[5, 40]]), session('2', [[10, 60]]), session('3', [[10, 60]]), session('4', [[9, 60]])];
    expect(detectStagnation(h)).toBe(true);
  });
  it('baisse de charge → stagnation (pas de progrès)', () => {
    const h = [session('1', [[10, 60]]), session('2', [[12, 55]]), session('3', [[12, 55]])];
    expect(detectStagnation(h)).toBe(true);
  });
});

describe('warmupSets', () => {
  it('~50 % × 8 puis ~75 % × 4, charges réalisables', () => {
    expect(warmupSets(80, BARBELL)).toEqual([
      { weight_kg: 40, reps: 8 },
      { weight_kg: 60, reps: 4 },
    ]);
  });
  it('charge légère ou inconnue → aucun échauffement', () => {
    expect(warmupSets(15, BARBELL)).toEqual([]);
    expect(warmupSets(null, BARBELL)).toEqual([]);
  });
});

// ───────────── Composition ─────────────

const cand = (id: string, over: Partial<CoachCandidate>): CoachCandidate => ({
  id,
  name: id.replaceAll('_', ' '),
  equipment: 'barbell',
  mechanic: 'compound',
  force: 'push',
  level: 'beginner',
  category: 'strength',
  primary_muscles: ['chest'],
  secondary_muscles: [],
  practiced: false,
  in_programs: true,
  ...over,
});
const CATALOG: CoachCandidate[] = [
  cand('Barbell_Squat', { primary_muscles: ['quadriceps'], secondary_muscles: ['glutes', 'hamstrings'] }),
  cand('Leg_Press', { equipment: 'machine', primary_muscles: ['quadriceps'], secondary_muscles: ['glutes'] }),
  cand('Romanian_Deadlift', { force: 'pull', primary_muscles: ['hamstrings'], secondary_muscles: ['glutes', 'lower back'] }),
  cand('Barbell_Hip_Thrust', { primary_muscles: ['glutes'], secondary_muscles: ['hamstrings'] }),
  cand('Barbell_Bench_Press', { primary_muscles: ['chest'], secondary_muscles: ['shoulders', 'triceps'] }),
  cand('Machine_Bench_Press', { equipment: 'machine', primary_muscles: ['chest'], secondary_muscles: ['triceps'] }),
  cand('Dumbbell_Shoulder_Press', { equipment: 'dumbbell', primary_muscles: ['shoulders'], secondary_muscles: ['triceps'] }),
  cand('Leverage_Shoulder_Press', { equipment: 'machine', primary_muscles: ['shoulders'], secondary_muscles: ['triceps'] }),
  cand('Bent_Over_Barbell_Row', { force: 'pull', primary_muscles: ['middle back'], secondary_muscles: ['biceps', 'lats'] }),
  cand('Wide-Grip_Lat_Pulldown', { equipment: 'cable', force: 'pull', primary_muscles: ['lats'], secondary_muscles: ['biceps'] }),
  cand('Seated_Cable_Rows', { equipment: 'cable', force: 'pull', primary_muscles: ['middle back'], secondary_muscles: ['lats', 'biceps'] }),
  cand('Pullups', { equipment: 'body only', force: 'pull', primary_muscles: ['lats'], secondary_muscles: ['biceps'] }),
  cand('Pushups', { equipment: 'body only', primary_muscles: ['chest'], secondary_muscles: ['triceps'] }),
  cand('Side_Lateral_Raise', { equipment: 'dumbbell', mechanic: 'isolation', primary_muscles: ['shoulders'] }),
  cand('Dumbbell_Bicep_Curl', { equipment: 'dumbbell', mechanic: 'isolation', force: 'pull', primary_muscles: ['biceps'] }),
  cand('Triceps_Pushdown', { equipment: 'cable', mechanic: 'isolation', primary_muscles: ['triceps'] }),
  cand('Lying_Leg_Curls', { equipment: 'machine', mechanic: 'isolation', force: 'pull', primary_muscles: ['hamstrings'] }),
  cand('Leg_Extensions', { equipment: 'machine', mechanic: 'isolation', primary_muscles: ['quadriceps'] }),
  cand('Standing_Calf_Raises', { equipment: 'machine', mechanic: 'isolation', primary_muscles: ['calves'] }),
  cand('Crunches', { equipment: 'body only', mechanic: 'isolation', force: 'pull', primary_muscles: ['abdominals'] }),
  cand('Plank', { equipment: 'body only', mechanic: 'isolation', force: 'static', primary_muscles: ['abdominals'] }),
  cand('Box_Jump', { equipment: 'other', category: 'plyometrics', primary_muscles: ['quadriceps'] }),
  cand('Snatch', { category: 'olympic weightlifting', level: 'expert', primary_muscles: ['quadriceps'] }),
];
const compose = (over: Partial<ComposeInput> = {}): ComposeInput => ({
  minutes: 60,
  goal: 'hypertrophy',
  level: 'beginner',
  comfort: false,
  avoid_muscles: [],
  focus: null,
  available_equipment: null,
  hours_since_muscle: {},
  week_sets: { push: 0, pull: 0, legs: 0 },
  candidates: CATALOG,
  seed: 42,
  ...over,
});
const byId = new Map(CATALOG.map((c) => [c.id, c]));
const ex = (r: { exercises: Array<{ exercise_id: string }> }) => r.exercises.map((e) => e.exercise_id);

describe('movementPattern / risque / utilitaires', () => {
  it('types de mouvement', () => {
    expect(movementPattern(byId.get('Barbell_Squat')!)).toBe('legs');
    expect(movementPattern(byId.get('Romanian_Deadlift')!)).toBe('legs');
    expect(movementPattern(byId.get('Barbell_Bench_Press')!)).toBe('push');
    expect(movementPattern(byId.get('Pullups')!)).toBe('pull');
    expect(movementPattern(byId.get('Crunches')!)).toBe('core');
    expect(movementPattern({ primary_muscles: ['shoulders'], force: 'pull' })).toBe('pull');
    expect(movementPattern({ primary_muscles: ['shoulders'], force: 'push' })).toBe('push');
    expect(movementPattern({ primary_muscles: ['chest'], force: 'pull' })).toBe('push'); // Butterfly
  });
  it('exercices à risque en mode confort', () => {
    expect(isRiskyForComfort(byId.get('Romanian_Deadlift')!)).toBe(true);
    expect(isRiskyForComfort(byId.get('Box_Jump')!)).toBe(true);
    expect(isRiskyForComfort(byId.get('Snatch')!)).toBe(true);
    expect(isRiskyForComfort(byId.get('Leg_Press')!)).toBe(false);
  });
  it('repos, séries, durée', () => {
    expect(restSeconds('strength', true)).toBe(150);
    expect(restSeconds('fat_loss', false, true)).toBe(75);
    expect(defaultSets('strength', true)).toBe(4);
    expect(defaultSets('general', false, true)).toBe(2);
    expect(exerciseSeconds(3, 90)).toBe(3 * 130 + 60);
    expect(effectiveMinutes(60, true)).toBe(48);
    expect(effectiveMinutes(120, true)).toBe(60);
  });
  it('muscles en récupération (< 48 h)', () => {
    expect(recoveringMuscles({ chest: 20, quadriceps: 50, biceps: 47.9 })).toEqual(['biceps', 'chest']);
  });
  it('générateur déterministe', () => {
    const a = seededRandom(1);
    const b = seededRandom(1);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
    expect(seededRandom(2)()).not.toBe(seededRandom(1)());
  });
});

describe('composeSession', () => {
  it('déterministe pour une graine donnée', () => {
    expect(composeSession(compose())).toEqual(composeSession(compose()));
  });
  it('polyarticulaires d’abord, puis isolation', () => {
    const r = composeSession(compose());
    const firstIso = r.exercises.findIndex((e) => !e.compound);
    expect(firstIso).toBeGreaterThan(2);
    expect(r.exercises.slice(firstIso).every((e) => !e.compound || e.pattern === 'core')).toBe(true);
  });
  it('corps entier : jambes, poussée et tirage représentés', () => {
    const patterns = new Set(composeSession(compose()).exercises.map((e) => e.pattern));
    expect(patterns.has('legs') && patterns.has('push') && patterns.has('pull')).toBe(true);
  });
  it('équilibre de la semaine : le mouvement le moins travaillé en premier', () => {
    const r = composeSession(compose({ week_sets: { push: 12, pull: 2, legs: 9 } }));
    expect(r.exercises[0]!.pattern).toBe('pull');
    expect(r.exercises[0]!.why_keys).toContain('balance');
  });
  it('récupération 48 h : muscles principaux récents évités', () => {
    const r = composeSession(compose({ hours_since_muscle: { quadriceps: 20, chest: 30 } }));
    for (const id of ex(r)) {
      expect(byId.get(id)!.primary_muscles).not.toContain('quadriceps');
      expect(byId.get(id)!.primary_muscles).not.toContain('chest');
    }
    expect(r.recovering_muscles).toEqual(['chest', 'quadriceps']);
  });
  it('au-delà de 48 h : de nouveau disponible', () => {
    const r = composeSession(compose({ hours_since_muscle: { quadriceps: 49 } }));
    expect(ex(r).some((id) => byId.get(id)!.primary_muscles.includes('quadriceps'))).toBe(true);
  });
  it('muscles à éviter (douleur) : principaux et secondaires', () => {
    const r = composeSession(compose({ avoid_muscles: ['shoulders'] }));
    for (const id of ex(r)) {
      const c = byId.get(id)!;
      expect([...c.primary_muscles, ...c.secondary_muscles]).not.toContain('shoulders');
    }
  });
  it('compatibilité matériel : haltères seulement', () => {
    const r = composeSession(compose({ available_equipment: catalogEquipmentFor(['dumbbells']) }));
    expect(r.exercises.length).toBeGreaterThan(0);
    for (const id of ex(r)) expect(['dumbbell', 'body only']).toContain(byId.get(id)!.equipment);
  });
  it('exclut gainage statique, pliométrie et haltérophilie experte', () => {
    const ids = ex(composeSession(compose({ minutes: 120, level: 'intermediate' })));
    expect(ids).not.toContain('Plank');
    expect(ids).not.toContain('Box_Jump');
    expect(ids).not.toContain('Snatch');
  });
  it('préférence pour les exercices déjà pratiqués', () => {
    const cands = CATALOG.map((c) => (c.id === 'Leg_Press' ? { ...c, practiced: true } : c));
    const r = composeSession(compose({ candidates: cands }));
    expect(ex(r)).toContain('Leg_Press');
    expect(r.exercises.find((e) => e.exercise_id === 'Leg_Press')!.why_keys).toContain('practiced');
  });
  it('volume selon la durée : 20 min < 60 min < 120 min', () => {
    const n20 = composeSession(compose({ minutes: 20 })).exercises.length;
    const n60 = composeSession(compose({ minutes: 60 })).exercises.length;
    const n120 = composeSession(compose({ minutes: 120 })).exercises.length;
    expect(n20).toBeGreaterThanOrEqual(2);
    expect(n20).toBeLessThan(n60);
    expect(n60).toBeLessThanOrEqual(n120);
  });
  it('durée estimée dans le budget', () => {
    for (const minutes of [30, 45, 60, 90]) {
      expect(composeSession(compose({ minutes })).estimated_minutes).toBeLessThanOrEqual(minutes);
    }
  });
  it('objectif force : séries de 4 et repos longs sur les polyarticulaires, fourchette 4-6', () => {
    const r = composeSession(compose({ goal: 'strength' }));
    const c = r.exercises.find((e) => e.compound)!;
    expect(c).toMatchObject({ sets: 4, rest_s: 150, rep_min: 4, rep_max: 6 });
  });
  it('échauffement proposé sur le premier polyarticulaire chargé uniquement', () => {
    const r = composeSession(compose());
    expect(r.exercises.filter((e) => e.warmup)).toHaveLength(1);
    expect(r.exercises.find((e) => e.warmup)!.compound).toBe(true);
  });
  it('mode confort : plus court, sans exercice à risque, machines privilégiées, fourchettes hautes', () => {
    const normal = composeSession(compose());
    const comfort = composeSession(compose({ comfort: true }));
    expect(comfort.estimated_minutes).toBeLessThanOrEqual(48);
    expect(comfort.exercises.length).toBeLessThanOrEqual(normal.exercises.length);
    expect(ex(comfort)).not.toContain('Romanian_Deadlift');
    expect(byId.get(comfort.exercises[0]!.exercise_id)!.equipment).toMatch(/machine|cable/);
    expect(comfort.exercises.every((e) => e.rep_min >= 10 && e.rep_max === 15)).toBe(true);
  });
  it('mode confort avec choix explicite : exercices à risque permis', () => {
    const cands = CATALOG.map((c) => (c.id === 'Romanian_Deadlift' ? { ...c, practiced: true } : c));
    const r = composeSession(compose({ comfort: true, allow_risky: true, candidates: cands, focus: 'legs' }));
    expect(ex(r)).toContain('Romanian_Deadlift');
  });
  it('focus poussée : uniquement de la poussée', () => {
    const r = composeSession(compose({ focus: 'push' }));
    expect(r.exercises.every((e) => e.pattern === 'push')).toBe(true);
  });
  it('focus bas du corps : jambes et gainage', () => {
    const r = composeSession(compose({ focus: 'lower', minutes: 90 }));
    expect(r.exercises.every((e) => e.pattern === 'legs' || e.pattern === 'core')).toBe(true);
  });
  it('aucun exercice en double', () => {
    const ids = ex(composeSession(compose({ minutes: 120 })));
    expect(new Set(ids).size).toBe(ids.length);
  });
  it('graines différentes : séance valide à chaque fois', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const r = composeSession(compose({ seed }));
      expect(r.exercises.length).toBeGreaterThanOrEqual(3);
    }
  });
  it('« pourquoi » en français pour chaque exercice', () => {
    for (const e of composeSession(compose()).exercises) expect(e.why.length).toBeGreaterThan(10);
  });
});

describe('adaptProgramDay', () => {
  const DAY = {
    name: 'Séance A',
    exercises: [
      { exercise_id: 'Barbell_Squat', sets: 3, reps: '6-8', rest_s: 150 },
      { exercise_id: 'Barbell_Bench_Press', sets: 3, reps: '6-8', rest_s: 150 },
      { exercise_id: 'Bent_Over_Barbell_Row', sets: 3, reps: '6-8', rest_s: 120 },
      { exercise_id: 'Side_Lateral_Raise', sets: 3, reps: '12-15', rest_s: 60 },
    ],
  };
  it('reprend le jour du programme avec ses fourchettes', () => {
    const r = adaptProgramDay(DAY, compose());
    expect(ex(r)).toEqual(DAY.exercises.map((e) => e.exercise_id));
    expect(r.exercises[0]).toMatchObject({ rep_min: 6, rep_max: 8, sets: 3, rest_s: 150, warmup: true });
    expect(r.exercises[0]!.why_keys).toContain('program');
  });
  it('matériel indisponible → remplacé par un équivalent', () => {
    const r = adaptProgramDay(DAY, compose({ available_equipment: catalogEquipmentFor(['machine']) }));
    expect(ex(r)[0]).toBe('Leg_Press');
    expect(r.exercises[0]!.why_keys).toContain('replaced');
    expect(ex(r)[1]).toMatch(/^(Machine_Bench_Press|Pushups)$/);
    expect(ex(r)).not.toContain('Side_Lateral_Raise'); // aucune isolation d'épaules compatible
  });
  it('muscle à éviter sans équivalent → retiré', () => {
    const r = adaptProgramDay(DAY, compose({ avoid_muscles: ['shoulders'] }));
    expect(ex(r)).not.toContain('Side_Lateral_Raise');
    expect(ex(r)).not.toContain('Barbell_Bench_Press');
  });
  it('muscle en récupération → une série de moins', () => {
    const r = adaptProgramDay(DAY, compose({ hours_since_muscle: { quadriceps: 10 } }));
    expect(r.exercises[0]!.sets).toBe(2);
  });
  it('temps insuffisant → isolation retirée en premier', () => {
    const r = adaptProgramDay(DAY, compose({ minutes: 25 }));
    expect(ex(r)).not.toContain('Side_Lateral_Raise');
    expect(r.exercises.length).toBeGreaterThanOrEqual(2);
  });
  it('fourchette non numérique (« 30 s ») → défaut de l’objectif', () => {
    const r = adaptProgramDay({ name: 'X', exercises: [{ exercise_id: 'Crunches', sets: 3, reps: '30 s', rest_s: 60 }] }, compose());
    expect(r.exercises[0]).toMatchObject({ rep_min: 8, rep_max: 12 });
  });
  it('exercice inconnu (personnel) conservé', () => {
    const r = adaptProgramDay({ name: 'X', exercises: [{ exercise_id: 'custom-abc', sets: 2, reps: '10', rest_s: 60 }] }, compose());
    expect(r.exercises[0]).toMatchObject({ exercise_id: 'custom-abc', rep_min: 10, rep_max: 10, pattern: 'other' });
  });
});
