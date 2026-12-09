/** Phase 18 : cardio (stockage métrique, MET, records, tableau de bord) et exercices doux au temps. */
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { metFor } from '../../shared/cardio';
import type { CardioSession, CardioStats, CoachSuggestion, Dashboard, Exercise, Program, Workout } from '../../shared/types';
import { all, get } from '../src/db/index';
import { HOUSE_EXERCISES } from '../src/seed/houseExercises';
import { exportAccount } from '../src/services/accountExport';
import { cardioSessionSource, detectTrainingDay, detectTrainingDays, TRAINING_DAY_SOURCES } from '../src/services/trainingDay';
import { makeTrainingApp, workoutBody, type TrainingContext } from './training.helpers';

let ctx: TrainingContext;
afterEach(async () => {
  await ctx?.app.close();
});

async function ok<T>(res: Promise<{ statusCode: number; body: string; json: <U>() => U }>, status = 200): Promise<T> {
  const r = await res;
  expect(r.statusCode, r.body).toBe(status);
  return r.json<T>();
}

const RUN = { activity: 'run', started_at: '2026-12-01T07:00:00.000Z', duration_s: 1800, distance_m: 5000 };
const put = (id: string, body: object) => ctx.api('PUT', `/api/cardio/${id}`, body);

describe('cardio : saisie et stockage', () => {
  it('stocke en mètres et secondes, date locale, MET et énergie estimée avec le poids connu', async () => {
    ctx = await makeTrainingApp();
    await ok(ctx.api('POST', '/api/weights', { date: '2026-11-30', weight_kg: 70 }));
    const id = randomUUID();
    const s = await ok<CardioSession>(put(id, { ...RUN, elevation_m: 42.4, avg_hr: 150, rpe: 6, notes: '  Tour du lac  ' }));
    const met = metFor({ activity: 'run', duration_s: 1800, distance_m: 5000 });
    expect(s).toMatchObject({
      id,
      activity: 'run',
      date: '2026-12-01',
      duration_s: 1800,
      distance_m: 5000,
      elevation_m: 42,
      avg_hr: 150,
      rpe: 6,
      notes: 'Tour du lac',
      met,
      energy_kcal: Math.round(met * 70 * 0.5),
      new_records: [],
    });
    // 5 mi saisis côté client = 8046,72 m : arrondi au décimètre, stocké en mètres.
    const mi = await ok<CardioSession>(put(randomUUID(), { ...RUN, started_at: '2026-12-01T18:00:00.000Z', distance_m: 5 * 1609.344 }));
    expect(mi.distance_m).toBe(8046.7);
    // Fuseau de l'utilisateur (Europe/Zurich) : 23 h 30 UTC = lendemain.
    const late = await ok<CardioSession>(put(randomUUID(), { ...RUN, started_at: '2026-12-01T23:30:00Z' }));
    expect(late.date).toBe('2026-12-02');
    expect(late.started_at).toBe('2026-12-01T23:30:00.000Z');
  });

  it('sans poids : énergie inconnue (null) ; distance facultative ; MET selon l’effort ressenti', async () => {
    ctx = await makeTrainingApp();
    const s = await ok<CardioSession>(put(randomUUID(), { activity: 'row', started_at: RUN.started_at, duration_s: 1200, rpe: 8 }));
    expect(s).toMatchObject({ distance_m: null, elevation_m: null, energy_kcal: null, met: metFor({ activity: 'row', duration_s: 1200, rpe: 8 }) });
  });

  it('upsert idempotent (file hors ligne), modification, suppression', async () => {
    ctx = await makeTrainingApp();
    const id = randomUUID();
    const a = await ok<CardioSession>(put(id, RUN));
    ctx.clock.now = new Date('2026-12-01T11:00:00Z');
    const b = await ok<CardioSession>(put(id, RUN));
    expect({ ...b, updated_at: a.updated_at }).toEqual(a);
    expect(get<{ n: number }>(ctx.db, 'SELECT COUNT(*) AS n FROM cardio_sessions')!.n).toBe(1);
    const c = await ok<CardioSession>(put(id.toUpperCase(), { ...RUN, duration_s: 2000, activity: 'walk' }));
    expect(c).toMatchObject({ id, activity: 'walk', duration_s: 2000, created_at: a.created_at });
    expect(await ok<CardioSession>(ctx.api('GET', `/api/cardio/${id}`))).toMatchObject({ activity: 'walk' });
    expect((await ctx.api('DELETE', `/api/cardio/${id}`)).statusCode).toBe(204);
    expect((await ctx.api('DELETE', `/api/cardio/${id}`)).statusCode).toBe(404);
    expect((await ctx.api('GET', `/api/cardio/${id}`)).statusCode).toBe(404);
  });

  it('validation zod : bornes, activité, champs inconnus (user_id jamais lu du corps)', async () => {
    ctx = await makeTrainingApp();
    const id = randomUUID();
    for (const bad of [
      { ...RUN, duration_s: 0 },
      { ...RUN, duration_s: 86_401 },
      { ...RUN, rpe: 11 },
      { ...RUN, avg_hr: 20 },
      { ...RUN, distance_m: -1 },
      { ...RUN, activity: 'ski' },
      { ...RUN, started_at: 'hier' },
      { ...RUN, started_at: '2999-01-01T07:00:00.000Z' },
      { ...RUN, started_at: '1990-01-01T07:00:00.000Z' },
      { ...RUN, notes: 'x'.repeat(1001) },
      { ...RUN, user_id: 2 },
    ]) {
      const r = await put(id, bad);
      expect(r.statusCode, JSON.stringify(bad)).toBe(400);
    }
    expect((await ctx.api('PUT', '/api/cardio/pas-un-uuid', RUN)).statusCode).toBe(400);
  });

  it('liste filtrée (activité, before), plus récentes d’abord', async () => {
    ctx = await makeTrainingApp();
    const ids = [randomUUID(), randomUUID(), randomUUID()];
    await ok(put(ids[0]!, { ...RUN, started_at: '2026-11-20T07:00:00Z' }));
    await ok(put(ids[1]!, { ...RUN, activity: 'swim', distance_m: 1000, started_at: '2026-11-25T07:00:00Z' }));
    await ok(put(ids[2]!, { ...RUN, started_at: '2026-11-28T07:00:00Z' }));
    expect((await ok<CardioSession[]>(ctx.api('GET', '/api/cardio'))).map((s) => s.id)).toEqual([ids[2], ids[1], ids[0]]);
    expect((await ok<CardioSession[]>(ctx.api('GET', '/api/cardio?activity=run'))).map((s) => s.id)).toEqual([ids[2], ids[0]]);
    expect((await ok<CardioSession[]>(ctx.api('GET', '/api/cardio?before=2026-11-28T07:00:00Z&limit=1'))).map((s) => s.id)).toEqual([ids[1]]);
    expect((await ctx.api('GET', '/api/cardio?activity=ski')).statusCode).toBe(400);
  });
});

