import { afterEach, describe, expect, it } from 'vitest';
import type { ApiError, Food, FoodSearchResponse } from '../../shared/types';
import { get, run } from '../src/db/index';
import { seedSwissFoods } from '../src/services/seedFoods';
import { mapOffProduct } from '../src/services/openFoodFacts';
import { json, mockFetch, NOT_FOUND, NUTELLA, NUTELLA_CODE, offProduct, request } from './fixtures';
import { createUserWithSession, makeApp, sessionFor, userIdByName, type TestContext } from './helpers';
import type { FetchFn } from '../src/types';

let ctx: TestContext;
afterEach(async () => {
  await ctx.app.close();
});

async function setup(fetch?: FetchFn, seed = true) {
  ctx = await makeApp({}, fetch ? { fetch } : {});
  if (seed) seedSwissFoods(ctx.db, '2026-12-01T00:00:00Z');
  const cookie = await createUserWithSession(ctx.app, { username: 'gourmand' });
  return request(ctx.app, cookie);
}

/** Après un saut d'horloge de plus de 30 jours (expiration d'inactivité) : nouvelle session. */
const relogin = () => request(ctx.app, sessionFor(ctx.app, 'gourmand'));

const offline = () =>
  mockFetch(() => {
    throw new TypeError('fetch failed');
  });

const CUSTOM = {
  name: 'Barre protéinée maison',
  brand: null,
  category: 'Snacks',
  barcode: '12345678',
  serving_g: 40,
  serving_label: '1 barre (40 g)',
  kcal: 380,
  protein_g: 30,
  carbs_g: 35,
  fat_g: 12,
  fiber_g: 5,
  sugars_g: 10,
  sat_fat_g: 3,
  salt_g: 0.4,
  micros: { calcium_mg: 120 },
};

describe('authentification', () => {
  it('401 sans session', async () => {
    ctx = await makeApp();
    for (const url of ['/api/foods/search?q=pomme', '/api/foods/recent', '/api/foods/favorites', '/api/foods/1']) {
      const res = await ctx.app.inject({ method: 'GET', url });
      expect(res.statusCode).toBe(401);
    }
  });
});

