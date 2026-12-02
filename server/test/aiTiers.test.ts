/**
 * Phase 10 : capacité IA par fonction et par palier (gratuit / soutien), surcharge admin, budget mensuel global
 * (coût calculé depuis ai_usage × prix par modèle × USD→CHF) et coupe-circuit à 100 % (gratuit) et 120 % (tout),
 * coupures manuelles, e-mail non vérifié, périodes locales (jour, semaine du lundi, mois civil).
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { MeResponse } from '../../shared/types';
import { run } from '../src/db/index';
import { aiFeatures, aiMonthCostChf, periodBounds, priceOf, withAiQuota, zonedMidnight } from '../src/services/aiQuota';
import { getSettings, saveSettings } from '../src/services/platformSettings';
import type { ClaudeClient } from '../src/types';
import { createAccount } from './auth.helpers';
import { createUserWithSession, makeApp, makeConfig, userIdByName, type TestContext } from './helpers';

let ctx: TestContext;
afterEach(async () => {
  await ctx?.app.close();
});

const CLAUDE = {} as ClaudeClient;

function usage(userId: number | null, kind: string, model = 'claude-haiku-5-5', input = 1000, output = 500, at = ctx.clock.now) {
  run(
    ctx.db,
    'INSERT INTO ai_usage (user_id, kind, model, input_tokens, output_tokens, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    userId,
    kind,
    model,
    input,
    output,
    at.toISOString(),
  );
}

async function user(name = 'ana') {
  await createUserWithSession(ctx.app, { username: name });
  return userIdByName(ctx.db, name);
}

const call = (uid: number, feature: 'photo' | 'program') => withAiQuota(ctx.app.deps, uid, feature, async () => 'ok');

describe('quotas par palier', () => {
  it('gratuit : photo 3/semaine (lundi), programme 1/mois ; 429 AI_QUOTA avec raison et date de renouvellement', async () => {
    ctx = await makeApp({ anthropicApiKey: 'sk' }, { claude: CLAUDE });
    const uid = await user();
    expect(aiFeatures(ctx.app.deps, uid)).toEqual({
      photo: { available: true, tier: 'free', used: 0, limit: 3, period: 'week', resets_at: '2026-12-06T23:00:00.000Z', reason: null },
      program: { available: true, tier: 'free', used: 0, limit: 1, period: 'month', resets_at: '2026-12-31T23:00:00.000Z', reason: null },
    });
    for (let i = 0; i < 3; i++) usage(uid, 'photo');
    usage(uid, 'program', 'claude-sonnet-5-5');
    const err = await call(uid, 'photo').catch((e: unknown) => e);
    expect(err).toMatchObject({ statusCode: 429, code: 'AI_QUOTA', details: { reason: 'quota', tier: 'free' } });
    expect((err as Error).message).toMatch(/3 analyse\(s\) de photo par semaine.*7 décembre 2026/);
    await expect(call(uid, 'program')).rejects.toMatchObject({ code: 'AI_QUOTA' });
    // Lundi suivant (heure de Zurich) : photo disponible, programme toujours épuisé (mois).
    ctx.clock.now = new Date('2026-12-06T23:00:00.000Z');
    expect(aiFeatures(ctx.app.deps, uid).photo).toMatchObject({ available: true, used: 0 });
    expect(aiFeatures(ctx.app.deps, uid).program).toMatchObject({ available: false, reason: 'quota', used: 1 });
  });

  it('soutien (supporter_until futur) : photo 5/jour, programme 4/mois ; expiré → gratuit ; quotas réglables', async () => {
    ctx = await makeApp({ anthropicApiKey: 'sk' }, { claude: CLAUDE });
    const uid = await user();
    run(ctx.db, 'UPDATE users SET supporter_until = ? WHERE id = ?', '2026-12-15T00:00:00.000Z', uid);
    for (let i = 0; i < 4; i++) usage(uid, 'photo');
    expect(aiFeatures(ctx.app.deps, uid).photo).toMatchObject({ tier: 'supporter', limit: 5, period: 'day', used: 4, available: true });
    usage(uid, 'photo');
    expect(aiFeatures(ctx.app.deps, uid).photo).toMatchObject({ available: false, reason: 'quota' });
    ctx.clock.now = new Date('2026-12-16T10:00:00.000Z');
    expect(aiFeatures(ctx.app.deps, uid).photo).toMatchObject({ tier: 'free', limit: 3, period: 'week' });
    const s = getSettings(ctx.db, ctx.config);
    saveSettings(ctx.db, { ...s, quotas: { ...s.quotas, free: { ...s.quotas.free, photo: { limit: 10, period: 'month' } } } }, ctx.clock.now.toISOString(), null);
    expect(aiFeatures(ctx.app.deps, uid).photo).toMatchObject({ limit: 10, period: 'month', used: 5, available: true });
  });

  it('surcharge admin ai_daily_limit : plafond quotidien toutes fonctions (0 = bloqué)', async () => {
    ctx = await makeApp({ anthropicApiKey: 'sk' }, { claude: CLAUDE });
    const uid = await user();
    run(ctx.db, 'UPDATE users SET ai_daily_limit = 1, supporter_until = ? WHERE id = ?', '2027-01-01T00:00:00.000Z', uid);
    usage(uid, 'program', 'claude-sonnet-5-5');
    expect(aiFeatures(ctx.app.deps, uid).photo).toMatchObject({ available: false, reason: 'quota', limit: 1, period: 'day' });
    await expect(call(uid, 'photo')).rejects.toMatchObject({ message: 'Quota quotidien d’analyses IA atteint (1/jour).' });
  });
});

describe('budget mensuel global et coupe-circuit', () => {
  it('coût = jetons × prix du modèle × USD→CHF ; ≥ 100 % : IA gratuite coupée ; ≥ 120 % : toute l’IA coupée', async () => {
    ctx = await makeApp({ anthropicApiKey: 'sk' }, { claude: CLAUDE });
    const free = await user('gratuit');
    const sup = await user('soutien');
    run(ctx.db, 'UPDATE users SET supporter_until = ? WHERE id = ?', '2027-06-01T00:00:00.000Z', sup);
    // Compte supprimé (user_id NULL) : son coût compte toujours. Sonnet 5.5 : 10 USD / M de jetons en sortie.
    usage(null, 'program', 'claude-sonnet-5-5', 0, 3_000_000); // 30 USD → 27 CHF
    expect(aiMonthCostChf(ctx.db, ctx.config, ctx.clock.now)).toBeCloseTo(27, 4);
    expect(aiFeatures(ctx.app.deps, free).photo.available).toBe(true);
    usage(null, 'photo', 'claude-haiku-5-5', 10_000_000, 0); // 1 USD → 0,9 CHF
    usage(null, 'photo', 'claude-sonnet-5-5', 0, 300_000, new Date('2026-11-15T10:00:00Z')); // mois précédent : ignoré
    expect(aiMonthCostChf(ctx.db, ctx.config, ctx.clock.now)).toBeCloseTo(27.9, 4);
    usage(null, 'program', 'claude-sonnet-5-5', 0, 250_000); // +2,25 → 30,15 CHF ≥ 30
    expect(aiFeatures(ctx.app.deps, free).photo).toMatchObject({ available: false, reason: 'budget' });
    expect(aiFeatures(ctx.app.deps, sup).photo).toMatchObject({ available: true, reason: null });
    await expect(call(free, 'photo')).rejects.toMatchObject({ statusCode: 429, code: 'AI_QUOTA', details: { reason: 'budget' } });
    usage(null, 'program', 'claude-sonnet-5-5', 0, 700_000); // +6,3 → 36,45 CHF ≥ 36 (120 %)
    expect(aiFeatures(ctx.app.deps, sup).photo).toMatchObject({ available: false, reason: 'budget' });
    // Mois suivant : tout repart.
    ctx.clock.now = new Date('2027-01-01T10:00:00.000Z');
    expect(aiFeatures(ctx.app.deps, free).photo.available).toBe(true);
  });

  it('modèle inconnu : tarif le plus élevé de la table ; préfixe daté reconnu', () => {
    const c = makeConfig();
    expect(priceOf(c, 'claude-haiku-5-5-20261201')).toEqual({ input: 0.1, output: 0.5 });
    expect(priceOf(c, 'modele-inconnu')).toEqual({ input: 4, output: 20 });
  });
});

describe('coupures et conditions', () => {
  it('ai_enabled / ai_free_enabled, clé absente, e-mail non vérifié (seulement si les e-mails sont actifs)', async () => {
    ctx = await makeApp({ anthropicApiKey: 'sk', resendApiKey: 're_x' }, { claude: CLAUDE });
    const free = await user('libre');
    const sup = await user('soutien');
    run(ctx.db, 'UPDATE users SET supporter_until = ? WHERE id = ?', '2027-06-01T00:00:00.000Z', sup);
    const s = getSettings(ctx.db, ctx.config);
    saveSettings(ctx.db, { ...s, ai_free_enabled: false }, ctx.clock.now.toISOString(), null);
    expect(aiFeatures(ctx.app.deps, free).photo.reason).toBe('disabled');
    expect(aiFeatures(ctx.app.deps, sup).photo.reason).toBeNull();
    await expect(call(free, 'program')).rejects.toMatchObject({ statusCode: 503, code: 'AI_DISABLED' });
    saveSettings(ctx.db, { ...s, ai_enabled: false }, ctx.clock.now.toISOString(), null);
    expect(aiFeatures(ctx.app.deps, sup).photo.reason).toBe('disabled');
    saveSettings(ctx.db, s, ctx.clock.now.toISOString(), null);
    // Adresse non vérifiée (e-mails actifs) : IA indisponible ; compte historique sans adresse : disponible.
    const a = await createAccount(ctx, { username: 'nonverif', email: 'nv@example.ch', emailVerified: false });
    expect(aiFeatures(ctx.app.deps, a.id).photo.reason).toBe('email_unverified');
    await expect(call(a.id, 'photo')).rejects.toMatchObject({ statusCode: 403, code: 'AI_DISABLED' });
    expect(aiFeatures(ctx.app.deps, free).photo.reason).toBeNull();
    await ctx.app.close();
    ctx = await makeApp();
    const nokey = await user('sanscle');
    expect(aiFeatures(ctx.app.deps, nokey).photo.reason).toBe('not_configured');
  });

  it('MeResponse : ai_features par fonction + ancien champ ai conservé', async () => {
    ctx = await makeApp({ anthropicApiKey: 'sk' }, { claude: CLAUDE });
    const cookie = await createUserWithSession(ctx.app, { username: 'moi' });
    const uid = userIdByName(ctx.db, 'moi');
    usage(uid, 'photo');
    const me = (await ctx.app.inject({ url: '/api/auth/me', cookies: { fw_session: cookie } })).json<MeResponse>();
    expect(me.ai).toEqual({ daily_limit: 40, used_today: 1, enabled: true });
    expect(me.ai_features.photo).toMatchObject({ used: 1, limit: 3, available: true });
    expect(me.ai_features.program).toMatchObject({ used: 0, limit: 1, available: true });
  });
});

describe('périodes locales', () => {
  it('minuit de Zurich (heure d’hiver/été), semaine du lundi, mois civil', () => {
    expect(zonedMidnight(2026, 12, 1, 'Europe/Zurich').toISOString()).toBe('2026-11-30T23:00:00.000Z');
    expect(zonedMidnight(2026, 7, 1, 'Europe/Zurich').toISOString()).toBe('2026-06-30T22:00:00.000Z');
    // Dimanche soir 23:30 à Zurich = encore la semaine du lundi 23 novembre.
    const sunday = new Date('2026-11-29T22:30:00.000Z');
    expect(periodBounds(sunday, 'Europe/Zurich', 'week')).toEqual({
      start: new Date('2026-11-22T23:00:00.000Z'),
      end: new Date('2026-11-29T23:00:00.000Z'),
    });
    // Passage à l'heure d'été (29 mars 2026) dans la semaine.
    const b = periodBounds(new Date('2026-03-27T12:00:00Z'), 'Europe/Zurich', 'week');
    expect(b.start.toISOString()).toBe('2026-03-22T23:00:00.000Z');
    expect(b.end.toISOString()).toBe('2026-03-29T22:00:00.000Z');
    expect(periodBounds(new Date('2026-12-31T23:30:00Z'), 'Europe/Zurich', 'month').start.toISOString()).toBe('2026-12-31T23:00:00.000Z');
  });
});
