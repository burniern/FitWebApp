import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  ApiError,
  Dashboard,
  FinishWorkoutResponse,
  PersonalRecord,
  Program,
  Workout,
  WorkoutSummary,
} from '../../shared/types';
import { all, get } from '../src/db/index';
import { BENCH, makeTrainingApp, SQUAT, workoutBody, type TrainingContext } from './training.helpers';

let ctx: TrainingContext;
afterEach(async () => {
  await ctx.app.close();
});

const ID1 = '11111111-1111-4111-8111-111111111111';
const ID2 = '22222222-2222-4222-8222-222222222222';
const ID3 = '33333333-3333-4333-8333-333333333333';

describe('PUT /api/workouts/:id (upsert complet idempotent)', () => {
  it('crée puis met à jour la séance ; les séries absentes sont supprimées ; rejouer ne change rien', async () => {
    ctx = await makeTrainingApp();
    const body = workoutBody(ID1, [
      { exercise_id: BENCH, reps: 8, weight_kg: 60 },
      { exercise_id: BENCH, reps: 8, weight_kg: 60, done: false },
      { exercise_id: SQUAT, reps: 5, weight_kg: 100 },
    ]);
    const res = await ctx.api('PUT', `/api/workouts/${ID1}`, body);
    expect(res.statusCode).toBe(200);
    const w = res.json<Workout>();
    expect(w).toMatchObject({ id: ID1, name: 'Séance test', status: 'active', ended_at: null, notes: null });
    expect(w.sets).toHaveLength(3);
    expect(w.sets.map((s) => [s.exercise_id, s.exercise_order, s.set_index, s.done])).toEqual([
      [BENCH, 0, 0, true],
      [BENCH, 0, 1, false],
      [SQUAT, 1, 0, true],
    ]);
    expect(w.updated_at).toBe('2026-12-01T10:00:00.000Z');

    // rejouer à l'identique (synchro hors ligne) : même état
    const replay = await ctx.api('PUT', `/api/workouts/${ID1}`, body);
    expect(replay.json<Workout>()).toEqual(w);

    // suppression d'une série, modification d'une autre
    const edited = { ...body, name: 'Pecs', sets: [{ ...body.sets[0]!, reps: 10, weight_kg: 62.5 }, body.sets[2]!] };
    const after = (await ctx.api('PUT', `/api/workouts/${ID1}`, edited)).json<Workout>();
    expect(after.name).toBe('Pecs');
    expect(after.sets.map((s) => s.id)).toEqual([body.sets[0]!.id, body.sets[2]!.id]);
    expect(after.sets[0]).toMatchObject({ reps: 10, weight_kg: 62.5 });
    expect(get<{ n: number }>(ctx.db, 'SELECT COUNT(*) AS n FROM workout_sets')!.n).toBe(2);

    // toutes les séries retirées
    const emptied = (await ctx.api('PUT', `/api/workouts/${ID1}`, { ...edited, sets: [] })).json<Workout>();
    expect(emptied.sets).toEqual([]);
    expect((await ctx.api('GET', `/api/workouts/${ID1}`)).json<Workout>().sets).toEqual([]);
  });

  it('normalise les horodatages en UTC et accepte un corps sans id', async () => {
    ctx = await makeTrainingApp();
    const { id: _omit, ...body } = workoutBody(ID1, [{ exercise_id: BENCH, reps: 5, weight_kg: 50 }], {
      started_at: '2026-12-01T09:00:00+01:00',
    });
    const w = (await ctx.api('PUT', `/api/workouts/${ID1}`, body)).json<Workout>();
    expect(w.started_at).toBe('2026-12-01T08:00:00.000Z');
  });

  it('validation : uuid, bornes reps/poids, exercice existant, ids incohérents, série d’une autre séance', async () => {
    ctx = await makeTrainingApp();
    const ok = workoutBody(ID1, [{ exercise_id: BENCH, reps: 5, weight_kg: 50 }]);
    const cases: Array<[string, string, object, number, string?]> = [
      ['url non uuid', '/api/workouts/abc', ok, 400],
      ['reps > 1000', `/api/workouts/${ID1}`, { ...ok, sets: [{ ...ok.sets[0]!, reps: 1001 }] }, 400, 'Répétitions'],
      ['reps < 0', `/api/workouts/${ID1}`, { ...ok, sets: [{ ...ok.sets[0]!, reps: -1 }] }, 400],
      ['poids > 1000', `/api/workouts/${ID1}`, { ...ok, sets: [{ ...ok.sets[0]!, weight_kg: 1000.5 }] }, 400, 'Charge'],
      ['série non uuid', `/api/workouts/${ID1}`, { ...ok, sets: [{ ...ok.sets[0]!, id: 'x' }] }, 400],
      ['exercice inconnu', `/api/workouts/${ID1}`, { ...ok, sets: [{ ...ok.sets[0]!, exercise_id: 'Inconnu' }] }, 400, 'Exercice inconnu'],
      ['id différent', `/api/workouts/${ID2}`, ok, 400, 'ne correspond pas'],
      ['statut invalide', `/api/workouts/${ID1}`, { ...ok, status: 'paused' }, 400],
      ['fin avant début', `/api/workouts/${ID1}`, { ...ok, ended_at: '2026-12-01T07:00:00.000Z' }, 400],
      ['séries en double', `/api/workouts/${ID1}`, { ...ok, sets: [ok.sets[0]!, ok.sets[0]!] }, 400, 'double'],
    ];
    for (const [label, url, payload, status, msg] of cases) {
      const res = await ctx.api('PUT', url, payload);
      expect(res.statusCode, label).toBe(status);
      expect(res.json<ApiError>().error.code, label).toBe('VALIDATION');
      if (msg) expect(res.json<ApiError>().error.message, label).toContain(msg);
    }
    expect(all(ctx.db, 'SELECT * FROM workouts')).toEqual([]);

    await ctx.api('PUT', `/api/workouts/${ID1}`, ok);
    const steal = await ctx.api('PUT', `/api/workouts/${ID2}`, { ...ok, id: ID2 });
    expect(steal.statusCode).toBe(409);
    expect(steal.json<ApiError>().error.code).toBe('CONFLICT');
    expect(get(ctx.db, 'SELECT * FROM workouts WHERE id = ?', ID2)).toBeUndefined();
  });
});

