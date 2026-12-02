/** Coach (phase 11, docs/COACH.md) : lieux, matériel, liens, fourchettes, suggestions, séance proposée — sans IA. */
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  CoachSessionResponse,
  CoachSuggestion,
  ExerciseEquipmentLink,
  ExerciseHistoryPage,
  ExerciseProgress,
  ExerciseTarget,
  GymEquipment,
  GymLocation,
  LastPerformance,
  Program,
  Workout,
  WorkoutTemplate,
} from '../../shared/types';
import { all, get } from '../src/db/index';
import { COACH_STAPLES } from '../src/seed/coachStaples';
import { BENCH, makeTrainingApp, SQUAT, workoutBody, type SetSpec, type TrainingContext } from './training.helpers';

let ctx: TrainingContext;
afterEach(async () => {
  await ctx?.app.close();
});

async function ok<T>(res: Promise<{ statusCode: number; body: string; json: <U>() => U }>, status = 200): Promise<T> {
  const r = await res;
  expect(r.statusCode, r.body).toBe(status);
  return r.json<T>();
}
const err = async (res: Promise<{ statusCode: number; json: <U>() => U }>, status: number, code: string) => {
  const r = await res;
  expect(r.statusCode).toBe(status);
  const body = r.json<{ error: { code: string; message: string } }>();
  expect(body.error.code).toBe(code);
  return body.error.message;
};

const PLATES = [
  { kg: 20, pairs: 2 },
  { kg: 10, pairs: 1 },
  { kg: 5, pairs: 1 },
  { kg: 2.5, pairs: 1 },
  { kg: 1.25, pairs: 1 },
];

async function defaultLocation(): Promise<GymLocation> {
  return (await ok<GymLocation[]>(ctx.api('GET', '/api/coach/locations')))[0]!;
}
async function addEquipment(body: object): Promise<GymEquipment> {
  return ok<GymEquipment>(ctx.api('POST', '/api/coach/equipment', body), 201);
}

/** Séance terminée avec des séries (équipement facultatif par série). */
async function doneWorkout(
  startedAt: string,
  sets: Array<SetSpec & { equipment_id?: number | null }>,
  extra: { location_id?: number | null } = {},
): Promise<string> {
  const id = randomUUID();
  const body = workoutBody(id, sets, { started_at: startedAt });
  body.sets.forEach((s, i) => Object.assign(s, { equipment_id: sets[i]!.equipment_id ?? null }));
  await ok(ctx.api('PUT', `/api/workouts/${id}`, { ...body, ...extra }));
  await ok(ctx.api('POST', `/api/workouts/${id}/finish`));
  return id;
}
const times = (n: number, spec: SetSpec & { equipment_id?: number | null }) => Array.from({ length: n }, () => ({ ...spec }));

describe('lieux', () => {
  it('« Salle » créée par défaut à la première utilisation, vide (pas par défaut)', async () => {
    ctx = await makeTrainingApp();
    const list = await ok<GymLocation[]>(ctx.api('GET', '/api/coach/locations'));
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ name: 'Salle', is_default: true, equipment: [] });
    // Idempotent.
    expect(await ok<GymLocation[]>(ctx.api('GET', '/api/coach/locations'))).toEqual(list);
  });

  it('création, défaut unique, renommage, suppression (le défaut passe à un autre lieu)', async () => {
    ctx = await makeTrainingApp();
    const salle = await defaultLocation();
    const maison = await ok<GymLocation>(ctx.api('POST', '/api/coach/locations', { name: 'Maison', is_default: true }), 201);
    expect(maison.is_default).toBe(true);
    let list = await ok<GymLocation[]>(ctx.api('GET', '/api/coach/locations'));
    expect(list.filter((l) => l.is_default).map((l) => l.id)).toEqual([maison.id]);
    const renamed = await ok<GymLocation>(ctx.api('PUT', `/api/coach/locations/${salle.id}`, { name: 'Salle Fitness Park' }));
    expect(renamed).toMatchObject({ name: 'Salle Fitness Park', is_default: false });
    expect((await ctx.api('DELETE', `/api/coach/locations/${maison.id}`)).statusCode).toBe(204);
    list = await ok<GymLocation[]>(ctx.api('GET', '/api/coach/locations'));
    expect(list.map((l) => [l.id, l.is_default])).toEqual([[salle.id, true]]);
    expect((await ctx.api('DELETE', `/api/coach/locations/${maison.id}`)).statusCode).toBe(404);
  });

  it('validation stricte en français', async () => {
    ctx = await makeTrainingApp();
    expect(await err(ctx.api('POST', '/api/coach/locations', { name: '' }), 400, 'VALIDATION')).toMatch(/Nom/);
    await err(ctx.api('POST', '/api/coach/locations', { name: 'X', user_id: 2 }), 400, 'VALIDATION');
    await err(ctx.api('PUT', '/api/coach/locations/abc', { name: 'X' }), 400, 'VALIDATION');
  });

  it('20 lieux au maximum', async () => {
    ctx = await makeTrainingApp();
    await defaultLocation();
    for (let i = 0; i < 19; i++) await ok(ctx.api('POST', '/api/coach/locations', { name: `Lieu ${i}` }), 201);
    await err(ctx.api('POST', '/api/coach/locations', { name: 'Trop' }), 409, 'CONFLICT');
  });
});

