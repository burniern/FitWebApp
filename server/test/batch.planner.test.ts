/** Calculs déterministes du batch cooking : filtres, portions, score, répartition, échelle, courses, session. */
import { describe, expect, it } from 'vitest';
import type { BatchPlanRequest, Macros } from '../../shared/types';
import { AISLES } from '../../shared/types';
import {
  buildShopping,
  distribute,
  mealTargets,
  portionFor,
  practical,
  prng,
  recipeScales,
  recipesPerGroup,
  recipeWarnings,
  rejectReason,
  scoreCandidate,
  selectRecipes,
  sessionSteps,
  type Candidate,
} from '../src/services/batchPlanner';
import type { StoredIngredient } from '../src/services/recipeAnalysis';

const m = (kcal: number, p: number): Macros => ({ kcal, protein_g: p, carbs_g: 10, fat_g: 5, fiber_g: null, sugars_g: null, sat_fat_g: null, salt_g: null });

const ing = (o: Partial<StoredIngredient> & { name: string }): StoredIngredient => ({
  original: o.name,
  quantity: null,
  unit: null,
  grams: null,
  grams_estimated: false,
  food_id: null,
  food_name: null,
  aisle: 'autres',
  kind: null,
  negligible: false,
  per100: null,
  ...o,
});

let seq = 0;
const cand = (o: Partial<Candidate> = {}): Candidate => ({
  id: ++seq,
  title: `Plat ${seq}`,
  group: 'main',
  origin: 'search',
  per100: m(150, 8),
  total_g: 2000,
  servings: 4,
  prep_minutes: 20,
  cook_minutes: 30,
  total_minutes: 50,
  appliances: ['hob'],
  diet_flags: ['vegetarian', 'vegan', 'gluten_free', 'lactose_free', 'pork_free'],
  coverage: 0.9,
  storable: true,
  main_ingredient: `ingr${seq}`,
  batch_friendly: true,
  site_kcal: null,
  ingredients: [],
  steps: ['Cuire.'],
  ...o,
});

const REQ: BatchPlanRequest = {
  start_date: '2026-12-07',
  days: 4,
  meals: ['lunch', 'dinner'],
  recipe_count: 2,
  same_dish_lunch_dinner: false,
  max_session_minutes: 180,
  max_recipe_minutes: 90,
  diet: [],
  exclusions: [],
  wishes: [],
  extra_people: 0,
  appliances: ['oven', 'hob'],
  use_library: true,
};

describe('filtres', () => {
  it('régime, exclusions, temps, appareils, couverture, conservation', () => {
    expect(rejectReason(REQ, cand())).toBeNull();
    expect(rejectReason({ ...REQ, diet: ['vegetarian'] }, cand({ diet_flags: ['gluten_free'] }))).toBe('non compatible végétarien');
    expect(rejectReason({ ...REQ, exclusions: ['Coriandre'] }, cand({ ingredients: [ing({ name: 'coriandre fraîche' })] }))).toBe('contient « Coriandre »');
    expect(rejectReason({ ...REQ, exclusions: ['champignon'] }, cand({ title: 'Risotto aux champignons' }))).toBe('contient « champignon »');
    expect(rejectReason(REQ, cand({ total_minutes: 120 }))).toBe('trop longue (120 min)');
    expect(rejectReason(REQ, cand({ appliances: ['oven', 'food_processor'] }))).toBe('appareil manquant : robot cuiseur');
    expect(rejectReason(REQ, cand({ coverage: 0.5 }))).toBe('nutrition trop incertaine (50 % des ingrédients reliés)');
    expect(rejectReason(REQ, cand({ storable: false }))).toBe('ne se conserve pas');
    expect(rejectReason(REQ, cand({ per100: m(0, 0) }))).toBe('valeur énergétique inconnue');
  });
});

