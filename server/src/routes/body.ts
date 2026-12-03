import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Measurement, WeightEntry } from '../../../shared/types';
import { all, get, run } from '../db/index';
import { badRequest, notFound } from '../errors';
import { userIdOf } from '../plugins/auth';
import { idParamSchema, isoDateSchema, localDate } from '../services/dates';
import { userTimeZone } from '../services/preferences';
import { upsertWeight } from '../services/profile';

const MEASURE_KEYS = ['waist_cm', 'hips_cm', 'chest_cm', 'arm_cm', 'thigh_cm', 'neck_cm', 'body_fat_pct'] as const;
const MEASURE_LABELS: Record<(typeof MEASURE_KEYS)[number], string> = {
  waist_cm: 'Tour de taille',
  hips_cm: 'Tour de hanches',
  chest_cm: 'Tour de poitrine',
  arm_cm: 'Tour de bras',
  thigh_cm: 'Tour de cuisse',
  neck_cm: 'Tour de cou',
  body_fat_pct: 'Masse grasse',
};

const bounded = (label: string, min: number, max: number, unit: string) =>
  z
    .number({ error: `${label} : nombre attendu.` })
    .refine(Number.isFinite, `${label} : nombre attendu.`)
    .min(min, `${label} : minimum ${min} ${unit}.`)
    .max(max, `${label} : maximum ${max} ${unit}.`);

const cm = (key: (typeof MEASURE_KEYS)[number]) => bounded(MEASURE_LABELS[key], 10, 300, 'cm').nullable().optional();

function notInFuture(today: string) {
  return isoDateSchema.refine((d) => d <= today, 'La date ne peut pas être dans le futur.');
}

function weightSchema(today: string) {
  return z.object({
    date: notInFuture(today),
    weight_kg: bounded('Poids', 30, 300, 'kg'),
    note: z
      .string({ error: 'Note : texte attendu.' })
      .trim()
      .max(200, 'La note ne doit pas dépasser 200 caractères.')
      .nullable()
      .optional()
      .transform((v) => (v ? v : null)),
  });
}

function measurementSchema(today: string) {
  return z
    .object({
      date: notInFuture(today),
      waist_cm: cm('waist_cm'),
      hips_cm: cm('hips_cm'),
      chest_cm: cm('chest_cm'),
      arm_cm: cm('arm_cm'),
      thigh_cm: cm('thigh_cm'),
      neck_cm: cm('neck_cm'),
      body_fat_pct: bounded(MEASURE_LABELS.body_fat_pct, 2, 70, '%').nullable().optional(),
    })
    .refine((v) => MEASURE_KEYS.some((k) => v[k] !== null && v[k] !== undefined), {
      message: 'Renseignez au moins une mensuration.',
    });
}

const rangeSchema = z
  .object({ from: isoDateSchema.optional(), to: isoDateSchema.optional() })
  .refine((v) => !v.from || !v.to || v.from <= v.to, { message: 'La date de début doit précéder la date de fin.' });

const MEASURE_COLUMNS = `id, date, ${MEASURE_KEYS.join(', ')}`;

export async function bodyRoutes(app: FastifyInstance): Promise<void> {
  /** Date du jour dans le fuseau de l'utilisateur. */
  const today = (request: FastifyRequest) => localDate(app.deps.now(), userTimeZone(app.deps.db, userIdOf(request), app.deps.config.tz));

  /** Clause WHERE : utilisateur courant, puis bornes de dates facultatives. */
  function rangeWhere(userId: number, query: unknown): { where: string; params: Array<string | number> } {
    const parsed = rangeSchema.safeParse(query ?? {});
    if (!parsed.success) {
      throw badRequest(parsed.error.issues[0]?.message ?? 'Paramètres invalides.');
    }
    const clauses: string[] = ['user_id = ?'];
    const params: Array<string | number> = [userId];
    if (parsed.data.from) {
      clauses.push('date >= ?');
      params.push(parsed.data.from);
    }
    if (parsed.data.to) {
      clauses.push('date <= ?');
      params.push(parsed.data.to);
    }
    return { where: `WHERE ${clauses.join(' AND ')}`, params };
  }

  // ───────── Pesées ─────────

  app.get('/api/weights', async (request): Promise<WeightEntry[]> => {
    const { where, params } = rangeWhere(userIdOf(request), request.query);
    return all<WeightEntry>(app.deps.db, `SELECT id, date, weight_kg, note FROM weights ${where} ORDER BY date ASC`, ...params);
  });

  app.post('/api/weights', async (request): Promise<WeightEntry> => {
    const input = weightSchema(today(request)).parse(request.body ?? {});
    return upsertWeight(app.deps.db, userIdOf(request), input.date, input.weight_kg, input.note);
  });

  app.delete('/api/weights/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const { changes } = run(app.deps.db, 'DELETE FROM weights WHERE id = ? AND user_id = ?', id, userIdOf(request));
    if (changes === 0) throw notFound('Pesée introuvable.');
    return reply.status(204).send();
  });

  // ───────── Mensurations ─────────

  app.get('/api/measurements', async (request): Promise<Measurement[]> => {
    const { where, params } = rangeWhere(userIdOf(request), request.query);
    return all<Measurement>(app.deps.db, `SELECT ${MEASURE_COLUMNS} FROM measurements ${where} ORDER BY date ASC`, ...params);
  });

  app.post('/api/measurements', async (request): Promise<Measurement> => {
    const input = measurementSchema(today(request)).parse(request.body ?? {});
    const values = MEASURE_KEYS.map((k) => input[k] ?? null);
    const userId = userIdOf(request);
    run(
      app.deps.db,
      `INSERT INTO measurements (user_id, date, ${MEASURE_KEYS.join(', ')})
       VALUES (?, ?, ${MEASURE_KEYS.map(() => '?').join(', ')})
       ON CONFLICT(user_id, date) DO UPDATE SET ${MEASURE_KEYS.map((k) => `${k} = excluded.${k}`).join(', ')}`,
      userId,
      input.date,
      ...values,
    );
    return get<Measurement>(
      app.deps.db,
      `SELECT ${MEASURE_COLUMNS} FROM measurements WHERE user_id = ? AND date = ?`,
      userId,
      input.date,
    )!;
  });

  app.delete('/api/measurements/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const { changes } = run(app.deps.db, 'DELETE FROM measurements WHERE id = ? AND user_id = ?', id, userIdOf(request));
    if (changes === 0) throw notFound('Mensuration introuvable.');
    return reply.status(204).send();
  });
}