describe('équipements', () => {
  it('tous les types, réglages normalisés, liste par lieu', async () => {
    ctx = await makeTrainingApp();
    const loc = await defaultLocation();
    const fixed = await addEquipment({ location_id: loc.id, name: 'Haltères', kind: 'dumbbells', mode: 'fixed', weights_kg: [10, 2, 4, 4] });
    expect(fixed).toMatchObject({ kind: 'dumbbells', mode: 'fixed', weights_kg: [2, 4, 10], exercise_ids: [], location_id: loc.id });
    const adj = await addEquipment({ location_id: loc.id, name: 'Réglables', kind: 'dumbbells', mode: 'adjustable', handle_kg: 2, plates_kg: [{ kg: 2.5, pairs: 2 }] });
    expect(adj).toMatchObject({ mode: 'adjustable', handle_kg: 2, plates_kg: [{ kg: 2.5, pairs: 2 }] });
    const bar = await addEquipment({ location_id: loc.id, name: 'Barre olympique', kind: 'barbell', bar_kg: 20, plates_kg: PLATES });
    expect(bar).toMatchObject({ kind: 'barbell', bar_kg: 20 });
    const machine = await addEquipment({ location_id: loc.id, name: 'Presse', kind: 'machine', step_kg: 7, min_kg: 7, max_kg: 140 });
    expect(machine).toMatchObject({ kind: 'machine', step_kg: 7, micro_kg: null });
    await addEquipment({ location_id: loc.id, name: 'KB', kind: 'kettlebells', weights_kg: [16, 8] });
    await addEquipment({ location_id: loc.id, name: 'Élastiques', kind: 'bands', levels: ['léger', 'moyen', 'fort'] });
    await addEquipment({ location_id: loc.id, name: 'Ceinture', kind: 'bodyweight', added_weights_kg: [10, 5] });
    const list = await ok<GymEquipment[]>(ctx.api('GET', `/api/coach/equipment?location_id=${loc.id}`));
    expect(list.map((e) => e.kind)).toEqual(['dumbbells', 'dumbbells', 'barbell', 'machine', 'kettlebells', 'bands', 'bodyweight']);
    expect((await defaultLocation()).equipment).toHaveLength(7);
  });

  it('validation : mode des haltères, min ≤ max, champs inconnus, poids invalides, lieu inconnu', async () => {
    ctx = await makeTrainingApp();
    const loc = await defaultLocation();
    expect(await err(ctx.api('POST', '/api/coach/equipment', { location_id: loc.id, name: 'H', kind: 'dumbbells', weights_kg: [2] }), 400, 'VALIDATION')).toMatch(/mode/);
    expect(await err(ctx.api('POST', '/api/coach/equipment', { location_id: loc.id, name: 'M', kind: 'machine', step_kg: 5, min_kg: 50, max_kg: 10 }), 400, 'VALIDATION')).toBeTruthy();
    await err(ctx.api('POST', '/api/coach/equipment', { location_id: loc.id, name: 'B', kind: 'barbell', bar_kg: 20, plates_kg: [], extra: 1 }), 400, 'VALIDATION');
    await err(ctx.api('POST', '/api/coach/equipment', { location_id: loc.id, name: 'K', kind: 'kettlebells', weights_kg: [-1] }), 400, 'VALIDATION');
    await err(ctx.api('POST', '/api/coach/equipment', { location_id: loc.id, name: 'K', kind: 'kettlebells', weights_kg: [] }), 400, 'VALIDATION');
    await err(ctx.api('POST', '/api/coach/equipment', { location_id: loc.id, name: 'X', kind: 'trampoline' }), 400, 'VALIDATION');
    await err(ctx.api('POST', '/api/coach/equipment', { location_id: 999, name: 'K', kind: 'kettlebells', weights_kg: [8] }), 404, 'NOT_FOUND');
    await err(ctx.api('GET', '/api/coach/equipment?location_id=999'), 404, 'NOT_FOUND');
  });

  it('modification (changement de type), déplacement avec ses liens, suppression : historique conservé', async () => {
    ctx = await makeTrainingApp();
    const salle = await defaultLocation();
    const maison = await ok<GymLocation>(ctx.api('POST', '/api/coach/locations', { name: 'Maison' }), 201);
    const eq = await addEquipment({ location_id: salle.id, name: 'Poulie', kind: 'machine', step_kg: 5, min_kg: 5, max_kg: 100 });
    await ok(ctx.api('POST', '/api/coach/links', { exercise_id: 'Triceps_Pushdown', equipment_id: eq.id }), 201);
    const moved = await ok<GymEquipment>(
      ctx.api('PUT', `/api/coach/equipment/${eq.id}`, { location_id: maison.id, name: 'Kettlebells', kind: 'kettlebells', weights_kg: [12] }),
    );
    expect(moved).toMatchObject({ kind: 'kettlebells', location_id: maison.id, exercise_ids: ['Triceps_Pushdown'] });
    expect((await ok<ExerciseEquipmentLink[]>(ctx.api('GET', '/api/coach/links')))[0]!.location_id).toBe(maison.id);
    const w = await doneWorkout('2026-11-20T08:00:00.000Z', [{ exercise_id: 'Triceps_Pushdown', reps: 10, weight_kg: 12, equipment_id: eq.id }]);
    expect((await ctx.api('DELETE', `/api/coach/equipment/${eq.id}`)).statusCode).toBe(204);
    expect(await ok(ctx.api('GET', '/api/coach/links'))).toEqual([]);
    const workout = await ok<Workout>(ctx.api('GET', `/api/workouts/${w}`));
    expect(workout.sets[0]).toMatchObject({ reps: 10, weight_kg: 12, equipment_id: null });
    expect((await ctx.api('DELETE', `/api/coach/equipment/${eq.id}`)).statusCode).toBe(404);
  });

  it('suppression d’un lieu : équipements et liens supprimés, séances conservées sans lieu', async () => {
    ctx = await makeTrainingApp();
    const salle = await defaultLocation();
    const hotel = await ok<GymLocation>(ctx.api('POST', '/api/coach/locations', { name: 'Hôtel' }), 201);
    const eq = await addEquipment({ location_id: hotel.id, name: 'Haltères', kind: 'dumbbells', mode: 'fixed', weights_kg: [10] });
    await ok(ctx.api('POST', '/api/coach/links', { exercise_id: 'Dumbbell_Bicep_Curl', equipment_id: eq.id }), 201);
    const w = await doneWorkout('2026-11-20T08:00:00.000Z', [{ exercise_id: 'Dumbbell_Bicep_Curl', reps: 10, weight_kg: 10, equipment_id: eq.id }], { location_id: hotel.id });
    expect((await ok<Workout>(ctx.api('GET', `/api/workouts/${w}`))).location_id).toBe(hotel.id);
    expect((await ctx.api('DELETE', `/api/coach/locations/${hotel.id}`)).statusCode).toBe(204);
    expect(all(ctx.db, 'SELECT id FROM gym_equipment')).toEqual([]);
    expect(all(ctx.db, 'SELECT id FROM exercise_equipment_link')).toEqual([]);
    const after = await ok<Workout>(ctx.api('GET', `/api/workouts/${w}`));
    expect(after.location_id).toBeNull();
    expect(after.sets[0]!.equipment_id).toBeNull();
    expect((await defaultLocation()).id).toBe(salle.id);
  });
});

