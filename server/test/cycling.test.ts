/**
 * Phase 18 — objectifs différents les jours d'entraînement et les jours de repos : réglage, détection du jour
 * (fuseau), choix manuel prioritaire, moyenne hebdomadaire, journal, historique, rappels, export, isolation.
 */
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import type { CyclingResponse, CyclingSettings, Dashboard, DayPlan, DiaryDay, Profile, ProfileInput } from '../../shared/types';
import { DEFAULT_CYCLING, cyclingPlan } from '../../shared/cycling';
import { run } from '../src/db/index';
import { exportAccount } from '../src/services/accountExport';
import { dayClock, dayTargets } from '../src/services/cycling';
import { formatterFor, getPreferences } from '../src/services/preferences';
import { reminderPayload } from '../src/services/scheduler';
import { detectTrainingDays, strengthWorkoutSource, type TrainingDaySource } from '../src/services/trainingDay';
import { per100, request } from './fixtures';
import { createUserWithSession } from './helpers';
import { BENCH, makeTrainingApp, workoutBody, type TrainingContext } from './training.helpers';

let ctx: TrainingContext;
afterEach(async () => {
  await ctx.app.close();
});

const PROFILE: ProfileInput = {
  sex: 'female',
  birth_date: '1990-05-05',
  height_cm: 168,
  weight_kg: 62,
  activity_level: 'moderate',
  goal: 'maintain',
  weekly_rate_kg: 0,
  targets_mode: 'auto',
};
const ON: CyclingSettings = { ...DEFAULT_CYCLING, enabled: true, training_days_source: 'manual', training_days_per_week: 3 };
// 2026-12-01 est un mardi ; horloge de test : 2026-12-01T10:00:00Z (11:00 à Zurich).
const TODAY = '2026-12-01';

async function setup(cycling: CyclingSettings | null = ON) {
  ctx = await makeTrainingApp();
  expect((await ctx.api('PUT', '/api/profile', PROFILE)).statusCode).toBe(200);
  if (cycling) expect((await ctx.api('PUT', '/api/cycling', cycling)).statusCode).toBe(200);
  return ctx.api;
}

const json = async <T>(p: Promise<{ statusCode: number; json: <U>() => U; body: string }>, status = 200): Promise<T> => {
  const res = await p;
  expect(res.statusCode, res.body).toBe(status);
  return res.json<T>();
};

async function workout(startedAt: string, status: 'active' | 'done' = 'done') {
  const id = randomUUID();
  const body = workoutBody(id, [{ exercise_id: BENCH, reps: 10, weight_kg: 40 }], {
    status,
    started_at: startedAt,
    ended_at: status === 'done' ? startedAt : null,
  });
  expect((await ctx.api('PUT', `/api/workouts/${id}`, body)).statusCode).toBe(200);
  return id;
}