describe('lecture des séances', () => {
  it('GET /api/workouts/active → la plus récente active, sinon null', async () => {
    ctx = await makeTrainingApp();
    const none = await ctx.api('GET', '/api/workouts/active');
    expect(none.statusCode).toBe(200);
    expect(none.json()).toBeNull();
    await ctx.api('PUT', `/api/workouts/${ID1}`, workoutBody(ID1, [], { started_at: '2026-12-01T07:00:00.000Z' }));
    await ctx.api('PUT', `/api/workouts/${ID2}`, workoutBody(ID2, [{ exercise_id: BENCH, reps: 5, weight_kg: 60 }], { started_at: '2026-12-01T08:00:00.000Z' }));
    await ctx.api('PUT', `/api/workouts/${ID3}`, workoutBody(ID3, [], { status: 'done', started_at: '2026-12-01T09:00:00.000Z' }));
    const active = (await ctx.api('GET', '/api/workouts/active')).json<Workout>();
    expect(active.id).toBe(ID2);
    expect(active.sets).toHaveLength(1);
  });

  it('GET /api/workouts → séances terminées, récentes d’abord, pagination limit/before ; 404 ; DELETE', async () => {
    ctx = await makeTrainingApp();
    const days = ['2026-11-01', '2026-11-05', '2026-11-09', '2026-11-12'];
    const ids = days.map(() => randomUUID());
    for (const [i, d] of days.entries()) {
      await ctx.api(
        'PUT',
        `/api/workouts/${ids[i]}`,
        workoutBody(ids[i]!, [
          { exercise_id: BENCH, reps: 10, weight_kg: 20, is_warmup: true },
          { exercise_id: BENCH, reps: 5, weight_kg: 60 + i },
          { exercise_id: SQUAT, reps: 5, weight_kg: 100, done: false },
        ], { status: 'done', started_at: `${d}T17:00:00.000Z`, ended_at: `${d}T18:05:30.000Z` }),
      );
    }
    await ctx.api('PUT', `/api/workouts/${ID1}`, workoutBody(ID1, [], { started_at: '2026-11-20T08:00:00.000Z' }));

    const list = (await ctx.api('GET', '/api/workouts')).json<WorkoutSummary[]>();
    expect(list.map((w) => w.id)).toEqual([...ids].reverse());
    expect(list[0]).toEqual({
      id: ids[3],
      name: 'Séance test',
      status: 'done',
      started_at: '2026-11-12T17:00:00.000Z',
      ended_at: '2026-11-12T18:05:30.000Z',
      duration_s: 3930,
      exercise_count: 2,
      set_count: 1, // phase 20 : échauffement et série non faite exclus
      volume_kg: 315, // 5 × 63, hors échauffement
      new_records: 3, // charge, 1RM et volume battus (charge croissante à chaque séance)
    });
    const page = (await ctx.api('GET', '/api/workouts?limit=2&before=2026-11-09T17:00:00.000Z')).json<WorkoutSummary[]>();
    expect(page.map((w) => w.id)).toEqual([ids[1], ids[0]]);
    expect((await ctx.api('GET', '/api/workouts?limit=0')).statusCode).toBe(400);
    expect((await ctx.api('GET', '/api/workouts?before=hier')).statusCode).toBe(400);

    expect((await ctx.api('GET', `/api/workouts/${ID2}`)).statusCode).toBe(404);
    expect((await ctx.api('DELETE', `/api/workouts/${ids[0]}`)).statusCode).toBe(204);
    expect((await ctx.api('DELETE', `/api/workouts/${ids[0]}`)).statusCode).toBe(404);
    expect(get<{ n: number }>(ctx.db, 'SELECT COUNT(*) AS n FROM workout_sets WHERE workout_id = ?', ids[0]!)!.n).toBe(0);
  });
});

