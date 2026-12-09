import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { FinishWorkoutResponse, PersonalRecord, Workout, WorkoutSummary } from '../../../shared/types';
import { all, get, run, transaction, type Db } from '../db/index';
import { AppError, notFound } from '../errors';
import { userIdOf } from '../plugins/auth';
import { assertEquipmentOwned, recordLastTargets, requireLocation } from '../services/coach';
import { assertExercisesExist } from '../services/exercises';
import { advanceProgram, getProgramRow, parseDays } from '../services/programs';
import { uuidParamSchema, workoutUpsertSchema, type WorkoutUpsertParsed } from '../services/trainingSchemas';
import {
  allRecords,
  getWorkoutRow,
  loadWorkout,
  recordsBeaten,
  workoutOwner,
  workoutSummary,
  type WorkoutRow,
} from '../services/workouts';

const listQuerySchema = z.object({
  limit: z.coerce.number({ error: 'Limite invalide.' }).int('Limite invalide.').min(1, 'Limite : minimum 1.').max(100, 'Limite : maximum 100.').optional().default(20),
  before: z.iso.datetime({ offset: true, error: 'Paramètre « before » invalide (horodatage ISO 8601).' }).optional(),
});

const sendJson = (value: unknown) => JSON.stringify(value);

const workoutNotFound = () => notFound('Séance introuvable.');

/**
 * Enregistre (upsert complet) une séance de l'utilisateur et ses séries dans une transaction.
 * Les identifiants (UUID client) sont globaux : une séance ou une série appartenant à un autre utilisateur
 * n'est jamais écrasée (404, comme une ressource inexistante).
 */
function upsertWorkout(db: Db, userId: number, id: string, input: WorkoutUpsertParsed, nowIso: string): void {
  assertExercisesExist(db, userId, input.sets.map((s) => s.exercise_id));
  // Lieu et équipements : uniquement ceux de l'utilisateur (sinon 404, comme une ressource inexistante).
  if (input.location_id !== null) requireLocation(db, userId, input.location_id);
  assertEquipmentOwned(db, userId, input.sets.flatMap((s) => (s.equipment_id !== null ? [s.equipment_id] : [])));
  transaction(db, () => {
    const owner = workoutOwner(db, id);
    if (owner !== undefined && owner !== userId) throw workoutNotFound();
    // Une série déjà rattachée à une autre séance ne peut pas être déplacée.
    if (input.sets.length) {
      const ids = input.sets.map((s) => s.id);
      const foreign = all<{ id: string; user_id: number }>(
        db,
        `SELECT id, user_id FROM workout_sets WHERE workout_id <> ? AND id IN (${ids.map(() => '?').join(',')})`,
        id,
        ...ids,
      );
      if (foreign.some((f) => f.user_id !== userId)) throw notFound('Série introuvable.');
      if (foreign.length) throw new AppError(409, 'CONFLICT', 'Une série porte l’identifiant d’une série d’une autre séance.');
    }
    run(
      db,
      `INSERT INTO workouts (id, user_id, name, status, started_at, ended_at, template_id, program_id, program_day_index,
         notes, updated_at, location_id, groups)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, status = excluded.status, started_at = excluded.started_at,
         ended_at = excluded.ended_at, template_id = excluded.template_id, program_id = excluded.program_id,
         program_day_index = excluded.program_day_index, notes = excluded.notes, updated_at = excluded.updated_at,
         location_id = excluded.location_id, groups = excluded.groups
       WHERE workouts.user_id = excluded.user_id`,
      id,
      userId,
      input.name,
      input.status,
      input.started_at,
      input.ended_at,
      input.template_id,
      input.program_id,
      input.program_day_index,
      input.notes,
      nowIso,
      input.location_id,
      input.groups.length ? JSON.stringify(input.groups) : null,
    );
    const keep = input.sets.map((s) => s.id);
    run(
      db,
      `DELETE FROM workout_sets WHERE workout_id = ? AND user_id = ?${keep.length ? ` AND id NOT IN (${keep.map(() => '?').join(',')})` : ''}`,
      id,
      userId,
      ...keep,
    );
    const stmt = db.prepare(
      `INSERT INTO workout_sets (id, workout_id, user_id, exercise_id, exercise_order, set_index, reps, weight_kg, rest_s,
         done, is_warmup, completed_at, equipment_id, target_reps, target_weight_kg, duration_s, target_duration_s, group_key)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET exercise_id = excluded.exercise_id, exercise_order = excluded.exercise_order,
         set_index = excluded.set_index, reps = excluded.reps, weight_kg = excluded.weight_kg, rest_s = excluded.rest_s,
         done = excluded.done, is_warmup = excluded.is_warmup, completed_at = excluded.completed_at,
         equipment_id = excluded.equipment_id, target_reps = excluded.target_reps, target_weight_kg = excluded.target_weight_kg,
         duration_s = excluded.duration_s, target_duration_s = excluded.target_duration_s, group_key = excluded.group_key
       WHERE workout_sets.user_id = excluded.user_id AND workout_sets.workout_id = excluded.workout_id`,
    );
    for (const s of input.sets) {
      stmt.run(
        s.id,
        id,
        userId,
        s.exercise_id,
        s.exercise_order,
        s.set_index,
        s.reps,
        s.weight_kg,
        s.rest_s ?? null,
        s.done ? 1 : 0,
        s.is_warmup ? 1 : 0,
        s.completed_at ?? null,
        s.equipment_id,
        s.target_reps,
        s.target_weight_kg,
        s.duration_s,
        s.target_duration_s,
        s.group_key,
      );
    }
    recordLastTargets(db, userId, id, input.sets, nowIso);
    // Séance terminée modifiée : le nombre de records est recalculé.
    const row = getWorkoutRow(db, userId, id)!;
    if (row.status === 'done') {
      run(db, 'UPDATE workouts SET new_records = ? WHERE id = ? AND user_id = ?', recordsBeaten(db, row).length, id, userId);
    }
  });
}

