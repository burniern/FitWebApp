import { afterEach, describe, expect, it } from 'vitest';
import type { DiaryDay, DiaryEntry, Food, FoodSearchResponse, MealFavorite, Recipe } from '../../shared/types';
import { get } from '../src/db/index';
import { per100, request } from './fixtures';
import { createUserWithSession, makeApp, type TestContext } from './helpers';

let ctx: TestContext;
afterEach(async () => {
  await ctx.app.close();
});

async function setup() {
  ctx = await makeApp();
  return request(ctx.app, await createUserWithSession(ctx.app));
}

const PATES = per100(360, 12, 72, 1.5, { fiber_g: 3, micros: { iron_mg: 1.5 } });
const SAUCE = per100(50, 1.5, 7, 1.5, { fiber_g: 1.5, salt_g: 1 });

describe('repas favoris', () => {
  it('CRUD + totaux calculés', async () => {
    const req = await setup();
    const food = (await req('POST', '/api/foods', { name: 'Pâtes sèches', ...PATES })).json<Food>();
    const res = await req('POST', '/api/meal-favorites', {
      name: 'Pâtes sauce tomate',
      meal: 'lunch',
      items: [
        { food_id: food.id, name: 'Pâtes sèches', quantity_g: 100, per100: PATES },
        { food_id: 9999, name: 'Sauce tomate', quantity_g: 200, per100: SAUCE },
      ],
    });
    expect(res.statusCode).toBe(201);
    const fav = res.json<MealFavorite>();
    expect(fav).toMatchObject({ name: 'Pâtes sauce tomate', meal: 'lunch', created_at: '2026-12-01T10:00:00.000Z' });
    expect(fav.items[1]!.food_id).toBeNull(); // aliment inexistant → null
    expect(fav.totals).toEqual({ kcal: 460, protein_g: 15, carbs_g: 86, fat_g: 4.5, fiber_g: 6, sugars_g: null, sat_fat_g: null, salt_g: 2 });

    const list = (await req('GET', '/api/meal-favorites')).json<MealFavorite[]>();
    expect(list).toHaveLength(1);

    const put = await req('PUT', `/api/meal-favorites/${fav.id}`, { name: 'Pâtes seules', items: [fav.items[0]] });
    expect(put.json<MealFavorite>()).toMatchObject({ name: 'Pâtes seules', meal: null, totals: { kcal: 360 } });

    expect((await req('POST', '/api/meal-favorites', { name: 'Vide', items: [] })).statusCode).toBe(400);
    expect((await req('POST', '/api/meal-favorites', { name: '', items: fav.items })).statusCode).toBe(400);
    expect((await req('DELETE', `/api/meal-favorites/${fav.id}`)).statusCode).toBe(204);
    expect((await req('DELETE', `/api/meal-favorites/${fav.id}`)).statusCode).toBe(404);
  });

  it('POST /:id/log crée les entrées (origine favorite) et incrémente l’usage', async () => {
    const req = await setup();
    const food = (await req('POST', '/api/foods', { name: 'Pâtes sèches', ...PATES })).json<Food>();
    const fav = (
      await req('POST', '/api/meal-favorites', {
        name: 'Pâtes sauce tomate',
        items: [
          { food_id: food.id, name: 'Pâtes sèches', quantity_g: 80, per100: PATES },
          { name: 'Sauce tomate', quantity_g: 150, per100: SAUCE },
        ],
      })
    ).json<MealFavorite>();
    const res = await req('POST', `/api/meal-favorites/${fav.id}/log`, { date: '2026-12-01', meal: 'dinner' });
    expect(res.statusCode).toBe(201);
    const entries = res.json<DiaryEntry[]>();
    expect(entries.map((e) => [e.name, e.kcal, e.meal, e.origin, e.food_id])).toEqual([
      ['Pâtes sèches', 288, 'dinner', 'favorite', food.id],
      ['Sauce tomate', 75, 'dinner', 'favorite', null],
    ]);
    expect(entries[0]!.micros).toEqual({ iron_mg: 1.2 });
    expect(get<{ use_count: number }>(ctx.db, 'SELECT use_count FROM user_food_stats WHERE food_id = ?', food.id)!.use_count).toBe(1);
    const day = (await req('GET', '/api/diary/2026-12-01')).json<DiaryDay>();
    expect(day.totals.kcal).toBe(363);

    expect((await req('POST', `/api/meal-favorites/${fav.id}/log`, { date: '2026-12-01' })).statusCode).toBe(400);
    expect((await req('POST', '/api/meal-favorites/999/log', { date: '2026-12-01', meal: 'dinner' })).statusCode).toBe(404);
  });
});