describe('objectifs et portions', () => {
  it('parts par repas (25/35/30/10 %), défaut sans profil', () => {
    expect(mealTargets({ kcal: 2000, protein_g: 150 }, ['breakfast', 'lunch', 'dinner', 'snack'])).toEqual({
      breakfast: { kcal: 500, protein_g: 38 },
      lunch: { kcal: 700, protein_g: 53 },
      dinner: { kcal: 600, protein_g: 45 },
      snack: { kcal: 200, protein_g: 15 },
    });
    expect(mealTargets(null, ['lunch'])).toEqual({ lunch: { kcal: 700, protein_g: 35 } });
  });

  it('portion = objectif / densité, bornée à 120–900 g', () => {
    expect(portionFor(m(140, 8), 700)).toBe(500);
    expect(portionFor(m(50, 2), 700)).toBe(900);
    expect(portionFor(m(500, 10), 200)).toBe(120);
  });
});

describe('sélection et répartition', () => {
  it('nombre de recettes par groupe : 2 plats pour dîner + souper sans même plat', () => {
    expect(recipesPerGroup({ ...REQ, recipe_count: 1 })).toEqual({
      counts: { breakfast: 0, main: 2, snack: 0 },
      warnings: ['2 recettes sont nécessaires pour les repas choisis (au lieu de 1).'],
    });
    expect(recipesPerGroup({ ...REQ, recipe_count: 1, same_dish_lunch_dinner: true }).counts.main).toBe(1);
    expect(recipesPerGroup({ ...REQ, meals: ['breakfast', 'lunch', 'dinner', 'snack'], recipe_count: 6 }).counts).toEqual({
      breakfast: 2,
      main: 3,
      snack: 1,
    });
  });

  it('meilleur score (kcal/protéines), ingrédient principal varié, reproductible avec la graine', () => {
    const targets = mealTargets({ kcal: 2000, protein_g: 150 }, REQ.meals);
    const good = cand({ per100: m(140, 12), main_ingredient: 'Lentille' });
    const twin = cand({ per100: m(140, 12), main_ingredient: 'Lentille' });
    const other = cand({ per100: m(130, 10), main_ingredient: 'Poulet' });
    const poor = cand({ per100: m(140, 1), main_ingredient: 'Riz' });
    const s1 = selectRecipes(REQ, [poor, twin, other, good], targets, 42);
    const ids = s1.byGroup.main.map((c) => c.id);
    expect(ids).toHaveLength(2);
    expect(ids).toContain(other.id);
    expect(ids.filter((id) => id === good.id || id === twin.id)).toHaveLength(1);
    expect(new Set(s1.byGroup.main.map((c) => c.main_ingredient)).size).toBe(2);
    expect(s1.byGroup.main.map((c) => c.id)).not.toContain(poor.id);
    const s2 = selectRecipes(REQ, [poor, twin, other, good], targets, 42);
    expect(s2.byGroup.main.map((c) => c.id)).toEqual(s1.byGroup.main.map((c) => c.id));
    expect(prng(7)()).toBe(prng(7)());
  });

  it('jamais le même plat au dîner et au souper le même jour', () => {
    const a = cand();
    const b = cand();
    const targets = mealTargets({ kcal: 2000, protein_g: 120 }, REQ.meals);
    const slots = distribute(REQ, { main: [a, b], breakfast: [], snack: [] }, targets);
    expect(slots).toHaveLength(8);
    for (const d of ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10']) {
      const day = slots.filter((s) => s.date === d);
      expect(day.map((s) => s.meal)).toEqual(['lunch', 'dinner']);
      expect(day[0]!.recipe.id).not.toBe(day[1]!.recipe.id);
    }
    // Portion du dîner (35 %) plus grande que celle du souper (30 %) pour une même densité.
    expect(slots[0]!.portion_g).toBeGreaterThan(slots[1]!.portion_g);
    expect(slots[0]!.nutrition.kcal).toBeCloseTo(700, -1);
  });

  it('mise à l’échelle : portions de l’utilisateur + convives × portion d’origine', () => {
    const r = cand({ total_g: 2000, servings: 4 });
    const slots = [1, 2, 3].map((i) => ({ date: `2026-12-0${i}`, meal: 'lunch' as const, recipe: r, portion_g: 500, nutrition: m(0, 0) }));
    expect(recipeScales(slots, 0).get(r.id)).toBe(0.75); // 1500 g / 2000 g
    expect(recipeScales(slots, 2).get(r.id)).toBe(2.25); // (1500 + 2 × 3 × 500) / 2000
  });

  it('avertissements : couverture partielle, poids estimés, écart > 25 % avec la valeur publiée', () => {
    const w = recipeWarnings(
      cand({
        title: 'Chili',
        coverage: 0.7,
        per100: m(100, 5),
        total_g: 2000,
        servings: 4,
        site_kcal: 800,
        ingredients: [ing({ name: 'oignon', grams: 110, grams_estimated: true })],
      }),
    );
    expect(w).toEqual([
      'Nutrition partielle pour « Chili » : 70 % des ingrédients reliés à la base suisse.',
      'Poids estimés (pièces, cuillères) pour « Chili ».',
      'Écart de plus de 25 % avec la valeur publiée par le site pour « Chili » (site : 800 kcal, calcul : 500 kcal par portion).',
    ]);
  });
});