describe('GET /api/foods/search (local)', () => {
  it('trouve « Pâtes » en tapant « pates » (accents ignorés), préfixes sur chaque mot', async () => {
    const req = await setup(offline().fetch);
    const res = await req('GET', '/api/foods/search?q=pates%20compl');
    expect(res.statusCode).toBe(200);
    const body = res.json<FoodSearchResponse>();
    expect(body.items.length).toBeGreaterThan(0);
    expect(body.items[0]!.name).toMatch(/^Pâtes alimentaires au blé complet/);
    for (const f of body.items) expect(f.source).toBe('swiss');
  });

  it('« pomme » : les noms commençant par le mot exact passent avant « Pommes chips »', async () => {
    const req = await setup(offline().fetch);
    const items = (await req('GET', '/api/foods/search?q=pomme&limit=5')).json<FoodSearchResponse>().items;
    expect(items[0]!.name).toMatch(/^Pomme[ ,]/);
    expect(items.findIndex((f) => f.name.startsWith('Pommes chips'))).not.toBe(0);
    const pates = (await req('GET', '/api/foods/search?q=PATES')).json<FoodSearchResponse>().items;
    expect(pates[0]!.name).toMatch(/^Pâtes/);
  });

  it('format Food complet, micros en JSON', async () => {
    const req = await setup(offline().fetch);
    const body = (await req('GET', '/api/foods/search?q=abricot%20sirop')).json<FoodSearchResponse>();
    const f = body.items[0]!;
    expect(f).toMatchObject({
      source: 'swiss',
      source_id: 'g621',
      name: 'Abricot, au sirop, en conserve, égoutté',
      category: 'Fruits cuits (conserves comprises)',
      kcal: 62,
      serving_g: null,
      favorite: false,
      barcode: null,
    });
    expect(f.micros.vit_c_mg).toBe(2.2);
  });

  it('classement : favoris puis aliments les plus utilisés avant la pertinence', async () => {
    const req = await setup(offline().fetch);
    const first = (await req('GET', '/api/foods/search?q=pomme')).json<FoodSearchResponse>().items;
    expect(first.length).toBeGreaterThan(3);
    const used = first[2]!;
    const fav = first[3]!;
    run(
      ctx.db,
      'INSERT INTO user_food_stats (user_id, food_id, use_count) VALUES (?, ?, 5)',
      userIdByName(ctx.db, 'gourmand'),
      used.id,
    );
    await req('POST', `/api/foods/${fav.id}/favorite`, { favorite: true });
    const items = (await req('GET', '/api/foods/search?q=pomme')).json<FoodSearchResponse>().items;
    expect(items[0]!.id).toBe(fav.id);
    expect(items[0]!.favorite).toBe(true);
    expect(items[1]!.id).toBe(used.id);
  });

  it('limite respectée, requête vide refusée, caractères spéciaux sans erreur', async () => {
    const req = await setup(offline().fetch);
    const body = (await req('GET', '/api/foods/search?q=a&limit=5')).json<FoodSearchResponse>();
    expect(body.items.length).toBeLessThanOrEqual(5);
    expect(body.offline).toBe(false); // < 3 caractères : OFF non interrogé
    expect((await req('GET', '/api/foods/search?q=')).statusCode).toBe(400);
    expect((await req('GET', '/api/foods/search?q=pomme&limit=500')).statusCode).toBe(400);
    const odd = await req('GET', `/api/foods/search?q=${encodeURIComponent('"pomme* OR (NEAR')}`);
    expect(odd.statusCode).toBe(200);
    const none = await req('GET', `/api/foods/search?q=${encodeURIComponent('!!!')}`);
    expect(none.json<FoodSearchResponse>().items).toEqual([]);
  });

  it('à pertinence égale, la base suisse passe avant le cache Open Food Facts', async () => {
    const req = await setup(offline().fetch);
    const now = '2026-12-01T00:00:00Z';
    for (const [code, kcal] of [['76100001', 225], ['76100002', 81]] as const) {
      run(
        ctx.db,
        `INSERT INTO foods (source, source_id, barcode, name, kcal, protein_g, carbs_g, fat_g, micros, created_at, updated_at)
         VALUES ('off', ?, ?, 'Pomme', ?, 0, 10, 0, '{}', ?, ?)`,
        code,
        code,
        kcal,
        now,
        now,
      );
    }
    const items = (await req('GET', '/api/foods/search?q=pomme')).json<FoodSearchResponse>().items;
    const firstOff = items.findIndex((f) => f.source === 'off');
    const crue = items.findIndex((f) => f.name === 'Pomme, crue');
    expect(crue).toBeGreaterThanOrEqual(0);
    expect(crue).toBeLessThan(firstOff);
  });

  it('syntaxe FTS5 neutralisée : guillemets, opérateurs, colonnes, parenthèses', async () => {
    const req = await setup(offline().fetch);
    for (const q of ['"', '*', '-', 'OR', '(', ')', 'NOT', 'AND pomme', 'pomme -crue', 'name:pomme', '^pomme', 'pomme"', "l'pomme", 'pomme NEAR(crue)', '{name}']) {
      const res = await req('GET', `/api/foods/search?q=${encodeURIComponent(q)}`);
      expect(res.statusCode, q).toBe(200);
    }
    // « pomme -crue » : le tiret n'est pas un opérateur d'exclusion, « crue » reste un terme requis.
    const items = (await req('GET', `/api/foods/search?q=${encodeURIComponent('pomme -crue')}`)).json<FoodSearchResponse>().items;
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((f) => /crue?/i.test(f.name) || /crue?/i.test(f.category ?? ''))).toBe(true);
  });

  it('utilise les URL Open Food Facts configurées (OFF_BASE_URL / OFF_SEARCH_URL)', async () => {
    const { fetch, calls } = offline();
    ctx = await makeApp({ offBaseUrl: 'http://off.invalid', offSearchUrl: 'http://search.invalid/s' }, { fetch });
    const req = request(ctx.app, await createUserWithSession(ctx.app));
    await req('GET', '/api/foods/search?q=pomme');
    await req('GET', '/api/foods/barcode/7610000000001');
    expect(calls.map((c) => c.url.split('?')[0])).toEqual([
      'http://search.invalid/s',
      'http://off.invalid/api/v2/product/7610000000001.json',
    ]);
  });

  it('OFF injoignable → offline: true mais résultats locaux renvoyés', async () => {
    const { fetch, calls } = offline();
    const req = await setup(fetch);
    const body = (await req('GET', '/api/foods/search?q=pomme')).json<FoodSearchResponse>();
    expect(body.offline).toBe(true);
    expect(body.items.length).toBeGreaterThan(0);
    expect(calls[0]!.url).toContain('search.openfoodfacts.org');
  });
});

