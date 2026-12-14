/**
 * Phase 12 : préférences utilisateur (GET/PUT /api/account/preferences, MeResponse.preferences, inscription),
 * fuseau horaire par utilisateur (journal, tableau de bord, rappels, quotas IA, limites quotidiennes), langue des
 * notifications et des e-mails, noms et parts des repas. Services externes simulés (push, e-mails).
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { Dashboard, MeResponse, Reminder, UserPreferences } from '../../shared/types';
import { all, get, run } from '../src/db/index';
import { mealTargets } from '../src/services/batchPlanner';
import { createInvitation } from '../src/services/invitations';
import { defaultMealLabel } from '../src/services/i18n';
import { getPreferences, mealLabel, mealShares, userTimeZone } from '../src/services/preferences';
import { tick } from '../src/services/scheduler';
import type { PushSender, PushSendOptions, PushTarget } from '../src/types';
import { STRONG_PASSWORD, post } from './auth.helpers';
import { request } from './fixtures';
import { createUserWithSession, makeApp, sessionCookie, userIdByName, type TestContext } from './helpers';

let ctx: TestContext;
afterEach(async () => {
  await ctx?.app.close();
});

const DEFAULTS: UserPreferences = {
  locale: 'fr',
  region: 'CH',
  timezone: 'Europe/Zurich',
  unit_system: 'metric',
  energy_unit: 'kcal',
  theme: 'auto',
  comfort: false,
  meals: [
    { key: 'breakfast', label: null, enabled: true, share: 0.25 },
    { key: 'lunch', label: null, enabled: true, share: 0.35 },
    { key: 'dinner', label: null, enabled: true, share: 0.3 },
    { key: 'snack', label: null, enabled: true, share: 0.1 },
  ],
  donation_prompts: true,
  fasting: false,
  activity_to_target: false,
  badges: true,
  voice_input: false,
  tour_done: false,
};

interface SentCall {
  userEndpoint: string;
  payload: { title: string; body: string; tag?: string; url?: string };
}
function mockPush() {
  const calls: SentCall[] = [];
  const push: PushSender = {
    async send(target: PushTarget, payload: string, _options?: PushSendOptions) {
      calls.push({ userEndpoint: target.endpoint, payload: JSON.parse(payload) as SentCall['payload'] });
    },
  };
  return { push, calls };
}
const KEYS = { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' };
const endpoint = (name: string) => `https://web.push.apple.com/${name}`;

const errorCode = (res: { json: <T>() => T }) => res.json<{ error: { code: string; message: string } }>().error;

describe('GET/PUT /api/account/preferences', () => {
  it('valeurs par défaut, MeResponse.preferences, 401 sans session', async () => {
    ctx = await makeApp();
    const api = request(ctx.app, await createUserWithSession(ctx.app, { username: 'alice' }));
    const res = await api('GET', '/api/account/preferences');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(DEFAULTS);
    expect((await api('GET', '/api/auth/me')).json<MeResponse>().preferences).toEqual(DEFAULTS);
    expect((await ctx.app.inject({ url: '/api/account/preferences' })).statusCode).toBe(401);
    expect((await ctx.app.inject({ method: 'PUT', url: '/api/account/preferences', payload: { theme: 'dark' } })).statusCode).toBe(401);
  });

  it('mise à jour partielle, normalisation (pays, fuseau, parts), persistance', async () => {
    ctx = await makeApp();
    const api = request(ctx.app, await createUserWithSession(ctx.app, { username: 'alice' }));
    const res = await api('PUT', '/api/account/preferences', {
      locale: 'de',
      region: 'at',
      timezone: 'america/new_york',
      theme: 'dark',
      comfort: true,
      unit_system: 'imperial',
      energy_unit: 'kj',
      donation_prompts: false,
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toEqual({
      ...DEFAULTS,
      locale: 'de',
      region: 'AT',
      timezone: 'America/New_York',
      theme: 'dark',
      comfort: true,
      unit_system: 'imperial',
      energy_unit: 'kj',
      donation_prompts: false,
    });
    // Seul le thème change ; le reste est conservé.
    const again = await api('PUT', '/api/account/preferences', { theme: 'light' });
    expect(again.json<UserPreferences>()).toMatchObject({ theme: 'light', locale: 'de', timezone: 'America/New_York' });
    // Alias IANA conservé tel que choisi (pas remplacé par America/Toronto).
    expect((await api('PUT', '/api/account/preferences', { timezone: 'America/Montreal' })).json<UserPreferences>().timezone).toBe('America/Montreal');
    // Repas : parts normalisées (somme 1), prise désactivée à 0, libellés nettoyés.
    const meals = await api('PUT', '/api/account/preferences', {
      meals: [
        { key: 'breakfast', label: '  Zmorge ', enabled: true, share: 1 },
        { key: 'lunch', label: '', enabled: true, share: 2 },
        { key: 'dinner', label: null, enabled: true, share: 1 },
        { key: 'snack', label: null, enabled: false, share: 5 },
        { key: 'custom_1', label: 'Goûter', enabled: true, share: 0 },
      ],
    });
    expect(meals.statusCode, meals.body).toBe(200);
    expect(meals.json<UserPreferences>().meals).toEqual([
      { key: 'breakfast', label: 'Zmorge', enabled: true, share: 0.25 },
      { key: 'lunch', label: null, enabled: true, share: 0.5 },
      { key: 'dinner', label: null, enabled: true, share: 0.25 },
      { key: 'snack', label: null, enabled: false, share: 0 },
      { key: 'custom_1', label: 'Goûter', enabled: true, share: 0 },
    ]);
    const thirds = await api('PUT', '/api/account/preferences', {
      meals: [
        { key: 'breakfast', label: null, enabled: true, share: 1 },
        { key: 'lunch', label: null, enabled: true, share: 1 },
        { key: 'dinner', label: null, enabled: true, share: 1 },
      ],
    });
    const shares = thirds.json<UserPreferences>().meals.map((m) => m.share);
    expect(shares.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
    expect(shares.every((s) => Math.abs(s - 1 / 3) < 0.001)).toBe(true);
    expect((await api('GET', '/api/account/preferences')).json<UserPreferences>().meals).toHaveLength(3);
  });

  it('validation stricte (400 VALIDATION, messages en français)', async () => {
    ctx = await makeApp();
    const api = request(ctx.app, await createUserWithSession(ctx.app, { username: 'alice' }));
    const slot = (over: Record<string, unknown> = {}) => ({ key: 'breakfast', label: null, enabled: true, share: 1, ...over });
    const invalid: Array<Record<string, unknown>> = [
      { locale: 'es' },
      { locale: 'fr-CH' },
      { region: 'XX' },
      { region: 'CHE' },
      { timezone: 'Mars/Olympus' },
      { timezone: 'Europe/Zurich; DROP' },
      { timezone: '' },
      { unit_system: 'us' },
      { energy_unit: 'cal' },
      { theme: 'blue' },
      { comfort: 'oui' },
      { meals: [] },
      { meals: Array.from({ length: 9 }, (_, i) => slot({ key: `custom_${i + 1}` })) },
      { meals: [slot(), slot()] },
      { meals: [slot({ key: 'brunch' })] },
      { meals: [slot({ key: 'custom_0' })] },
      { meals: [slot({ label: '<script>' })] },
      { meals: [slot({ label: 'x'.repeat(31) })] },
      { meals: [slot({ label: 'a\u0000b' })] },
      { meals: [slot({ share: -0.1 })] },
      { meals: [slot({ enabled: false })] },
      { meals: [slot({ share: 0 })] },
      { meals: [slot({ extra: 1 })] },
      { user_id: 2 },
      { role: 'admin' },
    ];
    for (const body of invalid) {
      const res = await api('PUT', '/api/account/preferences', body);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
      expect(errorCode(res).code).toBe('VALIDATION');
    }
    expect(errorCode(await api('PUT', '/api/account/preferences', { timezone: 'Mars/Olympus' })).message).toMatch(/Fuseau horaire inconnu/);
    expect((await api('GET', '/api/account/preferences')).json()).toEqual(DEFAULTS);
  });

  it('session restreinte (2FA à configurer) : préférences lisibles et modifiables', async () => {
    ctx = await makeApp();
    const api = request(ctx.app, await createUserWithSession(ctx.app, { username: 'alice', restricted: true }));
    expect((await api('GET', '/api/profile')).statusCode).toBe(403);
    expect((await api('PUT', '/api/account/preferences', { locale: 'it' })).statusCode).toBe(200);
    expect((await api('GET', '/api/account/preferences')).json<UserPreferences>().locale).toBe('it');
  });

  it('isolation : chaque compte ne voit et ne modifie que ses préférences ; export du compte', async () => {
    ctx = await makeApp();
    const a = request(ctx.app, await createUserWithSession(ctx.app, { username: 'alice', reauth: true }));
    const b = request(ctx.app, await createUserWithSession(ctx.app, { username: 'bob' }));
    await a('PUT', '/api/account/preferences', { locale: 'en', meals: [{ key: 'custom_7', label: 'Zorglub', enabled: true, share: 1 }] });
    const bPrefs = await b('GET', '/api/account/preferences');
    expect(bPrefs.json()).toEqual(DEFAULTS);
    expect(bPrefs.body).not.toContain('Zorglub');
    await b('PUT', '/api/account/preferences', { locale: 'it' });
    expect((await a('GET', '/api/account/preferences')).json<UserPreferences>().locale).toBe('en');
    const exported = await a('GET', '/api/account/export');
    expect(exported.statusCode).toBe(200);
    const prefs = exported.json<{ data: { user_preferences: Array<Record<string, unknown>> } }>().data.user_preferences;
    expect(prefs).toHaveLength(1);
    expect(prefs[0]).toMatchObject({ user_id: userIdByName(ctx.db, 'alice'), locale: 'en' });
    expect(prefs[0]!.meals).toEqual([{ key: 'custom_7', label: 'Zorglub', enabled: true, share: 1 }]);
  });

  it('valeurs corrompues en base remplacées par les défauts à la lecture', async () => {
    ctx = await makeApp();
    const api = request(ctx.app, await createUserWithSession(ctx.app, { username: 'alice' }));
    run(ctx.db, "UPDATE user_preferences SET timezone = 'Nulle/Part', meals = '{oups', region = 'ZZ'");
    expect((await api('GET', '/api/account/preferences')).json()).toEqual(DEFAULTS);
    // Compte sans ligne (ancienne base) : défauts, fuseau de la configuration.
    run(ctx.db, 'DELETE FROM user_preferences');
    expect((await api('GET', '/api/account/preferences')).json()).toEqual(DEFAULTS);
    expect((await api('PUT', '/api/account/preferences', { comfort: true })).json<UserPreferences>().comfort).toBe(true);
  });
});

describe('inscription : langue, pays et fuseau initiaux', () => {
  const signupBody = (n: number, over: Record<string, unknown> = {}) => ({
    email: `pref${n}@example.ch`,
    username: `pref${n}`,
    display_name: 'Léa',
    password: STRONG_PASSWORD,
    birth_year: 1990,
    accept_terms: true,
    consent_health_data: true,
    ...over,
  });

  it('locale fr-CA + fuseau du navigateur ; rappels par défaut nommés selon le pays', async () => {
    ctx = await makeApp();
    const res = await post(ctx, '/api/auth/signup', signupBody(1, { locale: 'fr-CA', timezone: 'America/Montreal' }));
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json<MeResponse>().preferences).toEqual({ ...DEFAULTS, region: 'CA', timezone: 'America/Montreal' });
    const reminders = await request(ctx.app, sessionCookie(res))('GET', '/api/reminders');
    expect(reminders.json<Reminder[]>().map((r) => r.label)).toEqual([
      'Petit-déjeuner',
      'Eau',
      'Dîner',
      'Eau',
      'Séance d’entraînement',
      'Souper',
    ]);
  });

  it('locale fr-FR : déjeuner/dîner ; en-GB : Breakfast/Lunch/Dinner ; fuseau invalide ou absent → défaut', async () => {
    ctx = await makeApp({ tz: 'Europe/Paris' });
    const fr = await post(ctx, '/api/auth/signup', signupBody(2, { locale: 'fr-FR', timezone: 'Nulle/Part' }), { ip: '203.0.113.1' });
    expect(fr.statusCode, fr.body).toBe(201);
    expect(fr.json<MeResponse>().preferences).toMatchObject({ locale: 'fr', region: 'FR', timezone: 'Europe/Paris' });
    const frLabels = (await request(ctx.app, sessionCookie(fr))('GET', '/api/reminders')).json<Reminder[]>().filter((r) => r.kind === 'meal');
    expect(frLabels.map((r) => r.label)).toEqual(['Petit-déjeuner', 'Déjeuner', 'Dîner']);
    const en = await post(ctx, '/api/auth/signup', signupBody(3, { locale: 'en-GB' }), { ip: '203.0.113.2' });
    expect(en.json<MeResponse>().preferences).toMatchObject({ locale: 'en', region: 'GB', timezone: 'Europe/Paris' });
    const enLabels = (await request(ctx.app, sessionCookie(en))('GET', '/api/reminders')).json<Reminder[]>().filter((r) => r.kind === 'meal');
    expect(enLabels.map((r) => r.label)).toEqual(['Breakfast', 'Lunch', 'Dinner']);
    // Langue non prise en charge : français ; pays conservé.
    const es = await post(ctx, '/api/auth/signup', signupBody(4, { locale: 'es-ES' }), { ip: '203.0.113.3' });
    expect(es.json<MeResponse>().preferences).toMatchObject({ locale: 'fr', region: 'ES' });
    // Champ trop long : refusé (validation).
    const long = await post(ctx, '/api/auth/signup', signupBody(5, { timezone: 'x'.repeat(65) }), { ip: '203.0.113.4' });
    expect(long.statusCode).toBe(400);
  });
});

describe('inscription : thème et confort choisis avant la création du compte', () => {
  it('thème + confort transmis → préférences initiales ; valeur invalide → 400', async () => {
    ctx = await makeApp();
    const signupBody = (n: number, over: Record<string, unknown> = {}) => ({
      email: `theme${n}@example.ch`,
      username: `theme${n}`,
      display_name: 'Léa',
      password: STRONG_PASSWORD,
      birth_year: 1990,
      accept_terms: true,
      consent_health_data: true,
      ...over,
    });
    const res = await post(ctx, '/api/auth/signup', signupBody(6, { theme: 'light', comfort: true }));
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json<MeResponse>().preferences).toMatchObject({ theme: 'light', comfort: true });
    const bad = await post(ctx, '/api/auth/signup', signupBody(7, { theme: 'rose' }), { ip: '203.0.113.9' });
    expect(bad.statusCode).toBe(400);
    const badComfort = await post(ctx, '/api/auth/signup', signupBody(8, { comfort: 'oui' }), { ip: '203.0.113.10' });
    expect(badComfort.statusCode).toBe(400);
    // Schéma strict : rôle et identifiant ne se fixent jamais depuis le corps.
    for (const [i, extra] of [{ role: 'superadmin' }, { user_id: 1 }, { preferences: { theme: 'dark' } }].entries()) {
      const res = await post(ctx, '/api/auth/signup', signupBody(20 + i, extra), { ip: `203.0.113.${30 + i}` });
      expect(res.statusCode, JSON.stringify(extra)).toBe(400);
    }
  });

  it('invitation : thème + confort transmis', async () => {
    ctx = await makeApp();
    const a = createInvitation(ctx.db, ctx.clock.now, { role: 'user' });
    const res = await post(ctx, '/api/invitations/accept', {
      token: a.token,
      username: 'invtheme',
      display_name: 'Théo',
      password: STRONG_PASSWORD,
      theme: 'dark',
      comfort: true,
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<MeResponse>().preferences).toMatchObject({ theme: 'dark', comfort: true });
    const b = createInvitation(ctx.db, ctx.clock.now, { role: 'user' });
    for (const extra of [{ theme: 'rose' }, { comfort: 1 }, { role: 'admin' }]) {
      const bad = await post(ctx, '/api/invitations/accept', {
        token: b.token,
        username: 'invtheme2',
        display_name: 'Théa',
        password: STRONG_PASSWORD,
        ...extra,
      });
      expect(bad.statusCode, JSON.stringify(extra)).toBe(400);
    }
  });
});

describe('invitation : langue, pays et fuseau initiaux', () => {
  it('acceptation avec locale + fuseau du navigateur ; fuseau invalide → défaut ; locale invalide → 400', async () => {
    ctx = await makeApp();
    const a = createInvitation(ctx.db, ctx.clock.now, { role: 'user' });
    const res = await post(ctx, '/api/invitations/accept', {
      token: a.token,
      username: 'invde',
      display_name: 'Inès',
      password: STRONG_PASSWORD,
      locale: 'de-AT',
      timezone: 'America/Toronto',
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<MeResponse>().preferences).toMatchObject({ locale: 'de', region: 'AT', timezone: 'America/Toronto' });
    const b = createInvitation(ctx.db, ctx.clock.now, { role: 'user' });
    const sans = await post(
      ctx,
      '/api/invitations/accept',
      { token: b.token, username: 'invfr', display_name: 'Ugo', password: STRONG_PASSWORD, timezone: 'Nulle/Part' },
      { ip: '203.0.113.9' },
    );
    expect(sans.statusCode, sans.body).toBe(200);
    expect(sans.json<MeResponse>().preferences).toMatchObject({ locale: 'fr', region: 'CH', timezone: 'Europe/Zurich' });
    const c = createInvitation(ctx.db, ctx.clock.now, { role: 'user' });
    const bad = await post(
      ctx,
      '/api/invitations/accept',
      { token: c.token, username: 'invbad', display_name: 'Bad', password: STRONG_PASSWORD, locale: 'français' },
      { ip: '203.0.113.10' },
    );
    expect(bad.statusCode).toBe(400);
  });
});

describe('noms et parts des repas', () => {
  it('libellés par défaut selon langue + pays, libellé personnalisé prioritaire', () => {
    expect(['CH', 'BE', 'CA'].map((r) => defaultMealLabel('lunch', 'fr', r))).toEqual(['Dîner', 'Dîner', 'Dîner']);
    expect(defaultMealLabel('dinner', 'fr', 'CH')).toBe('Souper');
    expect(defaultMealLabel('lunch', 'fr', 'FR')).toBe('Déjeuner');
    expect(defaultMealLabel('dinner', 'fr', 'FR')).toBe('Dîner');
    expect(defaultMealLabel('lunch', 'de', 'CH')).toBe('Mittagessen');
    expect(defaultMealLabel('dinner', 'it', 'CH')).toBe('Cena');
    expect(defaultMealLabel('breakfast', 'en', 'US')).toBe('Breakfast');
    const prefs = { ...DEFAULTS, meals: [{ key: 'lunch' as const, label: 'Zmittag', enabled: true, share: 1 }] };
    expect(mealLabel(prefs, 'lunch')).toBe('Zmittag');
    expect(mealLabel(prefs, 'dinner')).toBe('Souper');
    expect(mealLabel(prefs, 'custom_3')).toBe('Repas 3');
  });

  it('objectifs par repas du batch cooking : parts des préférences (repas désactivé → part par défaut)', async () => {
    ctx = await makeApp();
    const api = request(ctx.app, await createUserWithSession(ctx.app, { username: 'alice' }));
    await api('PUT', '/api/account/preferences', {
      meals: [
        { key: 'breakfast', label: null, enabled: true, share: 20 },
        { key: 'lunch', label: null, enabled: true, share: 40 },
        { key: 'dinner', label: null, enabled: true, share: 40 },
        { key: 'snack', label: null, enabled: false, share: 0 },
      ],
    });
    const shares = mealShares(getPreferences(ctx.db, userIdByName(ctx.db, 'alice'), ctx.config.tz));
    expect(shares).toEqual({ breakfast: 0.2, lunch: 0.4, dinner: 0.4, snack: 0.1 });
    expect(mealTargets({ kcal: 2000, protein_g: 100 }, ['breakfast', 'lunch', 'dinner'], shares)).toEqual({
      breakfast: { kcal: 400, protein_g: 20 },
      lunch: { kcal: 800, protein_g: 40 },
      dinner: { kcal: 800, protein_g: 40 },
    });
    // Sans préférences : parts par défaut 25/35/30/10 %.
    expect(mealTargets({ kcal: 2000, protein_g: 100 }, ['lunch'])).toEqual({ lunch: { kcal: 700, protein_g: 35 } });
  });

  it('rappels de repas : le libellé suit les noms de repas ; un libellé modifié devient libre', async () => {
    ctx = await makeApp();
    const res = await post(ctx, '/api/auth/signup', {
      email: 'repas@example.ch',
      username: 'repas',
      display_name: 'Léa',
      password: STRONG_PASSWORD,
      birth_year: 1990,
      accept_terms: true,
      consent_health_data: true,
      locale: 'fr-CH',
    });
    const api = request(ctx.app, sessionCookie(res));
    const lunch = () => api('GET', '/api/reminders').then((r) => r.json<Reminder[]>().find((x) => x.time === '12:30')!);
    expect((await lunch()).label).toBe('Dîner');
    await api('PUT', '/api/account/preferences', { region: 'FR' });
    expect((await lunch()).label).toBe('Déjeuner');
    await api('PUT', '/api/account/preferences', { meals: [...DEFAULTS.meals.map((m) => (m.key === 'lunch' ? { ...m, label: 'Lunch box' } : m))] });
    const r = await lunch();
    expect(r.label).toBe('Lunch box');
    // Modification de l'heure seulement : toujours associé au repas.
    await api('PUT', `/api/reminders/${r.id}`, { ...r, time: '12:45' });
    await api('PUT', '/api/account/preferences', { meals: DEFAULTS.meals });
    expect((await api('GET', '/api/reminders')).json<Reminder[]>().find((x) => x.id === r.id)!.label).toBe('Déjeuner');
    // Libellé modifié : libre, ne suit plus les préférences.
    await api('PUT', `/api/reminders/${r.id}`, { ...r, time: '12:45', label: 'Repas de midi' });
    await api('PUT', '/api/account/preferences', { region: 'CH' });
    expect((await api('GET', '/api/reminders')).json<Reminder[]>().find((x) => x.id === r.id)!.label).toBe('Repas de midi');
    expect(get(ctx.db, 'SELECT meal_key FROM reminders WHERE id = ?', r.id)).toEqual({ meal_key: null });
  });
});

describe('fuseau par utilisateur (Europe/Zurich et America/Montreal autour de minuit)', () => {
  // 23:30 UTC le 1er décembre : 00:30 le 2 décembre à Zurich, 18:30 le 1er décembre à Montréal.
  const NIGHT = new Date('2026-12-01T23:30:00Z');

  async function twoUsers(withPush?: ReturnType<typeof mockPush>) {
    ctx = await makeApp({ anthropicApiKey: 'sk-test' }, { ...(withPush ? { push: withPush.push } : {}), claude: {} as never });
    const zCookie = await createUserWithSession(ctx.app, { username: 'zurich', reauth: true });
    const mCookie = await createUserWithSession(ctx.app, { username: 'montreal', reauth: true });
    const z = request(ctx.app, zCookie);
    const m = request(ctx.app, mCookie);
    expect((await m('PUT', '/api/account/preferences', { timezone: 'America/Montreal', region: 'CA' })).statusCode).toBe(200);
    return { z, m, zId: userIdByName(ctx.db, 'zurich'), mId: userIdByName(ctx.db, 'montreal') };
  }

  it('tableau de bord, date du jour (pesée), quotas IA et limite quotidienne de batch cooking', async () => {
    const { z, m, zId, mId } = await twoUsers();
    ctx.clock.now = NIGHT;
    expect(userTimeZone(ctx.db, mId, ctx.config.tz)).toBe('America/Montreal');
    expect((await z('GET', '/api/dashboard')).json<Dashboard>().date).toBe('2026-12-02');
    expect((await m('GET', '/api/dashboard')).json<Dashboard>().date).toBe('2026-12-01');
    // Pesée datée du 2 décembre : aujourd'hui à Zurich, futur à Montréal.
    expect((await z('POST', '/api/weights', { date: '2026-12-02', weight_kg: 70 })).statusCode).toBe(200);
    expect((await m('POST', '/api/weights', { date: '2026-12-02', weight_kg: 70 })).statusCode).toBe(400);
    expect((await m('POST', '/api/weights', { date: '2026-12-01', weight_kg: 70 })).statusCode).toBe(200);
    // Appel IA à 22:30 UTC : la veille à Zurich (23:30), aujourd'hui à Montréal (17:30).
    for (const id of [zId, mId]) {
      run(
        ctx.db,
        "INSERT INTO ai_usage (user_id, kind, model, input_tokens, output_tokens, created_at) VALUES (?, 'photo', 'claude-haiku-5-5', 1, 1, ?)",
        id,
        '2026-12-01T22:30:00.000Z',
      );
      run(ctx.db, "INSERT INTO batch_usage (user_id, kind, created_at) VALUES (?, 'plan', '2026-12-01T22:30:00.000Z')", id);
    }
    expect((await z('GET', '/api/auth/me')).json<MeResponse>().ai.used_today).toBe(0);
    expect((await m('GET', '/api/auth/me')).json<MeResponse>().ai.used_today).toBe(1);
    // Fin de la période « jour » du plafond quotidien : minuit local de chacun.
    run(ctx.db, 'UPDATE users SET ai_daily_limit = 1');
    const mPhoto = (await m('GET', '/api/auth/me')).json<MeResponse>().ai_features.photo;
    expect(mPhoto).toMatchObject({ available: false, reason: 'quota', period: 'day', resets_at: '2026-12-02T05:00:00.000Z' });
    expect((await z('GET', '/api/auth/me')).json<MeResponse>().ai_features.photo.available).toBe(true);
    expect(ctx.app.batch.usedToday(zId)).toBe(0);
    expect(ctx.app.batch.usedToday(mId)).toBe(1);
  });

  it('rappels : heure locale de chaque utilisateur, textes dans sa langue, énergie dans son unité', async () => {
    const push = mockPush();
    const { z, m } = await twoUsers(push);
    for (const [api, name] of [[z, 'zurich'], [m, 'montreal']] as const) {
      expect((await api('POST', '/api/push/subscribe', { endpoint: endpoint(name), keys: KEYS })).statusCode).toBe(201);
    }
    await m('PUT', '/api/account/preferences', { locale: 'en', energy_unit: 'kj' });
    const profile = {
      sex: 'female', birth_date: '1990-05-05', height_cm: 168, weight_kg: 62, activity_level: 'light',
      goal: 'maintain', weekly_rate_kg: 0, targets_mode: 'manual',
      targets: { kcal: 2000, protein_g: 100, carbs_g: 250, fat_g: 70, fiber_g: 30, water_ml: 2000 },
    };
    for (const api of [z, m]) {
      const p = await api('PUT', '/api/profile', profile);
      expect(p.statusCode, p.body).toBe(200);
    }
    // Création à 10:00 UTC (11:00 Zurich, 05:00 Montréal) : rappel de 18:30 pas encore passé pour personne.
    const mk = async (api: typeof z) => {
      const r = await api('POST', '/api/reminders', { kind: 'meal', label: 'Repas', time: '18:30', days: [1, 2, 3, 4, 5, 6, 7], enabled: true });
      expect(r.statusCode).toBe(201);
    };
    await mk(z);
    await mk(m);
    const deps = { db: ctx.db, push: push.push, tz: ctx.config.tz };
    // 17:30 UTC = 18:30 à Zurich (12:30 à Montréal) : seul le rappel de Zurich part.
    expect((await tick(deps, new Date('2026-12-01T17:30:10Z'))).reminders).toBe(1);
    expect(push.calls.map((c) => c.userEndpoint)).toEqual([endpoint('zurich')]);
    expect(push.calls[0]!.payload.body).toMatch(/^Il vous reste 2.000 kcal aujourd’hui\. Pensez à noter votre repas\.$/);
    // 23:30 UTC = 18:30 à Montréal (00:30 le lendemain à Zurich) : seul le rappel de Montréal part.
    expect((await tick(deps, NIGHT)).reminders).toBe(1);
    expect(push.calls.map((c) => c.userEndpoint)).toEqual([endpoint('zurich'), endpoint('montreal')]);
    // Anglais : catalogue EN (phase 14) ; énergie en kJ (2000 kcal = 8368 kJ).
    expect(push.calls[1]!.payload.body).toMatch(/^You have 8.368 kJ left today\. Remember to log your meal\.$/);
    // Dates de dernier envoi : date locale de chacun.
    expect(all(ctx.db, 'SELECT last_fired_on FROM reminders ORDER BY id')).toEqual([{ last_fired_on: '2026-12-01' }, { last_fired_on: '2026-12-01' }]);
    // Rappel créé à 23:30 UTC pour 18:00 : déjà passé à Montréal (aucun envoi immédiat), à venir à Zurich.
    ctx.clock.now = NIGHT;
    for (const api of [z, m]) {
      await api('POST', '/api/reminders', { kind: 'custom', label: 'Étirements', time: '18:00', days: [1, 2, 3, 4, 5, 6, 7], enabled: true });
    }
    expect(all(ctx.db, "SELECT last_fired_on FROM reminders WHERE label = 'Étirements' ORDER BY id")).toEqual([
      { last_fired_on: null },
      { last_fired_on: '2026-12-01' },
    ]);
  });

  it('rappels de repas par défaut : titre de la notification selon la langue et le pays', async () => {
    const push = mockPush();
    const { z, m, zId, mId } = await twoUsers(push);
    await m('PUT', '/api/account/preferences', { locale: 'en' });
    for (const [api, name] of [[z, 'zurich'], [m, 'montreal']] as const) {
      await api('POST', '/api/push/subscribe', { endpoint: endpoint(name), keys: KEYS });
    }
    for (const id of [zId, mId]) {
      run(ctx.db, "INSERT INTO reminders (user_id, kind, label, time, days, enabled, meal_key) VALUES (?, 'meal', 'Dîner', '12:30', '[1,2,3,4,5,6,7]', 1, 'lunch')", id);
    }
    const deps = { db: ctx.db, push: push.push, tz: ctx.config.tz };
    await tick(deps, new Date('2026-12-01T11:30:05Z')); // 12:30 à Zurich
    await tick(deps, new Date('2026-12-01T17:30:05Z')); // 12:30 à Montréal
    expect(push.calls.map((c) => [c.userEndpoint, c.payload.title])).toEqual([
      [endpoint('zurich'), 'Dîner'],
      [endpoint('montreal'), 'Lunch'],
    ]);
  });
});

describe('langue des e-mails', () => {
  it('locale et fuseau du destinataire (attribut lang, date de l’alerte de connexion)', async () => {
    ctx = await makeApp({ resendApiKey: 're_test' });
    const res = await post(ctx, '/api/auth/signup', {
      email: 'hans@example.ch',
      username: 'hans',
      display_name: 'Hans',
      password: STRONG_PASSWORD,
      birth_year: 1980,
      accept_terms: true,
      consent_health_data: true,
      locale: 'de-CH',
      timezone: 'America/Montreal',
    });
    expect(res.statusCode, res.body).toBe(201);
    const mail = ctx.mailer.sent.at(-1)!;
    expect(mail.kind).toBe('verify');
    expect(mail.html).toContain('<html lang="de">');
    // Catalogue DE (phase 14).
    expect(mail.subject).toBe('Bestätigen Sie Ihre E-Mail-Adresse');
    // Alerte de nouvelle connexion : date dans la langue (de-CH) et le fuseau (Montréal, UTC−5) du compte.
    run(ctx.db, "UPDATE users SET email_verified_at = 'x', last_login_at = 'x' WHERE username = 'hans'");
    run(ctx.db, 'DELETE FROM auth_sessions');
    ctx.clock.now = new Date('2026-12-01T23:30:00Z');
    const login = await post(ctx, '/api/auth/login', { username: 'hans', password: STRONG_PASSWORD }, { ip: '198.51.100.7' });
    expect(login.statusCode, login.body).toBe(200);
    const alert = ctx.mailer.sent.find((x) => x.kind === 'login_alert')!;
    expect(alert.text).toContain('1. Dezember 2026 um 18:30');
  });
});
