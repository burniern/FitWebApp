import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Exercise, ExerciseHistoryPage, ExerciseMeta, ExerciseProgress, ExerciseSummary, LastPerformance } from '../../../shared/types';
import { run } from '../db/index';
import { notFound } from '../errors';
import { userIdOf } from '../plugins/auth';
import { requireEquipment } from '../services/coach';
import { exerciseLabels, exerciseMeta } from '../services/exerciseLabels';
import {
  displayName,
  getExerciseRow,
  indexExercise,
  rowToExercise,
  rowToSummary,
  searchExercises,
  sortName,
  type ExerciseRow,
} from '../services/exercises';
import { userLocale } from '../services/preferences';
import { dateTimeSchema, exerciseIdSchema } from '../services/trainingSchemas';
import { exerciseHistory, exerciseProgress, lastPerformance } from '../services/workouts';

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
/** ?equipment_id= (phase 11) : équipement de l'utilisateur (sinon 404). */
const equipmentQuery = z.object({
  equipment_id: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.coerce.number({ error: 'Équipement invalide.' }).int('Équipement invalide.').positive('Équipement invalide.').optional(),
  ),
});

/** ?equipment_id=&limit=&before= (historique série par série, phase 11). */
const historyQuery = z.strictObject({
  equipment_id: equipmentQuery.shape.equipment_id,
  limit: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.coerce.number({ error: 'Limite invalide.' }).int('Limite invalide.').min(1, 'Limite : minimum 1.').max(50, 'Limite : maximum 50.').optional().default(10),
  ),
  before: z.preprocess((v) => (v === '' ? undefined : v), dateTimeSchema.optional()),
});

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
    const userId = userIdOf(request);
    const lang = userLocale(app.deps.db, userId);
    return searchExercises(app.deps.db, userId, { ...q, lang }).map((r) => rowToSummary(r, dataDir(), lang));
  });

  app.get('/api/exercises/meta', async (request): Promise<ExerciseMeta> =>
    exerciseMeta(userLocale(app.deps.db, userIdOf(request))),
  );

  app.get('/api/exercises/:id', async (request): Promise<Exercise> => {
    const { id } = idParam.parse(request.params);
    const userId = userIdOf(request);
    return rowToExercise(requireExercise(userId, id), dataDir(), userLocale(app.deps.db, userId));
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
    return reply.status(201).send(rowToExercise(requireExercise(userId, id), dataDir(), userLocale(app.deps.db, userId)));
  });

  app.get('/api/exercises/:id/last', async (request, reply) => {
    const { id } = idParam.parse(request.params);
    const userId = userIdOf(request);
    requireExercise(userId, id);
    const { equipment_id } = equipmentQuery.parse(request.query ?? {});
    if (equipment_id !== undefined) requireEquipment(app.deps.db, userId, equipment_id);
    const last: LastPerformance | null = lastPerformance(app.deps.db, userId, id, equipment_id);
    return reply.type('application/json; charset=utf-8').send(JSON.stringify(last));
  });

  app.get('/api/exercises/:id/progress', async (request): Promise<ExerciseProgress> => {
    const { id } = idParam.parse(request.params);
    const userId = userIdOf(request);
    const row = requireExercise(userId, id);
    const { equipment_id } = equipmentQuery.parse(request.query ?? {});
    if (equipment_id !== undefined) requireEquipment(app.deps.db, userId, equipment_id);
    return exerciseProgress(app.deps.db, userId, id, displayName(row, userLocale(app.deps.db, userId)), equipment_id);
  });

  app.get('/api/exercises/:id/history', async (request): Promise<ExerciseHistoryPage> => {
    const { id } = idParam.parse(request.params);
    const userId = userIdOf(request);
    requireExercise(userId, id);
    const q = historyQuery.parse(request.query ?? {});
    if (q.equipment_id !== undefined) requireEquipment(app.deps.db, userId, q.equipment_id);
    return exerciseHistory(app.deps.db, userId, id, { equipmentId: q.equipment_id, limit: q.limit, before: q.before });
  });
}
