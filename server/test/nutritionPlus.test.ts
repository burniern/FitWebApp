/**
 * Phase 19 « Nutrition + » : copie de repas / journée, raccourcis (comme hier, repas habituel), bilan hebdomadaire,
 * jeûne intermittent, plats Ciqual, mémoire des corrections photo (IA simulée), notifications du planificateur.
 */
import type { BetaMessage } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  ApiError,
  DiaryCopyResponse,
  DiaryDay,
  DiaryShortcuts,
  Fast,
  FastingState,
  FoodSearchResponse,
  PhotoAnalysis,
  PhotoMemoryEntry,
  ReviewSettings,
  WeeklyReview,
} from '../../shared/types';
import { all, get, run } from '../src/db/index';
import { EXPORTED_TABLES } from '../src/services/accountExport';
import { PHOTO_MEMORY_MAX } from '../src/services/photoMemory';
import { tick, type SchedulerDeps } from '../src/services/scheduler';
import { menuchPortion, seedCiqualFoods, seedSwissFoods } from '../src/services/seedFoods';
import type { ClaudeClient, PushSender, PushTarget } from '../src/types';
import { per100, request } from './fixtures';
import { createUserWithSession, makeApp, userIdByName, type TestContext } from './helpers';

let ctx: TestContext;
afterEach(async () => {
  await ctx.app.close();
});

// Horloge des tests : mardi 2026-12-01 10:00 UTC (11:00 à Zurich).
const TODAY = '2026-12-01';
const PROFILE = {
  sex: 'female', birth_date: '1990-05-05', height_cm: 168, weight_kg: 62, activity_level: 'light',
  goal: 'maintain', weekly_rate_kg: 0, targets_mode: 'auto',
};

async function setup(name = 'nina', opts: Parameters<typeof makeApp>[1] = {}) {
  ctx = await makeApp({ anthropicApiKey: 'sk-test' }, opts);
  return request(ctx.app, await createUserWithSession(ctx.app, { username: name }));
}

type Api = Awaited<ReturnType<typeof setup>>;

async function addEntry(api: Api, date: string, meal: string, name: string, quantity = 100, kcal = 200) {
  const res = await api('POST', '/api/diary/entries', { date, meal, quantity_g: quantity, name, per100: per100(kcal, 10, 20, 5), origin: 'manual' });
  expect(res.statusCode, res.body).toBe(201);
}

