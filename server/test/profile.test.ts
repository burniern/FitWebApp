import { afterEach, describe, expect, it } from 'vitest';
import type { ApiError, MeResponse, ProfileInput, ProfilePreview, ProfileResponse, WeightEntry } from '../../shared/types';
import { all, get } from '../src/db/index';
import { createUserWithSession, makeApp, sessionFor, type TestContext } from './helpers';

let ctx: TestContext;
afterEach(async () => {
  await ctx.app.close();
});

/** Cas type : homme 30 ans, 180 cm, 80 kg, activité modérée, perte 0,5 kg/sem (aujourd'hui : 2026-12-01). */
const BASE: ProfileInput = {
  sex: 'male',
  birth_date: '1996-01-01',
  height_cm: 180,
  weight_kg: 80,
  activity_level: 'moderate',
  goal: 'lose',
  weekly_rate_kg: 0.5,
  targets_mode: 'auto',
};

/*
 * BMR = 10·80 + 6,25·180 − 5·30 + 5 = 1780 ; TDEE = 1780 × 1,55 = 2759
 * kcal = 2759 − 0,5 × 7700 / 7 = 2209 → 2210 ; protéines 2,0 × 80 = 160 g ;
 * lipides max(2210 × 0,25 / 9 = 61,4 ; 48) → 61 g ; glucides (2210 − 640 − 549) / 4 = 255,25 → 255 g ;
 * fibres 2,21 × 14 = 30,9 → 31 g ; eau 80 × 35 = 2800 → 2750 ml (arrondi 250 ml).
 */
const EXPECTED = { kcal: 2210, protein_g: 160, carbs_g: 255, fat_g: 61, fiber_g: 31, water_ml: 2750 };

async function setup(): Promise<string> {
  ctx = await makeApp();
  return createUserWithSession(ctx.app, { username: 'profil' });
}

function req(cookie: string, method: 'GET' | 'PUT' | 'POST' | 'DELETE', url: string, payload?: object) {
  return ctx.app.inject({ method, url, cookies: { fw_session: cookie }, ...(payload === undefined ? {} : { payload }) });
}

describe('authentification', () => {
  it('401 sans session', async () => {
    ctx = await makeApp();
    for (const [method, url] of [
      ['GET', '/api/profile'],
      ['PUT', '/api/profile'],
      ['POST', '/api/profile/preview'],
    ] as const) {
      const res = await ctx.app.inject({ method, url, payload: method === 'GET' ? undefined : BASE });
      expect(res.statusCode).toBe(401);
      expect(res.json<ApiError>().error.code).toBe('UNAUTHORIZED');
    }
  });
});

describe('GET /api/profile', () => {
  it('profile null tant que rien n’est enregistré', async () => {
    const c = await setup();
    const res = await req(c, 'GET', '/api/profile');
    expect(res.statusCode).toBe(200);
    expect(res.json<ProfileResponse>()).toEqual({ profile: null });
  });
});

describe('POST /api/profile/preview', () => {
  it('calcule le cas type sans rien enregistrer', async () => {
    const c = await setup();
    const { targets_mode: _mode, ...noTargets } = BASE;
    const res = await req(c, 'POST', '/api/profile/preview', noTargets);
    expect(res.statusCode).toBe(200);
    expect(res.json<ProfilePreview>()).toEqual({ age: 30, bmr: 1780, tdee: 2759, targets: EXPECTED, warnings: [] });
    expect(get(ctx.db, 'SELECT * FROM profile')).toBeUndefined();
    expect(all(ctx.db, 'SELECT * FROM weights')).toEqual([]);
  });

  it('avertissements en français (rythme élevé, plancher calorique)', async () => {
    const c = await setup();
    const res = await req(c, 'POST', '/api/profile/preview', {
      ...BASE,
      sex: 'female',
      height_cm: 160,
      weight_kg: 55,
      activity_level: 'sedentary',
      weekly_rate_kg: 1,
    });
    expect(res.statusCode).toBe(200);
    const p = res.json<ProfilePreview>();
    // BMR = 550 + 1000 − 150 − 161 = 1239 ; TDEE 1486,8 ; 1486,8 − 1100 < plancher max(1239, 1200) → 1240
    expect(p.bmr).toBe(1239);
    expect(p.targets.kcal).toBe(1240);
    expect(p.warnings).toHaveLength(2);
    expect(p.warnings[0]).toMatch(/Rythme de perte élevé/);
    expect(p.warnings[1]).toMatch(/minimum recommandé/);
  });

  it('valide les entrées', async () => {
    const c = await setup();
    const res = await req(c, 'POST', '/api/profile/preview', { ...BASE, height_cm: 90 });
    expect(res.statusCode).toBe(400);
    expect(res.json<ApiError>().error.code).toBe('VALIDATION');
  });
});