describe('GET /api/foods/search (Open Food Facts en ligne)', () => {
  function offSearchMock(fail: string[] = []) {
    return mockFetch((url) => {
      if (url.startsWith('https://search.openfoodfacts.org/search')) {
        return json({ hits: [{ code: NUTELLA_CODE }, { code: '7613035000001' }, { code: '7613035000002' }, { code: 'abc' }] });
      }
      if (url.includes(`/product/${NUTELLA_CODE}.json`)) return json(NUTELLA);
      if (url.includes('/product/7613035000001.json')) {
        if (fail.includes('7613035000001')) throw new TypeError('timeout');
        return json(offProduct('7613035000001', 'Pâte à tartiner bio', { 'energy-kj_100g': 2092, proteins_100g: 7 }));
      }
      if (url.includes('/product/7613035000002.json')) {
        return json(offProduct('7613035000002', 'Sans énergie', { proteins_100g: 1 }));
      }
      return json(NOT_FOUND, 404);
    });
  }

  it('fusionne local puis OFF, ne garde que les produits avec énergie, met en cache', async () => {
    const { fetch, calls } = offSearchMock();
    const req = await setup(fetch);
    const res = await req('GET', '/api/foods/search?q=tartiner');
    const body = res.json<FoodSearchResponse>();
    expect(body.offline).toBe(false);
    const off = body.items.filter((f) => f.source === 'off');
    expect(off.map((f) => f.barcode)).toEqual([NUTELLA_CODE, '7613035000001']);
    expect(off[1]!.kcal).toBe(500); // 2092 kJ / 4,184
    expect(off[1]!.brand).toBe('Marque');
    // local d'abord
    const firstOff = body.items.findIndex((f) => f.source === 'off');
    expect(body.items.slice(0, firstOff).every((f) => f.source !== 'off')).toBe(true);

    const search = new URL(calls[0]!.url);
    expect(search.searchParams.get('q')).toContain('tartiner');
    expect(search.searchParams.get('langs')).toBe('fr');
    expect(calls[0]!.headers['user-agent']).toBe('FitWebApp/test');
    expect(get<{ n: number }>(ctx.db, "SELECT COUNT(*) AS n FROM foods WHERE source = 'off'")!.n).toBe(2);

    // 2e recherche : produits en cache (< 30 jours) → seule la recherche est rappelée, sans doublon
    calls.length = 0;
    const again = (await req('GET', '/api/foods/search?q=tartiner')).json<FoodSearchResponse>();
    expect(calls.map((c) => c.url).filter((u) => u.includes('/product/'))).toEqual([
      expect.stringContaining('/product/7613035000002.json'),
    ]);
    const ids = again.items.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(again.items.filter((f) => f.source === 'off')).toHaveLength(2);
  });

  it('un produit en échec est ignoré sans passer hors ligne', async () => {
    const { fetch } = offSearchMock(['7613035000001']);
    const req = await setup(fetch);
    const body = (await req('GET', '/api/foods/search?q=tartiner')).json<FoodSearchResponse>();
    expect(body.offline).toBe(false);
    expect(body.items.filter((f) => f.source === 'off').map((f) => f.barcode)).toEqual([NUTELLA_CODE]);
  });

  it('réponse 503 de la recherche → offline: true', async () => {
    const req = await setup(mockFetch(() => new Response('<html>', { status: 503 })).fetch);
    const body = (await req('GET', '/api/foods/search?q=tartiner')).json<FoodSearchResponse>();
    expect(body.offline).toBe(true);
  });
});