describe('portions réalistes (essai réel)', () => {
  it('un plat peu dense (portion > 650 g ou > 1,6 portion publiée) est moins bien classé qu’un plat dense équivalent', () => {
    const target = { kcal: 774, protein_g: 56 };
    // Sauce peu dense (74 kcal/100 g, 4 portions de 400 g) : il faudrait 900 g pour l'objectif.
    const sauce = cand({ title: 'Bolognaise aux lentilles', per100: m(74, 4.4), total_g: 1600, servings: 4 });
    // Plat complet (170 kcal/100 g, 4 portions de 450 g) : ~455 g.
    const plat = cand({ title: 'Lasagnes aux lentilles', per100: m(170, 10), total_g: 1800, servings: 4 });
    expect(scoreCandidate(plat, target, REQ, 0)).toBeGreaterThan(scoreCandidate(sauce, target, REQ, 0) + 0.2);
    const sel = selectRecipes({ ...REQ, recipe_count: 1, meals: ['lunch'], same_dish_lunch_dinner: true }, [sauce, plat], { lunch: target }, 1);
    expect(sel.byGroup.main.map((c) => c.title)).toEqual(['Lasagnes aux lentilles']);
  });
});

describe('liste des courses', () => {
  it('même libellé relié dans une recette et non relié dans l’autre : un seul article (essai réel : « Persil » en double)', () => {
    const list = buildShopping(
      [
        { id: 1, scale: 1, ingredients: [ing({ name: 'persil', quantity: 15, unit: 'ml', kind: 'volume', grams: 15, food_id: 40, aisle: 'fruits_legumes' })] },
        { id: 2, scale: 1, ingredients: [ing({ name: 'Persil', aisle: 'fruits_legumes' })] },
      ],
      AISLES.map((a) => a.key),
    );
    expect(list.map((i) => [i.key, i.label, i.from_recipes])).toEqual([['f40', 'Persil', [1, 2]]]);
  });

  it('arrondis pratiques en unités métriques', () => {
    expect(practical('g', 3.2)).toEqual({ quantity: 4, unit: 'g' });
    expect(practical('g', 42)).toEqual({ quantity: 45, unit: 'g' });
    expect(practical('g', 437)).toEqual({ quantity: 440, unit: 'g' });
    expect(practical('g', 1520)).toEqual({ quantity: 1.55, unit: 'kg' });
    expect(practical('ml', 1250)).toEqual({ quantity: 1.25, unit: 'l' });
    expect(practical('pièce', 0.3)).toEqual({ quantity: 0.5, unit: 'pièce' });
    expect(practical('pièce', 2.2)).toEqual({ quantity: 3, unit: 'pièces' });
    expect(practical(null, null)).toEqual({ quantity: null, unit: null });
  });

  it('agrégation des doublons, conversion des cuillères de solides en g, tri selon l’ordre des rayons', () => {
    const r1 = {
      id: 1,
      scale: 2,
      ingredients: [
        ing({ name: 'oignons', quantity: 2, unit: 'pièce', kind: 'count', grams: 220, food_id: 10, aisle: 'fruits_legumes' }),
        ing({ name: 'lentilles', quantity: 250, unit: 'g', kind: 'mass', grams: 250, food_id: 11, aisle: 'epicerie' }),
        ing({ name: 'farine', quantity: 15, unit: 'ml', kind: 'volume', grams: 8.3, food_id: 12, aisle: 'epicerie' }),
        ing({ name: 'sel', aisle: 'epices_condiments', negligible: true }),
      ],
    };
    const r2 = {
      id: 2,
      scale: 1,
      ingredients: [
        ing({ name: 'oignon', quantity: 1, unit: 'pièce', kind: 'count', grams: 110, food_id: 10, aisle: 'fruits_legumes' }),
        ing({ name: 'lait', quantity: 500, unit: 'ml', kind: 'volume', grams: 500, food_id: 13, aisle: 'cremerie_oeufs' }),
      ],
    };
    const order = [...AISLES.map((a) => a.key)].reverse();
    const list = buildShopping([r1, r2], order);
    expect(list.map((i) => [i.label, i.quantity, i.unit, i.aisle, i.from_recipes])).toEqual([
      ['Sel', null, null, 'epices_condiments', [1]],
      ['Farine', 20, 'g', 'epicerie', [1]],
      ['Lentilles', 500, 'g', 'epicerie', [1]],
      ['Lait', 500, 'ml', 'cremerie_oeufs', [2]],
      ['Oignons', 5, 'pièces', 'fruits_legumes', [1, 2]],
    ]);
    expect(list.every((i) => /^[a-z0-9-]+$/.test(i.key))).toBe(true);
  });
});

