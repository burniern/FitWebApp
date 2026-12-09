/** Phase 20 — Entraînement + : supersets / circuits, records au poids du corps, maison sans matériel, étirements. */
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  ApiError,
  Exercise,
  ExerciseProgress,
  FinishWorkoutResponse,
  PersonalRecord,
  Program,
  Workout,
  WorkoutSummary,
  WorkoutTemplate,
} from '../../shared/types';
import { STRETCHES } from '../../shared/stretches';
import { get } from '../src/db/index';
import { HOME_EXERCISES, STRETCH_EXERCISES } from '../src/seed/homeExercises';
import { BUILTIN_PROGRAMS } from '../src/seed/programs';
import { BUILTIN_PROGRAM_TEXTS } from '../src/seed/programsI18n';
import { exportAccount } from '../src/services/accountExport';
import { createUserWithSession } from './helpers';
import { request } from './fixtures';
import { BENCH, makeTrainingApp, SQUAT, workoutBody, type TrainingContext } from './training.helpers';

let ctx: TrainingContext;
afterEach(async () => {
  await ctx.app.close();
});

const PUSHUP = 'FWA_Pushup';
const PLANK = 'FWA_Forearm_Plank';
const LUNGE = 'FWA_Reverse_Lunge';

const te = (exercise_id: string, group?: string, sets = 3) => ({ exercise_id, sets, reps: '8-12', rest_s: 60, ...(group ? { group } : {}) });

describe('supersets et circuits — modèles', () => {
  it('enregistre les groupes ; séries des membres = tours ; groupes vides retirés', async () => {
    ctx = await makeTrainingApp();
    const res = await ctx.api('POST', '/api/templates', {
      name: 'Superset',
      exercises: [te(BENCH, 'A', 2), te(SQUAT, 'A', 5), te(PUSHUP)],
      groups: [
        { key: 'A', kind: 'superset', rounds: 4, rest_s: 90 },
        { key: 'B', kind: 'circuit', rounds: 3, rest_s: 60 },
      ],
    });
    expect(res.statusCode).toBe(201);
    const t = res.json<WorkoutTemplate>();
    expect(t.groups).toEqual([{ key: 'A', kind: 'superset', rounds: 4, rest_s: 90 }]);
    expect(t.exercises.map((e) => [e.exercise_id, e.sets, e.group ?? null])).toEqual([
      [BENCH, 4, 'A'],
      [SQUAT, 4, 'A'],
      [PUSHUP, 3, null],
    ]);
    // Modification : on retire le groupe.
    const put = await ctx.api('PUT', `/api/templates/${t.id}`, { name: 'Sans groupe', exercises: [te(BENCH), te(SQUAT)] });
    expect(put.json<WorkoutTemplate>().groups).toEqual([]);
  });

  it('refuse membres non consécutifs, groupe inconnu, groupe à un seul exercice, tours hors bornes, champ inconnu', async () => {
    ctx = await makeTrainingApp();
    const G = [{ key: 'A', kind: 'superset', rounds: 3, rest_s: 90 }];
    const cases: Array<[object, string]> = [
      [{ name: 'x', exercises: [te(BENCH, 'A'), te(SQUAT), te(PUSHUP, 'A')], groups: G }, 'doivent se suivre'],
      [{ name: 'x', exercises: [te(BENCH, 'B'), te(SQUAT, 'B')], groups: G }, 'groupe inconnu'],
      [{ name: 'x', exercises: [te(BENCH, 'A'), te(SQUAT)], groups: G }, 'au moins 2 exercices'],
      [{ name: 'x', exercises: [te(BENCH, 'A'), te(SQUAT, 'A')], groups: [{ ...G[0], rounds: 21 }] }, '20 tours'],
      [{ name: 'x', exercises: [te(BENCH, 'a'), te(SQUAT, 'a')], groups: G }, 'Groupe invalide'],
      [{ name: 'x', exercises: [te(BENCH, 'A'), te(SQUAT, 'A')], groups: [{ ...G[0], user_id: 2 }] }, ''],
    ];
    for (const [body, msg] of cases) {
      const r = await ctx.api('POST', '/api/templates', body);
      expect(r.statusCode, JSON.stringify(body)).toBe(400);
      expect(r.json<ApiError>().error.message).toContain(msg);
    }
  });

  it('programme personnel : groupes par jour, normalisés', async () => {
    ctx = await makeTrainingApp();
    const res = await ctx.api('POST', '/api/programs', {
      name: 'Circuit perso',
      days_per_week: 2,
      level: 'intermediate',
      goal: 'general',
      days: [{ name: 'Jour 1', exercises: [te(PUSHUP, 'A', 1), te(LUNGE, 'A', 1), te(PLANK, 'A', 1)], groups: [{ key: 'A', kind: 'circuit', rounds: 3, rest_s: 120 }] }],
    });
    expect(res.statusCode).toBe(201);
    const p = res.json<Program>();
    expect(p.days[0]!.groups).toEqual([{ key: 'A', kind: 'circuit', rounds: 3, rest_s: 120 }]);
    expect(p.days[0]!.exercises.every((e) => e.sets === 3 && e.group === 'A')).toBe(true);
  });
});

