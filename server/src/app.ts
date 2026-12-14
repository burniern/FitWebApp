import fastifyCookie from '@fastify/cookie';
import fastifyMultipart from '@fastify/multipart';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { z } from 'zod';
import type { Config } from './config';
import type { Db } from './db/index';
import { registerAccess } from './plugins/access';
import { registerAuth } from './plugins/auth';
import { registerCsrf } from './plugins/csrf';
import { registerErrorHandler } from './plugins/errors';
import { registerNetwork } from './plugins/network';
import { registerSecurityHeaders } from './plugins/security';
import { registerStatic } from './plugins/static';
import { accountRoutes } from './routes/account';
import { adminRoutes } from './routes/admin';
import { aiRoutes } from './routes/ai';
import { batchRoutes } from './routes/batch';
import { authRoutes } from './routes/auth';
import { bodyRoutes } from './routes/body';
import { coachRoutes } from './routes/coach';
import { cardioRoutes } from './routes/cardio';
import { cyclingRoutes } from './routes/cycling';
import { dataRoutes } from './routes/data';
import { dashboardRoutes } from './routes/dashboard';
import { diaryRoutes } from './routes/diary';
import { exerciseRoutes } from './routes/exercises';
import { foodRoutes } from './routes/foods';
import { healthRoutes } from './routes/health';
import { invitationRoutes } from './routes/invitations';
import { mealRoutes } from './routes/meals';
import { profileRoutes } from './routes/profile';
import { programRoutes } from './routes/programs';
import { publicRoutes } from './routes/public';
import { signupRoutes } from './routes/signup';
import { superadminRoutes } from './routes/superadmin';
import { supportRoutes } from './routes/support';
import { webhookRoutes } from './routes/webhooks';
import { pushRoutes } from './routes/push';
import { reminderRoutes } from './routes/reminders';
import { fastingRoutes } from './routes/fasting';
import { photoMemoryRoutes } from './routes/photoMemory';
import { reviewRoutes } from './routes/review';
import { shareRoutes } from './routes/shares';
import { socialRoutes } from './routes/social';
import { shortcutRoutes } from './routes/shortcuts';
import { templateRoutes } from './routes/templates';
import { wellbeingRoutes } from './routes/wellbeing';
import { workoutRoutes } from './routes/workouts';
import { BatchService } from './services/batchService';
import { createMailer, type Mailer } from './services/mailer';
import { PasswordHasher } from './services/passwords';
import { RecipeFetcher, type LookupFn } from './services/recipeFetcher';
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
  /** Hachage des mots de passe (défaut : scrypt N=2^17, 2 calculs simultanés). */
  passwords?: PasswordHasher;
  /** Envoi d'e-mails (défaut : Resend si RESEND_API_KEY, sinon journal en développement / désactivé en production). */
  mailer?: Mailer;
  /** Résolution DNS des sites de recettes (défaut : système ; simulée dans les tests). */
  dns?: LookupFn;
  /** Batch cooking : attente de la limitation de débit et graine des plans (simulables). */
  batch?: { sleep?: (ms: number) => Promise<void>; monotonic?: () => number; seed?: () => number; timeoutMs?: number };
}

/** Construit l'instance Fastify (testable via app.inject). Toutes les dépendances sont injectées. */
export async function buildApp(opts: BuildAppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: opts.logger ?? false,
    // IP cliente calculée par le plugin réseau (CF-Connecting-IP seulement depuis un proxy de confiance).
    trustProxy: false,
    bodyLimit: 2 * 1024 * 1024,
    routerOptions: { ignoreTrailingSlash: true },
  });

  const fetchFn = opts.fetch ?? globalThis.fetch.bind(globalThis);
  const deps: AppDeps = {
    config: opts.config,
    db: opts.db,
    claude: opts.claude ?? null,
    fetch: fetchFn,
    push: opts.push ?? null,
    now: opts.now ?? (() => new Date()),
    exerciseImages: opts.exerciseImages ?? null,
    passwords: opts.passwords ?? new PasswordHasher(),
    mailer: opts.mailer ?? createMailer(opts.config, fetchFn, (msg, extra) => app.log.info(extra, msg)),
  };
  app.decorate('deps', deps);

  // Batch cooking : récupération sûre des pages (fetch et DNS injectés) et file de génération en mémoire.
  const fetcher = new RecipeFetcher({
    db: deps.db,
    fetch: deps.fetch,
    lookup: opts.dns,
    sites: deps.config.recipeSites,
    now: deps.now,
    sleep: opts.batch?.sleep,
    monotonic: opts.batch?.monotonic,
    timeoutMs: opts.batch?.timeoutMs,
  });
  const batch = new BatchService({
    db: deps.db,
    fetcher,
    push: deps.push,
    now: deps.now,
    tz: deps.config.tz,
    dailyLimit: deps.config.batchDailyLimit,
    autoSearch: deps.config.batchAutoSearch,
    seed: opts.batch?.seed,
    log: (msg, extra) => app.log.warn(extra ?? {}, msg),
  });
  // Tâches interrompues par un redémarrage : marquées en échec (« Interrompue, relancez »).
  batch.recoverInterrupted();
  app.decorate('batch', batch);
  app.decorate('recipeFetcher', fetcher);
  app.addHook('onClose', async () => {
    batch.close();
    await batch.whenIdle();
  });

  registerErrorHandler(app);
  registerSecurityHeaders(app);
  await app.register(fastifyCookie);
  await app.register(fastifyMultipart, { limits: { fileSize: 4 * 1024 * 1024, files: 1, fields: 10 } });
  // Ordre des contrôles : IP/protocole → Cloudflare Access (désactivé par défaut depuis la phase 10) → CSRF →
  // session (+ session restreinte, consentement).
  registerNetwork(app);
  registerAccess(app);
  registerCsrf(app);
  registerAuth(app);

  await app.register(healthRoutes);
  await app.register(authRoutes);
  await app.register(signupRoutes);
  await app.register(invitationRoutes);
  await app.register(accountRoutes);
  await app.register(adminRoutes);
  await app.register(superadminRoutes);
  await app.register(publicRoutes);
  await app.register(supportRoutes);
  await app.register(webhookRoutes);
  await app.register(profileRoutes);
  await app.register(bodyRoutes);
  await app.register(foodRoutes);
  await app.register(diaryRoutes);
  await app.register(mealRoutes);
  await app.register(aiRoutes);
  await app.register(batchRoutes);
  await app.register(dashboardRoutes);
  await app.register(cyclingRoutes);
  await app.register(exerciseRoutes);
  await app.register(templateRoutes);
  await app.register(programRoutes);
  await app.register(workoutRoutes);
  await app.register(cardioRoutes);
  await app.register(coachRoutes);
  await app.register(pushRoutes);
  await app.register(reminderRoutes);
  await app.register(reviewRoutes);
  await app.register(fastingRoutes);
  await app.register(photoMemoryRoutes);
  await app.register(socialRoutes);
  await app.register(shareRoutes);
  // Phase 21 : santé et données.
  await app.register(wellbeingRoutes);
  await app.register(dataRoutes);
  await app.register(shortcutRoutes);

  await registerStatic(app);
  return app;
}
