import type { FastifyInstance } from 'fastify';
import type { Program } from '../../../shared/types';
import { run, transaction, type Db } from '../db/index';
import { badRequest, notFound } from '../errors';
import { idParamSchema } from '../services/dates';
import { assertExercisesExist } from '../services/exercises';
import { getProgramRow, listPrograms, rowToProgram, type ProgramRow } from '../services/programs';
import { programInputSchema, type ProgramInputParsed } from '../services/trainingSchemas';

const BUILTIN_READONLY =
  'Les programmes tout faits ne sont pas modifiables : dupliquez-le pour obtenir une copie personnalisable.';

function requireProgram(db: Db, id: number): ProgramRow {
  const row = getProgramRow(db, id);
  if (!row) throw notFound('Programme introuvable.');
  return row;
}

function validate(db: Db, input: ProgramInputParsed): void {
  assertExercisesExist(db, input.days.flatMap((d) => d.exercises.map((e) => e.exercise_id)));
}

export async function programRoutes(app: FastifyInstance): Promise<void> {
  const { db } = app.deps;

  app.get('/api/programs', async (): Promise<Program[]> => listPrograms(db));

  app.get('/api/programs/:id', async (request): Promise<Program> => {
    const { id } = idParamSchema.parse(request.params);
    return rowToProgram(requireProgram(db, id));
  });

  app.post('/api/programs', async (request, reply) => {
    const input = programInputSchema.parse(request.body);
    validate(db, input);
    const now = app.deps.now().toISOString();
    const { lastInsertRowid } = run(
      db,
      `INSERT INTO programs (name, description, source, builtin_key, days_per_week, level, goal, days, active,
         next_day_index, created_at, updated_at) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, 0, 0, ?, ?)`,
      input.name,
      input.description,
      input.source,
      input.days_per_week,
      input.level,
      input.goal,
      JSON.stringify(input.days),
      now,
      now,
    );
    return reply.status(201).send(rowToProgram(requireProgram(db, lastInsertRowid)));
  });

  app.put('/api/programs/:id', async (request): Promise<Program> => {
    const { id } = idParamSchema.parse(request.params);
    const existing = requireProgram(db, id);
    if (existing.source === 'builtin') throw badRequest(BUILTIN_READONLY);
    const input = programInputSchema.parse(request.body);
    validate(db, input);
    run(
      db,
      `UPDATE programs SET name = ?, description = ?, days_per_week = ?, level = ?, goal = ?, days = ?,
         next_day_index = CASE WHEN next_day_index < ? THEN next_day_index ELSE 0 END, updated_at = ? WHERE id = ?`,
      input.name,
      input.description,
      input.days_per_week,
      input.level,
      input.goal,
      JSON.stringify(input.days),
      input.days.length,
      app.deps.now().toISOString(),
      id,
    );
    return rowToProgram(requireProgram(db, id));
  });

  app.delete('/api/programs/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const existing = requireProgram(db, id);
    if (existing.source === 'builtin') throw badRequest('Les programmes tout faits ne peuvent pas être supprimés.');
    run(db, 'DELETE FROM programs WHERE id = ?', id);
    return reply.status(204).send();
  });

  app.post('/api/programs/:id/duplicate', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const p = requireProgram(db, id);
    const now = app.deps.now().toISOString();
    const { lastInsertRowid } = run(
      db,
      `INSERT INTO programs (name, description, source, builtin_key, days_per_week, level, goal, days, active,
         next_day_index, created_at, updated_at) VALUES (?, ?, 'custom', NULL, ?, ?, ?, ?, 0, 0, ?, ?)`,
      `${p.name} (copie)`.slice(0, 100),
      p.description,
      p.days_per_week,
      p.level,
      p.goal,
      p.days,
      now,
      now,
    );
    return reply.status(201).send(rowToProgram(requireProgram(db, lastInsertRowid)));
  });

  app.post('/api/programs/:id/activate', async (request): Promise<Program> => {
    const { id } = idParamSchema.parse(request.params);
    const current = requireProgram(db, id);
    const now = app.deps.now().toISOString();
    // Réactiver le programme déjà actif ne remet pas la rotation à zéro (double tap, rejeu).
    if (current.active === 1) return rowToProgram(current);
    transaction(db, () => {
      run(db, 'UPDATE programs SET active = 0 WHERE active = 1 AND id <> ?', id);
      run(db, 'UPDATE programs SET active = 1, next_day_index = 0, updated_at = ? WHERE id = ?', now, id);
    });
    return rowToProgram(requireProgram(db, id));
  });

  app.post('/api/programs/:id/deactivate', async (request): Promise<Program> => {
    const { id } = idParamSchema.parse(request.params);
    requireProgram(db, id);
    run(db, 'UPDATE programs SET active = 0, updated_at = ? WHERE id = ?', app.deps.now().toISOString(), id);
    return rowToProgram(requireProgram(db, id));
  });
}