describe('supersets et circuits — séance', () => {
  it('séance avec groupes : enregistrée, relue, exportée ; clé inconnue refusée', async () => {
    ctx = await makeTrainingApp();
    const id = randomUUID();
    const body = workoutBody(id, [
      { exercise_id: PUSHUP, reps: 12, weight_kg: null },
      { exercise_id: LUNGE, reps: 10, weight_kg: null },
      { exercise_id: PLANK, reps: null, weight_kg: null },
    ]);
    const withGroups = {
      ...body,
      groups: [{ key: 'A', kind: 'superset', rounds: 1, rest_s: 90 }],
      sets: body.sets.map((s, i) => ({ ...s, group_key: i < 2 ? 'A' : null })),
    };
    const w = await ctx.api('PUT', `/api/workouts/${id}`, withGroups);
    expect(w.statusCode).toBe(200);
    expect(w.json<Workout>().groups).toEqual([{ key: 'A', kind: 'superset', rounds: 1, rest_s: 90 }]);
    expect(w.json<Workout>().sets.map((s) => s.group_key)).toEqual(['A', 'A', null]);
    // Hors ligne rejoué : idempotent.
    expect((await ctx.api('PUT', `/api/workouts/${id}`, withGroups)).json<Workout>().groups).toHaveLength(1);
    const active = (await ctx.api('GET', '/api/workouts/active')).json<Workout>();
    expect(active.groups).toHaveLength(1);
    // Export du compte : colonnes `groups` (JSON) et `group_key`.
    const exp = exportAccount(ctx.db, ctx.userId, new Date('2026-12-09T10:00:00Z'), 'test') as { data: Record<string, Array<Record<string, unknown>>> };
    expect(exp.data.workouts![0]!.groups).toEqual([{ key: 'A', kind: 'superset', rounds: 1, rest_s: 90 }]);
    expect(exp.data.workout_sets!.map((s) => s.group_key).sort()).toEqual(['A', 'A', null].sort());

    const bad = await ctx.api('PUT', `/api/workouts/${id}`, { ...withGroups, groups: [] });
    expect(bad.statusCode).toBe(400);
    const dup = await ctx.api('PUT', `/api/workouts/${id}`, { ...withGroups, groups: [withGroups.groups[0], withGroups.groups[0]] });
    expect(dup.statusCode).toBe(400);
    // Séance sans groupe (ancien client) : colonne NULL, `groups` vide.
    const plain = randomUUID();
    expect((await ctx.api('PUT', `/api/workouts/${plain}`, workoutBody(plain, [{ exercise_id: BENCH, reps: 5, weight_kg: 60 }]))).json<Workout>().groups).toEqual([]);
    expect(get<{ groups: string | null }>(ctx.db, 'SELECT groups FROM workouts WHERE id = ?', plain)!.groups).toBeNull();
  });

  it('isolation : B ne voit ni les groupes ni les records au poids du corps de A', async () => {
    ctx = await makeTrainingApp();
    const id = randomUUID();
    const body = workoutBody(id, [{ exercise_id: PUSHUP, reps: 20, weight_kg: null }], { status: 'done', started_at: '2026-12-01T08:00:00.000Z' });
    await ctx.api('PUT', `/api/workouts/${id}`, body);
    const b = request(ctx.app, await createUserWithSession(ctx.app, { username: 'bob' }));
    expect((await b('GET', `/api/workouts/${id}`)).statusCode).toBe(404);
    expect((await b('GET', '/api/records')).json()).toEqual([]);
    expect((await b('GET', `/api/exercises/${PUSHUP}/progress`)).json<ExerciseProgress>().records).toBeNull();
  });

  it('isolation : exercice personnel d’autrui refusé dans un groupe ; séance groupée d’autrui non écrasable', async () => {
    ctx = await makeTrainingApp();
    const b = request(ctx.app, await createUserWithSession(ctx.app, { username: 'bob' }));
    const mine = (await b('POST', '/api/exercises', { name: 'Exercice de Bob', equipment: null, primary_muscles: ['chest'] })).json<Exercise>();
    const G = [{ key: 'A', kind: 'superset', rounds: 3, rest_s: 90 }];
    // Modèle et programme de l'athlète référençant l'exercice personnel de Bob dans un superset : refusés.
    const tpl = await ctx.api('POST', '/api/templates', { name: 'x', exercises: [te(PUSHUP, 'A'), te(mine.id, 'A')], groups: G });
    expect(tpl.statusCode).toBe(400);
    const prog = await ctx.api('POST', '/api/programs', {
      name: 'x',
      days_per_week: 1,
      level: 'beginner',
      goal: 'general',
      days: [{ name: 'J1', exercises: [te(PUSHUP, 'A'), te(mine.id, 'A')], groups: G }],
    });
    expect(prog.statusCode).toBe(400);
    const wid = randomUUID();
    const body = workoutBody(wid, [
      { exercise_id: PUSHUP, reps: 10, weight_kg: null },
      { exercise_id: mine.id, reps: 10, weight_kg: null },
    ]);
    const grouped = { ...body, groups: G, sets: body.sets.map((s) => ({ ...s, group_key: 'A' })) };
    expect((await ctx.api('PUT', `/api/workouts/${wid}`, grouped)).statusCode).toBe(400);

    // Séance groupée de l'athlète : Bob ne peut ni la lire ni écraser ses groupes avec le même identifiant.
    const ok = workoutBody(wid, [
      { exercise_id: PUSHUP, reps: 10, weight_kg: null },
      { exercise_id: LUNGE, reps: 10, weight_kg: null },
    ]);
    const okGrouped = { ...ok, groups: G, sets: ok.sets.map((s) => ({ ...s, group_key: 'A' })) };
    expect((await ctx.api('PUT', `/api/workouts/${wid}`, okGrouped)).statusCode).toBe(200);
    const hijack = { ...okGrouped, groups: [{ key: 'A', kind: 'circuit', rounds: 20, rest_s: 0 }] };
    expect((await b('PUT', `/api/workouts/${wid}`, hijack)).statusCode).not.toBe(200);
    expect(get<{ groups: string }>(ctx.db, 'SELECT groups FROM workouts WHERE id = ?', wid)!.groups).toBe(JSON.stringify(G));
    expect((await b('GET', `/api/workouts/${wid}`)).statusCode).toBe(404);
  });
});

