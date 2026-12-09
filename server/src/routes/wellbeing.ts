/**
 * Bien-être et tension artérielle (phase 21, voir shared/types.ts « Santé et données »).
 * Routes de session uniquement (les Raccourcis iPhone passent par routes/shortcuts.ts) ; toutes filtrées par
 * l'utilisateur de la session, mesure d'autrui → 404. Aucune interprétation médicale n'est produite.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { localDateOf } from '../../../shared/health';
import type { BloodPressureEntry, WellbeingDay, WellbeingSettings } from '../../../shared/types';
import { badRequest } from '../errors';
import { userIdOf } from '../plugins/auth';
import { addDaysIso, idParamSchema, isoDateSchema, localDate } from '../services/dates';
import { userTimeZone } from '../services/preferences';
import {
  DIASTOLIC_BELOW_SYSTOLIC,
  deleteBloodPressure,
  diastolicSchema,
  getWellbeingSettings,
  listBloodPressure,
  listWellbeingDays,
  pulseSchema,
  saveWellbeingSettings,
  systolicSchema,
  upsertBloodPressure,
  upsertWellbeingDay,
  wellbeingFieldsShape,
} from '../services/wellbeing';

export const MAX_RANGE_DAYS = 366;

const settingsSchema = z
  .object({
    enabled: z.boolean({ error: 'Suivi bien-être : booléen attendu.' }),
    vitals_enabled: z.boolean({ error: 'Tension et pouls : booléen attendu.' }),
    today_card: z.boolean({ error: 'Carte Aujourd’hui : booléen attendu.' }),
  })
  .strict();

const noteSchema = z
  .string({ error: 'Note : texte attendu.' })
  .trim()
  .max(200, 'La note ne doit pas dépasser 200 caractères.')
  .refine((s) => !/[<>\p{Cc}]/u.test(s), 'Note : caractères < > et caractères de contrôle interdits.')
  .nullable()
  .optional()
  .transform((v) => (v ? v : null));

/** Plage de dates (défaut : 30 derniers jours), 366 jours au plus. */
function rangeOf(query: unknown, today: string): { from: string; to: string } {
  const parsed = z
    .object({ from: isoDateSchema.optional(), to: isoDateSchema.optional() })
    .strict()
    .safeParse(query ?? {});
  if (!parsed.success) throw badRequest(parsed.error.issues[0]?.message ?? 'Paramètres invalides.');
  const to = parsed.data.to ?? today;
  const from = parsed.data.from ?? addDaysIso(to, -29);
  if (from > to) throw badRequest('La date de début doit précéder la date de fin.');
  if ((Date.parse(to) - Date.parse(from)) / 86_400_000 + 1 > MAX_RANGE_DAYS) {
    throw badRequest(`Période trop longue (${MAX_RANGE_DAYS} jours au maximum).`);
  }
  return { from, to };
}

export async function wellbeingRoutes(app: FastifyInstance): Promise<void> {
  const tzOf = (request: FastifyRequest) => userTimeZone(app.deps.db, userIdOf(request), app.deps.config.tz);
  const today = (request: FastifyRequest) => localDate(app.deps.now(), tzOf(request));
  const nowIso = () => app.deps.now().toISOString();

  app.get('/api/wellbeing/settings', async (request): Promise<WellbeingSettings> => getWellbeingSettings(app.deps.db, userIdOf(request)));

  app.put('/api/wellbeing/settings', async (request): Promise<WellbeingSettings> => {
    const input = settingsSchema.parse(request.body ?? {});
    return saveWellbeingSettings(app.deps.db, userIdOf(request), input, nowIso());
  });

  app.get('/api/wellbeing', async (request): Promise<WellbeingDay[]> => {
    const { from, to } = rangeOf(request.query, today(request));
    return listWellbeingDays(app.deps.db, userIdOf(request), from, to);
  });

  app.put('/api/wellbeing/day', async (request): Promise<WellbeingDay | null> => {
    const limit = addDaysIso(today(request), 1);
    const input = z
      .object({
        date: isoDateSchema.refine((d) => d <= limit, 'La date ne peut pas être dans le futur.'),
        ...wellbeingFieldsShape,
      })
      .strict()
      .refine((v) => Object.keys(v).length > 1, { message: 'Aucune mesure fournie.' })
      .parse(request.body ?? {});
    const { date, ...patch } = input;
    return upsertWellbeingDay(app.deps.db, userIdOf(request), date, patch, nowIso());
  });

  app.get('/api/blood-pressure', async (request): Promise<BloodPressureEntry[]> => {
    const { from, to } = rangeOf(request.query, today(request));
    return listBloodPressure(app.deps.db, userIdOf(request), from, to);
  });

  app.post('/api/blood-pressure', async (request, reply) => {
    const tz = tzOf(request);
    const nowMs = app.deps.now().getTime();
    const input = z
      .object({
        measured_at: z.iso
          .datetime({ offset: true, error: 'Date et heure de la mesure invalides.' })
          .refine((s) => Date.parse(s) <= nowMs + 5 * 60_000, 'La mesure ne peut pas être dans le futur.')
          .refine((s) => Date.parse(s) >= Date.parse('2000-01-01T00:00:00Z'), 'Date de mesure trop ancienne.'),
        systolic: systolicSchema,
        diastolic: diastolicSchema,
        pulse: pulseSchema.nullable().optional(),
        note: noteSchema,
      })
      .strict()
      .refine((v) => v.diastolic < v.systolic, { message: DIASTOLIC_BELOW_SYSTOLIC, path: ['diastolic'] })
      .parse(request.body ?? {});
    const at = new Date(Math.floor(Date.parse(input.measured_at) / 60_000) * 60_000).toISOString();
    const entry = upsertBloodPressure(
      app.deps.db,
      userIdOf(request),
      {
        measured_at: at,
        date: localDateOf(at, tz),
        systolic: input.systolic,
        diastolic: input.diastolic,
        pulse: input.pulse ?? null,
        note: input.note ?? null,
      },
      nowIso(),
    );
    return reply.status(201).send(entry);
  });

  app.delete('/api/blood-pressure/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    deleteBloodPressure(app.deps.db, userIdOf(request), id);
    return reply.status(204).send();
  });
}
