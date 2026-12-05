/**
 * Phase 14 : catalogues multilingues (aliments OSAV, Open Food Facts, exercices, programmes), clés d'erreur et
 * avertissements du batch sous forme de codes. Services externes toujours simulés (`fetch` injecté).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ApiError, ExerciseMeta, ExerciseSummary, Food, FoodSearchResponse, Program } from '../../shared/types';
import { all, get, openDb, run } from '../src/db/index';
import { loadMigrations, migrate } from '../src/db/migrate';
import { BUILTIN_PROGRAMS } from '../src/seed/programs';
import { BUILTIN_NOTE_TEXTS, BUILTIN_PROGRAM_TEXTS } from '../src/seed/programsI18n';
import { BATCH_WARNING_TEMPLATES, batchWarningText, parseBatchWarning } from '../src/services/batchWarnings';
import { ERROR_MESSAGES, errorKeyOf } from '../src/services/errorMessages';
import { seedExercises } from '../src/services/seedExercises';
import { seedSwissFoods } from '../src/services/seedFoods';
import { ftsQuery, searchLocalFoods } from '../src/services/foods';
import { json, mockFetch, request } from './fixtures';
import { createUserWithSession, makeApp, type TestContext } from './helpers';
import { makeTrainingApp, SQUAT, type TrainingContext } from './training.helpers';

const SEED = join(__dirname, '..', 'src', 'seed');
const readJson = <T>(file: string) => JSON.parse(readFileSync(file, 'utf8')) as T;

let ctx: TestContext | TrainingContext | undefined;
afterEach(async () => {
  await ctx?.app.close();
  ctx = undefined;
});

const offline = () =>
  mockFetch(() => {
    throw new TypeError('fetch failed');
  });

async function foodsApp(locale: 'fr' | 'de' | 'it' | 'en', fetch = offline().fetch) {
  ctx = await makeApp({}, { fetch });
  seedSwissFoods(ctx.db, '2026-12-01T00:00:00Z');
  const req = request(ctx.app, await createUserWithSession(ctx.app, { username: 'gourmand' }));
  expect((await req('PUT', '/api/account/preferences', { locale })).statusCode).toBe(200);
  return req;
}

const search = async (req: ReturnType<typeof request>, q: string) => {
  const res = await req('GET', `/api/foods/search?q=${encodeURIComponent(q)}&limit=10`);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<FoodSearchResponse>().items;
};

describe('aliments suisses (OSAV) en 4 langues', () => {
  it('allemand : « Apfel » → « Apfel, roh » en tête, noms affichés en allemand', async () => {
    const req = await foodsApp('de');
    const items = await search(req, 'Apfel');
    expect(items[0]!.name).toBe('Apfel, roh');
    expect(items[0]!.source).toBe('swiss');
    // Fiche et catégorie dans la langue de l'utilisateur.
    const one = (await req('GET', `/api/foods/${items[0]!.id}`)).json<Food>();
    expect(one.name).toBe('Apfel, roh');
    expect(one.category).not.toMatch(/Fruits/);
  });

  it('italien : « mela » → « Mela, cruda » avant « Melanzana »', async () => {
    const req = await foodsApp('it');
    const items = await search(req, 'mela');
    expect(items[0]!.name).toBe('Mela, cruda');
    // Terme français : trouvé, affiché en italien.
    expect((await search(req, 'pomme crue')).map((f) => f.name)).toContain('Mela, cruda');
  });

  it('accents et graphies suisses ignorés : « muesli », « MUESLI », « muesl » trouvent « Müesli »', async () => {
    const req = await foodsApp('de');
    for (const q of ['muesli', 'MUESLI', 'Müesli', 'muesl']) {
      const items = await search(req, q);
      expect(items.some((f) => f.name.startsWith('Müesli')), q).toBe(true);
    }
  });

  it('français inchangé ; un nom dans une autre langue reste trouvable', async () => {
    const req = await foodsApp('fr');
    expect((await search(req, 'pomme'))[0]!.name).toMatch(/^Pomme[ ,]/);
    const apfel = await search(req, 'apfel roh');
    expect(apfel[0]!.name).toBe('Pomme, crue');
  });

  it('favoris triés selon le nom affiché (allemand)', async () => {
    const req = await foodsApp('de');
    const apfel = (await search(req, 'Apfel roh'))[0]!;
    const aprikose = (await search(req, 'Aprikose'))[0]!;
    expect(apfel.name).toBe('Apfel, roh');
    for (const f of [aprikose, apfel]) expect((await req('POST', `/api/foods/${f.id}/favorite`, { favorite: true })).statusCode).toBe(200);
    // Nom de référence français : « Abricot… » avant « Pomme… » ; en allemand : « Apfel » avant « Aprikose ».
    expect((await req('GET', '/api/foods/favorites')).json<Food[]>().map((f) => f.id)).toEqual([apfel.id, aprikose.id]);
  });

  it('couverture : chaque aliment a un nom en allemand, italien et anglais', () => {
    const data = readJson<{ foods: Array<{ id: string; i18n?: Record<string, { name?: string }> }> }>(
      join(SEED, 'swiss-foods.json'),
    );
    expect(data.foods.length).toBeGreaterThan(1000);
    for (const lang of ['de', 'it', 'en']) {
      const missing = data.foods.filter((f) => !f.i18n?.[lang]?.name).map((f) => f.id);
      expect(missing, lang).toEqual([]);
    }
  });
});

describe('Open Food Facts selon la langue', () => {
  const CODE = '7610000000123';
  const product = {
    code: CODE,
    status: 1,
    product: {
      code: CODE,
      product_name: 'Joghurt Erdbeer',
      product_name_fr: 'Yogourt fraise',
      product_name_de: 'Joghurt Erdbeer',
      product_name_it: 'Yogurt alla fragola',
      brands: 'Laiterie',
      nutriments: { 'energy-kcal_100g': 95, proteins_100g: 3.5, carbohydrates_100g: 14, fat_100g: 2.6 },
    },
  };
  const offMock = () =>
    mockFetch((url) => {
      if (url.startsWith('https://search.openfoodfacts.org/search')) return json({ hits: [{ code: CODE }] });
      if (url.includes(`/product/${CODE}`)) return json(product);
      return json({ status: 0 }, 404);
    });

  it('allemand : paramètres lc=de et langs=de, nom allemand', async () => {
    const mock = offMock();
    const req = await foodsApp('de', mock.fetch);
    const res = await req('GET', `/api/foods/barcode/${CODE}`);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<Food>().name).toBe('Joghurt Erdbeer');
    expect(mock.calls.some((c) => c.url.includes('lc=de'))).toBe(true);
    await search(req, 'joghurt');
    const searchCall = mock.calls.find((c) => c.url.startsWith('https://search.openfoodfacts.org/search'));
    expect(new URL(searchCall!.url).searchParams.get('langs')).toBe('de');
  });

  it('italien puis français : le même produit (cache) est affiché dans la langue de chacun', async () => {
    const mock = offMock();
    const req = await foodsApp('it', mock.fetch);
    expect((await req('GET', `/api/foods/barcode/${CODE}`)).json<Food>().name).toBe('Yogurt alla fragola');
    expect(mock.calls.some((c) => c.url.includes('lc=it'))).toBe(true);
    await req('PUT', '/api/account/preferences', { locale: 'fr' });
    expect((await req('GET', `/api/foods/barcode/${CODE}`)).json<Food>().name).toBe('Yogourt fraise');
    // Anglais absent : nom de référence du produit.
    await req('PUT', '/api/account/preferences', { locale: 'en' });
    expect((await req('GET', `/api/foods/barcode/${CODE}`)).json<Food>().name).toBe('Joghurt Erdbeer');
  });
});

describe('exercices en 4 langues', () => {
  const setLocale = async (c: TrainingContext, locale: string) =>
    expect((await c.api('PUT', '/api/account/preferences', { locale })).statusCode).toBe(200);

  it('allemand : « kniebeuge langhantel » → Barbell_Squat, noms en allemand', async () => {
    const c = await makeTrainingApp();
    ctx = c;
    await setLocale(c, 'de');
    const items = (await c.api('GET', '/api/exercises?q=kniebeuge%20langhantel&limit=10')).json<ExerciseSummary[]>();
    expect(items[0]!.id).toBe(SQUAT);
    expect(items[0]!.name).toBe('Kniebeuge mit der Langhantel');
    // Umlaut tapé sans accent ou en digramme.
    for (const q of ['bankdrucken', 'bankdruecken', 'Bankdrücken']) {
      const found = (await c.api('GET', `/api/exercises?q=${encodeURIComponent(q)}&limit=5`)).json<ExerciseSummary[]>();
      expect(found[0]?.name, q).toMatch(/Bankdrücken/);
    }
    // Sans recherche : liste triée selon l'allemand.
    const list = (await c.api('GET', '/api/exercises?limit=20')).json<ExerciseSummary[]>();
    const names = list.map((e) => e.name);
    expect(names).toEqual([...names].sort(new Intl.Collator('de').compare));
  });

  it('italien : recherche et étiquettes (muscles, équipement)', async () => {
    const c = await makeTrainingApp();
    ctx = c;
    await setLocale(c, 'it');
    const items = (await c.api('GET', '/api/exercises?q=squat%20bilanciere&limit=10')).json<ExerciseSummary[]>();
    expect(items.map((e) => e.id)).toContain(SQUAT);
    const meta = (await c.api('GET', '/api/exercises/meta')).json<ExerciseMeta>();
    expect(meta.muscles.find((m) => m.key === 'quadriceps')?.label).toBe('Quadricipiti');
    const one = (await c.api('GET', `/api/exercises/${SQUAT}`)).json<{ name: string; instructions_lang: string }>();
    expect(one.instructions_lang).toBe('en'); // consignes : anglais d'origine (aucune traduction IA)
  });

  it('couverture : chaque exercice a un nom en allemand et en italien', () => {
    const ids = readJson<Array<{ id: string }>>(join(SEED, 'exercises.json')).map((e) => e.id);
    for (const lang of ['de', 'it']) {
      const names = readJson<Record<string, string>>(join(SEED, `exercises-${lang}.json`));
      expect(ids.filter((id) => !names[id]?.trim()), lang).toEqual([]);
      expect(Object.keys(names).filter((id) => !ids.includes(id)), lang).toEqual([]);
    }
  });
});

describe('programmes tout faits traduits', () => {
  it('chaque programme, séance et note a sa traduction (de, it, en) ; liste en allemand', async () => {
    for (const p of BUILTIN_PROGRAMS) {
      for (const lang of ['de', 'it', 'en'] as const) {
        const t = BUILTIN_PROGRAM_TEXTS[p.key]?.[lang];
        expect(t, `${p.key}/${lang}`).toBeDefined();
        expect(t!.days).toHaveLength(p.days.length);
        for (const d of p.days) {
          for (const e of d.exercises) if (e.notes) expect(BUILTIN_NOTE_TEXTS[e.notes]?.[lang], e.notes).toBeTruthy();
        }
      }
    }
    const c = await makeTrainingApp();
    ctx = c;
    await c.api('PUT', '/api/account/preferences', { locale: 'de' });
    const programs = (await c.api('GET', '/api/programs')).json<Program[]>();
    const full = programs.find((p) => p.source === 'builtin' && p.days_per_week === 3 && p.level === 'beginner');
    expect(full?.name).toBe(BUILTIN_PROGRAM_TEXTS['fullbody-3']!.de.name);
    expect(full?.days[0]!.name).toBe(BUILTIN_PROGRAM_TEXTS['fullbody-3']!.de.days[0]);
  });
});

describe('coach : lieu par défaut dans la langue du compte', () => {
  it.each([
    ['de', 'Fitnesscenter'],
    ['it', 'Palestra'],
    ['en', 'Gym'],
  ])('%s → « %s » (créé dans la langue, renommable ensuite)', async (locale, name) => {
    const c = await makeTrainingApp();
    ctx = c;
    await c.api('PUT', '/api/account/preferences', { locale });
    const list = (await c.api('GET', '/api/coach/locations')).json<Array<{ name: string; is_default: boolean }>>();
    expect(list).toEqual([expect.objectContaining({ name, is_default: true })]);
    // Un changement de langue ultérieur ne renomme pas le lieu (donnée de l'utilisateur).
    await c.api('PUT', '/api/account/preferences', { locale: 'fr' });
    expect((await c.api('GET', '/api/coach/locations')).json<Array<{ name: string }>>()[0]!.name).toBe(name);
  });
});

describe('clés d’erreur stables', () => {
  it('le catalogue français est identique à web/src/locales/fr/server.json', () => {
    const web = readJson<{ errors: Record<string, string> }>(
      join(__dirname, '..', '..', 'web', 'src', 'locales', 'fr', 'server.json'),
    );
    expect(web.errors).toEqual(ERROR_MESSAGES);
  });

  it('chaque texte sans paramètre a une clé unique', () => {
    for (const [key, text] of Object.entries(ERROR_MESSAGES)) {
      if (!text.includes('{{')) expect(errorKeyOf(text), key).toBe(key);
    }
  });

  it('réponse 404 : clé retrouvée d’après le message ; 400 zod : sans clé', async () => {
    const req = await foodsApp('de');
    const res = await req('GET', '/api/foods/999999');
    expect(res.statusCode).toBe(404);
    expect(res.json<ApiError>().error).toMatchObject({ code: 'NOT_FOUND', key: 'food_not_found' });
    const bad = await req('GET', '/api/foods/search?q=');
    expect(bad.json<ApiError>().error.key).toBeUndefined();
  });
});

describe('avertissements du batch en codes', () => {
  it('aller-retour texte → code pour chaque modèle', () => {
    const samples: Array<[Parameters<typeof batchWarningText>, ReturnType<typeof parseBatchWarning>['params']]> = [
      [['default_targets'], {}],
      [['recipes_needed', { minimum: 4, requested: 3 }], { minimum: 4, requested: 3 }],
      [['session_too_long', { minutes: 180 }], { minutes: 180 }],
      [['no_recipe_for_group', { group: 'breakfast' }], { group: 'breakfast' }],
      [['few_recipes_for_group', { count: 1, group: 'main' }], { count: 1, group: 'main' }],
      [['no_other_recipe', { group: 'snack' }], { group: 'snack' }],
      [['partial_nutrition', { title: 'Curry, « maison »', percent: 60 }], { title: 'Curry, « maison »', percent: 60 }],
      [['estimated_weights', {}, ['Gratin', 'Soupe']], {}],
      [['site_kcal_gap', { title: 'Gratin', site_kcal: 400, kcal: 560 }], { title: 'Gratin', site_kcal: 400, kcal: 560 }],
      [
        ['portion_clamped', { grams: 350, title: 'Gratin', meal: 'dinner', kcal: 610, target: 774 }],
        { grams: 350, title: 'Gratin', meal: 'dinner', kcal: 610, target: 774 },
      ],
    ];
    const seen = new Set<string>();
    for (const [args, params] of samples) {
      const text = batchWarningText(...args);
      const w = parseBatchWarning(text);
      expect(w.key, text).toBe(args[0]);
      expect(w.params, text).toEqual(params);
      expect(w.text).toBe(text);
      seen.add(w.key);
    }
    expect(parseBatchWarning(batchWarningText('estimated_weights', {}, ['Gratin', 'Soupe'])).titles).toEqual(['Gratin', 'Soupe']);
    const rejected = parseBatchWarning(
      '3 recette(s) écartée(s) : trop longue (2), non compatible végétalien (1), contient « porc » (1), bizarre (1).',
    );
    expect(rejected).toMatchObject({
      key: 'rejected',
      params: { count: 3 },
      reasons: [
        { key: 'too_long', count: 2, params: {} },
        { key: 'diet', count: 1, params: { diet: 'vegan' } },
        { key: 'contains', count: 1, params: { term: 'porc' } },
        { key: 'text', count: 1, params: { text: 'bizarre' } },
      ],
    });
    seen.add('rejected');
    expect([...seen].sort()).toEqual(Object.keys(BATCH_WARNING_TEMPLATES).sort());
    expect(parseBatchWarning('Texte libre d’un ancien plan.')).toEqual({ key: 'text', params: {}, text: 'Texte libre d’un ancien plan.' });
  });

  it('modèles français identiques côté client (hors unités, formatées par le client)', () => {
    const web = readJson<{ batch: { warnings: Record<string, string> } }>(
      join(__dirname, '..', '..', 'web', 'src', 'locales', 'fr', 'server.json'),
    );
    const normalize = (s: string) =>
      s
        .replace(/\{\{(\w+)\}\}/g, '{$1}')
        .replace(/\{(kcal|site_kcal|target)\} kcal/g, '{$1}')
        .replace(/\{grams\} g/g, '{grams}')
        .replace(/\{minutes\} min/g, '{minutes}')
        .replace('(2000 kcal, 100 g de', '({kcal}, {protein} de');
    for (const [key, template] of Object.entries(BATCH_WARNING_TEMPLATES)) {
      expect(normalize(web.batch.warnings[key]!), key).toBe(normalize(template));
    }
  });
});

describe('migration 013 sur une base remplie', () => {
  it('index plein texte reconstruit, colonnes ajoutées, versions des catalogues réinitialisées', () => {
    const db = openDb(':memory:');
    migrate(db, loadMigrations().filter((m) => m.version <= 12));
    const NOW = '2026-12-01T00:00:00Z';
    run(
      db,
      `INSERT INTO foods (source, source_id, name, category, kcal, protein_g, carbs_g, fat_g, micros, created_at, updated_at)
       VALUES ('swiss', 'g1', 'Pomme, crue', 'Fruits frais', 52, 0.3, 12, 0.2, '{}', ?, ?),
              ('swiss', 'g2', 'Gâteau aux noisettes', 'Pâtisserie', 400, 6, 50, 20, '{}', ?, ?)`,
      NOW,
      NOW,
      NOW,
      NOW,
    );
    run(db, "INSERT INTO meta (key, value) VALUES ('swiss_foods_version', 'old'), ('exercises_version', 'old'), ('autre', 'x')");
    const exCols = all<{ name: string }>(db, 'PRAGMA table_info(exercises)').map((c) => c.name);
    expect(exCols).not.toContain('name_de');

    const applied = migrate(db);
    expect(applied.some((m) => m.startsWith('013'))).toBe(true);

    expect(all<{ name: string }>(db, 'PRAGMA table_info(foods)').map((c) => c.name)).toContain('i18n');
    expect(all<{ name: string }>(db, 'PRAGMA table_info(exercises)').map((c) => c.name)).toEqual(
      expect.arrayContaining(['name_de', 'name_it']),
    );
    expect(all(db, "SELECT key FROM meta WHERE key IN ('swiss_foods_version', 'exercises_version')")).toEqual([]);
    expect(get(db, "SELECT value FROM meta WHERE key = 'autre'")).toEqual({ value: 'x' });

    // Lignes existantes réindexées (accents ignorés).
    const ids = (q: string) => searchLocalFoods(db, 1, q, 10, 'fr').map((f) => f.name);
    expect(ids('pomme')).toEqual(['Pomme, crue']);
    expect(ids('gateau noisette')).toEqual(['Gâteau aux noisettes']);
    expect(ids('patisserie')).toEqual(['Gâteau aux noisettes']); // catégorie indexée
    // Traductions ajoutées ensuite : indexées par les déclencheurs.
    run(db, 'UPDATE foods SET i18n = ? WHERE source_id = ?', JSON.stringify({ de: { name: 'Apfel, roh' } }), 'g1');
    expect(searchLocalFoods(db, 1, 'apfel', 10, 'de').map((f) => f.name)).toEqual(['Apfel, roh']);
    run(db, "DELETE FROM foods WHERE source_id = 'g1'");
    expect(ids('pomme')).toEqual([]);
  });
});

describe('recherche plein texte : saisies hostiles et intégrité de l’index', () => {
  // Syntaxe FTS5 (guillemets, préfixe, NEAR, négation, groupes, filtres de colonne, opérateurs) et caractères divers.
  const HOSTILE = [
    '"', '""', 'pom"me', '*', 'pomme*', '**', 'NEAR(pomme lait)', 'NEAR', 'pomme -lait', '-', '(pomme', ')', '()',
    'pomme OR lait', 'AND', 'NOT pomme', 'a:b', 'name:pomme', '{name name_de}:pomme', '^pomme', '+', 'pomme + lait',
    "'; DROP TABLE foods;--", '\\', '%', '_', 'ß', 'ẞ', 'œ', '\u0000', '\u200b', '🍎', '   ', 'x'.repeat(100),
  ];

  it('ftsQuery ne produit que des termes entre guillemets, sans syntaxe FTS', () => {
    for (const q of HOSTILE) {
      const m = ftsQuery(q);
      if (m === null) continue;
      expect(m, q).toMatch(/^("[\p{L}\p{N}]+"\*)( "[\p{L}\p{N}]+"\*)*$/u);
    }
  });

  it('aucune erreur 500 sur les recherches d’aliments et d’exercices (4 langues)', async () => {
    const c = await makeTrainingApp();
    ctx = c;
    seedSwissFoods(c.db, '2026-12-01T00:00:00Z');
    for (const locale of ['fr', 'de', 'it', 'en']) {
      expect((await c.api('PUT', '/api/account/preferences', { locale })).statusCode).toBe(200);
      for (const q of HOSTILE) {
        const foods = await c.api('GET', `/api/foods/search?q=${encodeURIComponent(q)}&limit=10`);
        expect([200, 400], `aliments ${locale} ${JSON.stringify(q)} → ${foods.body}`).toContain(foods.statusCode);
        const ex = await c.api('GET', `/api/exercises?q=${encodeURIComponent(q)}&limit=10`);
        expect([200, 400], `exercices ${locale} ${JSON.stringify(q)} → ${ex.body}`).toContain(ex.statusCode);
      }
    }
    // Les tables sont intactes.
    expect(get<{ n: number }>(c.db, 'SELECT COUNT(*) AS n FROM foods')!.n).toBeGreaterThan(1000);
  });

  it('base complète : index cohérent après import, ré-import au démarrage et modifications', () => {
    const db = openDb(':memory:');
    migrate(db);
    seedSwissFoods(db, '2026-12-01T00:00:00Z');
    seedExercises(db);
    // Ré-import forcé (nouvelle version des fichiers) : passe par l'upsert et le déclencheur de mise à jour.
    run(db, "DELETE FROM meta WHERE key IN ('swiss_foods_version', 'exercises_version')");
    seedSwissFoods(db, '2026-12-02T00:00:00Z');
    seedExercises(db);
    // Ré-import sans changement : ignoré.
    expect(seedSwissFoods(db, '2026-12-03T00:00:00Z').skipped).toBe(true);
    run(db, "INSERT INTO foods_fts(foods_fts) VALUES('integrity-check')");
    run(db, "INSERT INTO exercises_fts(exercises_fts) VALUES('integrity-check')");
    const count = (sql: string) => get<{ n: number }>(db, sql)!.n;
    expect(count('SELECT COUNT(*) AS n FROM foods_fts')).toBe(count('SELECT COUNT(*) AS n FROM foods'));
    expect(count('SELECT COUNT(*) AS n FROM exercises_fts')).toBe(count('SELECT COUNT(*) AS n FROM exercises'));
    // Pas de doublon après ré-import : « Apfel, roh » apparaît une seule fois.
    expect(searchLocalFoods(db, 1, 'apfel roh', 50, 'de').filter((f) => f.name === 'Apfel, roh')).toHaveLength(1);
    // Performance : recherche d'une lettre (pire cas, 200 candidats reclassés) bien sous 100 ms.
    const t = performance.now();
    for (let i = 0; i < 10; i++) searchLocalFoods(db, 1, 'a', 25, 'de');
    expect((performance.now() - t) / 10).toBeLessThan(100);
  });
});

describe('programme tout fait dupliqué', () => {
  it('la copie reprend les textes dans la langue du compte', async () => {
    const c = await makeTrainingApp();
    ctx = c;
    await c.api('PUT', '/api/account/preferences', { locale: 'de' });
    const programs = (await c.api('GET', '/api/programs')).json<Program[]>();
    const full = programs.find((p) => p.source === 'builtin' && p.days_per_week === 3 && p.level === 'beginner')!;
    const res = await c.api('POST', `/api/programs/${full.id}/duplicate`);
    expect(res.statusCode, res.body).toBe(201);
    const copy = res.json<Program>();
    const de = BUILTIN_PROGRAM_TEXTS['fullbody-3']!.de;
    expect(copy.name).toBe(`${de.name} (Kopie)`);
    expect(copy.days.map((d) => d.name)).toEqual(de.days);
    // Donnée personnelle : plus retraduite si la langue change.
    await c.api('PUT', '/api/account/preferences', { locale: 'fr' });
    expect((await c.api('GET', `/api/programs/${copy.id}`)).json<Program>().name).toBe(`${de.name} (Kopie)`);
  });
});
