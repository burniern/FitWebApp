import { afterEach, describe, expect, it } from 'vitest';
import type { ApiError, DiaryDay, DiaryEntry, DiarySummaryDay, Food, ProfileInput, WaterEntry } from '../../shared/types';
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

const RIZ = {
  name: 'Riz cuit',
  kcal: 130,
  protein_g: 2.7,
  carbs_g: 28,
  fat_g: 0.3,
  fiber_g: 0.4,
  sugars_g: null,
  sat_fat_g: 0.1,
  salt_g: 0.01,
  micros: { potassium_mg: 35, iron_mg: 0.2 },
};

const PROFILE: ProfileInput = {
  sex: 'male',
  birth_date: '1996-01-01',
  height_cm: 180,
  weight_kg: 80,
  activity_level: 'moderate',
  goal: 'lose',
  weekly_rate_kg: 0.5,
  targets_mode: 'auto',
};

describe('authentification', () => {
  it('401 sans session', async () => {
    ctx = await makeApp();
    expect((await ctx.app.inject({ method: 'GET', url: '/api/diary/2026-12-01' })).statusCode).toBe(401);
    expect((await ctx.app.inject({ method: 'POST', url: '/api/diary/water', payload: { date: '2026-12-01', ml: 250 } })).statusCode).toBe(401);
  });
});

describe('POST /api/diary/entries', () => {
  it('depuis food_id : valeurs calculées pour la quantité, per100 lu en base, use_count incrémenté', async () => {
    const req = await setup();
    const food = (await req('POST', '/api/foods', RIZ)).json<Food>();
    const res = await req('POST', '/api/diary/entries', {
      date: '2026-12-01',
      meal: 'lunch',
      quantity_g: 150,
      food_id: food.id,
      origin: 'search',
    });
    expect(res.statusCode).toBe(201);
    const e = res.json<DiaryEntry>();
    expect(e).toMatchObject({
      date: '2026-12-01',
      meal: 'lunch',
      food_id: food.id,
      name: 'Riz cuit',
      quantity_g: 150,
      kcal: 195,
      protein_g: 4.05,
      carbs_g: 42,
      fat_g: 0.45,
      fiber_g: 0.6,
      sugars_g: null,
      sat_fat_g: 0.15,
      salt_g: 0.02,
      micros: { potassium_mg: 52.5, iron_mg: 0.3 },
      origin: 'search',
      created_at: '2026-12-01T10:00:00.000Z',
    });
    expect(e.per100).toMatchObject({ kcal: 130, protein_g: 2.7, micros: { potassium_mg: 35, iron_mg: 0.2 } });
    const used = get<{ use_count: number; last_used_at: string }>(
      ctx.db,
      'SELECT use_count, last_used_at FROM user_food_stats WHERE food_id = ?',
      food.id,
    )!;
    expect(used).toEqual({ use_count: 1, last_used_at: '2026-12-01T10:00:00.000Z' });
  });

  it('sans food_id : name + per100 obligatoires', async () => {
    const req = await setup();
    const ok = await req('POST', '/api/diary/entries', {
      date: '2026-12-01',
      meal: 'dinner',
      quantity_g: 250,
      name: 'Curry de légumes (photo)',
      per100: per100(90, 3, 10, 4, { fiber_g: 2 }),
      origin: 'photo',
    });
    expect(ok.statusCode).toBe(201);
    expect(ok.json<DiaryEntry>()).toMatchObject({ food_id: null, kcal: 225, protein_g: 7.5, carbs_g: 25, fat_g: 10, fiber_g: 5, micros: {} });

    for (const bad of [
      { date: '2026-12-01', meal: 'dinner', quantity_g: 100, origin: 'manual', name: 'X' },
      { date: '2026-12-01', meal: 'dinner', quantity_g: 100, origin: 'manual', per100: per100(1, 1, 1, 1) },
      { date: '2026-12-01', meal: 'dinner', quantity_g: 0, origin: 'manual', name: 'X', per100: per100(1, 1, 1, 1) },
      { date: '2026-12-01', meal: 'goûter', quantity_g: 10, origin: 'manual', name: 'X', per100: per100(1, 1, 1, 1) },
      { date: '2026-13-01', meal: 'lunch', quantity_g: 10, origin: 'manual', name: 'X', per100: per100(1, 1, 1, 1) },
      { date: '2026-12-01', meal: 'lunch', quantity_g: 10, origin: 'autre', name: 'X', per100: per100(1, 1, 1, 1) },
      { date: '2026-12-01', meal: 'lunch', quantity_g: 10, origin: 'manual', name: 'X', per100: per100(-5, 1, 1, 1) },
    ]) {
      const res = await req('POST', '/api/diary/entries', bad);
      expect(res.statusCode, JSON.stringify(bad)).toBe(400);
      expect(res.json<ApiError>().error.code).toBe('VALIDATION');
    }
  });

  it('food_id inexistant → 404', async () => {
    const req = await setup();
    const res = await req('POST', '/api/diary/entries', { date: '2026-12-01', meal: 'lunch', quantity_g: 10, food_id: 999, origin: 'search' });
    expect(res.statusCode).toBe(404);
  });
});