export async function workoutRoutes(app: FastifyInstance): Promise<void> {
  const { db } = app.deps;
  const requireRow = (userId: number, id: string): WorkoutRow => {
    const row = getWorkoutRow(db, userId, id);
    if (!row) throw workoutNotFound();
    return row;
  };

  app.get('/api/workouts', async (request): Promise<WorkoutSummary[]> => {
    const q = listQuerySchema.parse(request.query ?? {});
    const before = q.before ? new Date(q.before).toISOString() : null;
    const userId = userIdOf(request);
    const rows = all<WorkoutRow>(
      db,
      `SELECT * FROM workouts WHERE user_id = ? AND status = 'done' ${before ? 'AND started_at < ?' : ''}
        ORDER BY started_at DESC, id DESC LIMIT ?`,
      userId,
      ...(before ? [before, q.limit] : [q.limit]),
    );
    return rows.map((w) => workoutSummary(db, w));
  });

  app.get('/api/workouts/active', async (request, reply) => {
    const userId = userIdOf(request);
    const row = get<{ id: string }>(
      db,
      "SELECT id FROM workouts WHERE user_id = ? AND status = 'active' ORDER BY started_at DESC, updated_at DESC LIMIT 1",
      userId,
    );
    const workout: Workout | null = row ? loadWorkout(db, userId, row.id) : null;
    return reply.type('application/json; charset=utf-8').send(sendJson(workout));
  });

  app.get('/api/workouts/:id', async (request): Promise<Workout> => {
    const { id } = uuidParamSchema.parse(request.params);
    const w = loadWorkout(db, userIdOf(request), id);
    if (!w) throw workoutNotFound();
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
    const userId = userIdOf(request);
    const owner = workoutOwner(db, id);
    if (owner !== undefined && owner !== userId) throw workoutNotFound();
    const existing = getWorkoutRow(db, userId, id);
    if (existing?.status === 'done' && input.status === 'active') return loadWorkout(db, userId, id)!;
    upsertWorkout(db, userId, id, input, app.deps.now().toISOString());
    return loadWorkout(db, userId, id)!;
  });

  app.post('/api/workouts/:id/finish', async (request): Promise<FinishWorkoutResponse> => {
    const { id } = uuidParamSchema.parse(request.params);
    const userId = userIdOf(request);
    requireRow(userId, id);
    const nowIso = app.deps.now().toISOString();
    const records = transaction(db, () => {
      const w = requireRow(userId, id);
      const ended = w.ended_at ?? nowIso;
      run(
        db,
        "UPDATE workouts SET status = 'done', ended_at = ?, updated_at = ? WHERE id = ? AND user_id = ?",
        ended,
        nowIso,
        id,
        userId,
      );
      // Rotation du programme (état propre à l'utilisateur) : une seule fois par séance.
      if (w.program_id !== null && w.program_advanced === 0) {
        const p = getProgramRow(db, userId, w.program_id);
        const n = p ? parseDays(p.days).length : 0;
        if (p && n > 0) advanceProgram(db, userId, p.id, ((w.program_day_index ?? p.next_day_index) + 1) % n, nowIso);
        run(db, 'UPDATE workouts SET program_advanced = 1 WHERE id = ? AND user_id = ?', id, userId);
      }
      const done = requireRow(userId, id);
      const beaten = recordsBeaten(db, done);
      run(db, 'UPDATE workouts SET new_records = ? WHERE id = ? AND user_id = ?', beaten.length, id, userId);
      return beaten;
    });
    return { summary: workoutSummary(db, requireRow(userId, id)), records };
  });

  app.delete('/api/workouts/:id', async (request, reply) => {
    const { id } = uuidParamSchema.parse(request.params);
    const { changes } = run(db, 'DELETE FROM workouts WHERE id = ? AND user_id = ?', id, userIdOf(request));
    if (changes === 0) throw workoutNotFound();
    return reply.status(204).send();
  });

  app.get('/api/records', async (request): Promise<PersonalRecord[]> => allRecords(db, userIdOf(request)));
}
