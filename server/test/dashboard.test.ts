import { afterEach, describe, expect, it } from 'vitest';
import type { Dashboard, ProfileInput } from '../../shared/types';
import { run } from '../src/db/index';
import { per100, request } from './fixtures';
import { createUserWithSession, makeApp, userIdByName, type TestContext } from './helpers';

let ctx: TestContext;
afterEach(async () => {
  await ctx.app.close();
});

async function setup() {
  ctx = await makeApp();
  return request(ctx.app, await createUserWithSession(ctx.app, { username: 'sportif' }));
}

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

describe('GET /api/dashboard', () => {
  it('401 sans session', async () => {
    ctx = await makeApp();
    expect((await ctx.app.inject({ method: 'GET', url: '/api/dashboard' })).statusCode).toBe(401);
  });

  it('état initial : date du jour (TZ), tout vide', async () => {
    const req = await setup();
    ctx.clock.now = new Date('2026-12-01T23:30:00Z'); // 00:30 le 2 décembre à Zurich
    const d = (await req('GET', '/api/dashboard')).json<Dashboard>();
    expect(d).toMatchObject({
      date: '2026-12-02',
      targets: null,
      latest_weight: null,
      weight_trend_7d_kg: null,
      active_workout: null,
      next_program_day: null,
      workouts_this_week: 0,
    });
    expect(d.totals).toMatchObject({ kcal: 0, water_ml: 0 });
    expect((await req('GET', '/api/dashboard?date=2026-99-01')).statusCode).toBe(400);
  });

  it('objectifs, totaux, pesée récente et tendance sur 7 jours', async () => {
    const req = await setup();
    await req('PUT', '/api/profile', PROFILE); // pesée 80 kg le 2026-12-01
    await req('POST', '/api/weights', { date: '2026-11-20', weight_kg: 81.6 });
    await req('POST', '/api/weights', { date: '2026-11-24', weight_kg: 81 });
    await req('POST', '/api/weights', { date: '2026-11-28', weight_kg: 80.4 });
    await req('POST', '/api/diary/entries', {
      date: '2026-12-01', meal: 'lunch', quantity_g: 200, name: 'Plat', per100: per100(150, 10, 15, 5), origin: 'manual',
    });
    await req('POST', '/api/diary/water', { date: '2026-12-01', ml: 500 });

    const d = (await req('GET', '/api/dashboard?date=2026-12-01')).json<Dashboard>();
    expect(d.targets).toMatchObject({ kcal: 2210 });
    expect(d.totals).toMatchObject({ kcal: 300, protein_g: 20, water_ml: 500 });
    expect(d.latest_weight).toMatchObject({ date: '2026-12-01', weight_kg: 80 });
    expect(d.weight_trend_7d_kg).toBe(-1); // 80 − 81 (pesée du 24.11)

    const past = (await req('GET', '/api/dashboard?date=2026-11-21')).json<Dashboard>();
    expect(past.latest_weight).toMatchObject({ date: '2026-11-20' });
    expect(past.weight_trend_7d_kg).toBeNull();
    expect(past.totals.kcal).toBe(0);
  });

  it('entraînement : séance active, prochain jour du programme, séances de la semaine', async () => {
    const req = await setup();
    const now = '2026-12-01T10:00:00Z';
    const uid = userIdByName(ctx.db, 'sportif');
    const { lastInsertRowid: programId } = run(
      ctx.db,
      `INSERT INTO programs (user_id, name, source, days_per_week, days, created_at, updated_at)
       VALUES (?, 'Full body', 'custom', 3, ?, ?, ?)`,
      uid,
      JSON.stringify([{ name: 'Jour A', exercises: [] }, { name: 'Jour B', exercises: [] }, { name: 'Jour C', exercises: [] }]),
      now,
      now,
    );
    run(
      ctx.db,
      'INSERT INTO user_program_state (user_id, program_id, active, next_day_index, updated_at) VALUES (?, ?, 1, 4, ?)',
      uid,
      programId,
      now,
    );
    const w = (id: string, status: string, started: string, ended: string | null) =>
      run(ctx.db, 'INSERT INTO workouts (id, user_id, name, status, started_at, ended_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, uid, `Séance ${id}`, status, started, ended, now);
    w('w1', 'done', '2026-11-30T07:00:00Z', '2026-11-30T08:00:00Z'); // lundi
    w('w2', 'done', '2026-11-29T23:30:00Z', '2026-11-30T00:30:00Z'); // lundi 30.11 à 0 h 30 heure locale
    w('w3', 'done', '2026-11-29T10:00:00Z', '2026-11-29T11:00:00Z'); // dimanche précédent
    w('w4', 'active', '2026-12-01T09:00:00Z', null);
    const s = (id: string, ex: string, reps: number, kg: number, done: number, warm: number) =>
      run(
        ctx.db,
        'INSERT INTO workout_sets (id, workout_id, user_id, exercise_id, exercise_order, set_index, reps, weight_kg, done, is_warmup) VALUES (?, ?, ?, ?, 0, 0, ?, ?, ?, ?)',
        id, 'w4', uid, ex, reps, kg, done, warm,
      );
    s('s1', 'squat', 10, 40, 1, 1);
    s('s2', 'squat', 8, 100, 1, 0);
    s('s3', 'bench', 8, 70, 1, 0);
    s('s4', 'bench', 8, 70, 0, 0);

    const d = (await req('GET', '/api/dashboard?date=2026-12-01')).json<Dashboard>();
    expect(d.next_program_day).toEqual({ program_id: programId, program_name: 'Full body', day_index: 1, day_name: 'Jour B' });
    expect(d.workouts_this_week).toBe(2);
    expect(d.active_workout).toEqual({
      id: 'w4',
      name: 'Séance w4',
      status: 'active',
      started_at: '2026-12-01T09:00:00Z',
      ended_at: null,
      duration_s: null,
      exercise_count: 2,
      set_count: 2, // phase 20 : échauffement exclu
      volume_kg: 1360,
      new_records: 0,
    });
  });
});