describe('liens exercice ↔ équipement', () => {
  it('un équipement par exercice et par lieu (remplacement), filtres, suppression', async () => {
    ctx = await makeTrainingApp();
    const loc = await defaultLocation();
    const p1 = await addEquipment({ location_id: loc.id, name: 'Presse Technogym', kind: 'machine', step_kg: 10, min_kg: 20, max_kg: 300 });
    const p2 = await addEquipment({ location_id: loc.id, name: 'Presse Hammer', kind: 'machine', step_kg: 5, min_kg: 0, max_kg: 200 });
    const l1 = await ok<ExerciseEquipmentLink>(ctx.api('POST', '/api/coach/links', { exercise_id: 'Leg_Press', equipment_id: p1.id }), 201);
    const l2 = await ok<ExerciseEquipmentLink>(ctx.api('POST', '/api/coach/links', { exercise_id: 'Leg_Press', equipment_id: p2.id }), 201);
    expect(l2.id).toBe(l1.id);
    expect(l2.equipment_id).toBe(p2.id);
    await ok(ctx.api('POST', '/api/coach/links', { exercise_id: 'Leg_Extensions', equipment_id: p1.id }), 201);
    expect((await ok<ExerciseEquipmentLink[]>(ctx.api('GET', '/api/coach/links?exercise_id=Leg_Press'))).map((l) => l.equipment_id)).toEqual([p2.id]);
    expect(await ok<ExerciseEquipmentLink[]>(ctx.api('GET', `/api/coach/links?location_id=${loc.id}`))).toHaveLength(2);
    await err(ctx.api('POST', '/api/coach/links', { exercise_id: 'Nope', equipment_id: p1.id }), 400, 'VALIDATION');
    await err(ctx.api('POST', '/api/coach/links', { exercise_id: 'Leg_Press', equipment_id: 999 }), 404, 'NOT_FOUND');
    expect((await ctx.api('DELETE', `/api/coach/links/${l1.id}`)).statusCode).toBe(204);
    expect((await ctx.api('DELETE', `/api/coach/links/${l1.id}`)).statusCode).toBe(404);
  });
});

describe('fourchettes', () => {
  it('défaut selon l’objectif du profil, réglage personnalisé, retour au défaut', async () => {
    ctx = await makeTrainingApp();
    expect(await ok<ExerciseTarget>(ctx.api('GET', `/api/coach/targets/${BENCH}`))).toMatchObject({ rep_min: 8, rep_max: 12, work_sets: 3, source: 'goal', method: 'double_progression' });
    await ok(
      ctx.api('PUT', '/api/profile', {
        sex: 'male', birth_date: '1980-01-01', height_cm: 180, weight_kg: 90, activity_level: 'light', goal: 'lose', weekly_rate_kg: 0.5, targets_mode: 'auto',
      }),
    );
    expect(await ok<ExerciseTarget>(ctx.api('GET', `/api/coach/targets/${BENCH}`))).toMatchObject({ rep_min: 12, rep_max: 15, source: 'goal' });
    const custom = await ok<ExerciseTarget>(ctx.api('PUT', `/api/coach/targets/${BENCH}`, { rep_min: 6, rep_max: 10, work_sets: 4 }));
    expect(custom).toMatchObject({ rep_min: 6, rep_max: 10, work_sets: 4, source: 'custom' });
    expect((await ok<ExerciseTarget[]>(ctx.api('GET', '/api/coach/targets'))).map((t) => t.exercise_id)).toEqual([BENCH]);
    expect((await ctx.api('DELETE', `/api/coach/targets/${BENCH}`)).statusCode).toBe(204);
    expect(await ok(ctx.api('GET', '/api/coach/targets'))).toEqual([]);
    expect((await ok<ExerciseTarget>(ctx.api('GET', `/api/coach/targets/${BENCH}`))).source).toBe('goal');
  });

  it('programme actif : fourchette du programme (« 6-8 »)', async () => {
    ctx = await makeTrainingApp();
    const fb = (await ok<Program[]>(ctx.api('GET', '/api/programs'))).find((p) => p.name.startsWith('Full body'))!;
    await ok(ctx.api('POST', `/api/programs/${fb.id}/activate`));
    expect(await ok<ExerciseTarget>(ctx.api('GET', `/api/coach/targets/${SQUAT}`))).toMatchObject({ rep_min: 6, rep_max: 8, work_sets: 3, source: 'program' });
  });

  it('validation : min ≤ max, bornes, exercice inconnu', async () => {
    ctx = await makeTrainingApp();
    await err(ctx.api('PUT', `/api/coach/targets/${BENCH}`, { rep_min: 12, rep_max: 8, work_sets: 3 }), 400, 'VALIDATION');
    await err(ctx.api('PUT', `/api/coach/targets/${BENCH}`, { rep_min: 0, rep_max: 8, work_sets: 3 }), 400, 'VALIDATION');
    await err(ctx.api('PUT', `/api/coach/targets/${BENCH}`, { rep_min: 8, rep_max: 12, work_sets: 11 }), 400, 'VALIDATION');
    await err(ctx.api('PUT', `/api/coach/targets/${BENCH}`, { rep_min: 8, rep_max: 12, work_sets: 3, method: 'linear' }), 400, 'VALIDATION');
    await err(ctx.api('PUT', '/api/coach/targets/Nope', { rep_min: 8, rep_max: 12, work_sets: 3 }), 404, 'NOT_FOUND');
    await err(ctx.api('GET', '/api/coach/targets/Nope'), 404, 'NOT_FOUND');
  });
});