describe('Copie de repas et de journée', () => {
  it('copie un repas, idempotente, sans l’eau ; limite J+7', async () => {
    const api = await setup();
    await addEntry(api, '2026-11-30', 'breakfast', 'Flocons d’avoine', 60, 370);
    await addEntry(api, '2026-11-30', 'breakfast', 'Lait demi-écrémé', 200, 47);
    expect((await api('POST', '/api/diary/water', { date: '2026-11-30', ml: 500 })).statusCode).toBe(201);

    const first = await api('POST', '/api/diary/copy', { from_date: '2026-11-30', from_meal: 'breakfast', to_date: TODAY, to_meal: 'breakfast' });
    expect(first.statusCode).toBe(201);
    const body = first.json<DiaryCopyResponse>();
    expect(body.created.map((e) => [e.name, e.quantity_g, e.meal, e.date])).toEqual([
      ['Flocons d’avoine', 60, 'breakfast', TODAY],
      ['Lait demi-écrémé', 200, 'breakfast', TODAY],
    ]);
    expect(body.skipped).toBe(0);

    // Rejeu (double tap, reprise hors ligne) : rien n'est dupliqué.
    const again = await api('POST', '/api/diary/copy', { from_date: '2026-11-30', from_meal: 'breakfast', to_date: TODAY, to_meal: 'breakfast' });
    expect(again.statusCode).toBe(200);
    expect(again.json<DiaryCopyResponse>()).toEqual({ created: [], skipped: 2 });

    const day = (await api('GET', `/api/diary/${TODAY}`)).json<DiaryDay>();
    expect(day.entries).toHaveLength(2);
    expect(day.water).toEqual([]); // l'eau n'est jamais copiée

    // Vers un autre repas.
    const toSnack = await api('POST', '/api/diary/copy', { from_date: '2026-11-30', from_meal: 'breakfast', to_date: TODAY, to_meal: 'snack' });
    expect(toSnack.json<DiaryCopyResponse>().created).toHaveLength(2);

    // J+7 accepté, J+8 refusé.
    expect((await api('POST', '/api/diary/copy', { from_date: '2026-11-30', from_meal: 'breakfast', to_date: '2026-12-08', to_meal: 'breakfast' })).statusCode).toBe(201);
    const far = await api('POST', '/api/diary/copy', { from_date: '2026-11-30', from_meal: 'breakfast', to_date: '2026-12-09', to_meal: 'breakfast' });
    expect(far.statusCode).toBe(400);
    expect(far.json<ApiError>().error.key).toBe('copy_too_far');
  });

  it('copie une journée (chaque aliment garde son repas) et valide la requête', async () => {
    const api = await setup();
    await addEntry(api, '2026-11-29', 'breakfast', 'Pain complet');
    await addEntry(api, '2026-11-29', 'dinner', 'Soupe de légumes');
    const res = await api('POST', '/api/diary/copy', { from_date: '2026-11-29', to_date: TODAY });
    expect(res.statusCode).toBe(201);
    expect(res.json<DiaryCopyResponse>().created.map((e) => e.meal)).toEqual(['breakfast', 'dinner']);

    const cases: Array<[object, string]> = [
      [{ from_date: '2026-11-29', to_date: TODAY, to_meal: 'lunch' }, 'copy_day_keeps_meals'],
      [{ from_date: TODAY, to_date: TODAY }, 'copy_same_day'],
      [{ from_date: '2026-11-29', from_meal: 'breakfast', to_date: TODAY }, 'copy_target_meal'],
      [{ from_date: TODAY, from_meal: 'breakfast', to_date: TODAY, to_meal: 'breakfast' }, 'copy_same_meal'],
      [{ from_date: '2026-11-20', from_meal: 'lunch', to_date: TODAY, to_meal: 'lunch' }, 'copy_empty'],
    ];
    for (const [payload, key] of cases) {
      const r = await api('POST', '/api/diary/copy', payload);
      expect(r.statusCode, key).toBe(400);
      expect(r.json<ApiError>().error.key).toBe(key);
    }
    // Schéma strict : pas de champ inconnu (user_id n'est jamais lu du corps).
    expect((await api('POST', '/api/diary/copy', { from_date: '2026-11-29', to_date: TODAY, user_id: 1 })).statusCode).toBe(400);
    expect((await api('POST', '/api/diary/copy', { from_date: '2026-11-29', to_date: TODAY, to_meal: 'custom_9' })).statusCode).toBe(400);
  });

  it('ne copie que le journal de l’utilisateur courant', async () => {
    const api = await setup('alice');
    await addEntry(api, '2026-11-30', 'lunch', 'Plat secret');
    const bob = request(ctx.app, await createUserWithSession(ctx.app, { username: 'bob' }));
    const r = await bob('POST', '/api/diary/copy', { from_date: '2026-11-30', from_meal: 'lunch', to_date: TODAY, to_meal: 'lunch' });
    expect(r.statusCode).toBe(400);
    expect(r.json<ApiError>().error.key).toBe('copy_empty');
  });
});

describe('Raccourcis des repas vides', () => {
  it('« comme hier » et repas habituel (≥ 3 fois sur 14 jours), seulement pour les repas vides', async () => {
    const api = await setup();
    for (const d of ['2026-11-24', '2026-11-26', '2026-11-28']) {
      await addEntry(api, d, 'breakfast', 'Muesli');
      await addEntry(api, d, 'breakfast', 'Yogourt nature');
    }
    await addEntry(api, '2026-11-30', 'breakfast', 'Croissant', 60, 400);
    await addEntry(api, TODAY, 'lunch', 'Salade');

    const sc = (await api('GET', `/api/diary/${TODAY}/shortcuts`)).json<DiaryShortcuts>();
    expect(sc.date).toBe(TODAY);
    expect(sc.meals.breakfast?.previous).toMatchObject({ date: '2026-11-30', count: 1, kcal: 240, names: ['Croissant'] });
    expect(sc.meals.breakfast?.usual).toMatchObject({ date: '2026-11-28', occurrences: 3, count: 2, names: ['Muesli', 'Yogourt nature'] });
    expect(sc.meals.lunch).toBeUndefined(); // déjà rempli

    // Un autre utilisateur ne voit aucun raccourci tiré du journal de nina.
    const bob = request(ctx.app, await createUserWithSession(ctx.app, { username: 'bob' }));
    expect((await bob('GET', `/api/diary/${TODAY}/shortcuts`)).json<DiaryShortcuts>().meals).toEqual({});
  });

  it('pas de repas habituel sous 3 occurrences', async () => {
    const api = await setup();
    for (const d of ['2026-11-26', '2026-11-28']) await addEntry(api, d, 'dinner', 'Pâtes');
    const sc = (await api('GET', `/api/diary/${TODAY}/shortcuts`)).json<DiaryShortcuts>();
    expect(sc.meals.dinner?.usual).toBeNull();
    expect(sc.meals.dinner?.previous?.date).toBe('2026-11-28');
  });
});