describe('recettes', () => {
  const RECIPE = {
    name: 'Lasagnes maison',
    servings: 4,
    notes: 'Four 180 °C, 40 min',
    items: [
      { name: 'Pâtes à lasagne', quantity_g: 250, per100: PATES },
      { name: 'Sauce bolognaise', quantity_g: 750, per100: per100(120, 8, 6, 7, { salt_g: 0.8, micros: { iron_mg: 1 } }) },
    ],
  };

  it('création : total_g, per100, per_serving et aliment « recipe » recherchable', async () => {
    const req = await setup();
    const res = await req('POST', '/api/recipes', RECIPE);
    expect(res.statusCode).toBe(201);
    const r = res.json<Recipe>();
    // totaux : kcal 900 + 900 = 1800 ; protéines 30 + 60 = 90 ; glucides 180 + 45 = 225 ; lipides 3,75 + 52,5 = 56,25
    expect(r.total_g).toBe(1000);
    expect(r.per100).toEqual({ kcal: 180, protein_g: 9, carbs_g: 22.5, fat_g: 5.63, fiber_g: 0.75, sugars_g: null, sat_fat_g: null, salt_g: 0.6 });
    expect(r.per_serving).toEqual({
      kcal: 450,
      protein_g: 22.5,
      carbs_g: 56.25,
      fat_g: 14.06,
      fiber_g: 1.88,
      sugars_g: null,
      sat_fat_g: null,
      salt_g: 1.5,
      quantity_g: 250,
    });
    expect(r).toMatchObject({ name: 'Lasagnes maison', servings: 4, notes: 'Four 180 °C, 40 min' });

    const food = (await req('GET', `/api/foods/${r.food_id}`)).json<Food>();
    expect(food).toMatchObject({
      source: 'recipe',
      source_id: String(r.id),
      name: 'Lasagnes maison',
      serving_g: 250,
      serving_label: '1 portion (250 g)',
      kcal: 180,
      category: 'Recette',
    });
    expect(food.micros.iron_mg).toBe(1.13); // (3,75 + 7,5) / 1000 g × 100
    const search = (await req('GET', '/api/foods/search?q=lasag')).json<FoodSearchResponse>();
    expect(search.items[0]!.id).toBe(r.food_id);

    // une portion consignée au journal
    const e = (
      await req('POST', '/api/diary/entries', { date: '2026-12-01', meal: 'dinner', quantity_g: food.serving_g, food_id: food.id, origin: 'recipe' })
    ).json<DiaryEntry>();
    expect(e.kcal).toBe(450);

    // l'aliment recette n'est ni modifiable ni supprimable directement
    expect((await req('PUT', `/api/foods/${food.id}`, { name: 'X', kcal: 1, protein_g: 1, carbs_g: 1, fat_g: 1 })).statusCode).toBe(400);
    expect((await req('DELETE', `/api/foods/${food.id}`)).statusCode).toBe(400);
  });

  it('GET liste et détail ; PUT met à jour l’aliment associé (même id, favori conservé)', async () => {
    const req = await setup();
    const r = (await req('POST', '/api/recipes', RECIPE)).json<Recipe>();
    await req('POST', `/api/foods/${r.food_id}/favorite`, { favorite: true });
    expect((await req('GET', '/api/recipes')).json<Recipe[]>()).toHaveLength(1);
    expect((await req('GET', `/api/recipes/${r.id}`)).json<Recipe>()).toEqual(r);
    expect((await req('GET', '/api/recipes/999')).statusCode).toBe(404);

    ctx.clock.now = new Date('2026-12-02T10:00:00Z');
    const res = await req('PUT', `/api/recipes/${r.id}`, { ...RECIPE, name: 'Lasagnes légères', servings: 5, notes: null });
    expect(res.statusCode).toBe(200);
    const u = res.json<Recipe>();
    expect(u).toMatchObject({ name: 'Lasagnes légères', servings: 5, notes: null, food_id: r.food_id, updated_at: '2026-12-02T10:00:00.000Z' });
    expect(u.per_serving.quantity_g).toBe(200);
    const food = (await req('GET', `/api/foods/${r.food_id}`)).json<Food>();
    expect(food).toMatchObject({ name: 'Lasagnes légères', serving_g: 200, serving_label: '1 portion (200 g)', favorite: true });
    expect((await req('PUT', '/api/recipes/999', RECIPE)).statusCode).toBe(404);
  });

  it('validation', async () => {
    const req = await setup();
    for (const bad of [
      { ...RECIPE, servings: 0 },
      { ...RECIPE, items: [] },
      { ...RECIPE, name: '' },
      { ...RECIPE, items: [{ name: 'X', quantity_g: 10 }] },
    ]) {
      expect((await req('POST', '/api/recipes', bad)).statusCode).toBe(400);
    }
  });

  it('suppression : l’aliment disparaît, le journal garde l’instantané (food_id → null)', async () => {
    const req = await setup();
    const r = (await req('POST', '/api/recipes', RECIPE)).json<Recipe>();
    const e = (
      await req('POST', '/api/diary/entries', { date: '2026-12-01', meal: 'dinner', quantity_g: 250, food_id: r.food_id, origin: 'recipe' })
    ).json<DiaryEntry>();
    expect((await req('DELETE', `/api/recipes/${r.id}`)).statusCode).toBe(204);
    expect((await req('GET', `/api/foods/${r.food_id}`)).statusCode).toBe(404);
    expect((await req('DELETE', `/api/recipes/${r.id}`)).statusCode).toBe(404);
    const day = (await req('GET', '/api/diary/2026-12-01')).json<DiaryDay>();
    expect(day.entries[0]).toMatchObject({ id: e.id, food_id: null, kcal: 450, name: 'Lasagnes maison' });
  });
});