describe('POST /api/workouts/:id/finish', () => {
  it('termine la séance, calcule les records battus (charge, 1RM, volume), fin idempotente', async () => {
    ctx = await makeTrainingApp();
    // historique : banc 80 × 5 (1RM 93,33 ; volume 800 sur 2 séries), squat 100 × 5
    await ctx.api(
      'PUT',
      `/api/workouts/${ID1}`,
      workoutBody(ID1, [
        { exercise_id: BENCH, reps: 5, weight_kg: 80 },
        { exercise_id: BENCH, reps: 5, weight_kg: 80 },
        { exercise_id: SQUAT, reps: 5, weight_kg: 100 },
      ], { status: 'done', started_at: '2026-11-20T08:00:00.000Z', ended_at: '2026-11-20T09:00:00.000Z' }),
    );
    // nouvelle séance : banc 82,5 × 3 (charge battue, 1RM 90,75 non battu) + échauffement lourd ignoré,
    // squat 90 × 10 × 2 (volume 1800 battu, 1RM 120 battu, charge non battue), développé militaire jamais fait
    ctx.clock.now = new Date('2026-12-01T09:15:00.000Z');
    await ctx.api(
      'PUT',
      `/api/workouts/${ID2}`,
      workoutBody(ID2, [
        { exercise_id: BENCH, reps: 1, weight_kg: 120, is_warmup: true },
        { exercise_id: BENCH, reps: 3, weight_kg: 82.5 },
        { exercise_id: BENCH, reps: 1, weight_kg: 150, done: false },
        { exercise_id: SQUAT, reps: 10, weight_kg: 90 },
        { exercise_id: SQUAT, reps: 10, weight_kg: 90 },
        { exercise_id: 'Standing_Military_Press', reps: 5, weight_kg: 40 },
      ], { started_at: '2026-12-01T08:00:00.000Z' }),
    );
    const res = await ctx.api('POST', `/api/workouts/${ID2}/finish`);
    expect(res.statusCode).toBe(200);
    const out = res.json<FinishWorkoutResponse>();
    expect(out.records).toEqual([
      { exercise_id: BENCH, exercise_name: 'Développé couché à la barre, prise moyenne', kind: 'weight', value: 82.5 },
      { exercise_id: SQUAT, exercise_name: 'Squat à la barre', kind: 'e1rm', value: 120 },
      { exercise_id: SQUAT, exercise_name: 'Squat à la barre', kind: 'volume', value: 1800 },
    ]);
    expect(out.summary).toMatchObject({
      id: ID2,
      status: 'done',
      ended_at: '2026-12-01T09:15:00.000Z',
      duration_s: 4500,
      new_records: 3,
      exercise_count: 3,
      set_count: 4, // échauffement exclu
      volume_kg: 2247.5,
    });

    // rejouer : même résultat, ended_at inchangé
    ctx.clock.now = new Date('2026-12-01T12:00:00.000Z');
    const again = (await ctx.api('POST', `/api/workouts/${ID2}/finish`)).json<FinishWorkoutResponse>();
    expect(again).toEqual(out);

    const list = (await ctx.api('GET', '/api/workouts')).json<WorkoutSummary[]>();
    expect(list.find((w) => w.id === ID2)!.new_records).toBe(3);
    expect((await ctx.api('POST', `/api/workouts/${ID3}/finish`)).statusCode).toBe(404);
  });

  it('fait avancer la rotation du programme une seule fois (modulo le nombre de jours)', async () => {
    ctx = await makeTrainingApp();
    const programs = (await ctx.api('GET', '/api/programs')).json<Program[]>();
    const fb = programs.find((p) => p.name === 'Full body 3×/semaine')!;
    await ctx.api('POST', `/api/programs/${fb.id}/activate`);

    const doDay = async (id: string, dayIndex: number) => {
      await ctx.api('PUT', `/api/workouts/${id}`, workoutBody(id, [{ exercise_id: SQUAT, reps: 5, weight_kg: 60 }], {
        program_id: fb.id,
        program_day_index: dayIndex,
      }));
      return (await ctx.api('POST', `/api/workouts/${id}/finish`)).json<FinishWorkoutResponse>();
    };
    await doDay(ID1, 0);
    expect((await ctx.api('GET', `/api/programs/${fb.id}`)).json<Program>().next_day_index).toBe(1);
    await ctx.api('POST', `/api/workouts/${ID1}/finish`); // rejouée : pas de double avance
    expect((await ctx.api('GET', `/api/programs/${fb.id}`)).json<Program>().next_day_index).toBe(1);
    await doDay(ID2, 1);
    expect((await ctx.api('GET', `/api/programs/${fb.id}`)).json<Program>().next_day_index).toBe(0);

    const dash = (await ctx.api('GET', '/api/dashboard?date=2026-12-01')).json<Dashboard>();
    expect(dash.next_program_day).toEqual({ program_id: fb.id, program_name: 'Full body 3×/semaine', day_index: 0, day_name: fb.days[0]!.name });
  });

  it('un ancien état « en cours » rejoué après la fin ne rouvre pas la séance', async () => {
    ctx = await makeTrainingApp();
    const active = workoutBody(ID1, [
      { exercise_id: SQUAT, reps: 5, weight_kg: 60 },
      { exercise_id: SQUAT, reps: 5, weight_kg: 60, done: false },
    ]);
    await ctx.api('PUT', `/api/workouts/${ID1}`, active);
    const done = { ...active, status: 'done' as const, ended_at: '2026-12-01T09:00:00.000Z', sets: active.sets.slice(0, 1) };
    expect((await ctx.api('PUT', `/api/workouts/${ID1}`, done)).statusCode).toBe(200);
    expect((await ctx.api('POST', `/api/workouts/${ID1}/finish`)).statusCode).toBe(200);
    const stale = await ctx.api('PUT', `/api/workouts/${ID1}`, active);
    expect(stale.statusCode).toBe(200);
    const w = stale.json<Workout>();
    expect(w).toMatchObject({ status: 'done', ended_at: '2026-12-01T09:00:00.000Z' });
    expect(w.sets).toHaveLength(1);
    expect((await ctx.api('GET', '/api/workouts/active')).json()).toBeNull();
  });

  it('GET /api/records → records de tous les exercices pratiqués, triés par nom', async () => {
    ctx = await makeTrainingApp();
    expect((await ctx.api('GET', '/api/records')).json()).toEqual([]);
    const sessions: Array<[string, string, number, number]> = [
      [ID1, '2026-11-01T08:00:00.000Z', 100, 5],
      [ID2, '2026-11-08T08:00:00.000Z', 105, 3],
      [ID3, '2026-11-15T08:00:00.000Z', 95, 10],
    ];
    for (const [id, at, kg, reps] of sessions) {
      await ctx.api('PUT', `/api/workouts/${id}`, workoutBody(id, [
        { exercise_id: SQUAT, reps, weight_kg: kg },
        { exercise_id: 'Plank', reps: 1, weight_kg: null },
      ], { status: 'done', started_at: at }));
    }
    const recs = (await ctx.api('GET', '/api/records')).json<PersonalRecord[]>();
    // Phase 20 : la planche (1 rép. sans charge) a un record au poids du corps ; seul le squat a des records en charge.
    const plank = recs.find((r) => r.exercise_id === 'Plank');
    expect(plank).toMatchObject({ max_weight_kg: 0, best_volume_kg: 0, max_reps: 1, max_reps_date: '2026-11-01T08:00:00.000Z', max_duration_s: null });
    expect(recs.filter((r) => r.exercise_id !== 'Plank')).toEqual([
      {
        exercise_id: SQUAT,
        exercise_name: 'Squat à la barre',
        max_weight_kg: 105,
        max_weight_reps: 3,
        max_weight_date: '2026-11-08T08:00:00.000Z',
        best_e1rm_kg: 126.67,
        best_e1rm_date: '2026-11-15T08:00:00.000Z',
        best_volume_kg: 950,
        best_volume_date: '2026-11-15T08:00:00.000Z',
        max_reps: null,
        max_reps_date: null,
        max_duration_s: null,
        max_duration_date: null,
      },
    ]);
  });
});