describe('POST /api/diary/entries/batch', () => {
  it('crée toutes les entrées dans une transaction', async () => {
    const req = await setup();
    const food = (await req('POST', '/api/foods', RIZ)).json<Food>();
    const res = await req('POST', '/api/diary/entries/batch', {
      entries: [
        { date: '2026-12-01', meal: 'dinner', quantity_g: 200, food_id: food.id, origin: 'photo' },
        { date: '2026-12-01', meal: 'dinner', quantity_g: 120, name: 'Poulet', per100: per100(165, 31, 0, 3.6), origin: 'photo' },
      ],
    });
    expect(res.statusCode).toBe(201);
    const list = res.json<DiaryEntry[]>();
    expect(list.map((e) => e.kcal)).toEqual([260, 198]);
  });

  it('une entrée invalide → rien n’est créé', async () => {
    const req = await setup();
    const res = await req('POST', '/api/diary/entries/batch', {
      entries: [
        { date: '2026-12-01', meal: 'dinner', quantity_g: 120, name: 'Poulet', per100: per100(165, 31, 0, 3.6), origin: 'photo' },
        { date: '2026-12-01', meal: 'dinner', quantity_g: 100, food_id: 4242, origin: 'photo' },
      ],
    });
    expect(res.statusCode).toBe(404);
    expect(get<{ n: number }>(ctx.db, 'SELECT COUNT(*) AS n FROM diary_entries')!.n).toBe(0);
    expect((await req('POST', '/api/diary/entries/batch', { entries: [] })).statusCode).toBe(400);
  });
});

describe('PUT / DELETE /api/diary/entries/:id', () => {
  it('recalcule depuis per100 ; change repas et date', async () => {
    const req = await setup();
    const food = (await req('POST', '/api/foods', RIZ)).json<Food>();
    const e = (await req('POST', '/api/diary/entries', { date: '2026-12-01', meal: 'lunch', quantity_g: 100, food_id: food.id, origin: 'search' })).json<DiaryEntry>();
    // l'aliment change ensuite : l'entrée garde son instantané per100
    await req('PUT', `/api/foods/${food.id}`, { ...RIZ, kcal: 999 });
    const res = await req('PUT', `/api/diary/entries/${e.id}`, { quantity_g: 50, meal: 'dinner', date: '2026-11-30' });
    expect(res.statusCode).toBe(200);
    expect(res.json<DiaryEntry>()).toMatchObject({ quantity_g: 50, kcal: 65, meal: 'dinner', date: '2026-11-30', micros: { potassium_mg: 17.5 } });
    expect((await req('PUT', `/api/diary/entries/${e.id}`, {})).statusCode).toBe(400);
    expect((await req('PUT', `/api/diary/entries/${e.id}`, { quantity_g: -1 })).statusCode).toBe(400);
    expect((await req('PUT', '/api/diary/entries/999', { quantity_g: 10 })).statusCode).toBe(404);
    expect((await req('DELETE', `/api/diary/entries/${e.id}`)).statusCode).toBe(204);
    expect((await req('DELETE', `/api/diary/entries/${e.id}`)).statusCode).toBe(404);
  });
});