describe('séances : lieu, équipement et cibles enregistrés', () => {
  it('PUT /api/workouts/:id stocke location_id, equipment_id, cibles ; dernière cible mémorisée', async () => {
    ctx = await makeTrainingApp();
    const loc = await defaultLocation();
    const bar = await addEquipment({ location_id: loc.id, name: 'Barre', kind: 'barbell', bar_kg: 20, plates_kg: PLATES });
    const id = randomUUID();
    const body = workoutBody(id, [
      { exercise_id: BENCH, reps: 12, weight_kg: 60 },
      { exercise_id: BENCH, reps: 11, weight_kg: 60 },
    ]);
    body.sets.forEach((s) => Object.assign(s, { equipment_id: bar.id, target_reps: 12, target_weight_kg: 60 }));
    const saved = await ok<Workout>(ctx.api('PUT', `/api/workouts/${id}`, { ...body, location_id: loc.id }));
    expect(saved.location_id).toBe(loc.id);
    expect(saved.sets.map((s) => [s.equipment_id, s.target_reps, s.target_weight_kg])).toEqual([
      [bar.id, 12, 60],
      [bar.id, 12, 60],
    ]);
    const target = await ok<ExerciseTarget>(ctx.api('GET', `/api/coach/targets/${BENCH}`));
    expect(target.last_target).toMatchObject({ weight_kg: 60, reps: [12, 12], workout_id: id });
    expect(target.source).toBe('goal'); // la dernière cible ne personnalise pas la fourchette
    // Rétrocompatible : sans les nouveaux champs.
    const id2 = randomUUID();
    const plain = await ok<Workout>(ctx.api('PUT', `/api/workouts/${id2}`, workoutBody(id2, [{ exercise_id: BENCH, reps: 5, weight_kg: 50 }])));
    expect(plain.location_id).toBeNull();
    expect(plain.sets[0]).toMatchObject({ equipment_id: null, target_reps: null, target_weight_kg: null });
  });

  it('lieu ou équipement inconnu → 404, rien n’est enregistré', async () => {
    ctx = await makeTrainingApp();
    const id = randomUUID();
    const body = workoutBody(id, [{ exercise_id: BENCH, reps: 5, weight_kg: 50 }]);
    await err(ctx.api('PUT', `/api/workouts/${id}`, { ...body, location_id: 999 }), 404, 'NOT_FOUND');
    body.sets.forEach((s) => Object.assign(s, { equipment_id: 999 }));
    await err(ctx.api('PUT', `/api/workouts/${id}`, body), 404, 'NOT_FOUND');
    expect(get(ctx.db, 'SELECT id FROM workouts WHERE id = ?', id)).toBeUndefined();
    const bad = workoutBody(id, [{ exercise_id: BENCH, reps: 5, weight_kg: 50 }]);
    bad.sets.forEach((s) => Object.assign(s, { target_reps: -1 }));
    await err(ctx.api('PUT', `/api/workouts/${id}`, bad), 400, 'VALIDATION');
  });
});

describe('historique par équipement : /last et /progress', () => {
  it('?equipment_id= filtre ; repli sur l’exercice pour /last', async () => {
    ctx = await makeTrainingApp();
    const loc = await defaultLocation();
    const p1 = await addEquipment({ location_id: loc.id, name: 'Presse 1', kind: 'machine', step_kg: 10, min_kg: 20, max_kg: 300 });
    const p2 = await addEquipment({ location_id: loc.id, name: 'Presse 2', kind: 'machine', step_kg: 5, min_kg: 0, max_kg: 200 });
    const p3 = await addEquipment({ location_id: loc.id, name: 'Presse 3', kind: 'machine', step_kg: 5, min_kg: 0, max_kg: 200 });
    await doneWorkout('2026-11-20T08:00:00.000Z', times(3, { exercise_id: 'Leg_Press', reps: 10, weight_kg: 150, equipment_id: p1.id }));
    await doneWorkout('2026-11-25T08:00:00.000Z', times(3, { exercise_id: 'Leg_Press', reps: 10, weight_kg: 80, equipment_id: p2.id }));
    const last1 = await ok<LastPerformance>(ctx.api('GET', `/api/exercises/Leg_Press/last?equipment_id=${p1.id}`));
    expect(last1.equipment_match).toBe(true);
    expect(last1.sets.every((s) => s.weight_kg === 150 && s.equipment_id === p1.id)).toBe(true);
    const last3 = await ok<LastPerformance>(ctx.api('GET', `/api/exercises/Leg_Press/last?equipment_id=${p3.id}`));
    expect(last3.equipment_match).toBe(false);
    expect(last3.sets[0]!.weight_kg).toBe(80);
    const plain = await ok<LastPerformance>(ctx.api('GET', '/api/exercises/Leg_Press/last'));
    expect(plain.equipment_match).toBeUndefined();
    const prog = await ok<ExerciseProgress>(ctx.api('GET', `/api/exercises/Leg_Press/progress?equipment_id=${p1.id}`));
    expect(prog.equipment_id).toBe(p1.id);
    expect(prog.sessions.map((s) => s.best_weight_kg)).toEqual([150]);
    expect((await ok<ExerciseProgress>(ctx.api('GET', '/api/exercises/Leg_Press/progress'))).sessions).toHaveLength(2);
    await err(ctx.api('GET', '/api/exercises/Leg_Press/last?equipment_id=999'), 404, 'NOT_FOUND');
    await err(ctx.api('GET', '/api/exercises/Leg_Press/progress?equipment_id=abc'), 400, 'VALIDATION');
  });
});