describe('Bilan hebdomadaire', () => {
  it('semaine précédente par défaut : moyennes, jours dans la cible, eau, poids, constats', async () => {
    const api = await setup();
    expect((await api('PUT', '/api/profile', PROFILE)).statusCode).toBe(200);
    for (const d of ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27']) {
      await addEntry(api, d, 'lunch', 'Repas équilibré', 1000, 190);
      await api('POST', '/api/diary/water', { date: d, ml: 2000 });
    }
    await api('POST', '/api/weights', { date: '2026-11-18', weight_kg: 63 });
    await api('POST', '/api/weights', { date: '2026-11-25', weight_kg: 62.4 });

    const res = await api('GET', '/api/review/week');
    expect(res.statusCode, res.body).toBe(200);
    const r = res.json<WeeklyReview>();
    expect(r).toMatchObject({ week_start: '2026-11-23', week_end: '2026-11-29', current: false, days_elapsed: 7, logged_days: 5, has_next: true });
    expect(r.days).toHaveLength(7);
    expect(r.averages?.kcal).toBe(1900);
    expect(r.target_averages?.kcal).toBeGreaterThan(1500);
    expect(r.in_target_days).toBe(r.days.filter((d) => d.in_target).length);
    expect(r.weight).toMatchObject({ avg_kg: 62.4, previous_avg_kg: 63, change_kg: -0.6 });
    expect(r.insights.length).toBeGreaterThanOrEqual(2);
    expect(r.insights.length).toBeLessThanOrEqual(3);
    expect(r.insights[0]).toMatchObject({ key: 'logging_good' });

    // Semaine en cours : jours futurs signalés, pas de semaine suivante.
    const cur = (await api('GET', '/api/review/week?start=2026-11-30')).json<WeeklyReview>();
    expect(cur).toMatchObject({ current: true, days_elapsed: 2, has_next: false });
    expect(cur.days.filter((d) => d.future)).toHaveLength(5);

    expect((await api('GET', '/api/review/week?start=2026-11-24')).json<ApiError>().error.key).toBe('review_monday');
    expect((await api('GET', '/api/review/week?start=2026-12-07')).json<ApiError>().error.key).toBe('review_future');
    expect((await api('GET', '/api/review/week?start=x')).statusCode).toBe(400);
  });

  it('séances terminées comptées (point d’extension des activités)', async () => {
    const api = await setup();
    const uid = userIdByName(ctx.db, 'nina');
    run(
      ctx.db,
      `INSERT INTO workouts (id, user_id, name, started_at, ended_at, status, updated_at) VALUES ('w1', ?, 'Haut du corps', '2026-11-24T17:00:00.000Z', '2026-11-24T18:00:00.000Z', 'done', '2026-11-24T18:00:00.000Z')`,
      uid,
    );
    // Cardio (phase 18) : jour local de la séance ; la séance du lundi suivant n'est pas comptée.
    for (const [id, date, seconds] of [['c1', '2026-11-25', 1800], ['c2', '2026-11-29', 2700], ['c3', '2026-11-30', 600]] as const) {
      run(
        ctx.db,
        `INSERT INTO cardio_sessions (id, user_id, activity, started_at, date, duration_s, met, created_at, updated_at)
         VALUES (?, ?, 'run', ?, ?, ?, 9.8, ?, ?)`,
        id,
        uid,
        `${date}T07:00:00.000Z`,
        date,
        seconds,
        `${date}T08:00:00.000Z`,
        `${date}T08:00:00.000Z`,
      );
    }
    const r = (await api('GET', '/api/review/week?start=2026-11-23')).json<WeeklyReview>();
    expect(r.activities).toEqual([
      { kind: 'strength', sessions: 1, minutes: 60 },
      { kind: 'cardio', sessions: 2, minutes: 75 },
    ]);
  });

  it('réglage de la notification du lundi : désactivée par défaut, validée', async () => {
    const api = await setup();
    expect((await api('GET', '/api/review/settings')).json<ReviewSettings>()).toEqual({ push_enabled: false, push_time: '08:30' });
    expect((await api('PUT', '/api/review/settings', { push_enabled: true, push_time: '07:15' })).json()).toEqual({ push_enabled: true, push_time: '07:15' });
    expect((await api('PUT', '/api/review/settings', { push_enabled: true, push_time: '25:00' })).statusCode).toBe(400);
    expect((await api('PUT', '/api/review/settings', { push_enabled: true, push_time: '07:15', user_id: 2 })).statusCode).toBe(400);
  });
});