describe('eau', () => {
  it('ajout, bornes, suppression', async () => {
    const req = await setup();
    const res = await req('POST', '/api/diary/water', { date: '2026-12-01', ml: 250 });
    expect(res.statusCode).toBe(201);
    const w = res.json<WaterEntry>();
    expect(w).toMatchObject({ date: '2026-12-01', ml: 250, created_at: '2026-12-01T10:00:00.000Z' });
    for (const ml of [-250, 0, 3001, 'beaucoup']) {
      expect((await req('POST', '/api/diary/water', { date: '2026-12-01', ml })).statusCode).toBe(400);
    }
    expect((await req('DELETE', `/api/diary/water/${w.id}`)).statusCode).toBe(204);
    expect((await req('DELETE', `/api/diary/water/${w.id}`)).statusCode).toBe(404);
  });
});

describe('GET /api/diary/:date', () => {
  it('jour vide : totaux à zéro, objectifs null sans profil', async () => {
    const req = await setup();
    const day = (await req('GET', '/api/diary/2026-12-01')).json<DiaryDay>();
    expect(day).toEqual({
      date: '2026-12-01',
      entries: [],
      water: [],
      totals: { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: null, sugars_g: null, sat_fat_g: null, salt_g: null, micros: {}, water_ml: 0 },
      byMeal: {
        breakfast: { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: null, sugars_g: null, sat_fat_g: null, salt_g: null },
        lunch: { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: null, sugars_g: null, sat_fat_g: null, salt_g: null },
        dinner: { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: null, sugars_g: null, sat_fat_g: null, salt_g: null },
        snack: { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: null, sugars_g: null, sat_fat_g: null, salt_g: null },
      },
      targets: null,
    });
    expect((await req('GET', '/api/diary/2026-02-30')).statusCode).toBe(400);
  });

  it('entrées triées par repas puis création, totaux, micros sommés, eau, objectifs effectifs', async () => {
    const req = await setup();
    await req('PUT', '/api/profile', PROFILE);
    const add = (meal: string, name: string, q: number, p: ReturnType<typeof per100>) =>
      req('POST', '/api/diary/entries', { date: '2026-12-01', meal, quantity_g: q, name, per100: p, origin: 'manual' });
    await add('snack', 'Pomme', 150, per100(52, 0.3, 14, 0.2, { fiber_g: 2.4, micros: { vit_c_mg: 4.6 } }));
    await add('breakfast', 'Flocons d’avoine', 50, per100(370, 13, 60, 7, { fiber_g: 10, micros: { iron_mg: 4 } }));
    await add('breakfast', 'Lait', 200, per100(64, 3.3, 4.8, 3.5, { micros: { calcium_mg: 120, vit_c_mg: 1 } }));
    await add('dinner', 'Saumon', 120, per100(200, 20, 0, 13));
    await req('POST', '/api/diary/water', { date: '2026-12-01', ml: 500 });
    await req('POST', '/api/diary/water', { date: '2026-12-01', ml: 250 });
    await req('POST', '/api/diary/water', { date: '2026-12-02', ml: 250 });
    await add('lunch', 'Autre jour', 100, per100(100, 1, 1, 1)).then(() => undefined);
    await req('PUT', `/api/diary/entries/5`, { date: '2026-12-02' });

    const day = (await req('GET', '/api/diary/2026-12-01')).json<DiaryDay>();
    expect(day.entries.map((e) => e.name)).toEqual(['Flocons d’avoine', 'Lait', 'Saumon', 'Pomme']);
    // 78 + 185 + 128 + 240 = 631 kcal
    expect(day.totals.kcal).toBe(631);
    expect(day.totals.protein_g).toBe(0.45 + 6.5 + 6.6 + 24);
    expect(day.totals.fiber_g).toBe(3.6 + 5);
    expect(day.totals.micros).toEqual({ vit_c_mg: 6.9 + 2, iron_mg: 2, calcium_mg: 240 });
    expect(day.totals.water_ml).toBe(750);
    expect(day.water).toHaveLength(2);
    expect(day.byMeal.breakfast.kcal).toBe(313);
    expect(day.byMeal.lunch.kcal).toBe(0);
    expect(day.byMeal.dinner).toMatchObject({ kcal: 240, fiber_g: null });
    expect(day.byMeal.snack.kcal).toBe(78);
    expect(day.targets).toEqual({ kcal: 2210, protein_g: 160, carbs_g: 255, fat_g: 61, fiber_g: 31, water_ml: 2750 });
  });
});

