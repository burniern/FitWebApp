/**
 * Routes du batch cooking : parcours complet (adaptateurs + pages enregistrées → plan, créneaux, courses),
 * remplacement, journal, bibliothèque, proxy d'images, cuisine, limite quotidienne, reprise après redémarrage.
 * Réseau et DNS toujours simulés ; aucune IA.
 */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { BatchMealSlot, BatchPlan, BatchPlanSummary, BatchRecipe, DiaryDay, DiaryEntry, KitchenSettings, Recipe } from '../../shared/types';
import { AISLES } from '../../shared/types';
import { buildApp } from '../src/app';
import { all, get, openDb, run } from '../src/db/index';
import { loadMigrations, migrate } from '../src/db/migrate';
import { seedSwissFoods } from '../src/services/seedFoods';
import type { PushSender } from '../src/types';
import { request } from './fixtures';
import { fakeDns, fakeTime, html, image, MARMITON_REAL, recipeWeb } from './batch.helpers';
import { createUserWithSession, makeApp, makeConfig, type TestContext } from './helpers';

const PLAN = {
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
  appliances: ['oven', 'hob', 'blender'],
  use_library: true,
};
const TARGETS = { kcal: 2200, protein_g: 140, carbs_g: 250, fat_g: 70, fiber_g: 30, water_ml: 2500 };

interface Setup {
  ctx: TestContext;
  api: ReturnType<typeof request>;
  web: ReturnType<typeof recipeWeb>;
  pushes: Array<{ endpoint: string; payload: Record<string, unknown> }>;
}

let current: Setup | null = null;
afterEach(async () => {
  await current?.ctx.app.close();
  current = null;
});

async function setup(config: Parameters<typeof makeApp>[0] = {}): Promise<Setup> {
  const web = recipeWeb();
  const time = fakeTime();
  const pushes: Setup['pushes'] = [];
  const push: PushSender = {
    async send(target, payload) {
      pushes.push({ endpoint: target.endpoint, payload: JSON.parse(payload) as Record<string, unknown> });
    },
  };
  // Recherche automatique activée ici (adaptateurs conservés et testés) ; désactivée par défaut (test dédié).
  const ctx = await makeApp({ batchAutoSearch: true, ...config }, {
    fetch: web.fetch,
    dns: fakeDns(),
    push,
    batch: { sleep: time.sleep, monotonic: time.monotonic, seed: () => 12345 },
  });
  seedSwissFoods(ctx.db, '2026-12-01T00:00:00.000Z');
  const api = request(ctx.app, await createUserWithSession(ctx.app, { username: 'cuisinier' }));
  current = { ctx, api, web, pushes };
  return current;
}

async function withProfile(s: Setup): Promise<void> {
  const res = await s.api('PUT', '/api/profile', {
    sex: 'male', birth_date: '1990-01-01', height_cm: 180, weight_kg: 80, activity_level: 'moderate',
    goal: 'maintain', weekly_rate_kg: 0, targets_mode: 'manual', targets: TARGETS,
  });
  expect(res.statusCode, res.body).toBe(200);
}

async function generate(s: Setup, body: object = PLAN): Promise<BatchPlan> {
  const res = await s.api('POST', '/api/batch/plans', body);
  expect(res.statusCode, res.body).toBe(202);
  const summary = res.json<BatchPlanSummary>();
  expect(summary).toMatchObject({ status: 'queued', progress: 0, recipe_titles: [] });
  expect(summary).not.toHaveProperty('plan');
  await s.ctx.app.batch.whenIdle();
  const plan = await s.api('GET', `/api/batch/plans/${summary.id}`);
  expect(plan.statusCode).toBe(200);
  return plan.json<BatchPlan>();
}