describe('tableau de bord', () => {
  it('séance active, séances de la semaine (lundi → dimanche, fuseau local) et records dans les résumés', async () => {
    ctx = await makeTrainingApp();
    ctx.clock.now = new Date('2026-12-03T10:00:00.000Z'); // jeudi
    const done = async (at: string) => {
      const id = randomUUID();
      await ctx.api('PUT', `/api/workouts/${id}`, workoutBody(id, [{ exercise_id: BENCH, reps: 5, weight_kg: 50 }], { status: 'done', started_at: at }));
    };
    await done('2026-11-29T23:30:00.000Z'); // lundi 30 nov. 0 h 30 à Zurich (UTC+1) → compte
    await done('2026-11-29T22:30:00.000Z'); // dimanche 29 nov. 23 h 30 → semaine précédente
    await done('2026-12-02T10:00:00.000Z'); // mercredi → compte
    await done('2026-12-06T22:30:00.000Z'); // dimanche 6 déc. 23 h 30 → compte
    await done('2026-12-06T23:30:00.000Z'); // lundi 7 déc. 0 h 30 → semaine suivante
    await ctx.api('PUT', `/api/workouts/${ID1}`, workoutBody(ID1, [{ exercise_id: BENCH, reps: 5, weight_kg: 50 }], { started_at: '2026-12-03T09:00:00.000Z' }));

    const dash = (await ctx.api('GET', '/api/dashboard')).json<Dashboard>();
    expect(dash.date).toBe('2026-12-03');
    expect(dash.workouts_this_week).toBe(3);
    expect(dash.active_workout).toMatchObject({ id: ID1, status: 'active', set_count: 1, volume_kg: 250, new_records: 0, duration_s: null });
    expect(dash.next_program_day).toBeNull();
  });
});