describe('prises supplémentaires (custom_<n>) — phase 13', () => {
  const MEALS_WITH_SNACK2 = [
    { key: 'breakfast', label: null, enabled: true, share: 0.25 },
    { key: 'lunch', label: null, enabled: true, share: 0.35 },
    { key: 'dinner', label: null, enabled: true, share: 0.3 },
    { key: 'snack', label: null, enabled: false, share: 0 },
    { key: 'custom_2', label: 'Goûter', enabled: true, share: 0.1 },
  ];
  const entryIn = (meal: string) => ({ date: '2026-12-01', meal, quantity_g: 100, name: 'Pain', per100: per100(250, 8, 50, 2), origin: 'manual' });

  it('clé présente dans les préférences : ajout, modification, totaux par repas (journal et tableau de bord)', async () => {
    const req = await setup();
    expect((await req('PUT', '/api/account/preferences', { meals: MEALS_WITH_SNACK2 })).statusCode).toBe(200);
    const created = await req('POST', '/api/diary/entries', entryIn('custom_2'));
    expect(created.statusCode, created.body).toBe(201);
    expect(created.json<DiaryEntry>().meal).toBe('custom_2');
    const batch = await req('POST', '/api/diary/entries/batch', { entries: [entryIn('custom_2'), entryIn('lunch')] });
    expect(batch.statusCode, batch.body).toBe(201);
    const day = (await req('GET', '/api/diary/2026-12-01')).json<DiaryDay>();
    expect(day.byMeal.custom_2?.kcal).toBe(500);
    expect(day.byMeal.lunch.kcal).toBe(250);
    expect(day.byMeal.snack.kcal).toBe(0); // repas standard toujours présent, même désactivé
    expect(day.entries.map((e) => e.meal)).toEqual(['lunch', 'custom_2', 'custom_2']);
    const dash = (await req('GET', '/api/dashboard?date=2026-12-01')).json<{ by_meal: DiaryDay['byMeal'] }>();
    expect(dash.by_meal.custom_2?.kcal).toBe(500);
    // Déplacer une entrée vers la prise supplémentaire, puis vers un repas standard.
    const lunchId = day.entries.find((e) => e.meal === 'lunch')!.id;
    const moved = await req('PUT', `/api/diary/entries/${lunchId}`, { meal: 'custom_2' });
    expect(moved.statusCode, moved.body).toBe(200);
    expect(moved.json<DiaryEntry>().meal).toBe('custom_2');
    expect((await req('PUT', `/api/diary/entries/${lunchId}`, { meal: 'snack' })).statusCode).toBe(200);
  });

  it('clé absente des préférences ou mal formée → 400 (rien n’est enregistré)', async () => {
    const req = await setup();
    for (const meal of ['custom_1', 'custom_0', 'custom_x', 'brunch', '']) {
      const res = await req('POST', '/api/diary/entries', entryIn(meal));
      expect(res.statusCode, meal).toBe(400);
    }
    expect((await req('POST', '/api/diary/entries', entryIn('custom_1'))).json<ApiError>().error.message).toMatch(/préférences/);
    const batch = await req('POST', '/api/diary/entries/batch', { entries: [entryIn('lunch'), entryIn('custom_1')] });
    expect(batch.statusCode).toBe(400);
    expect((await req('GET', '/api/diary/2026-12-01')).json<DiaryDay>().entries).toEqual([]);
    const ok = (await req('POST', '/api/diary/entries', entryIn('lunch'))).json<DiaryEntry>();
    expect((await req('PUT', `/api/diary/entries/${ok.id}`, { meal: 'custom_3' })).statusCode).toBe(400);
    // Repas favori et ajout d'un favori : même règle.
    const fav = { name: 'Midi', meal: 'custom_1', items: [{ food_id: null, name: 'Pain', quantity_g: 50, per100: per100(250, 8, 50, 2) }] };
    expect((await req('POST', '/api/meal-favorites', fav)).statusCode).toBe(400);
    const created = (await req('POST', '/api/meal-favorites', { ...fav, meal: null })).json<{ id: number }>();
    expect((await req('POST', `/api/meal-favorites/${created.id}/log`, { date: '2026-12-01', meal: 'custom_1' })).statusCode).toBe(400);
  });

  it('prise retirée des préférences : entrées et favoris toujours visibles et modifiables, plus d’ajout dans cette prise', async () => {
    const req = await setup();
    expect((await req('PUT', '/api/account/preferences', { meals: MEALS_WITH_SNACK2 })).statusCode).toBe(200);
    const entry = (await req('POST', '/api/diary/entries', entryIn('custom_2'))).json<DiaryEntry>();
    const favBody = { name: 'Goûter', meal: 'custom_2', items: [{ food_id: null, name: 'Pain', quantity_g: 50, per100: per100(250, 8, 50, 2) }] };
    const fav = (await req('POST', '/api/meal-favorites', favBody)).json<{ id: number }>();
    // La prise est supprimée des préférences.
    const without = MEALS_WITH_SNACK2.filter((m) => m.key !== 'custom_2').map((m) => (m.key === 'snack' ? { ...m, enabled: true, share: 0.1 } : m));
    expect((await req('PUT', '/api/account/preferences', { meals: without })).statusCode).toBe(200);
    // Toujours visibles : entrée listée, totaux du jour et du tableau de bord sous sa clé.
    const day = (await req('GET', '/api/diary/2026-12-01')).json<DiaryDay>();
    expect(day.entries.map((e) => e.meal)).toEqual(['custom_2']);
    expect(day.byMeal.custom_2?.kcal).toBe(250);
    expect((await req('GET', '/api/dashboard?date=2026-12-01')).json<{ by_meal: DiaryDay['byMeal'] }>().by_meal.custom_2?.kcal).toBe(250);
    // Modifiables : quantité (avec ou sans renvoi du repas inchangé), date, puis déplacement vers un repas existant.
    const q = await req('PUT', `/api/diary/entries/${entry.id}`, { quantity_g: 200 });
    expect(q.statusCode, q.body).toBe(200);
    const same = await req('PUT', `/api/diary/entries/${entry.id}`, { meal: 'custom_2', quantity_g: 150, date: '2026-12-02' });
    expect(same.statusCode, same.body).toBe(200);
    expect(same.json<DiaryEntry>()).toMatchObject({ meal: 'custom_2', quantity_g: 150, date: '2026-12-02' });
    // Aucun nouvel ajout dans la prise supprimée, ni déplacement d'une autre entrée vers elle.
    expect((await req('POST', '/api/diary/entries', entryIn('custom_2'))).statusCode).toBe(400);
    const other = (await req('POST', '/api/diary/entries', entryIn('lunch'))).json<DiaryEntry>();
    expect((await req('PUT', `/api/diary/entries/${other.id}`, { meal: 'custom_2' })).statusCode).toBe(400);
    const moved = await req('PUT', `/api/diary/entries/${entry.id}`, { meal: 'snack' });
    expect(moved.statusCode, moved.body).toBe(200);
    expect((await req('PUT', `/api/diary/entries/${entry.id}`, { meal: 'custom_2' })).statusCode).toBe(400);
    // Favori : renommable avec son repas inchangé ; plus d'ajout au journal dans la prise supprimée.
    const renamed = await req('PUT', `/api/meal-favorites/${fav.id}`, { ...favBody, name: 'Goûter 2' });
    expect(renamed.statusCode, renamed.body).toBe(200);
    expect((await req('POST', `/api/meal-favorites/${fav.id}/log`, { date: '2026-12-01', meal: 'custom_2' })).statusCode).toBe(400);
    expect((await req('POST', `/api/meal-favorites/${fav.id}/log`, { date: '2026-12-01', meal: 'dinner' })).statusCode).toBe(201);
  });

  it('isolation : la prise d’un autre compte ne compte pas ; entrée d’autrui → 404 avant la validation du repas', async () => {
    const reqA = await setup();
    expect((await reqA('PUT', '/api/account/preferences', { meals: MEALS_WITH_SNACK2 })).statusCode).toBe(200);
    const entryA = (await reqA('POST', '/api/diary/entries', entryIn('custom_2'))).json<DiaryEntry>();
    const reqB = request(ctx.app, await createUserWithSession(ctx.app));
    expect((await reqB('POST', '/api/diary/entries', entryIn('custom_2'))).statusCode).toBe(400);
    const res = await reqB('PUT', `/api/diary/entries/${entryA.id}`, { meal: 'custom_2' });
    expect(res.statusCode).toBe(404);
    expect((await reqB('PUT', `/api/diary/entries/${entryA.id}`, { meal: 'custom_9' })).statusCode).toBe(404);
    expect((await reqB('GET', '/api/diary/2026-12-01')).json<DiaryDay>().byMeal).not.toHaveProperty('custom_2');
  });
});

