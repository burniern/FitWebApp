import { describe, expect, it } from 'vitest';
import type { BatchMealSlot, BatchRecipe, ShoppingItem } from '@shared/types';
import { AISLES, MEALS } from '@shared/types';
import {
  addTags,
  checkImportUrl,
  crossCheck,
  defaultBatchRequest,
  formatMinutes,
  formatPeriod,
  formatQuantity,
  groupShopping,
  mealTarget,
  moveItem,
  normalizeAisleOrder,
  safeExternalUrl,
  safeImageSrc,
  shoppingShareText,
  slotsByDay,
  stepState,
  validateBatchRequest,
} from './batch';
import { mealForTime, mealLabel, toMealLabel } from './nutrition';
import { formatNumber } from './format';

describe('noms de repas suisses', () => {
  it('Petit-déjeuner, Dîner (midi), Souper (soir), Collations', () => {
    expect(MEALS.map((m) => m.label)).toEqual(['Petit-déjeuner', 'Dîner', 'Souper', 'Collations']);
    expect(mealLabel('lunch')).toBe('Dîner');
    expect(mealLabel('dinner')).toBe('Souper');
    expect(toMealLabel('lunch')).toBe('au dîner');
    expect(toMealLabel('dinner')).toBe('au souper');
  });
  it('mealForTime : midi → Dîner, soir → Souper', () => {
    const at = (h: number, m = 0) => new Date(2026, 11, 2, h, m);
    expect(mealLabel(mealForTime(at(7), null))).toBe('Petit-déjeuner');
    expect(mealLabel(mealForTime(at(12, 15), null))).toBe('Dîner');
    expect(mealLabel(mealForTime(at(16), null))).toBe('Collations');
    expect(mealLabel(mealForTime(at(19, 30), null))).toBe('Souper');
    // Fuseau de l'utilisateur : 11:15 UTC = 12:15 à Zurich (dîner), 06:15 à New York (petit-déjeuner).
    const instant = new Date('2026-12-02T11:15:00Z');
    expect(mealForTime(instant, 'Europe/Zurich')).toBe('lunch');
    expect(mealForTime(instant, 'America/New_York')).toBe('breakfast');
  });
});

describe('formats', () => {
  it('durées « 2 h 30 »', () => {
    expect(formatMinutes(45)).toBe('45 min');
    expect(formatMinutes(150)).toBe('2 h 30');
    expect(formatMinutes(120)).toBe('2 h');
    expect(formatMinutes(65)).toBe('1 h 05');
    expect(formatMinutes(null)).toBe('–');
  });
  it('quantités métriques fr-CH', () => {
    expect(formatQuantity(250, 'g')).toBe('250 g');
    expect(formatQuantity(1250, 'g')).toBe(`${formatNumber(1.25, 2)} kg`);
    expect(formatQuantity(1500, 'ml')).toBe(`${formatNumber(1.5, 2)} l`);
    expect(formatQuantity(0.5, 'l')).toBe('500 ml');
    expect(formatQuantity(2.5, 'g')).toBe(`${formatNumber(2.5, 1)} g`);
    expect(formatQuantity(2, 'pièce')).toBe('2 pièces');
    expect(formatQuantity(1, 'pièces')).toBe('1 pièce');
    expect(formatQuantity(null, 'g')).toBe('g');
    expect(formatQuantity(null, null)).toBe('');
  });
  it('période', () => {
    expect(formatPeriod('2026-12-07', 1)).toMatch(/^le 7 déc/);
    expect(formatPeriod('2026-12-07', 4)).toMatch(/^du 7 déc.* au 10 déc/);
  });
});

describe('objectifs et formulaire', () => {
  it('objectif par repas = quotidien × part (25/35/30/10 %)', () => {
    const t = { kcal: 2000, protein_g: 150 };
    expect(mealTarget(t, 'breakfast')).toEqual({ kcal: 500, protein_g: 38 });
    expect(mealTarget(t, 'lunch')).toEqual({ kcal: 700, protein_g: 53 });
    expect(mealTarget(t, 'dinner')).toEqual({ kcal: 600, protein_g: 45 });
    expect(mealTarget(t, 'snack')).toEqual({ kcal: 200, protein_g: 15 });
  });
  it('valide la demande', () => {
    const r = defaultBatchRequest('2026-12-07', ['oven']);
    expect(validateBatchRequest(r)).toBeNull();
    expect(validateBatchRequest({ ...r, meals: [] })).toBe('Choisissez au moins un repas.');
    expect(validateBatchRequest({ ...r, appliances: [] })).toMatch(/appareil/);
    expect(validateBatchRequest({ ...r, days: 8 })).toMatch(/1 à 7/);
  });
  it('mots-clés : virgules, doublons, longueur, maximum', () => {
    expect(addTags([], ' curry,  lentilles ,Curry', { max: 10, len: 40 })).toEqual({ list: ['curry', 'lentilles'], error: null });
    expect(addTags([], 'x'.repeat(41), { max: 10, len: 40 }).error).toMatch(/40 caractères/);
    expect(addTags(['a', 'b'], 'c', { max: 2, len: 40 })).toEqual({ list: ['a', 'b'], error: '2 mots-clés au maximum.' });
  });
});