describe('records au poids du corps', () => {
  const put = async (id: string, at: string, sets: Array<{ exercise_id: string; reps: number | null; weight_kg: number | null; duration_s?: number; is_warmup?: boolean; done?: boolean }>) => {
    const body = workoutBody(id, sets, { status: 'done', started_at: at, ended_at: at });
    body.sets.forEach((s, i) => Object.assign(s, { duration_s: sets[i]!.duration_s ?? null }));
    const r = await ctx.api('PUT', `/api/workouts/${id}`, body);
    expect(r.statusCode).toBe(200);
  };

  it('max de répétitions et plus longue durée : records, progression et toasts de fin de séance (échauffement exclu)', async () => {
    ctx = await makeTrainingApp();
    await put(randomUUID(), '2026-12-01T08:00:00.000Z', [
      { exercise_id: PUSHUP, reps: 12, weight_kg: null },
      { exercise_id: PUSHUP, reps: 10, weight_kg: null },
      { exercise_id: PLANK, reps: null, weight_kg: null, duration_s: 40 },
    ]);
    const id2 = randomUUID();
    await put(id2, '2026-12-03T08:00:00.000Z', [
      { exercise_id: PUSHUP, reps: 30, weight_kg: null, is_warmup: true },
      { exercise_id: PUSHUP, reps: 25, weight_kg: null, done: false },
      { exercise_id: PUSHUP, reps: 15, weight_kg: null },
      { exercise_id: PLANK, reps: null, weight_kg: null, duration_s: 55 },
    ]);
    const fin = await ctx.api('POST', `/api/workouts/${id2}/finish`);
    expect(fin.json<FinishWorkoutResponse>().records).toEqual([
      { exercise_id: PUSHUP, exercise_name: 'Pompes', kind: 'reps', value: 15 },
      { exercise_id: PLANK, exercise_name: 'Planche sur les avant-bras', kind: 'duration', value: 55 },
    ]);
    const recs = (await ctx.api('GET', '/api/records')).json<PersonalRecord[]>();
    expect(recs.find((r) => r.exercise_id === PUSHUP)).toMatchObject({ max_reps: 15, max_reps_date: '2026-12-03T08:00:00.000Z', max_weight_kg: 0, max_duration_s: null });
    expect(recs.find((r) => r.exercise_id === PLANK)).toMatchObject({ max_duration_s: 55, max_reps: null });
    const prog = (await ctx.api('GET', `/api/exercises/${PUSHUP}/progress`)).json<ExerciseProgress>();
    expect(prog.sessions.map((s) => s.best_reps)).toEqual([12, 15]);
    // Moins bien la fois suivante : pas de record.
    const id3 = randomUUID();
    await put(id3, '2026-12-05T08:00:00.000Z', [{ exercise_id: PUSHUP, reps: 14, weight_kg: null }]);
    expect((await ctx.api('POST', `/api/workouts/${id3}/finish`)).json<FinishWorkoutResponse>().records).toEqual([]);
  });

  it('première fois : pas de record ; une série chargée ne compte pas pour le record de répétitions', async () => {
    ctx = await makeTrainingApp();
    const id = randomUUID();
    await put(id, '2026-12-01T08:00:00.000Z', [{ exercise_id: PUSHUP, reps: 10, weight_kg: null }]);
    expect((await ctx.api('POST', `/api/workouts/${id}/finish`)).json<FinishWorkoutResponse>().records).toEqual([]);
    const id2 = randomUUID();
    await put(id2, '2026-12-02T08:00:00.000Z', [{ exercise_id: PUSHUP, reps: 20, weight_kg: 10 }]);
    const r = (await ctx.api('POST', `/api/workouts/${id2}/finish`)).json<FinishWorkoutResponse>().records;
    expect(r.map((x) => x.kind)).not.toContain('reps');
  });
});

