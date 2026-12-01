import type { FastifyInstance } from 'fastify';
import type { WorkoutTemplate } from '../../../shared/types';
import { all, get, run, type Db } from '../db/index';
import { notFound } from '../errors';
import { idParamSchema } from '../services/dates';
import { assertExercisesExist } from '../services/exercises';
import { templateInputSchema } from '../services/trainingSchemas';

interface TemplateRow {
  id: number;
  name: string;
  notes: string | null;
  exercises: string;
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
  return { id: r.id, name: r.name, notes: r.notes, exercises, created_at: r.created_at, updated_at: r.updated_at };
}

function requireTemplate(db: Db, id: number): WorkoutTemplate {
  const row = get<TemplateRow>(db, 'SELECT * FROM workout_templates WHERE id = ?', id);
  if (!row) throw notFound('Modèle de séance introuvable.');
  return rowToTemplate(row);
}

export async function templateRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/templates', async (): Promise<WorkoutTemplate[]> =>
    all<TemplateRow>(app.deps.db, 'SELECT * FROM workout_templates ORDER BY updated_at DESC, id DESC').map(rowToTemplate),
  );

  app.get('/api/templates/:id', async (request): Promise<WorkoutTemplate> => {
    const { id } = idParamSchema.parse(request.params);
    return requireTemplate(app.deps.db, id);
  });

  app.post('/api/templates', async (request, reply) => {
    const input = templateInputSchema.parse(request.body);
    assertExercisesExist(app.deps.db, input.exercises.map((e) => e.exercise_id));
    const now = app.deps.now().toISOString();
    const { lastInsertRowid } = run(
      app.deps.db,
      'INSERT INTO workout_templates (name, notes, exercises, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      input.name,
      input.notes,
      JSON.stringify(input.exercises),
      now,
      now,
    );
    return reply.status(201).send(requireTemplate(app.deps.db, lastInsertRowid));
  });

  app.put('/api/templates/:id', async (request): Promise<WorkoutTemplate> => {
    const { id } = idParamSchema.parse(request.params);
    requireTemplate(app.deps.db, id);
    const input = templateInputSchema.parse(request.body);
    assertExercisesExist(app.deps.db, input.exercises.map((e) => e.exercise_id));
    run(
      app.deps.db,
      'UPDATE workout_templates SET name = ?, notes = ?, exercises = ?, updated_at = ? WHERE id = ?',
      input.name,
      input.notes,
      JSON.stringify(input.exercises),
      app.deps.now().toISOString(),
      id,
    );
    return requireTemplate(app.deps.db, id);
  });

  app.delete('/api/templates/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const { changes } = run(app.deps.db, 'DELETE FROM workout_templates WHERE id = ?', id);
    if (changes === 0) throw notFound('Modèle de séance introuvable.');
    return reply.status(204).send();
  });
}
