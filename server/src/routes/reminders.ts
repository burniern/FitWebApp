import type { FastifyInstance } from 'fastify';
import type { Reminder } from '../../../shared/types';
import { notFound } from '../errors';
import { userIdOf } from '../plugins/auth';
import { idParamSchema } from '../services/dates';
import { userTimeZone } from '../services/preferences';
import {
  createReminder,
  deleteReminder,
  listReminders,
  localClock,
  reminderInputSchema,
  updateReminder,
} from '../services/reminders';

const NOT_FOUND_MSG = 'Rappel introuvable.';

/** Rappels (repas, eau, séance, personnalisés) envoyés par le planificateur Web Push. */
export async function reminderRoutes(app: FastifyInstance): Promise<void> {
  const { db, config } = app.deps;
  /** Heure locale du compte (fuseau des préférences). */
  const clockOf = (userId: number) => localClock(app.deps.now(), userTimeZone(db, userId, config.tz));

  app.get('/api/reminders', async (request): Promise<Reminder[]> => listReminders(db, userIdOf(request)));

  app.post('/api/reminders', async (request, reply) => {
    const input = reminderInputSchema.parse(request.body);
    const userId = userIdOf(request);
    const created = createReminder(db, userId, input, clockOf(userId));
    return reply.status(201).send(created);
  });

  app.put('/api/reminders/:id', async (request): Promise<Reminder> => {
    const { id } = idParamSchema.parse(request.params);
    const input = reminderInputSchema.parse(request.body);
    const userId = userIdOf(request);
    const updated = updateReminder(db, userId, id, input, clockOf(userId));
    if (!updated) throw notFound(NOT_FOUND_MSG);
    return updated;
  });

  app.delete('/api/reminders/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    if (!deleteReminder(db, userIdOf(request), id)) throw notFound(NOT_FOUND_MSG);
    return reply.status(204).send();
  });
}