describe('GET /api/foods/barcode/:code', () => {
  it('produit trouvé : mappage OFF, mise en cache, User-Agent', async () => {
    const { fetch, calls } = mockFetch(() => json(NUTELLA));
    const req = await setup(fetch, false);
    const res = await req('GET', `/api/foods/barcode/${NUTELLA_CODE}`);
    expect(res.statusCode).toBe(200);
    const f = res.json<Food>();
    expect(f).toMatchObject({
      source: 'off',
      source_id: NUTELLA_CODE,
      barcode: NUTELLA_CODE,
      name: 'Nutella',
      brand: 'Ferrero, Nutella',
      category: 'Confectionary based spreads',
      kcal: 539,
      protein_g: 6.3,
      carbs_g: 57.5,
      fat_g: 30.9,
      fiber_g: 0,
      sugars_g: 56.3,
      sat_fat_g: 10.6,
      salt_g: 0.107,
      serving_g: 15,
      serving_label: '15 g',
    });
    expect(f.micros).toEqual({ sodium_mg: 42.8, calcium_mg: 120, vit_e_mg: 3.7, vit_d_ug: 2.5 });
    expect(calls[0]!.url).toBe(
      `https://world.openfoodfacts.org/api/v2/product/${NUTELLA_CODE}.json?fields=code,product_name,product_name_fr,product_name_de,product_name_it,product_name_en,generic_name,generic_name_fr,brands,categories,serving_size,serving_quantity,nutriments&lc=fr`,
    );
    expect(calls[0]!.headers['user-agent']).toBe('FitWebApp/test');

    // en cache depuis < 30 jours : pas de nouvel appel
    const again = await req('GET', `/api/foods/barcode/${NUTELLA_CODE}`);
    expect(again.json<Food>().id).toBe(f.id);
    expect(calls).toHaveLength(1);
  });

  it('cache de plus de 30 jours : rafraîchi depuis OFF', async () => {
    const { fetch, calls } = mockFetch(() => json(NUTELLA));
    const req = await setup(fetch, false);
    await req('GET', `/api/foods/barcode/${NUTELLA_CODE}`);
    ctx.clock.now = new Date('2027-01-15T10:00:00Z');
    await relogin()('GET', `/api/foods/barcode/${NUTELLA_CODE}`);
    expect(calls).toHaveLength(2);
  });

  it('produit corrigé par l’utilisateur : copie personnelle prioritaire, cache OFF partagé intact', async () => {
    const { fetch, calls } = mockFetch(() => json(NUTELLA));
    const req = await setup(fetch, false);
    const f = (await req('GET', `/api/foods/barcode/${NUTELLA_CODE}`)).json<Food>();
    const put = await req('PUT', `/api/foods/${f.id}`, { ...CUSTOM, barcode: NUTELLA_CODE, name: 'Nutella corrigé' });
    expect(put.statusCode).toBe(200);
    const copy = put.json<Food>();
    expect(copy.id).not.toBe(f.id);
    expect(copy).toMatchObject({ source: 'custom', source_id: null, name: 'Nutella corrigé' });
    expect(get<{ name: string; user_id: number | null }>(ctx.db, 'SELECT name, user_id FROM foods WHERE id = ?', f.id)).toEqual({
      name: 'Nutella',
      user_id: null,
    });
    ctx.clock.now = new Date('2027-04-01T10:00:00Z');
    const again = (await relogin()('GET', `/api/foods/barcode/${NUTELLA_CODE}`)).json<Food>();
    expect(again.id).toBe(copy.id);
    expect(again.name).toBe('Nutella corrigé');
    expect(calls).toHaveLength(1);
  });

  it('produit inconnu → 404 NOT_FOUND', async () => {
    const req = await setup(mockFetch(() => json(NOT_FOUND, 404)).fetch, false);
    const res = await req('GET', '/api/foods/barcode/7610000000000');
    expect(res.statusCode).toBe(404);
    const err = res.json<ApiError>().error;
    expect(err.code).toBe('NOT_FOUND');
    expect(err.message).toMatch(/Produit introuvable/);
  });

  it('statut 0 avec HTTP 200 → 404', async () => {
    const req = await setup(mockFetch(() => json({ status: 0, status_verbose: 'no code or invalid code' })).fetch, false);
    expect((await req('GET', '/api/foods/barcode/00000017')).statusCode).toBe(404);
  });

  it('OFF injoignable sans cache → 503 UPSTREAM_UNAVAILABLE', async () => {
    const req = await setup(offline().fetch, false);
    const res = await req('GET', `/api/foods/barcode/${NUTELLA_CODE}`);
    expect(res.statusCode).toBe(503);
    expect(res.json<ApiError>().error).toMatchObject({ code: 'UPSTREAM_UNAVAILABLE' });
    expect(res.json<ApiError>().error.message).toMatch(/Open Food Facts est injoignable/);
  });

  it('délai dépassé (AbortSignal) sans cache → 503', async () => {
    const fetch = (async (_url: string, init?: RequestInit) => {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    }) as unknown as FetchFn;
    const req = await setup(fetch, false);
    expect((await req('GET', `/api/foods/barcode/${NUTELLA_CODE}`)).statusCode).toBe(503);
  });

  it('OFF injoignable avec cache périmé → renvoie le cache', async () => {
    let up = true;
    const { fetch } = mockFetch(() => {
      if (!up) throw new TypeError('fetch failed');
      return json(NUTELLA);
    });
    const req = await setup(fetch, false);
    const f = (await req('GET', `/api/foods/barcode/${NUTELLA_CODE}`)).json<Food>();
    up = false;
    ctx.clock.now = new Date('2027-03-01T10:00:00Z');
    const res = await relogin()('GET', `/api/foods/barcode/${NUTELLA_CODE}`);
    expect(res.statusCode).toBe(200);
    expect(res.json<Food>().id).toBe(f.id);
  });

  it('code invalide → 400 ; aliment personnel avec ce code prioritaire', async () => {
    const { fetch, calls } = mockFetch(() => json(NUTELLA));
    const req = await setup(fetch, false);
    expect((await req('GET', '/api/foods/barcode/123')).statusCode).toBe(400);
    expect((await req('GET', '/api/foods/barcode/12345abc')).statusCode).toBe(400);
    expect((await req('GET', '/api/foods/barcode/123456789012345')).statusCode).toBe(400);
    const custom = (await req('POST', '/api/foods', CUSTOM)).json<Food>();
    const res = await req('GET', '/api/foods/barcode/12345678');
    expect(res.json<Food>().id).toBe(custom.id);
    expect(calls).toHaveLength(0);
  });

  it('produit sans énergie : renvoyé avec kcal 0', async () => {
    const req = await setup(mockFetch(() => json(offProduct('76130350', '', { proteins_100g: '3,5' }))).fetch, false);
    const f = (await req('GET', '/api/foods/barcode/76130350')).json<Food>();
    expect(f).toMatchObject({ kcal: 0, protein_g: 3.5, name: 'Produit 76130350', salt_g: null });
  });
});