describe('session de préparation', () => {
  it('cuissons longues lancées d’abord (four), recettes courtes groupées, textes inchangés', () => {
    const steps = sessionSteps([
      { id: 1, steps: ['Couper les légumes.', 'Faire revenir dans une poêle 5 min.'], appliances: ['hob'], cook_minutes: 5 },
      { id: 2, steps: ['Préchauffer le four.', 'Enfourner 40 min.', 'Laisser tiédir.'], appliances: ['oven'], cook_minutes: 40 },
      { id: 3, steps: ['Mélanger les flocons et le lait.'], appliances: [], cook_minutes: null },
    ]);
    expect(steps).toEqual([
      { recipe_id: 2, text: 'Préchauffer le four.' },
      { recipe_id: 1, text: 'Couper les légumes.' },
      { recipe_id: 1, text: 'Faire revenir dans une poêle 5 min.' },
      { recipe_id: 3, text: 'Mélanger les flocons et le lait.' },
      { recipe_id: 2, text: 'Enfourner 40 min.' },
      { recipe_id: 2, text: 'Laisser tiédir.' },
    ]);
  });
});

describe('avertissements', () => {
  it('poids estimés de plusieurs recettes fusionnés en une ligne', async () => {
    const { mergeEstimatedWeights } = await import('../src/services/batchService');
    expect(
      mergeEstimatedWeights([
        'A',
        'Poids estimés (pièces, cuillères) pour « Chili ».',
        'B',
        'Poids estimés (pièces, cuillères) pour « Dahl ».',
      ]),
    ).toEqual(['A', 'Poids estimés (pièces, cuillères) pour « Chili », « Dahl ».', 'B']);
    expect(mergeEstimatedWeights(['Poids estimés (pièces, cuillères) pour « Chili ».'])).toEqual(['Poids estimés (pièces, cuillères) pour « Chili ».']);
  });
});
