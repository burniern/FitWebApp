import type { FastifyInstance } from 'fastify';
import { normalizeTemplateGroups } from '../../../shared/groups';
import type { ExerciseGroup, WorkoutTemplate } from '../../../shared/types';
import { all, get, run, type Db } from '../db/index';
import { notFound } from '../errors';
import { userIdOf } from '../plugins/auth';
import { idParamSchema } from '../services/dates';
import { assertExercisesExist } from '../services/exercises';
import { templateInputSchema } from '../services/trainingSchemas';

interface TemplateRow {
  id: number;
  name: string;
  notes: string | null;
  exercises: string;
  /** Phase 20 (migration 020) : JSON ExerciseGroup[]. */
  groups?: string | null;
  created_at: string;
  updated_at: string;
}

function rowToTemplate(r: TemplateRow): WorkoutTemplate {
  let exercises: WorkoutTemplate['exercises'] = [];
  try {
    const v = JSON.parse(r.exercises) as unknown;
    if (Array.isArray(v)) exercises = v as WorkoutTemplate['exercises'];
  } catch {
    exercises = [];
  }
  let groups: ExerciseGroup[] = [];
  try {
    const v = JSON.parse(r.groups ?? '[]') as unknown;
    if (Array.isArray(v)) groups = v as ExerciseGroup[];
  } catch {
    groups = [];
  }
  return { id: r.id, name: r.name, notes: r.notes, exercises, groups, created_at: r.created_at, updated_at: r.updated_at };
}

function requireTemplate(db: Db, userId: number, id: number): WorkoutTemplate {
  const row = get<TemplateRow>(db, 'SELECT * FROM workout_templates WHERE id = ? AND user_id = ?', id, userId);
  if (!row) throw notFound('Modèle de séance introuvable.');
  return rowToTemplate(row);
}

export async function templateRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/templates', async (request): Promise<WorkoutTemplate[]> =>
    all<TemplateRow>(
      app.deps.db,
      'SELECT * FROM workout_templates WHERE user_id = ? ORDER BY updated_at DESC, id DESC',
      userIdOf(request),
    ).map(rowToTemplate),
  );

  app.get('/api/templates/:id', async (request): Promise<WorkoutTemplate> => {
    const { id } = idParamSchema.parse(request.params);
    return requireTemplate(app.deps.db, userIdOf(request), id);
  });

  app.post('/api/templates', async (request, reply) => {
    const input = templateInputSchema.parse(request.body);
    const userId = userIdOf(request);
    assertExercisesExist(app.deps.db, userId, input.exercises.map((e) => e.exercise_id));
    const now = app.deps.now().toISOString();
    const { exercises, groups } = normalizeTemplateGroups(input.exercises, input.groups);
    const { lastInsertRowid } = run(
      app.deps.db,
      'INSERT INTO workout_templates (user_id, name, notes, exercises, groups, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      userId,
      input.name,
      input.notes,
      JSON.stringify(exercises),
      JSON.stringify(groups),
      now,
      now,
    );
    return reply.status(201).send(requireTemplate(app.deps.db, userId, lastInsertRowid));
  });

  app.put('/api/templates/:id', async (request): Promise<WorkoutTemplate> => {
    const { id } = idParamSchema.parse(request.params);
    const userId = userIdOf(request);
    requireTemplate(app.deps.db, userId, id);
    const input = templateInputSchema.parse(request.body);
    assertExercisesExist(app.deps.db, userId, input.exercises.map((e) => e.exercise_id));
    const { exercises, groups } = normalizeTemplateGroups(input.exercises, input.groups);
    run(
      app.deps.db,
      'UPDATE workout_templates SET name = ?, notes = ?, exercises = ?, groups = ?, updated_at = ? WHERE id = ? AND user_id = ?',
      input.name,
      input.notes,
      JSON.stringify(exercises),
      JSON.stringify(groups),
      app.deps.now().toISOString(),
      id,
      userId,
    );
    return requireTemplate(app.deps.db, userId, id);
  });

  app.delete('/api/templates/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const { changes } = run(app.deps.db, 'DELETE FROM workout_templates WHERE id = ? AND user_id = ?', id, userIdOf(request));
    if (changes === 0) throw notFound('Modèle de séance introuvable.');
    return reply.status(204).send();
  });
}