describe('réglage GET/PUT /api/cycling', () => {
  it('désactivé par défaut ; plan calculé sur l’objectif de base, moyenne hebdomadaire = objectif', async () => {
    const api = await setup(null);
    const res = await json<CyclingResponse>(api('GET', '/api/cycling'));
    expect(res.settings).toEqual(DEFAULT_CYCLING);
    expect(res.program_days_per_week).toBeNull();
    const profile = (await json<{ profile: Profile }>(api('GET', '/api/profile'))).profile;
    expect(res.plan!.base).toEqual(profile.targets);
    expect(res.plan!.training.kcal).toBeGreaterThan(profile.targets.kcal);
    expect(res.plan!.rest.kcal).toBeLessThan(profile.targets.kcal);
    expect(Math.abs(res.plan!.weekly_average_kcal - profile.targets.kcal)).toBeLessThanOrEqual(0.5);
    expect(res.plan!.training.protein_g).toBe(profile.targets.protein_g);
  });

  it('sans profil : plan null', async () => {
    ctx = await makeTrainingApp();
    expect((await json<CyclingResponse>(ctx.api('GET', '/api/cycling'))).plan).toBeNull();
  });

  it('validation stricte (zod) : champ inconnu, valeurs hors bornes, user_id ignoré', async () => {
    const api = await setup(null);
    for (const body of [
      { ...ON, user_id: 99 },
      { ...ON, gap_kcal: 1501 },
      { ...ON, gap_kcal: 10.5 },
      { ...ON, training_days_per_week: 7 },
      { ...ON, training_days_per_week: 0 },
      { ...ON, split: 'fat' },
      { ...ON, gap_mode: 'percent' },
      { enabled: true },
    ]) {
      const res = await api('PUT', '/api/cycling', body);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
    }
    const saved = await json<CyclingResponse>(api('PUT', '/api/cycling', { ...ON, gap_mode: 'custom', gap_kcal: 300, split: 'proportional' }));
    expect(saved.settings).toMatchObject({ enabled: true, gap_mode: 'custom', gap_kcal: 300, split: 'proportional' });
    expect(saved.plan!.gap_kcal).toBe(300);
    expect(await json<CyclingResponse>(api('GET', '/api/cycling'))).toEqual(saved);
  });

  it('jours par semaine : ceux du programme suivi (repli sur la saisie sans programme)', async () => {
    const api = await setup({ ...ON, training_days_source: 'program', training_days_per_week: 2 });
    expect((await json<CyclingResponse>(api('GET', '/api/cycling'))).plan!.training_days_per_week).toBe(2);
    const programs = await json<Array<{ id: number; days_per_week: number }>>(api('GET', '/api/programs'));
    const p = programs.find((x) => x.days_per_week === 4) ?? programs[0]!;
    expect((await api('POST', `/api/programs/${p.id}/activate`)).statusCode).toBe(200);
    const res = await json<CyclingResponse>(api('GET', '/api/cycling'));
    expect(res.program_days_per_week).toBe(p.days_per_week);
    expect(res.plan!.training_days_per_week).toBe(Math.min(6, p.days_per_week));
  });

  it('objectifs automatiques : le plan suit la dernière pesée ; objectifs manuels : base = saisie', async () => {
    const api = await setup();
    const before = (await json<CyclingResponse>(api('GET', '/api/cycling'))).plan!;
    await api('POST', '/api/weights', { date: TODAY, weight_kg: 70 });
    const after = (await json<CyclingResponse>(api('GET', '/api/cycling'))).plan!;
    expect(after.base.kcal).toBeGreaterThan(before.base.kcal);
    expect(after.rest.kcal).toBeGreaterThan(before.rest.kcal);

    const manual = { kcal: 2000, protein_g: 120, carbs_g: 230, fat_g: 65, fiber_g: 28, water_ml: 2500 };
    await api('PUT', '/api/profile', { ...PROFILE, weight_kg: 70, targets_mode: 'manual', targets: manual });
    const plan = (await json<CyclingResponse>(api('GET', '/api/cycling'))).plan!;
    expect(plan.base).toEqual(manual);
    expect(plan).toEqual(cyclingPlan(manual, ON, 3));
  });
});

