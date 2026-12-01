import { randomUUID } from 'node:crypto';
import type { BuildAppOptions } from '../src/app';
import type { Config } from '../src/config';
import { seedPrograms } from '../src/services/programs';
import { seedExercises } from '../src/services/seedExercises';
import { request } from './fixtures';
import { run } from '../src/db/index';
import { createUserWithSession, makeApp, userIdByName, type TestContext } from './helpers';

export interface TrainingContext extends TestContext {
  api: ReturnType<typeof request>;
  /** Utilisateur de la session de `api`. */
  userId: number;
}

/** App de test avec exercices et programmes tout faits importés, session ouverte. */
export async function makeTrainingApp(
  configOverrides: Partial<Config> = {},
  opts: Partial<Omit<BuildAppOptions, 'config' | 'db'>> = {},
): Promise<TrainingContext> {
  const ctx = await makeApp(configOverrides, opts);
  seedExercises(ctx.db);
  seedPrograms(ctx.db, '2026-11-01T00:00:00.000Z');
  const cookie = await createUserWithSession(ctx.app, { username: 'athlete' });
  return { ...ctx, api: request(ctx.app, cookie), userId: userIdByName(ctx.db, 'athlete') };
}

/** Force le prochain jour de la rotation d'un programme pour l'utilisateur (état user_program_state). */
export function setNextDayIndex(ctx: TrainingContext, programId: number, index: number): void {
  run(
    ctx.db,
    `INSERT INTO user_program_state (user_id, program_id, active, next_day_index, updated_at) VALUES (?, ?, 0, ?, '2026-12-01')
     ON CONFLICT(user_id, program_id) DO UPDATE SET next_day_index = excluded.next_day_index`,
    ctx.userId,
    programId,
    index,
  );
}

export interface SetSpec {
  exercise_id: string;
  reps: number | null;
  weight_kg: number | null;
  done?: boolean;
  is_warmup?: boolean;
  id?: string;
}

/** Corps de PUT /api/workouts/:id à partir d'une liste de séries (ordre des exercices = ordre d'apparition). */
export function workoutBody(
  id: string,
  sets: SetSpec[],
  extra: Partial<{ name: string; status: 'active' | 'done'; started_at: string; ended_at: string | null; program_id: number | null; program_day_index: number | null }> = {},
) {
  const order = new Map<string, number>();
  const idx = new Map<string, number>();
  return {
    id,
    name: 'Séance test',
    status: 'active' as const,
    started_at: '2026-12-01T08:00:00.000Z',
    ended_at: null,
    template_id: null,
    program_id: null,
    program_day_index: null,
    notes: null,
    ...extra,
    sets: sets.map((s) => {
      if (!order.has(s.exercise_id)) order.set(s.exercise_id, order.size);
      const i = idx.get(s.exercise_id) ?? 0;
      idx.set(s.exercise_id, i + 1);
      return {
        id: s.id ?? randomUUID(),
        exercise_id: s.exercise_id,
        exercise_order: order.get(s.exercise_id)!,
        set_index: i,
        reps: s.reps,
        weight_kg: s.weight_kg,
        rest_s: 120,
        done: s.done ?? true,
        is_warmup: s.is_warmup ?? false,
        completed_at: null,
      };
    }),
  };
}

export const BENCH = 'Barbell_Bench_Press_-_Medium_Grip';
export const SQUAT = 'Barbell_Squat';