describe('GET /api/diary/summary', () => {
  it('totaux par jour, jours sans données omis, eau seule incluse', async () => {
    const req = await setup();
    const add = (date: string, q: number) =>
      req('POST', '/api/diary/entries', { date, meal: 'lunch', quantity_g: q, name: 'X', per100: per100(200, 10, 20, 5), origin: 'manual' });
    await add('2026-11-28', 100);
    await add('2026-11-28', 50);
    await add('2026-11-30', 200);
    await add('2026-12-05', 100);
    await req('POST', '/api/diary/water', { date: '2026-11-29', ml: 1000 });
    await req('POST', '/api/diary/water', { date: '2026-11-30', ml: 300 });
    const res = await req('GET', '/api/diary/summary?from=2026-11-27&to=2026-12-01');
    expect(res.statusCode).toBe(200);
    expect(res.json<DiarySummaryDay[]>()).toEqual([
      { date: '2026-11-28', kcal: 300, protein_g: 15, carbs_g: 30, fat_g: 7.5, water_ml: 0 },
      { date: '2026-11-29', kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, water_ml: 1000 },
      { date: '2026-11-30', kcal: 400, protein_g: 20, carbs_g: 40, fat_g: 10, water_ml: 300 },
    ]);
  });

  it('validation : dates obligatoires, ordre, 366 jours au maximum', async () => {
    const req = await setup();
    expect((await req('GET', '/api/diary/summary')).statusCode).toBe(400);
    expect((await req('GET', '/api/diary/summary?from=2026-12-02&to=2026-12-01')).statusCode).toBe(400);
    expect((await req('GET', '/api/diary/summary?from=2025-12-01&to=2026-12-01')).statusCode).toBe(200); // 366 jours
    const tooLong = await req('GET', '/api/diary/summary?from=2025-11-30&to=2026-12-01');
    expect(tooLong.statusCode).toBe(400);
    expect(tooLong.json<ApiError>().error.message).toMatch(/366 jours/);
  });
});