describe('détection du jour d’entraînement', () => {
  it('sans séance : jour de repos, objectif « repos » appliqué au tableau de bord', async () => {
    const api = await setup();
    const plan = (await json<CyclingResponse>(api('GET', '/api/cycling'))).plan!;
    const d = await json<Dashboard>(api('GET', '/api/dashboard'));
    expect(d.training_day).toBe(false);
    expect(d.day_plan).toMatchObject({ date: TODAY, type: 'rest', source: 'none', detected: 'rest', cycling: true });
    expect(d.targets).toEqual(plan.rest);
  });

  it('séance faite aujourd’hui : jour d’entraînement, objectif « entraînement »', async () => {
    const api = await setup();
    const plan = (await json<CyclingResponse>(api('GET', '/api/cycling'))).plan!;
    await workout('2026-12-01T07:00:00.000Z');
    const d = await json<Dashboard>(api('GET', '/api/dashboard'));
    expect(d.training_day).toBe(true);
    expect(d.day_plan).toMatchObject({ type: 'training', source: 'workout' });
    expect(d.targets).toEqual(plan.training);
    const day = await json<DiaryDay>(api('GET', `/api/diary/${TODAY}`));
    expect(day.targets).toEqual(plan.training);
  });

  it('séance en cours : compte aussi', async () => {
    const api = await setup();
    await workout('2026-12-01T09:30:00.000Z', 'active');
    expect((await json<Dashboard>(api('GET', '/api/dashboard'))).training_day).toBe(true);
  });

  it('fuseau de l’utilisateur : une séance à 00:30 à Zurich (23:30 UTC la veille) compte pour le lendemain', async () => {
    const api = await setup();
    await workout('2026-11-30T23:30:00.000Z');
    expect((await json<Dashboard>(api('GET', '/api/dashboard?date=2026-11-30'))).training_day).toBe(false);
    expect((await json<Dashboard>(api('GET', `/api/dashboard?date=${TODAY}`))).training_day).toBe(true);
    // À New York, la même séance a lieu le 30 novembre à 18:30.
    expect((await api('PUT', '/api/account/preferences', { timezone: 'America/New_York' })).statusCode).toBe(200);
    expect((await json<Dashboard>(api('GET', '/api/dashboard?date=2026-11-30'))).training_day).toBe(true);
    expect((await json<Dashboard>(api('GET', `/api/dashboard?date=${TODAY}`))).training_day).toBe(false);
  });

  it('séance prévue : rappel « Séance » activé ce jour de la semaine (aujourd’hui et après seulement)', async () => {
    const api = await setup();
    // Rappel désactivé : aucun effet.
    await api('POST', '/api/reminders', { kind: 'workout', label: 'Séance', time: '18:00', days: [2, 4], enabled: false });
    expect((await json<Dashboard>(api('GET', '/api/dashboard'))).training_day).toBe(false);
    await api('POST', '/api/reminders', { kind: 'workout', label: 'Séance', time: '18:00', days: [2, 4], enabled: true });
    const d = await json<Dashboard>(api('GET', '/api/dashboard'));
    expect(d.day_plan).toMatchObject({ type: 'training', source: 'planned' });
    const days = await json<DayPlan[]>(api('GET', '/api/cycling/days?from=2026-11-24&to=2026-12-06'));
    const training = days.filter((x) => x.type === 'training').map((x) => x.date);
    // Mardi 24 novembre (passé, sans séance) : repos ; mardi 1er et jeudi 3 décembre : prévus.
    expect(training).toEqual(['2026-12-01', '2026-12-03']);
    // Un rappel de repas n'est pas une séance prévue.
    await api('POST', '/api/reminders', { kind: 'meal', label: 'Repas', time: '12:00', days: [1, 2, 3, 4, 5, 6, 7], enabled: true });
    expect((await json<DayPlan[]>(api('GET', '/api/cycling/days?from=2026-12-02&to=2026-12-02')))[0]!.type).toBe('rest');
  });

  it('point d’extension : une source supplémentaire (cardio) s’ajoute aux autres', async () => {
    await setup();
    await workout('2026-12-01T07:00:00.000Z');
    const cardio: TrainingDaySource = { key: 'workout', dates: () => new Set(['2026-12-02']) };
    const clock = dayClock(ctx.db, ctx.userId, ctx.clock.now, 'Europe/Zurich');
    const found = detectTrainingDays({ db: ctx.db, userId: ctx.userId, ...clock }, '2026-11-30', '2026-12-03', [strengthWorkoutSource, cardio]);
    expect([...found.keys()].sort()).toEqual(['2026-12-01', '2026-12-02']);
  });
});

