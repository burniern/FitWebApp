import type { FastifyInstance } from 'fastify';
import type { AppLocale, Program } from '../../../shared/types';
import { run, transaction, type Db } from '../db/index';
import { badRequest, notFound } from '../errors';
import { userIdOf } from '../plugins/auth';
import { userLocale } from '../services/preferences';
import { idParamSchema } from '../services/dates';
import { assertExercisesExist } from '../services/exercises';
import {
  activateProgram,
  clampProgramState,
  deactivateProgram,
  getProgramRow,
  listPrograms,
  localizeProgramTexts,
  parseDays,
  rowToProgram,
  storedDays,
  type ProgramRow,
} from '../services/programs';
import { programInputSchema, type ProgramInputParsed } from '../services/trainingSchemas';

const BUILTIN_READONLY =
  'Les programmes tout faits ne sont pas modifiables : dupliquez-le pour obtenir une copie personnalisable.';

/** Suffixe du nom d'un programme dupliqué, dans la langue du compte. */
const COPY_SUFFIX: Readonly<Record<AppLocale, string>> = { fr: 'copie', de: 'Kopie', it: 'copia', en: 'copy' };

/** Programme tout fait ou de l'utilisateur ; 404 sinon (programme d'autrui compris). */
function requireProgram(db: Db, userId: number, id: number): ProgramRow {
  const row = getProgramRow(db, userId, id);
  if (!row) throw notFound('Programme introuvable.');
  return row;
}

function validate(db: Db, userId: number, input: ProgramInputParsed): void {
  assertExercisesExist(db, userId, input.days.flatMap((d) => d.exercises.map((e) => e.exercise_id)));
}

export async function programRoutes(app: FastifyInstance): Promise<void> {
  const { db } = app.deps;

  app.get('/api/programs', async (request): Promise<Program[]> => listPrograms(db, userIdOf(request)));

  app.get('/api/programs/:id', async (request): Promise<Program> => {
    const { id } = idParamSchema.parse(request.params);
    return rowToProgram(requireProgram(db, userIdOf(request), id), userLocale(db, userIdOf(request)));
  });

  app.post('/api/programs', async (request, reply) => {
    const input = programInputSchema.parse(request.body);
    const userId = userIdOf(request);
    validate(db, userId, input);
    const now = app.deps.now().toISOString();
    const { lastInsertRowid } = run(
      db,
      `INSERT INTO programs (user_id, name, description, source, builtin_key, days_per_week, level, goal, days,
         created_at, updated_at) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)`,
      userId,
      input.name,
      input.description,
      input.source,
      input.days_per_week,
      input.level,
      input.goal,
      JSON.stringify(storedDays(input.days)),
      now,
      now,
    );
    return reply.status(201).send(rowToProgram(requireProgram(db, userId, lastInsertRowid), userLocale(db, userId)));
  });

  app.put('/api/programs/:id', async (request): Promise<Program> => {
    const { id } = idParamSchema.parse(request.params);
    const userId = userIdOf(request);
    const existing = requireProgram(db, userId, id);
    if (existing.source === 'builtin') throw badRequest(BUILTIN_READONLY);
    const input = programInputSchema.parse(request.body);
    validate(db, userId, input);
    transaction(db, () => {
      run(
        db,
        `UPDATE programs SET name = ?, description = ?, days_per_week = ?, level = ?, goal = ?, days = ?, updated_at = ?
          WHERE id = ? AND user_id = ?`,
        input.name,
        input.description,
        input.days_per_week,
        input.level,
        input.goal,
        JSON.stringify(storedDays(input.days)),
        app.deps.now().toISOString(),
        id,
        userId,
      );
      clampProgramState(db, id, input.days.length);
    });
    return rowToProgram(requireProgram(db, userId, id), userLocale(db, userId));
  });

  app.delete('/api/programs/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const userId = userIdOf(request);
    const existing = requireProgram(db, userId, id);
    if (existing.source === 'builtin') throw badRequest('Les programmes tout faits ne peuvent pas être supprimés.');
    run(db, 'DELETE FROM programs WHERE id = ? AND user_id = ?', id, userId);
    return reply.status(204).send();
  });

  app.post('/api/programs/:id/duplicate', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const userId = userIdOf(request);
    const p = requireProgram(db, userId, id);
    const now = app.deps.now().toISOString();
    // La copie (personnelle, plus retraduite ensuite) reprend les textes affichés dans la langue du compte.
    const lang = userLocale(db, userId);
    const texts = localizeProgramTexts(p, parseDays(p.days), lang);
    const { lastInsertRowid } = run(
      db,
      `INSERT INTO programs (user_id, name, description, source, builtin_key, days_per_week, level, goal, days,
         created_at, updated_at, gentle, home) VALUES (?, ?, ?, 'custom', NULL, ?, ?, ?, ?, ?, ?, ?, ?)`,
      userId,
      `${texts.name} (${COPY_SUFFIX[lang]})`.slice(0, 100),
      texts.description,
      p.days_per_week,
      p.level,
      p.goal,
      JSON.stringify(texts.days),
      now,
      now,
      p.gentle ? 1 : 0,
      p.home ? 1 : 0,
    );
    return reply.status(201).send(rowToProgram(requireProgram(db, userId, lastInsertRowid), lang));
  });

  app.post('/api/programs/:id/activate', async (request): Promise<Program> => {
    const { id } = idParamSchema.parse(request.params);
    const userId = userIdOf(request);
    const current = requireProgram(db, userId, id);
    // Réactiver le programme déjà actif ne remet pas la rotation à zéro (double tap, rejeu).
    if (current.active === 1) return rowToProgram(current, userLocale(db, userId));
    activateProgram(db, userId, id, app.deps.now().toISOString());
    return rowToProgram(requireProgram(db, userId, id), userLocale(db, userId));
  });

  app.post('/api/programs/:id/deactivate', async (request): Promise<Program> => {
    const { id } = idParamSchema.parse(request.params);
    const userId = userIdOf(request);
    requireProgram(db, userId, id);
    deactivateProgram(db, userId, id, app.deps.now().toISOString());
    return rowToProgram(requireProgram(db, userId, id), userLocale(db, userId));
  });
}