describe('historique série par série : /history', () => {
  it('séances terminées, charge × répétitions, échauffement, cibles, lieu, équipement ; filtre et pagination', async () => {
    ctx = await makeTrainingApp();
    const loc = await defaultLocation();
    const p1 = await addEquipment({ location_id: loc.id, name: 'Presse 1', kind: 'machine', step_kg: 10, min_kg: 20, max_kg: 300 });
    const p2 = await addEquipment({ location_id: loc.id, name: 'Presse 2', kind: 'machine', step_kg: 5, min_kg: 0, max_kg: 200 });
    const w1 = await doneWorkout(
      '2026-11-20T08:00:00.000Z',
      [
        { exercise_id: 'Leg_Press', reps: 8, weight_kg: 60, is_warmup: true, equipment_id: p1.id },
        { exercise_id: 'Leg_Press', reps: 12, weight_kg: 100, equipment_id: p1.id },
        { exercise_id: 'Leg_Press', reps: 12, weight_kg: 100, equipment_id: p1.id },
        { exercise_id: 'Leg_Press', reps: 10, weight_kg: 100, equipment_id: p1.id },
        { exercise_id: BENCH, reps: 5, weight_kg: 50 },
      ],
      { location_id: loc.id },
    );
    // Cibles du coach enregistrées avec la série.
    const w = await ok<Workout>(ctx.api('GET', `/api/workouts/${w1}`));
    w.sets[1]!.target_reps = 12;
    w.sets[1]!.target_weight_kg = 100;
    await ok(ctx.api('PUT', `/api/workouts/${w1}`, w));
    const w2 = await doneWorkout('2026-11-25T08:00:00.000Z', times(2, { exercise_id: 'Leg_Press', reps: 9, weight_kg: 80, equipment_id: p2.id }));
    const w3 = await doneWorkout('2026-11-27T08:00:00.000Z', times(1, { exercise_id: 'Leg_Press', reps: 15, weight_kg: 50 }));
    // Séance non terminée et série non faite : exclues.
    const active = randomUUID();
    await ok(ctx.api('PUT', `/api/workouts/${active}`, workoutBody(active, [{ exercise_id: 'Leg_Press', reps: 1, weight_kg: 1 }], { started_at: '2026-11-29T08:00:00.000Z' })));

    const all3 = await ok<ExerciseHistoryPage>(ctx.api('GET', '/api/exercises/Leg_Press/history'));
    expect(all3.sessions.map((s) => s.workout_id)).toEqual([w3, w2, w1]);
    expect(all3.next_before).toBeNull();
    const first = all3.sessions[2]!;
    expect(first.location).toEqual({ id: loc.id, name: loc.name });
    expect(first.equipment).toEqual([{ id: p1.id, name: 'Presse 1', kind: 'machine' }]);
    expect(first.sets.map((s) => [s.weight_kg, s.reps, s.is_warmup])).toEqual([
      [60, 8, true],
      [100, 12, false],
      [100, 12, false],
      [100, 10, false],
    ]);
    expect(first.sets[1]).toMatchObject({ target_reps: 12, target_weight_kg: 100, equipment_id: p1.id });
    expect(all3.sessions[0]!.equipment).toEqual([]);

    const byEq = await ok<ExerciseHistoryPage>(ctx.api('GET', `/api/exercises/Leg_Press/history?equipment_id=${p2.id}`));
    expect(byEq.equipment_id).toBe(p2.id);
    expect(byEq.sessions.map((s) => s.workout_id)).toEqual([w2]);

    const page1 = await ok<ExerciseHistoryPage>(ctx.api('GET', '/api/exercises/Leg_Press/history?limit=2'));
    expect(page1.sessions.map((s) => s.workout_id)).toEqual([w3, w2]);
    expect(page1.next_before).toBe('2026-11-25T08:00:00.000Z');
    const page2 = await ok<ExerciseHistoryPage>(ctx.api('GET', `/api/exercises/Leg_Press/history?limit=2&before=${encodeURIComponent(page1.next_before!)}`));
    expect(page2.sessions.map((s) => s.workout_id)).toEqual([w1]);
    expect(page2.next_before).toBeNull();

    // Équipement supprimé : historique conservé, sans équipement.
    expect((await ctx.api('DELETE', `/api/coach/equipment/${p2.id}`)).statusCode).toBe(204);
    const after = await ok<ExerciseHistoryPage>(ctx.api('GET', '/api/exercises/Leg_Press/history'));
    expect(after.sessions[1]!.equipment).toEqual([]);
    expect(after.sessions[1]!.sets.map((s) => s.equipment_id)).toEqual([null, null]);

    expect((await ok<ExerciseHistoryPage>(ctx.api('GET', '/api/exercises/Pushups/history'))).sessions).toEqual([]);
    await err(ctx.api('GET', '/api/exercises/Leg_Press/history?equipment_id=999'), 404, 'NOT_FOUND');
    await err(ctx.api('GET', '/api/exercises/Inconnu_Xyz/history'), 404, 'NOT_FOUND');
    for (const q of ['limit=0', 'limit=51', 'limit=abc', 'before=hier', 'equipment_id=-1', 'autre=1']) {
      await err(ctx.api('GET', `/api/exercises/Leg_Press/history?${q}`), 400, 'VALIDATION');
    }
  });
});