describe('Ma cuisine : rayons', () => {
  it('normalise en permutation complète', () => {
    const o = normalizeAisleOrder(['boissons', 'inconnu', 'boissons', 'epicerie']);
    expect(o.slice(0, 2)).toEqual(['boissons', 'epicerie']);
    expect([...o].sort()).toEqual(AISLES.map((a) => a.key).sort());
  });
  it('déplace un rayon (bornes respectées)', () => {
    expect(moveItem(['a', 'b', 'c'], 1, -1)).toEqual(['b', 'a', 'c']);
    expect(moveItem(['a', 'b', 'c'], 1, 1)).toEqual(['a', 'c', 'b']);
    expect(moveItem(['a', 'b', 'c'], 0, -1)).toEqual(['a', 'b', 'c']);
  });
});

const item = (key: string, aisle: ShoppingItem['aisle'], over: Partial<ShoppingItem> = {}): ShoppingItem => ({
  key,
  label: key,
  quantity: 100,
  unit: 'g',
  aisle,
  checked: false,
  from_recipes: [1],
  ...over,
});

describe('liste des courses', () => {
  const items = [item('riz', 'epicerie'), item('oignons', 'fruits_legumes', { quantity: 2, unit: 'pièce' }), item('lait', 'cremerie_oeufs', { checked: true, quantity: 1500, unit: 'ml' })];
  it('groupe par rayon dans l’ordre de l’utilisateur', () => {
    const g = groupShopping(items, ['epicerie', 'cremerie_oeufs', 'fruits_legumes']);
    expect(g.map((x) => x.aisle)).toEqual(['epicerie', 'cremerie_oeufs', 'fruits_legumes']);
  });
  it('texte partagé : articles restants, rayons ordonnés', () => {
    const t = shoppingShareText(items, ['epicerie', 'fruits_legumes'], 'Courses');
    expect(t).toBe('Courses\n\nÉpicerie\n- riz : 100 g\n\nFruits et légumes\n- oignons : 2 pièces');
  });
});

describe('plan et génération', () => {
  it('étapes de progression', () => {
    expect(stepState('queued', 'fetching')).toBe('done');
    expect(stepState('fetching', 'fetching')).toBe('current');
    expect(stepState('computing', 'fetching')).toBe('todo');
    expect(stepState('computing', 'done')).toBe('done');
    // Ancien statut « searching » (recherche automatique supprimée) : équivaut à la lecture.
    expect(stepState('fetching', 'searching')).toBe('current');
  });
  it('créneaux par jour, repas dans l’ordre suisse', () => {
    const s = (id: number, date: string, meal: BatchMealSlot['meal']): BatchMealSlot => ({
      id,
      date,
      recipe_title: 'Plat',
      image_url: null,
      meal,
      batch_recipe_id: 1,
      portion_g: 300,
      nutrition: { kcal: 500, protein_g: 30, carbs_g: 50, fat_g: 15, fiber_g: null, sugars_g: null, sat_fat_g: null, salt_g: null },
      status: 'planned',
      logged_entry_id: null,
    });
    const d = slotsByDay([s(1, '2026-12-08', 'dinner'), s(2, '2026-12-07', 'dinner'), s(3, '2026-12-07', 'lunch')]);
    expect(d.map((x) => x.date)).toEqual(['2026-12-07', '2026-12-08']);
    expect(d[0]!.slots.map((x) => x.id)).toEqual([3, 2]);
  });
});