describe('cardio : records et statistiques', () => {
  it('records battus (distance, durée, allure 1/5 km), records par activité, semaines et progression', async () => {
    ctx = await makeTrainingApp();
    const first = randomUUID();
    await ok(put(first, { ...RUN, started_at: '2026-11-10T07:00:00Z' })); // 5 km en 30 min (6:00 /km)
    const faster = randomUUID();
    const f = await ok<CardioSession>(put(faster, { ...RUN, started_at: '2026-11-17T07:00:00Z', duration_s: 1650 })); // 5:30 /km
    expect(f.new_records!.sort()).toEqual(['pace_1000', 'pace_5000']);
    const longer = randomUUID();
    const l = await ok<CardioSession>(put(longer, { ...RUN, started_at: '2026-11-24T07:00:00Z', distance_m: 10000, duration_s: 4200 })); // 7:00 /km
    expect(l.new_records!.sort()).toEqual(['distance', 'duration']);
    await ok(put(randomUUID(), { activity: 'ride_indoor', started_at: '2026-11-30T18:00:00Z', duration_s: 2700 }));

    const stats = await ok<CardioStats>(ctx.api('GET', '/api/cardio/stats?weeks=4'));
    const run = stats.records.find((r) => r.activity === 'run')!;
    expect(run).toMatchObject({
      sessions: 3,
      longest_distance: { session_id: longer, distance_m: 10000 },
      longest_duration: { session_id: longer, duration_s: 4200 },
      best_pace: { '1000': { session_id: faster, pace_s_per_km: 330 }, '5000': { session_id: faster, pace_s_per_km: 330 }, '10000': { session_id: longer, pace_s_per_km: 420 } },
    });
    expect(stats.records.find((r) => r.activity === 'ride_indoor')).toMatchObject({ sessions: 1, longest_distance: null, best_pace: {} });
    expect(stats.weeks.map((w) => w.week_start)).toEqual(['2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30']);
    expect(stats.weeks.map((w) => w.distance_m)).toEqual([5000, 5000, 10000, 0]);
    expect(stats.weeks[3]).toMatchObject({ sessions: 1, duration_s: 2700 });
    expect(stats.progress.map((p) => p.pace_s_per_km)).toEqual([360, 330, 420, null]);

    const onlyRun = await ok<CardioStats>(ctx.api('GET', '/api/cardio/stats?activity=run&weeks=1'));
    expect(onlyRun.records.map((r) => r.activity)).toEqual(['run']);
    expect(onlyRun.weeks).toHaveLength(1);
    expect((await ctx.api('GET', '/api/cardio/stats?weeks=0')).statusCode).toBe(400);
  });
});