describe('PUT /api/profile', () => {
  it('mode auto : enregistre, calcule, crée la pesée du jour, onboarded', async () => {
    const c = await setup();
    expect((await req(c, 'GET', '/api/auth/me')).json<MeResponse>().onboarded).toBe(false);

    const res = await req(c, 'PUT', '/api/profile', BASE);
    expect(res.statusCode).toBe(200);
    const { profile } = res.json<ProfileResponse>();
    expect(profile).toEqual({
      sex: 'male',
      birth_date: '1996-01-01',
      height_cm: 180,
      weight_kg: 80,
      activity_level: 'moderate',
      goal: 'lose',
      weekly_rate_kg: 0.5,
      targets_mode: 'auto',
      age: 30,
      bmr: 1780,
      tdee: 2759,
      targets: EXPECTED,
      computed_targets: EXPECTED,
      onboarded: true,
      updated_at: ctx.clock.now.toISOString(),
    });

    const row = get<{ kcal_target: number; onboarded: number }>(ctx.db, 'SELECT kcal_target, onboarded FROM profile');
    expect(row).toEqual({ kcal_target: 2210, onboarded: 1 });
    expect(all<WeightEntry>(ctx.db, 'SELECT date, weight_kg, note FROM weights')).toEqual([
      { date: '2026-12-01', weight_kg: 80, note: null },
    ]);
    expect((await req(c, 'GET', '/api/auth/me')).json<MeResponse>()).toMatchObject({ authenticated: true, onboarded: true });
    expect((await req(c, 'GET', '/api/profile')).json<ProfileResponse>().profile).toEqual(profile);
  });

  it('pesée du jour = date locale du serveur (Europe/Zurich)', async () => {
    const c = await setup();
    ctx.clock.now = new Date('2026-12-01T23:30:00Z'); // 00:30 le 2 décembre à Zurich
    expect((await req(c, 'PUT', '/api/profile', BASE)).statusCode).toBe(200);
    expect(get<{ date: string }>(ctx.db, 'SELECT date FROM weights')?.date).toBe('2026-12-02');
  });

  it('second PUT : upsert du profil et de la pesée du jour (note conservée)', async () => {
    const c = await setup();
    await req(c, 'POST', '/api/weights', { date: '2026-12-01', weight_kg: 81, note: 'matin' });
    await req(c, 'PUT', '/api/profile', BASE);
    const res = await req(c, 'PUT', '/api/profile', { ...BASE, weight_kg: 79, goal: 'maintain', weekly_rate_kg: 0 });
    expect(res.statusCode).toBe(200);
    expect(res.json<ProfileResponse>().profile?.goal).toBe('maintain');
    expect(res.json<ProfileResponse>().profile?.weight_kg).toBe(79);
    expect(all(ctx.db, 'SELECT * FROM profile')).toHaveLength(1);
    expect(all(ctx.db, 'SELECT date, weight_kg, note FROM weights')).toEqual([
      { date: '2026-12-01', weight_kg: 79, note: 'matin' },
    ]);
  });

  it('PUT sans changement de poids : pas de nouvelle pesée datée du jour', async () => {
    const c = await setup();
    await req(c, 'PUT', '/api/profile', BASE);
    ctx.clock.now = new Date('2026-12-08T10:00:00Z');
    const res = await req(c, 'PUT', '/api/profile', { ...BASE, activity_level: 'active' });
    expect(res.statusCode).toBe(200);
    expect(all(ctx.db, 'SELECT date, weight_kg FROM weights')).toEqual([{ date: '2026-12-01', weight_kg: 80 }]);
    // Poids modifié : nouvelle pesée du jour.
    await req(c, 'PUT', '/api/profile', { ...BASE, weight_kg: 79.5 });
    expect(all(ctx.db, 'SELECT date, weight_kg FROM weights ORDER BY date')).toEqual([
      { date: '2026-12-01', weight_kg: 80 },
      { date: '2026-12-08', weight_kg: 79.5 },
    ]);
  });

  it('mode manuel : objectifs fournis, computed_targets toujours présent', async () => {
    const c = await setup();
    const manual = { kcal: 2000, protein_g: 150, carbs_g: 200, fat_g: 70, fiber_g: 30, water_ml: 2500 };
    const res = await req(c, 'PUT', '/api/profile', { ...BASE, targets_mode: 'manual', targets: manual });
    expect(res.statusCode).toBe(200);
    const { profile } = res.json<ProfileResponse>();
    expect(profile?.targets_mode).toBe('manual');
    expect(profile?.targets).toEqual(manual);
    expect(profile?.computed_targets).toEqual(EXPECTED);

    // Les objectifs manuels ne suivent pas le poids.
    await req(c, 'POST', '/api/weights', { date: '2026-12-01', weight_kg: 70 });
    const after = (await req(c, 'GET', '/api/profile')).json<ProfileResponse>().profile;
    expect(after?.targets).toEqual(manual);
    expect(after?.weight_kg).toBe(70);
    expect(after?.computed_targets.protein_g).toBe(140);
  });

  it('mode auto : objectifs fournis ignorés', async () => {
    const c = await setup();
    const res = await req(c, 'PUT', '/api/profile', {
      ...BASE,
      targets: { kcal: 2000, protein_g: 150, carbs_g: 200, fat_g: 70, fiber_g: 30, water_ml: 2500 },
    });
    expect(res.json<ProfileResponse>().profile?.targets).toEqual(EXPECTED);
  });

  it('mode auto : les objectifs suivent la dernière pesée', async () => {
    const c = await setup();
    await req(c, 'PUT', '/api/profile', BASE);
    ctx.clock.now = new Date('2026-12-15T10:00:00Z');
    await req(c, 'POST', '/api/weights', { date: '2026-12-10', weight_kg: 77 }); // plus ancienne que la suivante
    await req(c, 'POST', '/api/weights', { date: '2026-12-15', weight_kg: 75 });
    await req(c, 'POST', '/api/weights', { date: '2026-11-20', weight_kg: 90 }); // ancienne, ignorée
    const { profile } = (await req(c, 'GET', '/api/profile')).json<ProfileResponse>();
    // BMR = 750 + 1125 − 150 + 5 = 1730 ; TDEE = 2681,5 → 2682 ; kcal 2681,5 − 550 = 2131,5 → 2130
    // protéines 150 ; lipides 2130 × 0,25 / 9 = 59,2 → 59 ; glucides (2130 − 600 − 531) / 4 = 249,75 → 250
    // fibres 29,8 → 30 ; eau 2625 → 2750
    const expected = { kcal: 2130, protein_g: 150, carbs_g: 250, fat_g: 59, fiber_g: 30, water_ml: 2750 };
    expect(profile?.weight_kg).toBe(75);
    expect(profile?.bmr).toBe(1730);
    expect(profile?.tdee).toBe(2682);
    expect(profile?.targets).toEqual(expected);
    expect(profile?.computed_targets).toEqual(expected);

    // Suppression des pesées : repli sur la plus récente restante, puis sur le poids du profil.
    const weights = all<{ id: number; date: string }>(ctx.db, 'SELECT id, date FROM weights ORDER BY date');
    await req(c, 'DELETE', `/api/weights/${weights.find((w) => w.date === '2026-12-15')!.id}`);
    expect((await req(c, 'GET', '/api/profile')).json<ProfileResponse>().profile?.weight_kg).toBe(77);
    for (const w of weights) await req(c, 'DELETE', `/api/weights/${w.id}`);
    expect((await req(c, 'GET', '/api/profile')).json<ProfileResponse>().profile?.weight_kg).toBe(80);
  });

  it('l’âge est recalculé à la date du jour', async () => {
    const c = await setup();
    await req(c, 'PUT', '/api/profile', BASE);
    ctx.clock.now = new Date('2027-01-01T10:00:00Z');
    // Plus de 30 jours d'inactivité : nouvelle session.
    const { profile } = (await req(sessionFor(ctx.app, 'profil'), 'GET', '/api/profile')).json<ProfileResponse>();
    expect(profile?.age).toBe(31);
    expect(profile?.bmr).toBe(1775);
  });

  describe('validation', () => {
    const cases: Array<[string, Record<string, unknown>]> = [
      ['sexe invalide', { sex: 'other' }],
      ['date mal formée', { birth_date: '01.01.1996' }],
      ['date inexistante', { birth_date: '1996-02-30' }],
      ['date future', { birth_date: '2030-01-01' }],
      ['trop jeune (13 ans)', { birth_date: '2013-01-01' }],
      ['trop âgé (101 ans)', { birth_date: '1925-01-01' }],
      ['taille < 100', { height_cm: 99 }],
      ['taille > 250', { height_cm: 251 }],
      ['poids < 30', { weight_kg: 29 }],
      ['poids > 300', { weight_kg: 301 }],
      ['poids non numérique', { weight_kg: '80' }],
      ['activité invalide', { activity_level: 'extreme' }],
      ['objectif invalide', { goal: 'bulk' }],
      ['maintien avec rythme', { goal: 'maintain', weekly_rate_kg: 0.5 }],
      ['perte trop lente', { goal: 'lose', weekly_rate_kg: 0.2 }],
      ['perte trop rapide', { goal: 'lose', weekly_rate_kg: 1.5 }],
      ['prise trop lente', { goal: 'gain', weekly_rate_kg: 0.05 }],
      ['prise trop rapide', { goal: 'gain', weekly_rate_kg: 0.75 }],
      ['mode invalide', { targets_mode: 'custom' }],
      ['manuel sans objectifs', { targets_mode: 'manual' }],
      [
        'manuel kcal trop basses',
        {
          targets_mode: 'manual',
          targets: { kcal: 500, protein_g: 150, carbs_g: 200, fat_g: 70, fiber_g: 30, water_ml: 2500 },
        },
      ],
      ['manuel objectifs incomplets', { targets_mode: 'manual', targets: { kcal: 2000 } }],
    ];
    it.each(cases)('400 : %s', async (_label, patch) => {
      const c = await setup();
      const res = await req(c, 'PUT', '/api/profile', { ...BASE, ...patch });
      expect(res.statusCode).toBe(400);
      const err = res.json<ApiError>().error;
      expect(err.code).toBe('VALIDATION');
      expect(err.message).toMatch(/^Données invalides/);
      expect(get(ctx.db, 'SELECT * FROM profile')).toBeUndefined();
    });

    it('bornes acceptées (14 et 100 ans, prise 0,1 et 0,5, perte 0,25 et 1)', async () => {
      const c = await setup();
      for (const patch of [
        { birth_date: '2012-12-01' },
        { birth_date: '1926-12-01' }, // 100 ans pile
        { goal: 'gain', weekly_rate_kg: 0.1 },
        { goal: 'gain', weekly_rate_kg: 0.5 },
        { goal: 'lose', weekly_rate_kg: 0.25 },
        { goal: 'lose', weekly_rate_kg: 1 },
      ]) {
        const res = await req(c, 'PUT', '/api/profile', { ...BASE, ...patch });
        expect(res.statusCode, JSON.stringify(patch)).toBe(200);
      }
    });

    it('message en français pour le rythme', async () => {
      const c = await setup();
      const res = await req(c, 'PUT', '/api/profile', { ...BASE, goal: 'maintain', weekly_rate_kg: 0.5 });
      expect(res.json<ApiError>().error.message).toBe(
        'Données invalides (weekly_rate_kg) : Pour un maintien, le rythme hebdomadaire doit être 0.',
      );
    });
  });
});