describe('sécurité des liens et images', () => {
  it('liens externes https uniquement', () => {
    expect(safeExternalUrl('https://www.marmiton.org/recettes/a.aspx')).toBe('https://www.marmiton.org/recettes/a.aspx');
    expect(safeExternalUrl('http://www.marmiton.org/a')).toBeNull();
    expect(safeExternalUrl('javascript:alert(1)')).toBeNull();
    expect(safeExternalUrl('https://user:pw@marmiton.org/')).toBeNull();
    expect(safeExternalUrl('pas une url')).toBeNull();
  });
  it('images : URL d’origine des hôtes autorisés (liste recipe_image_hosts du serveur), plus de proxy', () => {
    // Phase 10 : le proxy /api/batch/image/:id est supprimé.
    expect(safeImageSrc('/api/batch/image/12')).toBeNull();
    expect(safeImageSrc('https://evil.example/x.jpg')).toBeNull();
    expect(safeImageSrc('//evil.example/x.jpg')).toBeNull();
    expect(safeImageSrc('/api/batch/image/12/../../x')).toBeNull();
    // Phase 10 : URL d'origine des sites autorisés (et sous-domaines, hôtes d'images connus).
    expect(safeImageSrc('https://www.marmiton.org/img/a.jpg')).toBe('https://www.marmiton.org/img/a.jpg');
    expect(safeImageSrc('https://assets.afcdn.com/recipe/a.jpg')).toBe('https://assets.afcdn.com/recipe/a.jpg');
    expect(safeImageSrc('https://images.ricardocuisine.com/a.jpg')).toBe('https://images.ricardocuisine.com/a.jpg');
    expect(safeImageSrc('http://www.marmiton.org/a.jpg')).toBeNull();
    expect(safeImageSrc('https://marmiton.org.evil.example/a.jpg')).toBeNull();
    expect(safeImageSrc('https://evilmarmiton.org/a.jpg')).toBeNull();
    expect(safeImageSrc('https://user:pw@www.marmiton.org/a.jpg')).toBeNull();
    expect(safeImageSrc('https://www.marmiton.org:8443/a.jpg')).toBeNull();
    expect(safeImageSrc('javascript:alert(1)')).toBeNull();
    expect(safeImageSrc('data:image/png;base64,AAAA')).toBeNull();
    expect(safeImageSrc('https://res.cloudinary.com/swissmilk/a.jpg')).toBe('https://res.cloudinary.com/swissmilk/a.jpg');
    // Liste du serveur : « *.site » = sous-domaines seulement, sinon hôte exact.
    const hosts = ['cdn.example.net', '*.example.org'];
    expect(safeImageSrc('https://cdn.example.net/a.jpg', hosts)).toBe('https://cdn.example.net/a.jpg');
    expect(safeImageSrc('https://img.cdn.example.net/a.jpg', hosts)).toBeNull();
    expect(safeImageSrc('https://img.example.org/a.jpg', hosts)).toBe('https://img.example.org/a.jpg');
    expect(safeImageSrc('https://example.org/a.jpg', hosts)).toBeNull();
    expect(safeImageSrc('https://badexample.org/a.jpg', hosts)).toBeNull();
    // La liste du serveur remplace la liste par défaut (site retiré de RECIPE_SITES → plus dans la CSP).
    expect(safeImageSrc('https://www.marmiton.org/a.jpg', hosts)).toBeNull();
    expect(safeImageSrc('https://www.marmiton.org/a.jpg', [])).toBe('https://www.marmiton.org/a.jpg');
  });
  it('import par lien : https et sites autorisés', () => {
    expect(checkImportUrl('https://www.fooby.ch/fr/recettes/1')).toBeNull();
    expect(checkImportUrl('https://marmiton.org/r')).toBeNull();
    expect(checkImportUrl('https://evil-marmiton.org/r')).toMatch(/Sites autorisés : Fooby, Betty Bossi/);
    expect(checkImportUrl('https://marmiton.org.evil.com/r')).toMatch(/pas pris en charge/);
    expect(checkImportUrl('http://www.fooby.ch/r')).toMatch(/https/);
    expect(checkImportUrl('')).toMatch(/Collez/);
  });
});

describe('contrôle croisé de la nutrition', () => {
  const recipe = (site: number | null): BatchRecipe =>
    ({
      servings_original: 4,
      site_nutrition_kcal_per_serving: site,
      per100: { kcal: 100, protein_g: 5, carbs_g: 10, fat_g: 3, fiber_g: null, sugars_g: null, sat_fat_g: null, salt_g: null },
      ingredients: [{ grams: 800 }, { grams: 400 }, { grams: null }],
    }) as unknown as BatchRecipe;
  it('écart > 25 % signalé', () => {
    // 1200 g × 100 kcal/100 g / 4 = 300 kcal par portion
    expect(crossCheck(recipe(310))).toMatchObject({ computed: 300, flagged: false });
    expect(crossCheck(recipe(450))?.flagged).toBe(true);
    expect(crossCheck(recipe(null))).toBeNull();
  });
});

describe('servingsEquivalent (portion exprimée en portions du site)', () => {
  it('425 g d’une recette de 460 g pour 4 → ≈ 3,7 portions du site ; inconnu → null', async () => {
    const { servingsEquivalent, formatServingsEquivalent } = await import('./batch');
    const r = { servings_original: 4, ingredients: [{ grams: 200 }, { grams: 260 }, { grams: null }] } as unknown as Parameters<typeof servingsEquivalent>[0];
    expect(formatServingsEquivalent(servingsEquivalent(r, 425))).toBe('≈ 3,7 portions du site');
    expect(formatServingsEquivalent(servingsEquivalent(r, 115))).toBe('≈ 1 portion du site');
    expect(servingsEquivalent({ ...r, servings_original: null }, 425)).toBeNull();
    expect(formatServingsEquivalent(null)).toBeNull();
  });
});