describe('tableau de bord : training_day et énergie du cardio', () => {
  it('jour de repos par défaut ; cardio du jour → jour d’entraînement ; l’objectif n’est jamais modifié sans la préférence', async () => {
    ctx = await makeTrainingApp();
    await ok(ctx.api('POST', '/api/weights', { date: '2026-11-30', weight_kg: 80 }));
    const before = await ok<Dashboard>(ctx.api('GET', '/api/dashboard'));
    expect(before.training_day).toBe(false);
    expect(before.cardio).toEqual({ sessions: [], duration_s: 0, distance_m: 0, energy_kcal: 0, added_to_target_kcal: 0 });

    const s = await ok<CardioSession>(put(randomUUID(), RUN));
    const after = await ok<Dashboard>(ctx.api('GET', '/api/dashboard'));
    expect(after.training_day).toBe(true);
    expect(after.cardio).toMatchObject({ duration_s: 1800, distance_m: 5000, energy_kcal: s.energy_kcal, added_to_target_kcal: 0 });
    expect(after.cardio.sessions.map((x) => x.id)).toEqual([s.id]);
    expect(after.targets).toEqual(before.targets);
    // Autre jour : rien.
    expect((await ok<Dashboard>(ctx.api('GET', '/api/dashboard?date=2026-11-30'))).training_day).toBe(false);

    // Préférence explicite : l'énergie est proposée en bonus d'affichage, les objectifs stockés restent identiques.
    await ok(ctx.api('PUT', '/api/account/preferences', { activity_to_target: true }));
    const bonus = await ok<Dashboard>(ctx.api('GET', '/api/dashboard'));
    expect(bonus.cardio.added_to_target_kcal).toBe(s.energy_kcal);
    expect(bonus.targets).toEqual(before.targets);
  });

  it('le cardio est une source de TRAINING_DAY_SOURCES : un cardio fait aujourd’hui fait d’aujourd’hui un jour d’entraînement', async () => {
    ctx = await makeTrainingApp();
    expect(TRAINING_DAY_SOURCES).toContain(cardioSessionSource);
    const dctx = { db: ctx.db, userId: ctx.userId, tz: 'Europe/Zurich', today: '2026-12-01' };
    expect(detectTrainingDay(dctx, '2026-12-01')).toBeNull();
    expect((await ok<Dashboard>(ctx.api('GET', '/api/dashboard'))).day_plan.detected).toBe('rest');

    // 23:30 UTC le 30 novembre = 00:30 le 1er décembre à Zurich : jour local de la séance.
    await ok<CardioSession>(put(randomUUID(), { ...RUN, started_at: '2026-11-30T23:30:00.000Z' }));
    expect(detectTrainingDay(dctx, '2026-12-01')).toBe('workout');
    expect(detectTrainingDay(dctx, '2026-11-30')).toBeNull();
    const dash = await ok<Dashboard>(ctx.api('GET', '/api/dashboard'));
    expect(dash.training_day).toBe(true);
    expect(dash.day_plan).toMatchObject({ detected: 'training', source: 'workout' });

    // Historique : jours de cardio passés détectés aussi (plage de dates).
    await ok<CardioSession>(put(randomUUID(), { ...RUN, started_at: '2026-11-25T08:00:00.000Z' }));
    expect([...detectTrainingDays(dctx, '2026-11-20', '2026-12-01').keys()].sort()).toEqual(['2026-11-25', '2026-12-01']);

    // Isolation : le cardio d'un autre utilisateur ne compte pas.
    expect(detectTrainingDay({ ...dctx, userId: ctx.userId + 999 }, '2026-12-01')).toBeNull();
  });

  it('séance de musculation du jour ou rappel d’entraînement activé ce jour-là → jour d’entraînement', async () => {
    ctx = await makeTrainingApp();
    const w = randomUUID();
    await ok<Workout>(ctx.api('PUT', `/api/workouts/${w}`, workoutBody(w, [{ exercise_id: 'FWA_Sit_To_Stand', reps: 8, weight_kg: null }])));
    expect((await ok<Dashboard>(ctx.api('GET', '/api/dashboard'))).training_day).toBe(true);
    expect((await ok<Dashboard>(ctx.api('GET', '/api/dashboard?date=2026-12-02'))).training_day).toBe(false);
    // Rappel désactivé : ne compte pas. Activé le mercredi (3) : 2026-12-02 est un mercredi.
    await ok(ctx.api('POST', '/api/reminders', { kind: 'workout', label: 'Séance', time: '18:00', days: [3], enabled: false }), 201);
    expect((await ok<Dashboard>(ctx.api('GET', '/api/dashboard?date=2026-12-02'))).training_day).toBe(false);
    await ok(ctx.api('POST', '/api/reminders', { kind: 'workout', label: 'Séance', time: '18:00', days: [3], enabled: true }), 201);
    expect((await ok<Dashboard>(ctx.api('GET', '/api/dashboard?date=2026-12-02'))).training_day).toBe(true);
    expect((await ok<Dashboard>(ctx.api('GET', '/api/dashboard?date=2026-12-03'))).training_day).toBe(false);
  });
});

