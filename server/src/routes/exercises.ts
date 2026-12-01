import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Exercise, ExerciseMeta, ExerciseProgress, ExerciseSummary, LastPerformance } from '../../../shared/types';
import { run } from '../db/index';
import { notFound } from '../errors';
import { userIdOf } from '../plugins/auth';
import { aiQuotaDeps, withAiQuota } from '../services/aiQuota';
import { aiDisabled } from '../services/claude';
import { translateInstructions } from '../services/aiTraining';
import { exerciseLabels, exerciseMeta } from '../services/exerciseLabels';
import {
  displayName,
  getExerciseRow,
  indexExercise,
  parseStringArray,
  rowToExercise,
  rowToSummary,
  searchExercises,
  sortName,
  type ExerciseRow,
} from '../services/exercises';
import { exerciseIdSchema } from '../services/trainingSchemas';
import { exerciseProgress, lastPerformance } from '../services/workouts';

const keyOf = (dict: () => Record<string, string>, what: string) =>
  z
    .string()
    .trim()
    .refine((v) => v in dict(), `${what} inconnu.`);

const muscleKey = keyOf(() => exerciseLabels().muscles, 'Muscle');
const equipmentKey = keyOf(() => exerciseLabels().equipment, 'Matériel');
const categoryKey = keyOf(() => exerciseLabels().categories, 'Catégorie');

const emptyToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);

const listQuerySchema = z.object({
  q: z.preprocess(emptyToUndefined, z.string().trim().max(100, 'Texte de recherche trop long (100 caractères au maximum).').optional()),
  muscle: z.preprocess(emptyToUndefined, muscleKey.optional()),
  equipment: z.preprocess(emptyToUndefined, equipmentKey.optional()),
  category: z.preprocess(emptyToUndefined, categoryKey.optional()),
  limit: z.coerce.number({ error: 'Limite invalide.' }).int('Limite invalide.').min(1, 'Limite : minimum 1.').max(200, 'Limite : maximum 200.').optional().default(50),
  offset: z.coerce.number({ error: 'Décalage invalide.' }).int('Décalage invalide.').min(0, 'Décalage invalide.').max(100_000, 'Décalage invalide.').optional().default(0),
});

const idParam = z.object({ id: exerciseIdSchema });

const exerciseInputSchema = z.object({
  name: z.string({ error: 'Nom obligatoire.' }).trim().min(1, 'Nom obligatoire.').max(100, 'Nom trop long (100 caractères au maximum).'),
  equipment: equipmentKey.nullable(),
  primary_muscles: z.array(muscleKey, { error: 'Muscles principaux obligatoires.' }).min(1, 'Indiquez au moins un muscle principal.').max(10),
  secondary_muscles: z.array(muscleKey).max(10).optional().default([]),
  category: categoryKey.optional().default('strength'),
  instructions: z
    .array(z.string().trim().min(1, 'Consigne vide.').max(1000, 'Consigne trop longue.'))
    .max(20, '20 consignes au maximum.')
    .optional()
    .default([]),
});

export async function exerciseRoutes(app: FastifyInstance): Promise<void> {
  const dataDir = () => app.deps.config.dataDir;
  /** Exercice du catalogue ou exercice personnalisé de l'utilisateur ; 404 sinon (exercice d'autrui compris). */
  const requireExercise = (userId: number, id: string): ExerciseRow => {
    const row = getExerciseRow(app.deps.db, userId, id);
    if (!row) throw notFound('Exercice introuvable.');
    return row;
  };

  app.get('/api/exercises', async (request): Promise<ExerciseSummary[]> => {
    const q = listQuerySchema.parse(request.query ?? {});
    return searchExercises(app.deps.db, userIdOf(request), q).map((r) => rowToSummary(r, dataDir()));
  });

  app.get('/api/exercises/meta', async (): Promise<ExerciseMeta> => exerciseMeta());

  app.get('/api/exercises/:id', async (request): Promise<Exercise> => {
    const { id } = idParam.parse(request.params);
    return rowToExercise(requireExercise(userIdOf(request), id), dataDir());
  });

  app.post('/api/exercises', async (request, reply) => {
    const input = exerciseInputSchema.parse(request.body);
    const userId = userIdOf(request);
    const id = `custom-${randomUUID().replaceAll('-', '').slice(0, 12)}`;
    const muscles = [...new Set(input.primary_muscles)];
    const secondary = [...new Set(input.secondary_muscles)].filter((m) => !muscles.includes(m));
    const row = {
      id,
      name_fr: input.name,
      name_en: input.name,
      primary_muscles: JSON.stringify(muscles),
      secondary_muscles: JSON.stringify(secondary),
    };
    run(
      app.deps.db,
      `INSERT INTO exercises (id, user_id, name_en, name_fr, category, level, force, mechanic, equipment, primary_muscles,
         secondary_muscles, instructions_en, instructions_fr, images, custom, sort_name)
       VALUES (?, ?, ?, ?, ?, 'beginner', NULL, NULL, ?, ?, ?, '[]', ?, '[]', 1, ?)`,
      id,
      userId,
      input.name,
      input.name,
      input.category,
      input.equipment,
      row.primary_muscles,
      row.secondary_muscles,
      input.instructions.length ? JSON.stringify(input.instructions) : null,
      sortName(input.name),
    );
    indexExercise(app.deps.db, row);
    return reply.status(201).send(rowToExercise(requireExercise(userId, id), dataDir()));
  });

  app.get('/api/exercises/:id/last', async (request, reply) => {
    const { id } = idParam.parse(request.params);
    const userId = userIdOf(request);
    requireExercise(userId, id);
    const last: LastPerformance | null = lastPerformance(app.deps.db, userId, id);
    return reply.type('application/json; charset=utf-8').send(JSON.stringify(last));
  });

  app.get('/api/exercises/:id/progress', async (request): Promise<ExerciseProgress> => {
    const { id } = idParam.parse(request.params);
    const userId = userIdOf(request);
    const row = requireExercise(userId, id);
    return exerciseProgress(app.deps.db, userId, id, displayName(row));
  });

  app.post('/api/exercises/:id/translate', async (request): Promise<Exercise> => {
    const { id } = idParam.parse(request.params);
    const userId = userIdOf(request);
    // Catalogue (traduction mise en cache pour tous) ou exercice personnalisé de l'utilisateur uniquement.
    const row = requireExercise(userId, id);
    const en = parseStringArray(row.instructions_en);
    // Idempotent : déjà traduit (ou consignes saisies en français), ou rien à traduire.
    if (row.instructions_fr !== null || en.length === 0) return rowToExercise(row, dataDir());
    if (!app.deps.claude) throw aiDisabled();
    const claude = app.deps.claude;
    const fr = await withAiQuota(aiQuotaDeps(app.deps), userId, () =>
      translateInstructions(
        { claude, db: app.deps.db, userId, model: app.deps.config.claudeModel, now: app.deps.now },
        row.name_en,
        en,
      ),
    );
    run(
      app.deps.db,
      'UPDATE exercises SET instructions_fr = ? WHERE id = ? AND instructions_fr IS NULL AND (user_id IS NULL OR user_id = ?)',
      JSON.stringify(fr),
      id,
      userId,
    );
    return rowToExercise(requireExercise(userId, id), dataDir());
  });
}
