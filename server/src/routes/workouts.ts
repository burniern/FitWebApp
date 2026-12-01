import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { FinishWorkoutResponse, PersonalRecord, Workout, WorkoutSummary } from '../../../shared/types';
import { all, get, run, transaction, type Db } from '../db/index';
import { AppError, notFound } from '../errors';
import { assertExercisesExist } from '../services/exercises';
import { getProgramRow, parseDays } from '../services/programs';
import { uuidParamSchema, workoutUpsertSchema, type WorkoutUpsertParsed } from '../services/trainingSchemas';
import {
  allRecords,
  getWorkoutRow,
  loadWorkout,
  recordsBeaten,
  workoutSummary,
  type WorkoutRow,
} from '../services/workouts';

const listQuerySchema = z.object({
  limit: z.coerce.number({ error: 'Limite invalide.' }).int('Limite invalide.').min(1, 'Limite : minimum 1.').max(100, 'Limite : maximum 100.').optional().default(20),
  before: z.iso.datetime({ offset: true, error: 'Paramètre « before » invalide (horodatage ISO 8601).' }).optional(),
});

const sendJson = (value: unknown) => JSON.stringify(value);

/** Enregistre (upsert complet) une séance et ses séries dans une transaction. */
function upsertWorkout(db: Db, id: string, input: WorkoutUpsertParsed, nowIso: string): void {
  assertExercisesExist(db, input.sets.map((s) => s.exercise_id));
  transaction(db, () => {
    // Une série déjà rattachée à une autre séance ne peut pas être déplacée.
    if (input.sets.length) {
      const ids = input.sets.map((s) => s.id);
      const foreign = get<{ id: string }>(
        db,
        `SELECT id FROM workout_sets WHERE workout_id <> ? AND id IN (${ids.map(() => '?').join(',')}) LIMIT 1`,
        id,
        ...ids,
      );
      if (foreign) throw new AppError(409, 'CONFLICT', 'Une série porte l’identifiant d’une série d’une autre séance.');
    }
    run(
      db,
      `INSERT INTO workouts (id, name, status, started_at, ended_at, template_id, program_id, program_day_index, notes, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, status = excluded.status, started_at = excluded.started_at,
         ended_at = excluded.ended_at, template_id = excluded.template_id, program_id = excluded.program_id,
         program_day_index = excluded.program_day_index, notes = excluded.notes, updated_at = excluded.updated_at`,
      id,
      input.name,
      input.status,
      input.started_at,
      input.ended_at,
      input.template_id,
      input.program_id,
      input.program_day_index,
      input.notes,
      nowIso,
    );
    const keep = input.sets.map((s) => s.id);
    run(
      db,
      `DELETE FROM workout_sets WHERE workout_id = ?${keep.length ? ` AND id NOT IN (${keep.map(() => '?').join(',')})` : ''}`,
      id,
      ...keep,
    );
    const stmt = db.prepare(
      `INSERT INTO workout_sets (id, workout_id, exercise_id, exercise_order, set_index, reps, weight_kg, rest_s, done, is_warmup, completed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET exercise_id = excluded.exercise_id, exercise_order = excluded.exercise_order,
         set_index = excluded.set_index, reps = excluded.reps, weight_kg = excluded.weight_kg, rest_s = excluded.rest_s,
         done = excluded.done, is_warmup = excluded.is_warmup, completed_at = excluded.completed_at`,
    );
    for (const s of input.sets) {
      stmt.run(
        s.id,
        id,
        s.exercise_id,
        s.exercise_order,
        s.set_index,
        s.reps,
        s.weight_kg,
        s.rest_s ?? null,
        s.done ? 1 : 0,
        s.is_warmup ? 1 : 0,
        s.completed_at ?? null,
      );
    }
    // Séance terminée modifiée : le nombre de records est recalculé.
    const row = getWorkoutRow(db, id)!;
    if (row.status === 'done') run(db, 'UPDATE workouts SET new_records = ? WHERE id = ?', recordsBeaten(db, row).length, id);
  });
}