describe('export et suppression du compte', () => {
  it('l’export contient les séances de cardio (unités : m, s)', async () => {
    ctx = await makeTrainingApp();
    const id = randomUUID();
    await ok(put(id, RUN));
    // La route d'export exige une réauthentification récente (testée ailleurs) : service appelé directement.
    const exp = exportAccount(ctx.db, ctx.userId, ctx.clock.now, 'test') as {
      units: Record<string, string>;
      data: Record<string, Array<{ id: string; distance_m: number }>>;
    };
    expect(exp.units).toMatchObject({ distance: 'm', duration: 's' });
    expect(exp.data.cardio_sessions!.map((r) => [r.id, r.distance_m])).toEqual([[id, 5000]]);
  });

  it('suppression en cascade avec l’utilisateur', async () => {
    ctx = await makeTrainingApp();
    await ok(put(randomUUID(), RUN));
    ctx.db.exec(`DELETE FROM users WHERE id = ${ctx.userId}`);
    expect(all(ctx.db, 'SELECT id FROM cardio_sessions')).toEqual([]);
  });
});

describe('exercices doux (catalogue maison) et exercices au temps', () => {
  it('catalogue maison importé, traduit, sans charge, avec consignes de sécurité', async () => {
    ctx = await makeTrainingApp();
    const fr = await ok<Exercise>(ctx.api('GET', '/api/exercises/FWA_Single_Leg_Stand'));
    expect(fr).toMatchObject({ measure: 'time', loadable: false, custom: false, images: [] });
    expect(fr.safety!.length).toBeGreaterThan(0);
    expect(fr.instructions.length).toBeGreaterThan(1);
    await ok(ctx.api('PUT', '/api/account/preferences', { locale: 'de' }));
    const de = await ok<Exercise>(ctx.api('GET', '/api/exercises/FWA_Single_Leg_Stand'));
    expect(de.name).not.toBe(fr.name);
    expect(de.instructions.join(' ')).not.toMatch(/ß/);
    expect(de.safety).not.toEqual(fr.safety);
    for (const e of HOUSE_EXERCISES) expect(e.id.startsWith('FWA_')).toBe(true);
  });

  it('séries au temps enregistrées (durée, durée cible) et coach : progression en durée, jamais en charge', async () => {
    ctx = await makeTrainingApp();
    const EX = 'FWA_Single_Leg_Stand';
    const [first] = await ok<CoachSuggestion[]>(ctx.api('GET', `/api/coach/suggestions?exercise_ids=${EX}`));
    expect(first).toMatchObject({ measure: 'time', loadable: false, weight_kg: null, reason: 'time_first_time', equipment_id: null, reps: [] });
    expect(first!.durations_s!.every((d) => d === 20)).toBe(true);

    const w = randomUUID();
    const body = workoutBody(w, [
      { exercise_id: EX, reps: null, weight_kg: null },
      { exercise_id: EX, reps: null, weight_kg: null },
    ], { status: 'done', ended_at: '2026-12-01T08:30:00.000Z' });
    body.sets.forEach((s, i) => Object.assign(s, { duration_s: 25 + i * 5, target_duration_s: 20 }));
    const saved = await ok<Workout>(ctx.api('PUT', `/api/workouts/${w}`, body));
    expect(saved.sets.map((s) => [s.duration_s, s.target_duration_s])).toEqual([[25, 20], [30, 20]]);
    await ok(ctx.api('POST', `/api/workouts/${w}/finish`));

    ctx.clock.now = new Date('2026-12-03T10:00:00Z');
    const [next] = await ok<CoachSuggestion[]>(ctx.api('GET', `/api/coach/suggestions?exercise_ids=${EX}`));
    expect(next).toMatchObject({ reason: 'add_time', weight_kg: null, delta_kg: null, change: 'reps' });
    expect(next!.durations_s!.slice(0, 2)).toEqual([30, 30]);
  });

  it('programmes doux : marqués `gentle`, fourchette de durée du programme, exercices existants', async () => {
    ctx = await makeTrainingApp();
    const programs = await ok<Program[]>(ctx.api('GET', '/api/programs'));
    const gentle = programs.filter((p) => p.gentle);
    expect(gentle).toHaveLength(4);
    for (const p of gentle) {
      for (const d of p.days) for (const e of d.exercises) expect((await ctx.api('GET', `/api/exercises/${e.exercise_id}`)).statusCode, e.exercise_id).toBe(200);
    }
    const balance = gentle.find((p) => p.days.some((d) => d.exercises.some((e) => e.exercise_id === 'FWA_Single_Leg_Stand')))!;
    const dayIndex = balance.days.findIndex((d) => d.exercises.some((e) => e.exercise_id === 'FWA_Single_Leg_Stand'));
    const te = balance.days[dayIndex]!.exercises.find((e) => e.exercise_id === 'FWA_Single_Leg_Stand')!;
    const [s] = await ok<CoachSuggestion[]>(
      ctx.api('GET', `/api/coach/suggestions?exercise_ids=FWA_Single_Leg_Stand&program_id=${balance.id}&day_index=${dayIndex}`),
    );
    const m = /^(\d+)/.exec(te.reps)!;
    expect(s!.duration_range!.min_s).toBe(Number(m[1]));
  });
});