describe('minuteur de repos (stockage)', () => {
  it('POST enregistre/remplace l’unique notification programmée ; DELETE la supprime', async () => {
    ctx = await makeTrainingApp();
    const res = await ctx.api('POST', '/api/push/rest-timer', { seconds: 90, exercise_name: 'Squat à la barre' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ fire_at: '2026-12-01T10:01:30.000Z' });
    ctx.clock.now = new Date('2026-12-01T10:05:00.000Z');
    const second = await ctx.api('POST', '/api/push/rest-timer', { seconds: 120 });
    expect(second.json()).toEqual({ fire_at: '2026-12-01T10:07:00.000Z' });
    const rows = all<{ kind: string; fire_at: string; payload: string; sent: number }>(ctx.db, 'SELECT * FROM scheduled_pushes');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'rest_timer', fire_at: '2026-12-01T10:07:00.000Z', sent: 0 });
    expect(JSON.parse(rows[0]!.payload)).toMatchObject({ title: 'Repos terminé 💪', body: 'Place à la série suivante !', tag: 'rest-timer' });

    for (const bad of [{ seconds: 5 }, { seconds: 901 }, { seconds: 'x' }, {}]) {
      expect((await ctx.api('POST', '/api/push/rest-timer', bad)).statusCode).toBe(400);
    }
    expect((await ctx.api('DELETE', '/api/push/rest-timer')).statusCode).toBe(204);
    expect(all(ctx.db, 'SELECT * FROM scheduled_pushes')).toEqual([]);
    expect((await ctx.api('DELETE', '/api/push/rest-timer')).statusCode).toBe(204);
  });
});