describe('mapOffProduct', () => {
  it('sel déduit du sodium, kJ convertis, micros en mg/µg', () => {
    const d = mapOffProduct(
      {
        product_name: 'Test',
        nutriments: { energy_100g: 418.4, sodium_100g: 0.4, 'vitamin-b12_100g': 0.0000012, iodine_100g: 0.00015 },
      },
      '12345678',
    );
    expect(d.kcal).toBe(100);
    expect(d.salt_g).toBe(1);
    expect(d.micros).toEqual({ sodium_mg: 400, vit_b12_ug: 1.2, iodine_ug: 150 });
    expect(d.hasEnergy).toBe(true);
  });

  it('données aberrantes : kcal impossibles ignorées (repli sur les kJ), valeurs négatives et > 100 g bornées', () => {
    const kjInKcal = mapOffProduct({ product_name: 'X', nutriments: { 'energy-kcal_100g': 2250, 'energy-kj_100g': 2250 } }, '12345678');
    expect(kjInKcal.kcal).toBeCloseTo(537.76, 1);
    const absurd = mapOffProduct({ product_name: 'X', nutriments: { 'energy-kcal_100g': 99999 } }, '12345678');
    expect(absurd.hasEnergy).toBe(false);
    const neg = mapOffProduct(
      { product_name: '', nutriments: { 'energy-kcal_100g': '120,5', proteins_100g: -3, fat_100g: 250, sugars_100g: 'n/a' } },
      '12345678',
    );
    expect(neg).toMatchObject({ name: 'Produit 12345678', kcal: 120.5, protein_g: 0, fat_g: 100, sugars_g: null });
    const empty = mapOffProduct({}, '12345678');
    expect(empty).toMatchObject({ kcal: 0, hasEnergy: false, micros: {}, brand: null, serving_g: null });
  });
});