describe('échauffement : séries exclues des volumes et records', () => {
  it('séries d’échauffement ignorées dans le volume et les records en charge', async () => {
    ctx = await makeTrainingApp();
    const id = randomUUID();
    await ctx.api(
      'PUT',
      `/api/workouts/${id}`,
      workoutBody(id, [
        { exercise_id: SQUAT, reps: 10, weight_kg: 20, is_warmup: true },
        { exercise_id: SQUAT, reps: 1, weight_kg: 120, is_warmup: true },
        { exercise_id: SQUAT, reps: 5, weight_kg: 100 },
      ], { status: 'done', started_at: '2026-12-01T08:00:00.000Z' }),
    );
    const rec = (await ctx.api('GET', '/api/records')).json<PersonalRecord[]>()[0]!;
    expect(rec).toMatchObject({ max_weight_kg: 100, best_volume_kg: 500 });
  });

  it('nombre de séries du récapitulatif et de l’historique : séries de travail seulement', async () => {
    ctx = await makeTrainingApp();
    const id = randomUUID();
    await ctx.api(
      'PUT',
      `/api/workouts/${id}`,
      workoutBody(id, [
        { exercise_id: SQUAT, reps: 10, weight_kg: 20, is_warmup: true },
        { exercise_id: SQUAT, reps: 5, weight_kg: 40, is_warmup: true },
        { exercise_id: SQUAT, reps: 5, weight_kg: 100 },
        { exercise_id: SQUAT, reps: 5, weight_kg: 100 },
      ]),
    );
    const fin = (await ctx.api('POST', `/api/workouts/${id}/finish`)).json<FinishWorkoutResponse>();
    expect(fin.summary).toMatchObject({ set_count: 2, volume_kg: 1000, exercise_count: 1 });
    const list = (await ctx.api('GET', '/api/workouts')).json<WorkoutSummary[]>();
    expect(list.find((w) => w.id === id)).toMatchObject({ set_count: 2, volume_kg: 1000 });
  });
});