describe('GET /api/coach/suggestions', () => {
  it('double progression de bout en bout avec la barre configurée (disques par côté)', async () => {
    ctx = await makeTrainingApp();
    const loc = await defaultLocation();
    const bar = await addEquipment({ location_id: loc.id, name: 'Barre', kind: 'barbell', bar_kg: 20, plates_kg: PLATES });
    await doneWorkout('2026-11-28T08:00:00.000Z', times(3, { exercise_id: BENCH, reps: 12, weight_kg: 60, equipment_id: bar.id }));
    const [s] = await ok<CoachSuggestion[]>(ctx.api('GET', `/api/coach/suggestions?exercise_ids=${BENCH}`));
    expect(s).toMatchObject({
      exercise_id: BENCH,
      equipment_id: bar.id,
      equipment_kind: 'barbell',
      default_steps: false,
      change: 'increase',
      weight_kg: 62.5,
      reps: [8, 8, 8],
      history_match: 'equipment',
      plate_loading: { bar_kg: 20, per_side_kg: [20, 1.25], total_kg: 62.5, exact: true },
    });
    expect(s!.explanation).toContain('62,5 kg');
  });

  it('historique comparable : même exercice ET même équipement, repli même exercice', async () => {
    ctx = await makeTrainingApp();
    const loc = await defaultLocation();
    const p1 = await addEquipment({ location_id: loc.id, name: 'Presse 1', kind: 'machine', step_kg: 10, min_kg: 20, max_kg: 300 });
    const p2 = await addEquipment({ location_id: loc.id, name: 'Presse 2', kind: 'machine', step_kg: 5, min_kg: 0, max_kg: 200 });
    const p3 = await addEquipment({ location_id: loc.id, name: 'Presse 3', kind: 'machine', step_kg: 5, min_kg: 0, max_kg: 200 });
    await doneWorkout('2026-11-20T08:00:00.000Z', times(3, { exercise_id: 'Leg_Press', reps: 10, weight_kg: 150, equipment_id: p1.id }));
    await doneWorkout('2026-11-25T08:00:00.000Z', times(3, { exercise_id: 'Leg_Press', reps: 9, weight_kg: 80, equipment_id: p2.id }));
    const q = (ids: number[]) => `/api/coach/suggestions?exercise_ids=${ids.map(() => 'Leg_Press').join(',')}&equipment_ids=${ids.join(',')}`;
    const [a, b, c] = await ok<CoachSuggestion[]>(ctx.api('GET', q([p1.id, p2.id, p3.id])));
    expect(a).toMatchObject({ equipment_id: p1.id, weight_kg: 150, history_match: 'equipment' });
    expect(b).toMatchObject({ equipment_id: p2.id, weight_kg: 80, history_match: 'equipment', reps: [10, 9, 9] });
    expect(c).toMatchObject({ equipment_id: p3.id, history_match: 'exercise', previous_weight_kg: 80 });
    // Sans équipement imposé : plusieurs machines sans lien → dernier équipement utilisé.
    const [auto] = await ok<CoachSuggestion[]>(ctx.api('GET', '/api/coach/suggestions?exercise_ids=Leg_Press'));
    expect(auto!.equipment_id).toBe(p2.id);
    // Le lien explicite l'emporte.
    await ok(ctx.api('POST', '/api/coach/links', { exercise_id: 'Leg_Press', equipment_id: p1.id }), 201);
    const [linked] = await ok<CoachSuggestion[]>(ctx.api('GET', '/api/coach/suggestions?exercise_ids=Leg_Press'));
    expect(linked).toMatchObject({ equipment_id: p1.id, weight_kg: 150 });
  });

  it('equipment_ids=-1 : aucun équipement (pas par défaut) même si le lieu en a un', async () => {
    ctx = await makeTrainingApp();
    const loc = await defaultLocation();
    const db = await addEquipment({ location_id: loc.id, name: 'Haltères', kind: 'dumbbells', mode: 'fixed', weights_kg: [10, 12.5, 15] });
    await doneWorkout('2026-11-28T08:00:00.000Z', times(3, { exercise_id: 'Dumbbell_Bicep_Curl', reps: 9, weight_kg: 12.5, equipment_id: db.id }));
    const [auto, none] = await ok<CoachSuggestion[]>(
      ctx.api('GET', '/api/coach/suggestions?exercise_ids=Dumbbell_Bicep_Curl,Dumbbell_Bicep_Curl&equipment_ids=0,-1'),
    );
    expect(auto).toMatchObject({ equipment_id: db.id, default_steps: false, weight_kg: 12.5, history_match: 'equipment' });
    expect(none).toMatchObject({ equipment_id: null, equipment_kind: null, default_steps: true, weight_kg: 12.5, history_match: 'exercise' });
    await err(ctx.api('GET', '/api/coach/suggestions?exercise_ids=Dumbbell_Bicep_Curl&equipment_ids=-2'), 400, 'VALIDATION');
  });

  it('sans matériel : pas par défaut et première fois', async () => {
    ctx = await makeTrainingApp();
    const res = await ok<CoachSuggestion[]>(ctx.api('GET', `/api/coach/suggestions?exercise_ids=${BENCH},Pushups,Dumbbell_Bicep_Curl`));
    expect(res.map((s) => [s.change, s.default_steps, s.weight_kg])).toEqual([
      ['first_time', true, null],
      ['first_time', false, 0],
      ['first_time', true, null],
    ]);
    await doneWorkout('2026-11-28T08:00:00.000Z', times(3, { exercise_id: 'Dumbbell_Bicep_Curl', reps: 12, weight_kg: 12 }));
    const [curl] = await ok<CoachSuggestion[]>(ctx.api('GET', '/api/coach/suggestions?exercise_ids=Dumbbell_Bicep_Curl'));
    // 12 → 14 kg (pas de 2 kg) : saut > 10 % → répétitions au-delà du max d'abord.
    expect(curl).toMatchObject({ change: 'reps', reason: 'big_jump', weight_kg: 12, default_steps: true });
  });

  it('fourchette d’un modèle et d’un programme', async () => {
    ctx = await makeTrainingApp();
    const tpl = await ok<WorkoutTemplate>(
      ctx.api('POST', '/api/templates', { name: 'Haut', exercises: [{ exercise_id: BENCH, sets: 4, reps: '5-7', rest_s: 120 }] }),
      201,
    );
    const [s] = await ok<CoachSuggestion[]>(ctx.api('GET', `/api/coach/suggestions?exercise_ids=${BENCH}&template_id=${tpl.id}`));
    expect(s!.target).toMatchObject({ rep_min: 5, rep_max: 7, work_sets: 4, source: 'template' });
    expect(s!.reps).toHaveLength(4);
    const fb = (await ok<Program[]>(ctx.api('GET', '/api/programs'))).find((p) => p.name.startsWith('Full body'))!;
    const [p] = await ok<CoachSuggestion[]>(ctx.api('GET', `/api/coach/suggestions?exercise_ids=Leg_Press&program_id=${fb.id}&day_index=1`));
    expect(p!.target).toMatchObject({ rep_min: 8, rep_max: 8, source: 'program' });
    await err(ctx.api('GET', `/api/coach/suggestions?exercise_ids=${BENCH}&template_id=999`), 404, 'NOT_FOUND');
  });

  it('stagnation signalée sans modification', async () => {
    ctx = await makeTrainingApp();
    for (const d of ['2026-11-20', '2026-11-23', '2026-11-26']) {
      await doneWorkout(`${d}T08:00:00.000Z`, times(3, { exercise_id: BENCH, reps: 9, weight_kg: 60 }));
    }
    const [s] = await ok<CoachSuggestion[]>(ctx.api('GET', `/api/coach/suggestions?exercise_ids=${BENCH}`));
    expect(s).toMatchObject({ stagnation: true, weight_kg: 60, change: 'reps', reps: [10, 9, 9] });
  });

  it('validation : liste vide, trop d’exercices, longueurs différentes, exercice inconnu, paramètre inconnu', async () => {
    ctx = await makeTrainingApp();
    await err(ctx.api('GET', '/api/coach/suggestions'), 400, 'VALIDATION');
    await err(ctx.api('GET', `/api/coach/suggestions?exercise_ids=${Array.from({ length: 41 }, () => BENCH).join(',')}`), 400, 'VALIDATION');
    await err(ctx.api('GET', `/api/coach/suggestions?exercise_ids=${BENCH},${SQUAT}&equipment_ids=0`), 400, 'VALIDATION');
    await err(ctx.api('GET', '/api/coach/suggestions?exercise_ids=Nope'), 400, 'VALIDATION');
    await err(ctx.api('GET', `/api/coach/suggestions?exercise_ids=${BENCH}&user_id=1`), 400, 'VALIDATION');
    await err(ctx.api('GET', `/api/coach/suggestions?exercise_ids=${BENCH}&location_id=999`), 404, 'NOT_FOUND');
  });
});