describe('CRUD aliments', () => {
  it('POST crée un aliment personnel, GET /:id le renvoie', async () => {
    const req = await setup(undefined, false);
    const res = await req('POST', '/api/foods', { ...CUSTOM, favorite: true });
    expect(res.statusCode).toBe(201);
    const f = res.json<Food>();
    expect(f).toMatchObject({ ...CUSTOM, source: 'custom', source_id: null, favorite: true });
    expect((await req('GET', `/api/foods/${f.id}`)).json<Food>()).toEqual(f);
    expect((await req('GET', '/api/foods/9999')).statusCode).toBe(404);
    expect((await req('GET', '/api/foods/abc')).statusCode).toBe(400);
  });

  it('validation : nom obligatoire, valeurs négatives et micros inconnus refusés', async () => {
    const req = await setup(undefined, false);
    for (const bad of [
      { ...CUSTOM, name: '  ' },
      { ...CUSTOM, kcal: -1 },
      { ...CUSTOM, protein_g: 120 },
      { ...CUSTOM, micros: { inconnu: 3 } },
      { ...CUSTOM, barcode: '12ab' },
      { name: 'Sans macros' },
    ]) {
      const res = await req('POST', '/api/foods', bad);
      expect(res.statusCode).toBe(400);
      expect(res.json<ApiError>().error.code).toBe('VALIDATION');
    }
  });

  it('valeurs facultatives absentes → null', async () => {
    const req = await setup(undefined, false);
    const f = (await req('POST', '/api/foods', { name: 'Simple', kcal: 100, protein_g: 1, carbs_g: 2, fat_g: 3 })).json<Food>();
    expect(f).toMatchObject({ fiber_g: null, sugars_g: null, sat_fat_g: null, salt_g: null, micros: {}, barcode: null, brand: null });
  });

  it('PUT : personnel modifiable ; catalogue → copie personnelle ; recette non', async () => {
    const req = await setup();
    const f = (await req('POST', '/api/foods', CUSTOM)).json<Food>();
    const res = await req('PUT', `/api/foods/${f.id}`, { ...CUSTOM, name: 'Barre v2', kcal: 400 });
    expect(res.statusCode).toBe(200);
    expect(res.json<Food>()).toMatchObject({ name: 'Barre v2', kcal: 400 });
    // recherchable sous le nouveau nom (FTS synchronisé)
    const found = (await req('GET', '/api/foods/search?q=barre%20v2')).json<FoodSearchResponse>().items;
    expect(found.map((x) => x.id)).toContain(f.id);

    const swiss = get<{ id: number; name: string }>(ctx.db, "SELECT id, name FROM foods WHERE source = 'swiss' LIMIT 1")!;
    await req('POST', `/api/foods/${swiss.id}/favorite`, { favorite: true });
    const r2 = await req('PUT', `/api/foods/${swiss.id}`, { ...CUSTOM, name: 'Ma version' });
    expect(r2.statusCode).toBe(200);
    const copy = r2.json<Food>();
    expect(copy).toMatchObject({ source: 'custom', name: 'Ma version', favorite: true });
    expect(copy.id).not.toBe(swiss.id);
    // L'original du catalogue est inchangé ; le favori est transféré à la copie.
    const orig = (await req('GET', `/api/foods/${swiss.id}`)).json<Food>();
    expect(orig).toMatchObject({ source: 'swiss', name: swiss.name, favorite: false });

    const recipe = (
      await req('POST', '/api/recipes', {
        name: 'Soupe',
        servings: 2,
        items: [{ food_id: null, name: 'Eau', quantity_g: 500, per100: { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 } }],
      })
    ).json<{ food_id: number }>();
    const r3 = await req('PUT', `/api/foods/${recipe.food_id}`, CUSTOM);
    expect(r3.statusCode).toBe(400);
    expect(r3.json<ApiError>().error.message).toMatch(/recette/);
    expect((await req('PUT', '/api/foods/99999', CUSTOM)).statusCode).toBe(404);
  });

  it('DELETE : uniquement les aliments personnels ; le journal garde son instantané', async () => {
    const req = await setup();
    const f = (await req('POST', '/api/foods', CUSTOM)).json<Food>();
    const entry = (
      await req('POST', '/api/diary/entries', { date: '2026-12-01', meal: 'snack', quantity_g: 40, food_id: f.id, origin: 'search' })
    ).json<{ id: number; kcal: number }>();
    expect((await req('DELETE', `/api/foods/${f.id}`)).statusCode).toBe(204);
    expect((await req('GET', `/api/foods/${f.id}`)).statusCode).toBe(404);
    const row = get<{ food_id: number | null; kcal: number; name: string }>(
      ctx.db,
      'SELECT food_id, kcal, name FROM diary_entries WHERE id = ?',
      entry.id,
    )!;
    expect(row).toEqual({ food_id: null, kcal: 152, name: CUSTOM.name });

    const swiss = get<{ id: number }>(ctx.db, "SELECT id FROM foods WHERE source = 'swiss' LIMIT 1")!;
    expect((await req('DELETE', `/api/foods/${swiss.id}`)).statusCode).toBe(400);
    expect((await req('DELETE', '/api/foods/99999')).statusCode).toBe(404);
  });

  it('favoris : POST /favorite et GET /favorites', async () => {
    const req = await setup(undefined, false);
    const a = (await req('POST', '/api/foods', { ...CUSTOM, name: 'Zeste' })).json<Food>();
    const b = (await req('POST', '/api/foods', { ...CUSTOM, name: 'Amande' })).json<Food>();
    expect((await req('POST', `/api/foods/${a.id}/favorite`, { favorite: true })).json<Food>().favorite).toBe(true);
    await req('POST', `/api/foods/${b.id}/favorite`, { favorite: true });
    expect((await req('GET', '/api/foods/favorites')).json<Food[]>().map((f) => f.name)).toEqual(['Amande', 'Zeste']);
    await req('POST', `/api/foods/${a.id}/favorite`, { favorite: false });
    expect((await req('GET', '/api/foods/favorites')).json<Food[]>().map((f) => f.id)).toEqual([b.id]);
    expect((await req('POST', `/api/foods/${a.id}/favorite`, { favorite: 'oui' })).statusCode).toBe(400);
    expect((await req('POST', '/api/foods/9999/favorite', { favorite: true })).statusCode).toBe(404);
  });

  it('récents : 20 derniers aliments utilisés, du plus récent au plus ancien', async () => {
    const req = await setup(undefined, false);
    const ids: number[] = [];
    for (let i = 0; i < 22; i++) {
      const f = (await req('POST', '/api/foods', { ...CUSTOM, name: `Aliment ${i}` })).json<Food>();
      ids.push(f.id);
      ctx.clock.now = new Date(Date.parse('2026-12-01T10:00:00Z') + i * 60_000);
      await req('POST', '/api/diary/entries', { date: '2026-12-01', meal: 'lunch', quantity_g: 10, food_id: f.id, origin: 'search' });
    }
    const recent = (await req('GET', '/api/foods/recent')).json<Food[]>();
    expect(recent).toHaveLength(20);
    expect(recent[0]!.id).toBe(ids[21]);
    expect(recent.at(-1)!.id).toBe(ids[2]);
  });
});

describe('metricServingLabel (Open Food Facts)', () => {
  it('conserve un libellé métrique, remplace les unités impériales par des grammes fr-CH', async () => {
    const { metricServingLabel } = await import('../src/services/openFoodFacts');
    expect(metricServingLabel('1 barre (40 g)', 40)).toBe('1 barre (40 g)');
    expect(metricServingLabel('1 oz (28.35 g)', 28.35)).toBe('28,4 g');
    expect(metricServingLabel('2 tbsp', 30)).toBe('30 g');
    expect(metricServingLabel(null, 12.5)).toBe('12,5 g');
  });
});