describe('choix manuel du type du jour (prioritaire)', () => {
  it('forcer « repos » après une séance, « entraînement » sans séance, puis revenir à la détection', async () => {
    const api = await setup();
    const plan = (await json<CyclingResponse>(api('GET', '/api/cycling'))).plan!;
    await workout('2026-12-01T07:00:00.000Z');
    const rest = await json<DayPlan>(api('PUT', '/api/cycling/day', { date: TODAY, type: 'rest' }));
    expect(rest).toMatchObject({ type: 'rest', source: 'manual', detected: 'training', targets: plan.rest });
    const d = await json<Dashboard>(api('GET', '/api/dashboard'));
    expect(d.targets).toEqual(plan.rest);
    expect(d.training_day).toBe(true); // détection seule
    expect((await json<DayPlan>(api('PUT', '/api/cycling/day', { date: '2026-12-02', type: 'training' }))).targets).toEqual(plan.training);
    const auto = await json<DayPlan>(api('PUT', '/api/cycling/day', { date: TODAY, type: 'auto' }));
    expect(auto).toMatchObject({ type: 'training', source: 'workout' });
  });

  it('validation : type, date, période modifiable, champ inconnu', async () => {
    const api = await setup();
    for (const body of [
      { date: TODAY, type: 'cardio' },
      { date: '2026-13-01', type: 'rest' },
      { date: TODAY, type: 'rest', user_id: 2 },
      { date: '2027-01-15', type: 'rest' },
      { date: '2025-11-01', type: 'rest' },
    ]) {
      expect((await api('PUT', '/api/cycling/day', body)).statusCode, JSON.stringify(body)).toBe(400);
    }
    expect((await api('PUT', '/api/cycling/day', { date: '2026-12-31', type: 'rest' })).statusCode).toBe(200);
  });

  it('réglage désactivé : objectifs de base quel que soit le type du jour', async () => {
    const api = await setup({ ...ON, enabled: false });
    const base = (await json<{ profile: Profile }>(api('GET', '/api/profile'))).profile.targets;
    await workout('2026-12-01T07:00:00.000Z');
    const d = await json<Dashboard>(api('GET', '/api/dashboard'));
    expect(d.day_plan).toMatchObject({ type: 'training', cycling: false });
    expect(d.targets).toEqual(base);
  });
});

describe('historique et journal', () => {
  it('GET /api/cycling/days : type et objectif de chaque jour, moyenne hebdomadaire respectée', async () => {
    const api = await setup();
    const plan = (await json<CyclingResponse>(api('GET', '/api/cycling'))).plan!;
    // Semaine du lundi 23 au dimanche 29 novembre : séances lundi, mercredi, vendredi.
    for (const d of ['2026-11-23', '2026-11-25', '2026-11-27']) await workout(`${d}T16:00:00.000Z`);
    const days = await json<DayPlan[]>(api('GET', '/api/cycling/days?from=2026-11-23&to=2026-11-29'));
    expect(days).toHaveLength(7);
    expect(days.map((d) => d.type)).toEqual(['training', 'rest', 'training', 'rest', 'training', 'rest', 'rest']);
    const week = days.reduce((s, d) => s + d.targets!.kcal, 0) / 7;
    expect(Math.abs(week - plan.base.kcal)).toBeLessThanOrEqual(0.5);
    // Journal d'un jour passé : objectif de ce jour-là.
    expect((await json<DiaryDay>(api('GET', '/api/diary/2026-11-24'))).targets).toEqual(plan.rest);
    expect((await json<DiaryDay>(api('GET', '/api/diary/2026-11-25'))).targets).toEqual(plan.training);
  });

  it('validation de l’intervalle : ordre, 92 jours au plus, paramètres inconnus', async () => {
    const api = await setup();
    for (const q of ['from=2026-12-02&to=2026-12-01', 'from=2026-01-01&to=2026-12-01', 'from=2026-12-01', 'from=2026-12-01&to=2026-12-01&x=1']) {
      expect((await api('GET', `/api/cycling/days?${q}`)).statusCode, q).toBe(400);
    }
    expect(await json<DayPlan[]>(api('GET', '/api/cycling/days?from=2026-09-01&to=2026-12-01'))).toHaveLength(92);
  });
});