describe('POST /api/coach/session', () => {
  it('séance prête, déterministe pour une graine, enregistrable telle quelle', async () => {
    ctx = await makeTrainingApp();
    const a = await ok<CoachSessionResponse>(ctx.api('POST', '/api/coach/session', { minutes: 60, avoid_muscles: [], seed: 7 }));
    const b = await ok<CoachSessionResponse>(ctx.api('POST', '/api/coach/session', { minutes: 60, avoid_muscles: [], seed: 7 }));
    expect(a.exercises.map((e) => e.exercise.id)).toEqual(b.exercises.map((e) => e.exercise.id));
    expect(a).toMatchObject({ source: 'goal', program: null, goal: 'general', level: 'beginner', comfort: false, seed: 7, default_steps: true });
    expect(a.exercises.length).toBeGreaterThanOrEqual(3);
    expect(a.estimated_minutes).toBeLessThanOrEqual(60);
    expect(a.exercises.every((e) => e.why.length > 0 && e.suggestion.change === 'first_time')).toBe(true);
    expect(a.workout).toMatchObject({ status: 'active', location_id: a.location_id, started_at: '2026-12-01T10:00:00.000Z' });
    // Graine par défaut : stable pour la journée.
    const d1 = await ok<CoachSessionResponse>(ctx.api('POST', '/api/coach/session', { minutes: 45, avoid_muscles: [] }));
    const d2 = await ok<CoachSessionResponse>(ctx.api('POST', '/api/coach/session', { minutes: 45, avoid_muscles: [] }));
    expect(d1.seed).toBe(d2.seed);
    // Rien n'est enregistré avant le démarrage ; la séance proposée passe telle quelle par PUT /api/workouts/:id.
    expect(all(ctx.db, 'SELECT id FROM workouts')).toEqual([]);
    const saved = await ok<Workout>(ctx.api('PUT', `/api/workouts/${a.workout.id}`, a.workout));
    expect(saved.sets).toHaveLength(a.workout.sets.length);
    expect(saved.location_id).toBe(a.location_id);
  });

  it('matériel du lieu : uniquement des exercices compatibles ; charges cibles sur les paliers réels', async () => {
    ctx = await makeTrainingApp();
    const maison = await ok<GymLocation>(ctx.api('POST', '/api/coach/locations', { name: 'Maison' }), 201);
    const db = await addEquipment({ location_id: maison.id, name: 'Haltères', kind: 'dumbbells', mode: 'fixed', weights_kg: [4, 6, 8, 10, 12, 14] });
    await doneWorkout('2026-11-20T08:00:00.000Z', times(3, { exercise_id: 'Dumbbell_Bicep_Curl', reps: 14, weight_kg: 10, equipment_id: db.id }));
    const res = await ok<CoachSessionResponse>(
      ctx.api('POST', '/api/coach/session', { minutes: 90, location_id: maison.id, avoid_muscles: [], focus: 'pull', seed: 3 }),
    );
    expect(res.exercises.length).toBeGreaterThan(0);
    for (const e of res.exercises) expect(['dumbbell', 'body only', null]).toContain(e.exercise.equipment);
    const curl = res.exercises.find((e) => e.exercise.id === 'Dumbbell_Bicep_Curl');
    if (curl) {
      expect(curl.suggestion.equipment_id).toBe(db.id);
      expect([10, 12]).toContain(curl.suggestion.weight_kg);
    }
  });

  it('muscles à éviter, récupération 48 h, mode confort', async () => {
    ctx = await makeTrainingApp();
    // Jambes travaillées hier.
    await doneWorkout('2026-11-30T09:00:00.000Z', times(4, { exercise_id: SQUAT, reps: 5, weight_kg: 100 }));
    const res = await ok<CoachSessionResponse>(ctx.api('POST', '/api/coach/session', { minutes: 60, avoid_muscles: ['shoulders'], seed: 11 }));
    expect(res.recovering_muscles).toContain('quadriceps');
    const rows = res.exercises.map((e) => get<{ primary_muscles: string; secondary_muscles: string }>(ctx.db, 'SELECT primary_muscles, secondary_muscles FROM exercises WHERE id = ?', e.exercise.id)!);
    for (const r of rows) {
      expect(JSON.parse(r.primary_muscles)).not.toContain('quadriceps');
      expect([...JSON.parse(r.primary_muscles), ...JSON.parse(r.secondary_muscles)]).not.toContain('shoulders');
    }
    const comfort = await ok<CoachSessionResponse>(ctx.api('POST', '/api/coach/session', { minutes: 60, avoid_muscles: [], comfort: true, seed: 11 }));
    expect(comfort.comfort).toBe(true);
    expect(comfort.estimated_minutes).toBeLessThanOrEqual(48);
    expect(comfort.exercises.every((e) => !/deadlift/i.test(e.exercise.id))).toBe(true);
    expect(comfort.exercises.every((e) => e.suggestion.target.rep_min >= 8)).toBe(true);
  });

  it('programme actif : jour suivant, fourchettes du programme, échauffement du premier exercice lourd', async () => {
    ctx = await makeTrainingApp();
    const fb = (await ok<Program[]>(ctx.api('GET', '/api/programs'))).find((p) => p.name.startsWith('Full body'))!;
    await ok(ctx.api('POST', `/api/programs/${fb.id}/activate`));
    await doneWorkout('2026-11-20T08:00:00.000Z', times(3, { exercise_id: SQUAT, reps: 8, weight_kg: 80 }));
    const res = await ok<CoachSessionResponse>(ctx.api('POST', '/api/coach/session', { minutes: 90, avoid_muscles: [] }));
    expect(res.source).toBe('program');
    expect(res.program).toMatchObject({ program_id: fb.id, day_index: 0, day_name: fb.days[0]!.name });
    expect(res.workout).toMatchObject({ program_id: fb.id, program_day_index: 0, name: fb.days[0]!.name });
    const squat = res.exercises[0]!;
    expect(squat.exercise.id).toBe(SQUAT);
    expect(squat.suggestion).toMatchObject({ change: 'increase', weight_kg: 82.5, target: { rep_min: 6, rep_max: 8, source: 'program' } });
    expect(squat.warmup.length).toBeGreaterThan(0);
    const warm = res.workout.sets.filter((s) => s.exercise_id === SQUAT && s.is_warmup);
    expect(warm.length).toBe(squat.warmup.length);
    // focus explicite : le programme est ignoré.
    const free = await ok<CoachSessionResponse>(ctx.api('POST', '/api/coach/session', { minutes: 45, avoid_muscles: [], focus: 'upper' }));
    expect(free.source).toBe('goal');
    expect(free.goal).toBe('general');
  });

  it('validation', async () => {
    ctx = await makeTrainingApp();
    await err(ctx.api('POST', '/api/coach/session', { minutes: 10, avoid_muscles: [] }), 400, 'VALIDATION');
    await err(ctx.api('POST', '/api/coach/session', { minutes: 200, avoid_muscles: [] }), 400, 'VALIDATION');
    await err(ctx.api('POST', '/api/coach/session', { minutes: 45, avoid_muscles: ['nez'] }), 400, 'VALIDATION');
    await err(ctx.api('POST', '/api/coach/session', { minutes: 45, avoid_muscles: [], focus: 'cardio' }), 400, 'VALIDATION');
    await err(ctx.api('POST', '/api/coach/session', { minutes: 45, avoid_muscles: [], location_id: 999 }), 404, 'NOT_FOUND');
    await err(ctx.api('POST', '/api/coach/session', { minutes: 45, avoid_muscles: [], user_id: 1 }), 400, 'VALIDATION');
  });
});

describe('données', () => {
  it('exercices de base du coach : identifiants réels du catalogue', async () => {
    ctx = await makeTrainingApp();
    const known = new Set(all<{ id: string }>(ctx.db, 'SELECT id FROM exercises').map((r) => r.id));
    expect(COACH_STAPLES.filter((id) => !known.has(id))).toEqual([]);
  });
});
