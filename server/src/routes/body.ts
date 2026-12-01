import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Measurement, WeightEntry } from '../../../shared/types';
import { all, get, run } from '../db/index';
import { badRequest, notFound } from '../errors';
import { idParamSchema, isoDateSchema, localDate } from '../services/dates';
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
  const today = () => localDate(app.deps.now(), app.deps.config.tz);

  function rangeWhere(query: unknown): { where: string; params: string[] } {
    const parsed = rangeSchema.safeParse(query ?? {});
    if (!parsed.success) {
      throw badRequest(parsed.error.issues[0]?.message ?? 'Paramètres invalides.');
    }
    const clauses: string[] = [];
    const params: string[] = [];
    if (parsed.data.from) {
      clauses.push('date >= ?');
      params.push(parsed.data.from);
    }
    if (parsed.data.to) {
      clauses.push('date <= ?');
      params.push(parsed.data.to);
    }
    return { where: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', params };
  }

  // ───────── Pesées ─────────

  app.get('/api/weights', async (request): Promise<WeightEntry[]> => {
    const { where, params } = rangeWhere(request.query);
    return all<WeightEntry>(app.deps.db, `SELECT id, date, weight_kg, note FROM weights ${where} ORDER BY date ASC`, ...params);
  });

  app.post('/api/weights', async (request): Promise<WeightEntry> => {
    const input = weightSchema(today()).parse(request.body ?? {});
    return upsertWeight(app.deps.db, input.date, input.weight_kg, input.note);
  });

  app.delete('/api/weights/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const { changes } = run(app.deps.db, 'DELETE FROM weights WHERE id = ?', id);
    if (changes === 0) throw notFound('Pesée introuvable.');
    return reply.status(204).send();
  });

  // ───────── Mensurations ─────────

  app.get('/api/measurements', async (request): Promise<Measurement[]> => {
    const { where, params } = rangeWhere(request.query);
    return all<Measurement>(app.deps.db, `SELECT ${MEASURE_COLUMNS} FROM measurements ${where} ORDER BY date ASC`, ...params);
  });

  app.post('/api/measurements', async (request): Promise<Measurement> => {
    const input = measurementSchema(today()).parse(request.body ?? {});
    const values = MEASURE_KEYS.map((k) => input[k] ?? null);
    run(
      app.deps.db,
      `INSERT INTO measurements (date, ${MEASURE_KEYS.join(', ')}) VALUES (?, ${MEASURE_KEYS.map(() => '?').join(', ')})
       ON CONFLICT(date) DO UPDATE SET ${MEASURE_KEYS.map((k) => `${k} = excluded.${k}`).join(', ')}`,
      input.date,
      ...values,
    );
    return get<Measurement>(app.deps.db, `SELECT ${MEASURE_COLUMNS} FROM measurements WHERE date = ?`, input.date)!;
  });

  app.delete('/api/measurements/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const { changes } = run(app.deps.db, 'DELETE FROM measurements WHERE id = ?', id);
    if (changes === 0) throw notFound('Mensuration introuvable.');
    return reply.status(204).send();
  });
}