describe('génération d’un plan (parcours complet simulé)', () => {
  it('recherche → lecture → nutrition → plan, créneaux, courses, session, Mes recettes, notification', async () => {
    const s = await setup();
    await withProfile(s);
    await s.api('POST', '/api/push/subscribe', { endpoint: 'https://web.push.apple.com/abc', keys: { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' } });
    const plan = await generate(s);
    expect(plan.status).toBe('done');
    expect(plan.progress).toBe(100);
    expect(plan.message).toBe('Plan prêt.');
    expect(plan.recipes).toHaveLength(2);
    expect(plan.recipe_titles).toEqual(plan.recipes.map((r) => r.title));
    // Recettes réelles du web simulé uniquement : ni soufflé (conservation) ni Thermomix (appareil manquant).
    for (const r of plan.recipes) {
      expect(r.title).not.toMatch(/Soufflé|Thermomix/);
      expect(r.source_url).toMatch(/^https:\/\/www\.(marmiton\.org|swissmilk\.ch)\//);
      expect(r.image_url).toMatch(/^https:\/\/(assets\.afcdn\.com|res\.cloudinary\.com|[\w.-]*swissmilk\.ch|[\w.-]*marmiton\.org)\//);
      expect(r.nutrition_coverage).toBeGreaterThanOrEqual(0.6);
      expect(r.per100.kcal).toBeGreaterThan(0);
      expect(r.recipe_id).not.toBeNull();
      expect(r.steps.length).toBeGreaterThan(0);
    }
    expect(plan.targets_per_meal).toEqual({ lunch: { kcal: 770, protein_g: 49 }, dinner: { kcal: 660, protein_g: 42 } });
    // 4 jours × 2 repas, jamais le même plat au dîner et au souper du même jour.
    expect(plan.slots).toHaveLength(8);
    for (const d of ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10']) {
      const day = plan.slots.filter((x) => x.date === d);
      expect(day.map((x) => x.meal)).toEqual(['lunch', 'dinner']);
      expect(day[0]!.batch_recipe_id).not.toBe(day[1]!.batch_recipe_id);
    }
    for (const slot of plan.slots) {
      const recipe = plan.recipes.find((r) => r.id === slot.batch_recipe_id)!;
      expect(slot.recipe_title).toBe(recipe.title);
      expect(slot.image_url).toBe(recipe.image_url);
      expect(slot.status).toBe('planned');
      expect(slot.portion_g).toBeGreaterThanOrEqual(120);
      expect(slot.portion_g).toBeLessThanOrEqual(900);
      expect(slot.nutrition.kcal).toBeCloseTo((recipe.per100.kcal * slot.portion_g) / 100, -1);
    }
    // Courses : non vides, métriques, triées selon l'ordre des rayons (défaut = AISLES).
    expect(plan.shopping.length).toBeGreaterThan(3);
    const order = AISLES.map((a) => a.key);
    const idx = plan.shopping.map((i) => order.indexOf(i.aisle));
    expect([...idx].sort((a, b) => a - b)).toEqual(idx);
    for (const i of plan.shopping) {
      expect([null, 'g', 'kg', 'ml', 'l', 'pièce', 'pièces']).toContain(i.unit);
      expect(i.checked).toBe(false);
      expect(i.from_recipes.length).toBeGreaterThan(0);
    }
    expect(plan.session_steps.length).toBeGreaterThan(0);
    const allSteps = plan.recipes.flatMap((r) => r.steps);
    for (const st of plan.session_steps) expect(allSteps).toContain(st.text);
    expect(plan.sources_used).toEqual([
      { site: 'marmiton.org', ok: true, message: expect.stringMatching(/lien\(s\) de recettes trouvé/) as unknown as string },
      { site: 'swissmilk.ch', ok: true, message: expect.stringMatching(/lien\(s\) de recettes trouvé/) as unknown as string },
    ]);
    expect(Array.isArray(plan.warnings)).toBe(true);
    expect(plan.warnings.join(' ')).toMatch(/écartée/);
    // Politesse : User-Agent, pas de pagination, robots.txt lu une fois par site.
    expect(s.web.calls.every((c) => c.headers['user-agent'] === 'FitWebApp/1.0 (usage personnel)')).toBe(true);
    expect(s.web.calls.some((c) => /[?&](page|start)=/.test(c.url))).toBe(false);
    expect(s.web.calls.filter((c) => c.url.endsWith('/robots.txt')).map((c) => c.url).sort()).toEqual([
      'https://www.marmiton.org/robots.txt',
      'https://www.swissmilk.ch/robots.txt',
    ]);
    // Copie dans « Mes recettes » (lien source dans les notes).
    const mine = (await s.api('GET', '/api/recipes')).json<Recipe[]>();
    expect(mine.map((r) => r.id).sort()).toEqual(plan.recipes.map((r) => r.recipe_id).sort());
    expect(mine[0]!.notes).toMatch(/^Source : (marmiton\.org|swissmilk\.ch) — https:\/\//);
    // Notification de fin.
    expect(s.pushes).toHaveLength(1);
    expect(s.pushes[0]!.payload).toMatchObject({ title: 'Batch cooking prêt', url: `/nutrition/batch/${plan.id}`, tag: `batch-${plan.id}` });
    // Liste et créneaux du jour.
    const list = (await s.api('GET', '/api/batch/plans')).json<BatchPlanSummary[]>();
    expect(list.map((p) => [p.id, p.status])).toEqual([[plan.id, 'done']]);
    const slots = (await s.api('GET', '/api/batch/slots?date=2026-12-08')).json<BatchMealSlot[]>();
    expect(slots.map((x) => x.meal)).toEqual(['lunch', 'dinner']);
    expect(slots[0]).toHaveProperty('recipe_title');
    expect(slots[0]).toHaveProperty('image_url');
    expect((await s.api('GET', '/api/batch/slots?date=2026-13-01')).statusCode).toBe(400);
    // Deuxième plan le même jour : recherches et pages servies par les caches (aucune nouvelle requête).
    const before = s.web.calls.map((c) => c.url);
    await generate(s);
    const added = s.web.calls.slice(before.length).map((c) => c.url);
    expect(added.filter((u) => /recherche/.test(u))).toEqual([]);
    expect(added.filter((u) => before.includes(u))).toEqual([]);
  });

  it('végétarien et sans four : seules des recettes compatibles ; repas du matin et collations', async () => {
    const s = await setup();
    const plan = await generate(s, {
      ...PLAN,
      meals: ['breakfast', 'lunch', 'dinner', 'snack'],
      recipe_count: 4,
      diet: ['vegetarian'],
      appliances: ['hob', 'blender'],
    });
    expect(plan.status).toBe('done');
    for (const r of plan.recipes) {
      expect(r.diet_flags).toContain('vegetarian');
      expect(r.appliances).not.toContain('oven');
    }
    const titles = plan.recipes.map((r) => r.title).join(' | ');
    expect(titles).toMatch(/Overnight oats/);
    expect(titles).toMatch(/Energy balls/);
    expect(titles).not.toMatch(/Chili|Poulet|jambon/);
    expect(plan.warnings).toContain('Profil incomplet : objectifs par défaut utilisés (2000 kcal, 100 g de protéines par jour).');
    const breakfast = plan.slots.filter((x) => x.meal === 'breakfast');
    expect(breakfast).toHaveLength(4);
    expect(new Set(breakfast.map((x) => x.recipe_title))).toEqual(new Set(['Overnight oats à la banane']));
  });

  it('aucune recette compatible : plan en échec avec message, notification', async () => {
    const s = await setup();
    await s.api('POST', '/api/push/subscribe', { endpoint: 'https://web.push.apple.com/x', keys: { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' } });
    const plan = await generate(s, { ...PLAN, max_recipe_minutes: 15 });
    expect(plan.status).toBe('failed');
    expect(plan.message).toMatch(/^Aucune recette ne correspond à vos critères/);
    expect(plan.slots).toEqual([]);
    expect(s.pushes[0]!.payload).toMatchObject({ title: 'Batch cooking', url: `/nutrition/batch/${plan.id}` });
  });

  it('un adaptateur en panne est ignoré (sources_used le signale)', async () => {
    const s = await setup();
    s.web.override.set('https://www.swissmilk.ch/robots.txt', () => new Response('panne', { status: 503 }));
    const plan = await generate(s);
    expect(plan.status).toBe('done');
    expect(plan.sources_used).toEqual([
      { site: 'marmiton.org', ok: true, message: expect.any(String) as unknown as string },
      { site: 'swissmilk.ch', ok: false, message: 'Le site n’autorise pas la lecture de cette page (robots.txt).' },
    ]);
  });

  it('validation des paramètres (zod strict, messages français)', async () => {
    const s = await setup();
    const bad = async (body: object) => {
      const r = await s.api('POST', '/api/batch/plans', body);
      expect(r.statusCode, JSON.stringify(body)).toBe(400);
      return r.json<{ error: { code: string; message: string } }>().error;
    };
    expect((await bad({ ...PLAN, days: 8 })).message).toMatch(/Nombre de jours : maximum 7/);
    expect((await bad({ ...PLAN, meals: [] })).message).toMatch(/au moins un repas/);
    expect((await bad({ ...PLAN, meals: ['goûter'] })).message).toMatch(/petit-déjeuner, dîner, souper ou collations/);
    expect((await bad({ ...PLAN, recipe_count: 7 })).code).toBe('VALIDATION');
    expect((await bad({ ...PLAN, appliances: ['four-a-pain'] })).message).toMatch(/Appareil inconnu/);
    expect((await bad({ ...PLAN, exclusions: ['<script>'] })).message).toMatch(/interdits/);
    expect((await bad({ ...PLAN, user_id: 2 })).code).toBe('VALIDATION');
    expect((await bad({ ...PLAN, extra_people: -1 })).code).toBe('VALIDATION');
  });
});

describe('remplacement, courses, journal', () => {
  it('remplacer une recette : 202, nouvelle recette, coches conservées, créneaux notés intacts', async () => {
    const s = await setup();
    await withProfile(s);
    const plan = await generate(s);
    const [first, second] = plan.recipes;
    // Coche d'un article commun et note d'un créneau du premier plat.
    const item = plan.shopping.find((i) => i.from_recipes.includes(second!.id))!;
    const patch = await s.api('PATCH', `/api/batch/plans/${plan.id}/shopping/${item.key}`, { checked: true });
    expect(patch.statusCode, patch.body).toBe(200);
    expect(patch.json()).toMatchObject({ key: item.key, checked: true });
    const firstSlot = plan.slots.find((x) => x.batch_recipe_id === first!.id)!;
    expect((await s.api('POST', `/api/batch/slots/${firstSlot.id}/log`)).statusCode).toBe(201);

    const res = await s.api('POST', `/api/batch/plans/${plan.id}/recipes/${first!.id}/replace`);
    expect(res.statusCode, res.body).toBe(202);
    expect(res.json<BatchPlanSummary>()).toMatchObject({ id: plan.id, status: 'computing' });
    expect(res.json()).not.toHaveProperty('plan');
    await s.ctx.app.batch.whenIdle();
    const after = (await s.api('GET', `/api/batch/plans/${plan.id}`)).json<BatchPlan>();
    expect(after.status).toBe('done');
    expect(after.message).toMatch(/^Recette remplacée par « /);
    expect(after.recipe_titles).not.toContain(first!.title);
    expect(after.recipe_titles).toContain(second!.title);
    expect(after.recipe_titles).toHaveLength(2);
    // Le créneau déjà noté garde son plat ; les autres créneaux prévus n'utilisent plus l'ancien.
    const kept = after.slots.find((x) => x.id === firstSlot.id)!;
    expect(kept).toMatchObject({ status: 'logged', batch_recipe_id: first!.id });
    expect(after.slots.filter((x) => x.status === 'planned' && x.batch_recipe_id === first!.id)).toEqual([]);
    expect(after.recipes.map((r) => r.id)).toContain(first!.id); // recette encore référencée par le créneau noté
    const again = after.shopping.find((i) => i.key === item.key);
    if (again) expect(again.checked).toBe(true);
    // Recette absente du plan : 404 ; article inconnu : 404 ; coche invalide : 400.
    expect((await s.api('POST', `/api/batch/plans/${plan.id}/recipes/999999/replace`)).statusCode).toBe(404);
    expect((await s.api('PATCH', `/api/batch/plans/${plan.id}/shopping/inconnu`, { checked: true })).statusCode).toBe(404);
    expect((await s.api('PATCH', `/api/batch/plans/${plan.id}/shopping/${item.key}`, { checked: 'oui' })).statusCode).toBe(400);
  });

  it('noter un repas prévu : entrée « recipe » avec la nutrition exacte, idempotent ; ignorer', async () => {
    const s = await setup();
    await withProfile(s);
    const plan = await generate(s);
    const slot = plan.slots[0]!;
    const recipe = plan.recipes.find((r) => r.id === slot.batch_recipe_id)!;
    const res = await s.api('POST', `/api/batch/slots/${slot.id}/log`);
    expect(res.statusCode, res.body).toBe(201);
    const entry = res.json<DiaryEntry>();
    expect(entry).toMatchObject({ date: slot.date, meal: slot.meal, origin: 'recipe', name: recipe.title, quantity_g: slot.portion_g });
    expect(entry.kcal).toBeCloseTo(slot.nutrition.kcal, 0);
    expect(entry.protein_g).toBeCloseTo(slot.nutrition.protein_g, 0);
    const myRecipe = (await s.api('GET', `/api/recipes/${recipe.recipe_id}`)).json<Recipe>();
    expect(entry.food_id).toBe(myRecipe.food_id);
    // Idempotent : même entrée, pas de doublon.
    const again = await s.api('POST', `/api/batch/slots/${slot.id}/log`);
    expect(again.statusCode).toBe(200);
    expect(again.json<DiaryEntry>().id).toBe(entry.id);
    const day = (await s.api('GET', `/api/diary/${slot.date}`)).json<DiaryDay>();
    expect(day.entries.filter((e) => e.origin === 'recipe')).toHaveLength(1);
    const slots = (await s.api('GET', `/api/batch/slots?date=${slot.date}`)).json<BatchMealSlot[]>();
    expect(slots.find((x) => x.id === slot.id)).toMatchObject({ status: 'logged', logged_entry_id: entry.id });
    // Ignorer : refusé si noté, permis sinon.
    expect((await s.api('POST', `/api/batch/slots/${slot.id}/skip`)).statusCode).toBe(409);
    const other = plan.slots[1]!;
    const skip = await s.api('POST', `/api/batch/slots/${other.id}/skip`);
    expect(skip.statusCode).toBe(200);
    expect(skip.json<BatchMealSlot>()).toMatchObject({ id: other.id, status: 'skipped', recipe_title: expect.any(String) as unknown as string });
    // Après suppression de l'entrée, le repas peut être noté de nouveau.
    expect((await s.api('DELETE', `/api/diary/entries/${entry.id}`)).statusCode).toBe(204);
    expect((await s.api('POST', `/api/batch/slots/${slot.id}/log`)).statusCode).toBe(201);
  });

  it('noter un repas prévu dans une prise supplémentaire des préférences (custom_<n>) ; clé inconnue → 400', async () => {
    const s = await setup();
    await withProfile(s);
    const plan = await generate(s);
    const slot = plan.slots[0]!;
    const unknown = await s.api('POST', `/api/batch/slots/${slot.id}/log`, { meal: 'custom_1' });
    expect(unknown.statusCode, unknown.body).toBe(400);
    expect((await s.api('POST', `/api/batch/slots/${slot.id}/log`, { meal: 'brunch' })).statusCode).toBe(400);
    const prefs = await s.api('PUT', '/api/account/preferences', {
      meals: [
        { key: 'breakfast', label: null, enabled: true, share: 0.2 },
        { key: 'lunch', label: null, enabled: true, share: 0.3 },
        { key: 'dinner', label: null, enabled: true, share: 0.3 },
        { key: 'snack', label: null, enabled: true, share: 0.1 },
        { key: 'custom_1', label: 'Goûter', enabled: true, share: 0.1 },
      ],
    });
    expect(prefs.statusCode, prefs.body).toBe(200);
    const res = await s.api('POST', `/api/batch/slots/${slot.id}/log`, { meal: 'custom_1' });
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json<DiaryEntry>()).toMatchObject({ meal: 'custom_1', date: slot.date, origin: 'recipe' });
    const day = (await s.api('GET', `/api/diary/${slot.date}`)).json<DiaryDay>();
    expect(day.byMeal.custom_1?.kcal).toBeCloseTo(res.json<DiaryEntry>().kcal, 1);
  });

  it('deux plans sur les mêmes jours : le journal ne propose que le créneau du plan le plus récent (notés conservés)', async () => {
    const s = await setup();
    await withProfile(s);
    const first = await generate(s);
    const noted = first.slots.find((x) => x.meal === 'lunch')!;
    expect((await s.api('POST', `/api/batch/slots/${noted.id}/log`)).statusCode).toBe(201);
    const second = await generate(s);
    const date = noted.date;
    const slots = (await s.api('GET', `/api/batch/slots?date=${date}`)).json<BatchMealSlot[]>();
    const planned = slots.filter((x) => x.status === 'planned');
    // Un seul « Prévu » par repas, venant du second plan ; le dîner noté du premier plan reste visible.
    expect(planned.map((x) => x.meal).sort()).toEqual(['dinner', 'lunch']);
    expect(planned.every((x) => second.slots.some((y) => y.id === x.id))).toBe(true);
    expect(slots.find((x) => x.id === noted.id)).toMatchObject({ status: 'logged' });
    // Le second plan supprimé : les créneaux du premier redeviennent proposés.
    expect((await s.api('DELETE', `/api/batch/plans/${second.id}`)).statusCode).toBe(204);
    const after = (await s.api('GET', `/api/batch/slots?date=${date}`)).json<BatchMealSlot[]>();
    expect(after.filter((x) => x.status === 'planned').every((x) => first.slots.some((y) => y.id === x.id))).toBe(true);
    expect(after.filter((x) => x.status === 'planned').map((x) => x.meal)).toEqual(['dinner']);
  });

  it('supprimer un plan : 204, créneaux supprimés, entrées du journal conservées', async () => {
    const s = await setup();
    const plan = await generate(s);
    await s.api('POST', `/api/batch/slots/${plan.slots[0]!.id}/log`);
    expect((await s.api('DELETE', `/api/batch/plans/${plan.id}`)).statusCode).toBe(204);
    expect((await s.api('GET', `/api/batch/plans/${plan.id}`)).statusCode).toBe(404);
    expect(get(s.ctx.db, 'SELECT COUNT(*) AS n FROM batch_slots')).toEqual({ n: 0 });
    expect(get(s.ctx.db, "SELECT COUNT(*) AS n FROM diary_entries WHERE origin = 'recipe'")).toEqual({ n: 1 });
    expect((await s.api('DELETE', `/api/batch/plans/${plan.id}`)).statusCode).toBe(404);
  });
});

describe('bibliothèque (import par lien)', () => {
  it('201 recette structurée, 400 domaine non autorisé, 422 sans recette, liste et suppression', async () => {
    const s = await setup();
    const ok = await s.api('POST', '/api/batch/library', { url: `${MARMITON_REAL}#avis` });
    expect(ok.statusCode, ok.body).toBe(201);
    const r = ok.json<BatchRecipe>();
    expect(r).toMatchObject({ title: 'Curry de lentilles aux carottes', source_url: MARMITON_REAL, source_site: 'marmiton.org', servings_original: 6 });
    expect(r.site_nutrition_kcal_per_serving).toBe(246);
    expect(r.ingredients[0]).toMatchObject({ original: '250 g de lentilles vertes', quantity: 250, unit: 'g', grams: 250, food_name: 'Lentille, entière, sèche', aisle: 'epicerie' });
    expect(r.appliances).toEqual(['hob']);
    expect(r.diet_flags).toEqual(expect.arrayContaining(['vegetarian', 'gluten_free', 'pork_free']));
    expect(r.diet_flags).not.toContain('lactose_free'); // crème fraîche
    // Phase 10 : URL d'origine (https, hôte d'images connu du site), jamais récupérée par le serveur.
    expect(r.image_url).toMatch(/^https:\/\/assets\.afcdn\.com\//);
    expect(s.web.calls.some((c) => c.url.includes('afcdn'))).toBe(false);

    const err = async (url: string, status: number) => {
      const res = await s.api('POST', '/api/batch/library', { url });
      expect(res.statusCode, `${url} ${res.body}`).toBe(status);
      return res.json<{ error: { message: string } }>().error.message;
    };
    expect(await err('https://evil.example/recette', 400)).toMatch(/^Ce site n’est pas autorisé/);
    expect(await err('http://www.marmiton.org/recettes/recette_x_1.aspx', 400)).toMatch(/https/);
    expect(await err('pas une url', 400)).toBe('Adresse invalide.');
    s.web.override.set('https://www.marmiton.org/recettes/vide.aspx', () => html('<html><body>Pas de recette</body></html>'));
    expect(await err('https://www.marmiton.org/recettes/vide.aspx', 422)).toBe('Aucune recette structurée trouvée sur cette page.');
    s.web.override.set('https://www.marmiton.org/recettes/vers-ailleurs.aspx', () => new Response(null, { status: 302, headers: { location: 'https://evil.example/' } }));
    expect(await err('https://www.marmiton.org/recettes/vers-ailleurs.aspx', 400)).toMatch(/autorisés/);

    const list = (await s.api('GET', '/api/batch/library')).json<BatchRecipe[]>();
    expect(list.map((x) => x.id)).toEqual([r.id]);
    // Utilisée en priorité par le générateur.
    const plan = await generate(s);
    expect(plan.recipes.map((x) => x.id)).toContain(r.id);
    expect((await s.api('DELETE', `/api/batch/library/${r.id}`)).statusCode).toBe(204);
    expect((await s.api('GET', '/api/batch/library')).json()).toEqual([]);
    // Encore utilisée par le plan : conservée pour le plan.
    expect((await s.api('GET', `/api/batch/plans/${plan.id}`)).json<BatchPlan>().recipes.map((x) => x.id)).toContain(r.id);
    expect((await s.api('DELETE', '/api/batch/library/999999')).statusCode).toBe(404);
  });
});

describe('phase 10 : photos d’origine et recherche automatique désactivée', () => {
  it('image_url = URL externe validée (https, hôte autorisé pour le site) ; proxy supprimé ; jamais téléchargée', async () => {
    const s = await setup();
    const r = (await s.api('POST', '/api/batch/library', { url: MARMITON_REAL })).json<BatchRecipe>();
    expect(r.image_url).toMatch(/^https:\/\/assets\.afcdn\.com\//);
    const lib = () => (s.api('GET', '/api/batch/library') as Promise<{ json: <T>() => T }>).then((x) => x.json<BatchRecipe[]>()[0]!.image_url);
    for (const [stored, expected] of [
      ['https://www.marmiton.org/img/a.jpg', 'https://www.marmiton.org/img/a.jpg'], // sous-domaine du site
      ['https://evil.example/a.jpg', null], // hôte non autorisé
      ['http://assets.afcdn.com/a.jpg', null], // pas https
      ['https://assets.afcdn.com:8443/a.jpg', null], // port explicite
      ['https://res.cloudinary.com/a.jpg', null], // hôte d'un autre site
      [null, null],
    ] as const) {
      run(s.ctx.db, 'UPDATE batch_library SET image_source_url = ? WHERE id = ?', stored, r.id);
      expect(await lib(), String(stored)).toBe(expected);
    }
    expect((await s.api('GET', `/api/batch/image/${r.id}`)).statusCode).toBe(404);
    expect(s.web.calls.some((c) => /afcdn|evil|cloudinary/.test(c.url))).toBe(false);
    expect(existsSync(join(s.ctx.config.dataDir, 'recipe-images'))).toBe(false);
  });

  it('par défaut (BATCH_AUTO_SEARCH=false) : aucune recherche sur les sites, plan généré depuis la bibliothèque personnelle', async () => {
    const s = await setup({ batchAutoSearch: false });
    await withProfile(s);
    // Bibliothèque vide : échec explicite, aucune page de recherche consultée.
    const empty = await generate(s);
    expect(empty.status).toBe('failed');
    expect(empty.message).toMatch(/importez des recettes par lien/);
    expect(s.web.calls.filter((c) => /recherche/.test(c.url))).toEqual([]);
    expect(empty.sources_used).toEqual([]);
    const r = (await s.api('POST', '/api/batch/library', { url: MARMITON_REAL })).json<BatchRecipe>();
    const plan = await generate(s, { ...PLAN, recipe_count: 1, use_library: false });
    expect(plan.status, plan.message ?? '').toBe('done');
    expect(plan.recipes.map((x) => x.id)).toEqual([r.id]);
    expect(plan.slots[0]!.image_url).toBe(r.image_url);
    expect(s.web.calls.filter((c) => /recherche/.test(c.url))).toEqual([]);
    // Bibliothèque strictement personnelle : un autre compte ne voit rien.
    const other = request(s.ctx.app, await createUserWithSession(s.ctx.app, { username: 'autre' }));
    expect((await other('GET', '/api/batch/library')).json()).toEqual([]);
  });
});

describe('Ma cuisine', () => {
  it('valeurs par défaut, enregistrement, validation (appareils connus, ordre = permutation complète)', async () => {
    const s = await setup();
    const def = (await s.api('GET', '/api/batch/kitchen')).json<KitchenSettings>();
    expect(def).toEqual({ appliances: ['oven', 'hob', 'microwave', 'blender'], aisle_order: AISLES.map((a) => a.key) });
    const order = [...def.aisle_order].reverse();
    const put = await s.api('PUT', '/api/batch/kitchen', { appliances: ['hob', 'air_fryer'], aisle_order: order });
    expect(put.statusCode, put.body).toBe(200);
    expect(put.json()).toEqual({ appliances: ['hob', 'air_fryer'], aisle_order: order });
    expect((await s.api('GET', '/api/batch/kitchen')).json()).toEqual({ appliances: ['hob', 'air_fryer'], aisle_order: order });
    const bad = async (body: object) => expect((await s.api('PUT', '/api/batch/kitchen', body)).statusCode).toBe(400);
    await bad({ appliances: ['four-solaire'], aisle_order: order });
    await bad({ appliances: ['hob', 'hob'], aisle_order: order });
    await bad({ appliances: [], aisle_order: order.slice(1) });
    await bad({ appliances: [], aisle_order: [...order.slice(1), order[1]] });
    await bad({ appliances: [], aisle_order: order, user_id: 1 });
    // Les appareils du profil sont utilisés par défaut ; l'ordre des rayons trie la liste des courses.
    const { appliances: _a, ...noAppliances } = PLAN;
    const plan = await generate(s, noAppliances);
    expect(plan.request.appliances).toEqual(['hob', 'air_fryer']);
    for (const r of plan.recipes) expect(r.appliances).not.toContain('oven');
    const idx = plan.shopping.map((i) => order.indexOf(i.aisle));
    expect([...idx].sort((a, b) => a - b)).toEqual(idx);
  });
});

describe('limites et robustesse', () => {
  it('limite quotidienne BATCH_DAILY_LIMIT : 429 RATE_LIMITED (plans et remplacements comptés)', async () => {
    const s = await setup({ batchDailyLimit: 2 });
    const plan = await generate(s);
    const rep = await s.api('POST', `/api/batch/plans/${plan.id}/recipes/${plan.recipes[0]!.id}/replace`);
    expect(rep.statusCode).toBe(202);
    await s.ctx.app.batch.whenIdle();
    const res = await s.api('POST', '/api/batch/plans', PLAN);
    expect(res.statusCode).toBe(429);
    expect(res.json()).toEqual({
      error: {
        code: 'RATE_LIMITED',
        message: 'Limite quotidienne de générations de batch cooking atteinte (2 par jour). Réessayez demain.',
        key: 'batch_daily_limit',
        params: { limit: 2 },
      },
    });
    // Le lendemain (date locale), à nouveau permis.
    s.ctx.clock.now = new Date('2026-12-02T10:00:00Z');
    expect((await s.api('POST', '/api/batch/plans', PLAN)).statusCode).toBe(202);
    await s.ctx.app.batch.whenIdle();
  });

  it('une tâche à la fois par utilisateur : les générations sont mises en file', async () => {
    const s = await setup();
    const a = (await s.api('POST', '/api/batch/plans', PLAN)).json<BatchPlanSummary>();
    const b = (await s.api('POST', '/api/batch/plans', PLAN)).json<BatchPlanSummary>();
    await s.ctx.app.batch.whenIdle();
    for (const id of [a.id, b.id]) expect((await s.api('GET', `/api/batch/plans/${id}`)).json<BatchPlan>().status).toBe('done');
    // Remplacement pendant une génération : 409.
    const c = (await s.api('POST', '/api/batch/plans', PLAN)).json<BatchPlanSummary>();
    const plan = (await s.api('GET', `/api/batch/plans/${a.id}`)).json<BatchPlan>();
    run(s.ctx.db, "UPDATE batch_plans SET status = 'fetching' WHERE id = ?", a.id);
    expect((await s.api('POST', `/api/batch/plans/${a.id}/recipes/${plan.recipes[0]!.id}/replace`)).statusCode).toBe(409);
    run(s.ctx.db, "UPDATE batch_plans SET status = 'done' WHERE id = ?", a.id);
    await s.ctx.app.batch.whenIdle();
    expect(c.status).toBe('queued');
  });

  it('reprise après redémarrage : tâches interrompues marquées « Interrompue, relancez »', async () => {
    const config = makeConfig();
    const db = openDb(':memory:');
    migrate(db);
    const first = await buildApp({ config, db, fetch: recipeWeb().fetch, dns: fakeDns() });
    const cookie = await createUserWithSession(first, { username: 'redemarrage' });
    const uid = get<{ id: number }>(db, "SELECT id FROM users WHERE username = 'redemarrage'")!.id;
    for (const status of ['queued', 'fetching', 'done']) {
      run(db, `INSERT INTO batch_plans (user_id, status, request, seed, created_at, updated_at) VALUES (?, ?, '{}', 1, 'x', 'x')`, uid, status);
    }
    await first.close();
    const second = await buildApp({ config, db, fetch: recipeWeb().fetch, dns: fakeDns() });
    const list = (await request(second, cookie)('GET', '/api/batch/plans')).json<BatchPlanSummary[]>();
    expect(list.map((p) => [p.status, p.message]).sort()).toEqual([
      ['done', null],
      ['failed', 'Interrompue, relancez la génération.'],
      ['failed', 'Interrompue, relancez la génération.'],
    ]);
    await second.close();
  });

  it('aucun appel à l’API Claude ni à un service non autorisé pendant une génération', async () => {
    let claudeCalls = 0;
    const s = await setup({ anthropicApiKey: 'sk-test' });
    (s.ctx.app.deps as { claude: unknown }).claude = { beta: { messages: { create: async () => { claudeCalls++; throw new Error('interdit'); } } } };
    await generate(s);
    expect(claudeCalls).toBe(0);
    for (const c of s.web.calls) expect(new URL(c.url).hostname).toMatch(/^(www\.marmiton\.org|www\.swissmilk\.ch)$/);
  });
});

describe('migration 008 : noms de repas suisses', () => {
  it('rappels par défaut non modifiés renommés (Dîner = midi, Souper = soir), rappels personnalisés intacts', () => {
    const db = openDb(':memory:');
    const all8 = loadMigrations();
    migrate(db, all8.filter((m) => m.version <= 7));
    run(db, "INSERT OR IGNORE INTO users (id, username, display_name, role, status, created_at, updated_at) VALUES (1, 'alice', 'Alice', 'admin', 'active', 'x', 'x')");
    const ins = (label: string, time: string, kind = 'meal') =>
      run(db, 'INSERT INTO reminders (user_id, kind, label, time) VALUES (1, ?, ?, ?)', kind, label, time);
    ins('Petit-déjeuner', '08:00');
    ins('Déjeuner', '12:30');
    ins('Dîner', '19:30');
    ins('Dîner', '20:00'); // heure modifiée : intact
    ins('Déjeuner pro', '12:30'); // libellé modifié : intact
    ins('Dîner', '19:30', 'custom'); // autre type : intact
    expect(migrate(db, all8.filter((m) => m.version <= 8))).toEqual(['008_batch_cooking.sql']);
    expect(all(db, 'SELECT kind, label, time FROM reminders ORDER BY id')).toEqual([
      { kind: 'meal', label: 'Petit-déjeuner', time: '08:00' },
      { kind: 'meal', label: 'Dîner', time: '12:30' },
      { kind: 'meal', label: 'Souper', time: '19:30' },
      { kind: 'meal', label: 'Dîner', time: '20:00' },
      { kind: 'meal', label: 'Déjeuner pro', time: '12:30' },
      { kind: 'custom', label: 'Dîner', time: '19:30' },
    ]);
  });
});