describe('maison sans matériel et étirements (catalogue)', () => {
  it('exercices maison et étirements importés, traduits, sans charge, avec niveau et consignes de sécurité', async () => {
    ctx = await makeTrainingApp();
    const ids = [...HOME_EXERCISES, ...STRETCH_EXERCISES].map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    const pushup = (await ctx.api('GET', `/api/exercises/${PUSHUP}`)).json<Exercise>();
    expect(pushup).toMatchObject({ level: 'intermediate', loadable: false, measure: 'reps', equipment: 'body only' });
    expect(pushup.safety!.length).toBeGreaterThan(0);
    expect((await ctx.api('GET', '/api/exercises/FWA_Burpee')).json<Exercise>().level).toBe('expert');
    expect((await ctx.api('GET', `/api/exercises/${PLANK}`)).json<Exercise>().measure).toBe('time');
    for (const e of [...HOME_EXERCISES, ...STRETCH_EXERCISES]) {
      for (const l of ['fr', 'de', 'it', 'en'] as const) {
        expect(e.texts[l].name.length, `${e.id} ${l}`).toBeGreaterThan(3);
        expect(e.texts[l].instructions.length, `${e.id} ${l}`).toBeGreaterThanOrEqual(3);
        expect(e.texts[l].safety.length, `${e.id} ${l}`).toBeGreaterThanOrEqual(1);
      }
      expect(JSON.stringify(e.texts.de), e.id).not.toMatch(/ß/);
      if (e.id !== 'FWA_Burpee') expect(e.texts.de.name).not.toBe(e.texts.fr.name);
      if (e.id !== 'FWA_Burpee') expect(e.texts.it.name).not.toBe(e.texts.en.name); // « Burpee » : même mot partout
    }
    // Chaque étirement proposé après séance existe, au temps.
    for (const s of STRETCHES) {
      const ex = await ctx.api('GET', `/api/exercises/${s.exercise_id}`);
      expect(ex.statusCode, s.exercise_id).toBe(200);
      expect(ex.json<Exercise>().measure).toBe('time');
    }
    await ctx.api('PUT', '/api/account/preferences', { locale: 'it' });
    expect((await ctx.api('GET', `/api/exercises/${PUSHUP}`)).json<Exercise>().name).toBe('Piegamenti sulle braccia');
  });

  it('programmes maison : 3 niveaux, sans matériel, groupes valides, traduits', async () => {
    ctx = await makeTrainingApp();
    const home = BUILTIN_PROGRAMS.filter((p) => p.home);
    expect(home.map((p) => p.level)).toEqual(['beginner', 'intermediate', 'expert']);
    const houseIds = new Set([...HOME_EXERCISES, ...STRETCH_EXERCISES].map((e) => e.id));
    for (const p of home) {
      expect(BUILTIN_PROGRAM_TEXTS[p.key], p.key).toBeDefined();
      for (const l of ['de', 'it', 'en'] as const) expect(BUILTIN_PROGRAM_TEXTS[p.key]![l].days).toHaveLength(p.days.length);
      for (const d of p.days) for (const e of d.exercises) expect(houseIds.has(e.exercise_id), e.exercise_id).toBe(true);
    }
    const list = (await ctx.api('GET', '/api/programs')).json<Program[]>();
    const circuit = list.find((p) => p.name === 'Circuit maison confirmé')!;
    expect(circuit).toMatchObject({ home: true, gentle: false, source: 'builtin', level: 'expert' });
    expect(circuit.days[0]!.groups).toEqual([{ key: 'A', kind: 'circuit', rounds: 4, rest_s: 120 }]);
    expect(circuit.days[0]!.exercises.filter((e) => e.group === 'A').every((e) => e.sets === 4)).toBe(true);
    // Duplication : la copie reste « maison » et garde ses groupes.
    const copy = (await ctx.api('POST', `/api/programs/${circuit.id}/duplicate`)).json<Program>();
    expect(copy).toMatchObject({ home: true, source: 'custom' });
    expect(copy.days[1]!.groups).toHaveLength(3);
    await ctx.api('PUT', '/api/account/preferences', { locale: 'en' });
    const en = (await ctx.api('GET', `/api/programs/${circuit.id}`)).json<Program>();
    expect(en.name).toBe('Advanced home circuit');
    expect(en.days[0]!.groups).toHaveLength(1);
  });
});