describe('rappels « reste X kcal »', () => {
  it('utilisent l’objectif du jour (entraînement ou repos)', async () => {
    const api = await setup();
    const plan = (await json<CyclingResponse>(api('GET', '/api/cycling'))).plan!;
    await api('POST', '/api/diary/entries', {
      date: TODAY, meal: 'lunch', quantity_g: 100, name: 'Plat', per100: per100(500, 20, 50, 20), origin: 'manual',
    });
    const prefs = getPreferences(ctx.db, ctx.userId, 'UTC');
    const f = formatterFor(prefs);
    const reminder = { id: 1, user_id: ctx.userId, kind: 'meal' as const, label: 'Dîner', meal_key: null };
    const restBody = reminderPayload(ctx.db, reminder, TODAY, prefs)!.body;
    expect(restBody).toContain(f.energy(plan.rest.kcal - 500, prefs.energy_unit));
    await workout('2026-12-01T07:00:00.000Z');
    const trainingBody = reminderPayload(ctx.db, reminder, TODAY, prefs)!.body;
    expect(trainingBody).toContain(f.energy(plan.training.kcal - 500, prefs.energy_unit));
    // Choix manuel prioritaire.
    await api('PUT', '/api/cycling/day', { date: TODAY, type: 'rest' });
    expect(reminderPayload(ctx.db, reminder, TODAY, prefs)!.body).toBe(restBody);
    expect(dayTargets(ctx.db, ctx.userId, TODAY, { tz: 'Europe/Zurich', today: TODAY })).toEqual(plan.rest);
  });
});

describe('export et isolation', () => {
  it('le réglage et les choix de jours sont dans l’export du compte', async () => {
    const api = await setup();
    await api('PUT', '/api/cycling/day', { date: TODAY, type: 'training' });
    const data = exportAccount(ctx.db, ctx.userId, ctx.clock.now, 'test').data as Record<string, Array<Record<string, unknown>>>;
    expect(data.nutrition_cycling).toEqual([expect.objectContaining({ enabled: 1, training_days_per_week: 3 })]);
    expect(data.day_types).toEqual([expect.objectContaining({ date: TODAY, type: 'training' })]);
  });

  it('un autre utilisateur ne voit ni le réglage, ni les choix, ni les séances de A', async () => {
    const api = await setup();
    await workout('2026-12-01T07:00:00.000Z');
    await api('PUT', '/api/cycling/day', { date: '2026-12-02', type: 'training' });
    const b = request(ctx.app, await createUserWithSession(ctx.app, { username: 'bea' }));
    await b('PUT', '/api/profile', PROFILE);
    expect((await json<CyclingResponse>(b('GET', '/api/cycling'))).settings).toEqual(DEFAULT_CYCLING);
    const days = await json<DayPlan[]>(b('GET', '/api/cycling/days?from=2026-12-01&to=2026-12-02'));
    expect(days.map((d) => [d.type, d.source, d.cycling])).toEqual([
      ['rest', 'none', false],
      ['rest', 'none', false],
    ]);
    // B modifie son propre jour : aucun effet sur A.
    await b('PUT', '/api/cycling/day', { date: TODAY, type: 'rest' });
    expect((await json<Dashboard>(api('GET', '/api/dashboard'))).day_plan.source).toBe('workout');
    // Suppression du compte : cascade.
    run(ctx.db, 'DELETE FROM users WHERE id = ?', ctx.userId);
    expect(ctx.db.prepare('SELECT COUNT(*) AS n FROM day_types WHERE user_id = ?').get(ctx.userId)).toEqual({ n: 0 });
  });
});