const UUID1 = '0b7f6a1e-8a4c-4a43-9a3b-2d1f0e5c6a71';
const UUID2 = '6c9d8e2f-1b3a-4c5d-8e7f-9a0b1c2d3e4f';

describe('Jeûne intermittent', () => {
  it('démarrer (idempotent), un seul en cours, terminer, modifier, historique et série', async () => {
    const api = await setup();
    expect((await api('GET', '/api/account/preferences')).json<{ fasting: boolean }>().fasting).toBe(false);
    const start = '2026-11-30T18:00:00.000Z';
    const r1 = await api('POST', '/api/fasts', { client_id: UUID1, started_at: start, target_minutes: 960, preset: '16:8', notify: true });
    expect(r1.statusCode).toBe(201);
    const fast = r1.json<Fast>();
    expect(fast).toMatchObject({ started_at: start, ended_at: null, target_minutes: 960, preset: '16:8', notify: true, completed: false });

    // Rejeu hors ligne : même client_id → même jeûne.
    const replay = await api('POST', '/api/fasts', { client_id: UUID1, started_at: start, target_minutes: 960, preset: '16:8' });
    expect(replay.statusCode).toBe(200);
    expect(replay.json<Fast>().id).toBe(fast.id);
    const other = await api('POST', '/api/fasts', { client_id: UUID2, target_minutes: 720, preset: '12:12' });
    expect(other.statusCode).toBe(409);
    expect(other.json<ApiError>().error.key).toBe('fast_already_active');

    let state = (await api('GET', '/api/fasts')).json<FastingState>();
    expect(state.active?.id).toBe(fast.id);

    // Fin : 10:00 UTC le 1er décembre → 16 h, objectif atteint.
    const ended = await api('POST', `/api/fasts/${fast.id}/end`, {});
    expect(ended.json<Fast>()).toMatchObject({ ended_at: '2026-12-01T10:00:00.000Z', completed: true });
    expect((await api('POST', `/api/fasts/${fast.id}/end`, {})).json<ApiError>().error.key).toBe('fast_already_ended');

    state = (await api('GET', '/api/fasts')).json<FastingState>();
    expect(state).toMatchObject({ active: null, streak_days: 1, completed_count: 1, longest_minutes: 960 });
    expect(state.history).toHaveLength(1);

    // Correction a posteriori : début plus tard → objectif non atteint.
    const edited = await api('PUT', `/api/fasts/${fast.id}`, { started_at: '2026-11-30T20:00:00.000Z' });
    expect(edited.json<Fast>()).toMatchObject({ completed: false });
    expect((await api('PUT', `/api/fasts/${fast.id}`, { ended_at: '2026-11-30T19:00:00.000Z' })).json<ApiError>().error.key).toBe('fast_end_before_start');
    expect((await api('PUT', `/api/fasts/${fast.id}`, { ended_at: '2026-12-02T10:00:00.000Z' })).json<ApiError>().error.key).toBe('fast_end_future');
    expect((await api('PUT', `/api/fasts/${fast.id}`, { started_at: '2026-11-27T09:00:00.000Z' })).json<ApiError>().error.key).toBe('fast_too_long');
    expect((await api('PUT', `/api/fasts/${fast.id}`, {})).statusCode).toBe(400);

    // Futur refusé ; durée cible bornée ; préréglage inconnu refusé.
    expect((await api('POST', '/api/fasts', { client_id: UUID2, started_at: '2026-12-01T12:00:00.000Z', target_minutes: 960, preset: '16:8' })).json<ApiError>().error.key).toBe('fast_start_future');
    expect((await api('POST', '/api/fasts', { client_id: UUID2, target_minutes: 30, preset: 'custom' })).statusCode).toBe(400);
    expect((await api('POST', '/api/fasts', { client_id: UUID2, target_minutes: 960, preset: '20:4' })).statusCode).toBe(400);

    // Une fin sur un jeûne en cours passe par /end.
    const active = (await api('POST', '/api/fasts', { client_id: UUID2, target_minutes: 720, preset: '12:12' })).json<Fast>();
    expect((await api('PUT', `/api/fasts/${active.id}`, { ended_at: '2026-12-01T10:00:00.000Z' })).json<ApiError>().error.key).toBe('fast_end_active');

    expect((await api('DELETE', `/api/fasts/${fast.id}`)).statusCode).toBe(204);
    expect((await api('DELETE', `/api/fasts/${fast.id}`)).statusCode).toBe(404);
  });

  it('jeûne oublié plus de 72 h : la fin est ramenée à 72 h au lieu d’être refusée', async () => {
    const api = await setup();
    // Démarré 97 h avant l'horloge des tests (2026-12-01T10:00Z).
    const fast = (
      await api('POST', '/api/fasts', { client_id: UUID1, started_at: '2026-11-27T09:00:00.000Z', target_minutes: 960, preset: '16:8' })
    ).json<Fast>();
    // L'appareil envoie toujours l'heure de fin (maintenant) : acceptée, bornée à 72 h.
    const ended = await api('POST', `/api/fasts/${fast.id}/end`, { ended_at: '2026-12-01T10:00:00.000Z' });
    expect(ended.statusCode, ended.body).toBe(200);
    expect(ended.json<Fast>()).toMatchObject({ ended_at: '2026-11-30T09:00:00.000Z', completed: true });
    expect((await api('GET', '/api/fasts')).json<FastingState>().active).toBeNull();
  });
});

