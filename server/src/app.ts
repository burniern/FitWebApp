import fastifyCookie from '@fastify/cookie';
import fastifyMultipart from '@fastify/multipart';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { z } from 'zod';
import type { Config } from './config';
import type { Db } from './db/index';
import { registerAuth } from './plugins/auth';
import { registerErrorHandler } from './plugins/errors';
import { registerSecurityHeaders } from './plugins/security';
import { registerStatic } from './plugins/static';
import { aiRoutes } from './routes/ai';
import { authRoutes } from './routes/auth';
import { bodyRoutes } from './routes/body';
import { dashboardRoutes } from './routes/dashboard';
import { diaryRoutes } from './routes/diary';
import { exerciseRoutes } from './routes/exercises';
import { foodRoutes } from './routes/foods';
import { healthRoutes } from './routes/health';
import { mealRoutes } from './routes/meals';
import { profileRoutes } from './routes/profile';
import { programRoutes } from './routes/programs';
import { pushRoutes } from './routes/push';
import { reminderRoutes } from './routes/reminders';
import { templateRoutes } from './routes/templates';
import { workoutRoutes } from './routes/workouts';
import type { AppDeps, ClaudeClient, ExerciseImagesStatus, FetchFn, PushSender } from './types';

// Messages d'erreur zod en français.
z.config(z.locales.fr());

export interface BuildAppOptions {
  config: Config;
  db: Db;
  claude?: ClaudeClient | null;
  fetch?: FetchFn;
  push?: PushSender | null;
  now?: () => Date;
  /** État du téléchargement des images d'exercices (null : aucun téléchargement). */
  exerciseImages?: ExerciseImagesStatus | null;
  logger?: FastifyServerOptions['logger'];
}

/** Construit l'instance Fastify (testable via app.inject). Toutes les dépendances sont injectées. */
export async function buildApp(opts: BuildAppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: opts.logger ?? false,
    trustProxy: true,
    bodyLimit: 2 * 1024 * 1024,
    routerOptions: { ignoreTrailingSlash: true },
  });

  const deps: AppDeps = {
    config: opts.config,
    db: opts.db,
    claude: opts.claude ?? null,
    fetch: opts.fetch ?? globalThis.fetch.bind(globalThis),
    push: opts.push ?? null,
    now: opts.now ?? (() => new Date()),
    exerciseImages: opts.exerciseImages ?? null,
  };
  app.decorate('deps', deps);

  registerErrorHandler(app);
  registerSecurityHeaders(app);
  await app.register(fastifyCookie);
  await app.register(fastifyMultipart, { limits: { fileSize: 4 * 1024 * 1024, files: 1, fields: 10 } });
  registerAuth(app);

  await app.register(healthRoutes);
  await app.register(authRoutes);
  await app.register(profileRoutes);
  await app.register(bodyRoutes);
  await app.register(foodRoutes);
  await app.register(diaryRoutes);
  await app.register(mealRoutes);
  await app.register(aiRoutes);
  await app.register(dashboardRoutes);
  await app.register(exerciseRoutes);
  await app.register(templateRoutes);
  await app.register(programRoutes);
  await app.register(workoutRoutes);
  await app.register(pushRoutes);
  await app.register(reminderRoutes);

  await registerStatic(app);
  return app;
}