export async function workoutRoutes(app: FastifyInstance): Promise<void> {
  const { db } = app.deps;
  const requireRow = (id: string): WorkoutRow => {
    const row = getWorkoutRow(db, id);
    if (!row) throw notFound('Séance introuvable.');
    return row;
  };

  app.get('/api/workouts', async (request): Promise<WorkoutSummary[]> => {
    const q = listQuerySchema.parse(request.query ?? {});
    const before = q.before ? new Date(q.before).toISOString() : null;
    const rows = all<WorkoutRow>(
      db,
      `SELECT * FROM workouts WHERE status = 'done' ${before ? 'AND started_at < ?' : ''}
        ORDER BY started_at DESC, id DESC LIMIT ?`,
      ...(before ? [before, q.limit] : [q.limit]),
    );
    return rows.map((w) => workoutSummary(db, w));
  });

  app.get('/api/workouts/active', async (_request, reply) => {
    const row = get<{ id: string }>(
      db,
      "SELECT id FROM workouts WHERE status = 'active' ORDER BY started_at DESC, updated_at DESC LIMIT 1",
    );
    const workout: Workout | null = row ? loadWorkout(db, row.id) : null;
    return reply.type('application/json; charset=utf-8').send(sendJson(workout));
  });

  app.get('/api/workouts/:id', async (request): Promise<Workout> => {
    const { id } = uuidParamSchema.parse(request.params);
    const w = loadWorkout(db, id);
    if (!w) throw notFound('Séance introuvable.');
    return w;
  });

  app.put('/api/workouts/:id', async (request): Promise<Workout> => {
    const { id } = uuidParamSchema.parse(request.params);
    const input = workoutUpsertSchema.parse(request.body);
    if (input.id && input.id !== id) {
      throw new AppError(400, 'VALIDATION', 'L’identifiant de la séance ne correspond pas à l’URL.');
    }
    // Une séance terminée ne repasse pas « en cours » : un ancien état rejoué (file hors ligne, requête
    // retardée) après la fin de séance est ignoré au lieu de rouvrir la séance.
    const existing = getWorkoutRow(db, id);
    if (existing?.status === 'done' && input.status === 'active') return loadWorkout(db, id)!;
    upsertWorkout(db, id, input, app.deps.now().toISOString());
    return loadWorkout(db, id)!;
  });

  app.post('/api/workouts/:id/finish', async (request): Promise<FinishWorkoutResponse> => {
    const { id } = uuidParamSchema.parse(request.params);
    requireRow(id);
    const nowIso = app.deps.now().toISOString();
    const records = transaction(db, () => {
      const w = requireRow(id);
      const ended = w.ended_at ?? nowIso;
      run(db, "UPDATE workouts SET status = 'done', ended_at = ?, updated_at = ? WHERE id = ?", ended, nowIso, id);
      // Rotation du programme : une seule fois par séance.
      if (w.program_id !== null && w.program_advanced === 0) {
        const p = getProgramRow(db, w.program_id);
        const n = p ? parseDays(p.days).length : 0;
        if (p && n > 0) {
          const base = w.program_day_index ?? p.next_day_index;
          run(db, 'UPDATE programs SET next_day_index = ?, updated_at = ? WHERE id = ?', (base + 1) % n, nowIso, p.id);
        }
        run(db, 'UPDATE workouts SET program_advanced = 1 WHERE id = ?', id);
      }
      const done = requireRow(id);
      const beaten = recordsBeaten(db, done);
      run(db, 'UPDATE workouts SET new_records = ? WHERE id = ?', beaten.length, id);
      return beaten;
    });
    return { summary: workoutSummary(db, requireRow(id)), records };
  });

  app.delete('/api/workouts/:id', async (request, reply) => {
    const { id } = uuidParamSchema.parse(request.params);
    const { changes } = run(db, 'DELETE FROM workouts WHERE id = ?', id);
    if (changes === 0) throw notFound('Séance introuvable.');
    return reply.status(204).send();
  });

  app.get('/api/records', async (): Promise<PersonalRecord[]> => allRecords(db));
}