// ───────────── Notifications du planificateur ─────────────

function pushMock() {
  const sent: Array<{ title: string; body: string; url?: string }> = [];
  const push: PushSender = {
    async send(_t: PushTarget, payload: string) {
      sent.push(JSON.parse(payload) as { title: string; body: string; url?: string });
    },
  };
  return { push, sent };
}

const KEYS = { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' };

describe('Notifications de fin de jeûne et du bilan', () => {
  it('fin de jeûne : une seule notification, seulement si la fonction est active', async () => {
    const m = pushMock();
    const api = await setup('nina', { push: m.push });
    await api('POST', '/api/push/subscribe', { endpoint: 'https://web.push.apple.com/abc', keys: KEYS });
    await api('PUT', '/api/account/preferences', { fasting: true });
    await api('POST', '/api/fasts', { client_id: UUID1, started_at: '2026-12-01T00:00:00.000Z', target_minutes: 960, preset: '16:8', notify: true });
    const deps: SchedulerDeps = { db: ctx.db, push: m.push, tz: ctx.config.tz };
    expect((await tick(deps, new Date('2026-12-01T15:59:00Z'))).fasts).toBe(0);
    expect((await tick(deps, new Date('2026-12-01T16:00:00Z'))).fasts).toBe(1);
    expect((await tick(deps, new Date('2026-12-01T16:01:00Z'))).fasts).toBe(0);
    expect(m.sent.at(-1)).toMatchObject({ title: 'Jeûne terminé', url: '/jeune' });
    expect(m.sent.at(-1)!.body).toContain('16');
  });

  it('bilan du lundi : désactivé par défaut, puis envoyé une fois à l’heure choisie', async () => {
    const m = pushMock();
    const api = await setup('nina', { push: m.push });
    await api('POST', '/api/push/subscribe', { endpoint: 'https://web.push.apple.com/abc', keys: KEYS });
    await addEntry(api, '2026-11-30', 'lunch', 'Repas');
    const deps: SchedulerDeps = { db: ctx.db, push: m.push, tz: ctx.config.tz };
    const monday = new Date('2026-12-07T07:00:00Z'); // 08:00 à Zurich
    expect((await tick(deps, monday)).reviews).toBe(0); // non activé
    await api('PUT', '/api/review/settings', { push_enabled: true, push_time: '08:00' });
    expect((await tick(deps, new Date('2026-12-07T06:59:00Z'))).reviews).toBe(0); // pas encore l'heure
    expect((await tick(deps, monday)).reviews).toBe(1);
    expect((await tick(deps, new Date('2026-12-07T07:05:00Z'))).reviews).toBe(0);
    expect(m.sent.at(-1)).toMatchObject({ title: 'Votre bilan de la semaine', url: '/progres?onglet=bilan&semaine=2026-11-30' });
    expect(m.sent.at(-1)!.body).toContain('1 jour');
    // Mardi : rien.
    expect((await tick(deps, new Date('2026-12-08T07:00:00Z'))).reviews).toBe(0);
  });
});

// ───────────── Plats Ciqual et portions menuCH ─────────────

describe('Plats composés Ciqual (ANSES) et base suisse', () => {
  it('import idempotent, mesure, recherche « quiche lorraine » et filtre des plats', async () => {
    const api = await setup();
    seedSwissFoods(ctx.db, '2026-11-01T00:00:00.000Z');
    const t0 = performance.now();
    const res = seedCiqualFoods(ctx.db, '2026-11-01T00:00:00.000Z');
    const ms = performance.now() - t0;
    expect(res.imported).toBeGreaterThan(500);
    expect(ms).toBeLessThan(5000);
    expect(seedCiqualFoods(ctx.db, '2026-11-01T00:00:00.000Z').skipped).toBe(true);
    const n = get<{ n: number }>(ctx.db, "SELECT COUNT(*) AS n FROM foods WHERE source = 'ciqual' AND dish = 1 AND user_id IS NULL")!.n;
    expect(n).toBe(res.imported);

    const search = (await api('GET', '/api/foods/search?q=quiche%20lorraine')).json<FoodSearchResponse>();
    const quiche = search.items.find((f) => f.source === 'ciqual');
    expect(quiche?.name).toMatch(/^Quiche lorraine/);
    expect(quiche?.dish).toBe(true);
    expect(quiche?.serving_g).toBeNull(); // pas de portion officielle → 100 g / saisie en grammes

    const dishes = (await api('GET', '/api/foods/dishes?q=hachis%20parmentier')).json<FoodSearchResponse>();
    expect(dishes.items.length).toBeGreaterThan(0);
    expect(dishes.items.every((f) => f.dish)).toBe(true);
    // Filtre « plats » : un aliment simple n'y figure pas.
    const apples = (await api('GET', '/api/foods/dishes?q=pomme%20crue')).json<FoodSearchResponse>();
    expect(apples.items.every((f) => f.dish)).toBe(true);
    // Sans recherche : liste des plats (base suisse + Ciqual).
    const list = (await api('GET', '/api/foods/dishes')).json<FoodSearchResponse>();
    expect(list.items.length).toBeGreaterThan(10);
    expect((await api('GET', `/api/foods/dishes?q=${'x'.repeat(101)}`)).statusCode).toBe(400);

    // Soupe : portion médiane menuCH (220 g), source citée.
    const soup = get<{ serving_g: number; serving_source: string }>(
      ctx.db,
      "SELECT serving_g, serving_source FROM foods WHERE source = 'ciqual' AND name LIKE 'Soupe aux lentilles%'",
    );
    expect(soup).toEqual({ serving_g: 220, serving_source: 'menuch' });

    // Pas de doublon avec la base suisse (Tarte au citron présente une seule fois).
    const tartes = all<{ source: string }>(ctx.db, "SELECT source FROM foods WHERE name = 'Tarte au citron'");
    expect(tartes.length).toBeLessThanOrEqual(1);

    // Nom anglais indexé ; en allemand, repli sur le nom français ou anglais.
    await api('PUT', '/api/account/preferences', { locale: 'en' });
    const en = (await api('GET', '/api/foods/dishes?q=quiche')).json<FoodSearchResponse>();
    expect(en.items.some((f) => f.source === 'ciqual' && /quiche/i.test(f.name))).toBe(true);
  });

  it('portions menuCH : seulement les catégories documentées', () => {
    expect(menuchPortion({ name: 'Velouté de potiron', ciqualSubgroup: '0102' })).toBe(220);
    expect(menuchPortion({ name: 'Fondue au fromage' })).toBe(200);
    expect(menuchPortion({ name: 'Lasagnes à la bolognaise', ciqualSubgroup: '0103' })).toBeNull();
  });
});

// ───────────── Mémoire des corrections photo (IA simulée) ─────────────

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
const AI_RESULT = {
  description: 'Assiette de riz et poulet',
  notes: '',
  items: [
    { name: 'Riz blanc cuit', quantity_g: 180, confidence: 'high', kcal: 130, protein_g: 2.7, carbs_g: 28, fat_g: 0.3, fiber_g: 0.4, sugars_g: 0.1, sat_fat_g: 0.1, salt_g: 0 },
    { name: 'Blanc de poulet', quantity_g: 120, confidence: 'medium', kcal: 165, protein_g: 31, carbs_g: 0, fat_g: 3.6, fiber_g: 0, sugars_g: 0, sat_fat_g: 1, salt_g: 0.2 },
  ],
};

function fakeClaude() {
  let calls = 0;
  const client: ClaudeClient = {
    beta: {
      messages: {
        create: async () => {
          calls++;
          return {
            id: 'msg_test',
            type: 'message',
            role: 'assistant',
            model: 'claude-opus-5-5',
            content: [{ type: 'text', text: JSON.stringify(AI_RESULT), citations: null }],
            stop_reason: 'end_turn',
            stop_sequence: null,
            usage: { input_tokens: 1000, output_tokens: 200 },
          } as unknown as BetaMessage;
        },
      },
    },
  };
  return { client, calls: () => calls };
}

function photoRequest(cookie: string) {
  const boundary = '----fwtest19';
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="photo"; filename="repas.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`),
    JPEG,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return ctx.app.inject({
    method: 'POST',
    url: '/api/ai/analyze-photo',
    cookies: { fw_session: cookie },
    payload,
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  });
}

describe('Mémoire des corrections photo', () => {
  it('apprend une correction puis l’applique à la photo suivante, sans appel IA supplémentaire', async () => {
    const claude = fakeClaude();
    ctx = await makeApp({ anthropicApiKey: 'sk-test' }, { claude: claude.client });
    const cookie = await createUserWithSession(ctx.app, { username: 'nina' });
    const api = request(ctx.app, cookie);

    const first = (await photoRequest(cookie)).json<PhotoAnalysis>();
    expect(first.items[0]).toMatchObject({ name: 'Riz blanc cuit', quantity_g: 180 });
    expect(first.items[0]!.memory ?? null).toBeNull();

    const risotto = per100(166, 3, 26, 5);
    const learn = await api('POST', '/api/photo-memory/learn', {
      items: [
        { ai_name: 'Riz blanc cuit', ai_quantity_g: 180, name: 'Risotto aux champignons', quantity_g: 270, per100: risotto },
        // Pas de changement → rien n'est mémorisé.
        { ai_name: 'Blanc de poulet', ai_quantity_g: 120, name: 'Blanc de poulet', quantity_g: 120, per100: first.items[1]!.per100 },
      ],
    });
    expect(learn.json()).toEqual({ learned: 1, forgotten: 0 });

    const callsBefore = claude.calls();
    const second = (await photoRequest(cookie)).json<PhotoAnalysis>();
    expect(claude.calls()).toBe(callsBefore + 1); // un seul appel : l'analyse elle-même
    expect(second.items[0]).toMatchObject({
      name: 'Risotto aux champignons',
      quantity_g: 270,
      per100: risotto,
      memory: { original: { name: 'Riz blanc cuit', quantity_g: 180 }, replaced: true, quantity_factor: 1.5 },
    });
    expect(second.items[1]!.memory).toBeNull();

    const list = (await api('GET', '/api/photo-memory')).json<PhotoMemoryEntry[]>();
    expect(list).toEqual([expect.objectContaining({ label: 'Riz blanc cuit', food_name: 'Risotto aux champignons', quantity_factor: 1.5, uses: 1, applied_count: 1 })]);

    // Isolation : un autre utilisateur n'en profite pas.
    const bobCookie = await createUserWithSession(ctx.app, { username: 'bob' });
    const bobResult = (await photoRequest(bobCookie)).json<PhotoAnalysis>();
    expect(bobResult.items[0]).toMatchObject({ name: 'Riz blanc cuit', quantity_g: 180 });
    expect(bobResult.items[0]!.memory ?? null).toBeNull();

    // « Annuler » : la correction est oubliée.
    const undo = await api('POST', '/api/photo-memory/learn', {
      items: [{ ai_name: 'Riz blanc cuit', ai_quantity_g: 180, name: 'Riz blanc cuit', quantity_g: 180, per100: first.items[0]!.per100, undone: true }],
    });
    expect(undo.json()).toEqual({ learned: 0, forgotten: 1 });
    expect((await photoRequest(cookie)).json<PhotoAnalysis>().items[0]!.name).toBe('Riz blanc cuit');

    // Libellé IA trop long : tronqué à 200 caractères, l'apprentissage ne doit pas échouer.
    const longLabel = await api('POST', '/api/photo-memory/learn', {
      items: [{ ai_name: 'Assiette '.repeat(40), ai_quantity_g: 200, name: 'Assiette du jour', quantity_g: 250, per100: risotto }],
    });
    expect(longLabel.statusCode).toBe(200);
    expect(longLabel.json()).toEqual({ learned: 1, forgotten: 0 });
  });

  it('facteur de quantité moyen, aliment du catalogue, suppression, plafond, export', async () => {
    const api = await setup();
    const uid = userIdByName(ctx.db, 'nina');
    const food = await api('POST', '/api/foods', { name: 'Pain bis maison', kcal: 240, protein_g: 9, carbs_g: 45, fat_g: 2 });
    expect(food.statusCode, food.body).toBe(201);
    const foodId = food.json<{ id: number }>().id;
    const item = (q: number) => ({ ai_name: 'Pain', ai_quantity_g: 100, name: 'Pain bis maison', quantity_g: q, food_id: foodId, per100: per100(250, 8, 48, 3) });
    await api('POST', '/api/photo-memory/learn', { items: [item(150)] });
    await api('POST', '/api/photo-memory/learn', { items: [item(50)] });
    const [entry] = (await api('GET', '/api/photo-memory')).json<PhotoMemoryEntry[]>();
    expect(entry).toMatchObject({ food_id: foodId, uses: 2, quantity_factor: 1 });
    // Les valeurs mémorisées sont celles de l'aliment (pas celles envoyées).
    const stored = get<{ per100: string }>(ctx.db, 'SELECT per100 FROM photo_corrections WHERE user_id = ?', uid)!;
    expect(JSON.parse(stored.per100)).toMatchObject({ kcal: 240 });

    // Aliment personnel d'autrui : jamais référencé.
    const bob = request(ctx.app, await createUserWithSession(ctx.app, { username: 'bob' }));
    await bob('POST', '/api/photo-memory/learn', { items: [{ ...item(100), ai_name: 'Pain' }] });
    const bobRow = get<{ food_id: number | null }>(ctx.db, 'SELECT food_id FROM photo_corrections WHERE user_id = ?', userIdByName(ctx.db, 'bob'));
    expect(bobRow?.food_id ?? null).toBeNull();
    expect((await bob('DELETE', `/api/photo-memory/${entry!.id}`)).statusCode).toBe(404);

    expect((await api('DELETE', `/api/photo-memory/${entry!.id}`)).statusCode).toBe(204);
    expect((await api('GET', '/api/photo-memory')).json()).toEqual([]);

    // Plafond par utilisateur.
    for (let i = 0; i < PHOTO_MEMORY_MAX + 5; i += 50) {
      const items = Array.from({ length: 50 }, (_, k) => ({ ai_name: `Plat ${i + k}`, ai_quantity_g: 100, name: `Autre ${i + k}`, quantity_g: 100, per100: per100(100, 1, 1, 1) }));
      await api('POST', '/api/photo-memory/learn', { items });
    }
    expect((await api('GET', '/api/photo-memory')).json<unknown[]>()).toHaveLength(PHOTO_MEMORY_MAX);
    expect((await api('DELETE', '/api/photo-memory')).statusCode).toBe(204);
    expect((await api('GET', '/api/photo-memory')).json()).toEqual([]);

    // Validation stricte.
    expect((await api('POST', '/api/photo-memory/learn', { items: [] })).statusCode).toBe(400);
    expect((await api('POST', '/api/photo-memory/learn', { items: [{ ...item(100), user_id: 3 }] })).statusCode).toBe(400);

    // Export et suppression du compte.
    for (const t of ['fasts', 'review_settings', 'photo_corrections']) expect(EXPORTED_TABLES[t]).toBe('*');
  });
});
