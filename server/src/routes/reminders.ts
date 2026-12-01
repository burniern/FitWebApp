import type { FastifyInstance } from 'fastify';
import type { Reminder } from '../../../shared/types';
import { notFound } from '../errors';
import { userIdOf } from '../plugins/auth';
import { idParamSchema } from '../services/dates';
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

  app.get('/api/reminders', async (request): Promise<Reminder[]> => listReminders(db, userIdOf(request)));

  app.post('/api/reminders', async (request, reply) => {
    const input = reminderInputSchema.parse(request.body);
    const created = createReminder(db, userIdOf(request), input, localClock(app.deps.now(), config.tz));
    return reply.status(201).send(created);
  });

  app.put('/api/reminders/:id', async (request): Promise<Reminder> => {
    const { id } = idParamSchema.parse(request.params);
    const input = reminderInputSchema.parse(request.body);
    const updated = updateReminder(db, userIdOf(request), id, input, localClock(app.deps.now(), config.tz));
    if (!updated) throw notFound(NOT_FOUND_MSG);
    return updated;
  });

  app.delete('/api/reminders/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    if (!deleteReminder(db, userIdOf(request), id)) throw notFound(NOT_FOUND_MSG);
    return reply.status(204).send();
  });
}
