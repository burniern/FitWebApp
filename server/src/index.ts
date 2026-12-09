import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import * as webpush from 'web-push';
import { buildApp } from './app';
import { ConfigError, loadConfig, type Config } from './config';
import { openDb } from './db/index';
import { loadMigrations, migrate } from './db/migrate';
import { ensureSecrets } from './secrets';
import { purgeAudit } from './services/audit';
import { scheduleBackups } from './services/backup';
import { createShutdown } from './services/lifecycle';
import { onBackupResult, startMonitoring, type MonitorDeps } from './services/monitoring';
import { bootstrapBanner, ensureBootstrapInvitation } from './services/invitations';
import { purgeExpiredAuthData, purgeUnverifiedAccounts } from './services/maintenance';
import { emailsEnabled } from './services/mailer';
import { ExerciseImageDownloader } from './services/exerciseImages';
import { seedPrograms } from './services/programs';
import { seedDefaultRemindersForAll } from './services/reminders';
import { startScheduler } from './services/scheduler';
import { seedExercises } from './services/seedExercises';
import { seedCiqualFoods, seedSwissFoods } from './services/seedFoods';
import type { PushSender } from './types';

function readConfig(): Config {
  try {
    return loadConfig();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      process.exit(1);
    }
    throw err;
  }
}

async function main(): Promise<void> {
  const config = readConfig();
  mkdirSync(join(config.dataDir, 'exercises'), { recursive: true });

  const db = openDb(join(config.dataDir, 'fitwebapp.db'));
  const applied = migrate(db);
  const secrets = ensureSecrets(db, config);
  const t0 = Date.now();
  const swiss = seedSwissFoods(db, new Date().toISOString());
  const swissMs = Date.now() - t0;
  const tc = Date.now();
  const ciqual = seedCiqualFoods(db, new Date().toISOString());
  const ciqualMs = Date.now() - tc;
  const t1 = Date.now();
  const exercises = seedExercises(db);
  const exercisesMs = Date.now() - t1;
  const programs = seedPrograms(db, new Date().toISOString());
  const defaultReminders = seedDefaultRemindersForAll(db);

  webpush.setVapidDetails(config.vapidSubject, secrets.vapidPublicKey, secrets.vapidPrivateKey);
  const push: PushSender = {
    async send(target, payload, options) {
      // Les erreurs WebPushError portent `statusCode` (404/410 : abonnement expiré, supprimé par l'appelant).
      await webpush.sendNotification(target, payload, {
        TTL: options?.ttl ?? 3600,
        ...(options?.urgency ? { urgency: options.urgency } : {}),
        timeout: 10_000,
      });
    },
  };
  const claude = config.anthropicApiKey ? new Anthropic({ apiKey: config.anthropicApiKey }) : null;

  const images = new ExerciseImageDownloader({
    db,
    dataDir: config.dataDir,
    baseUrl: config.exerciseImagesUrl,
    fetch: globalThis.fetch.bind(globalThis),
    log: (msg, extra) => app.log.info(extra ?? {}, msg),
  });

  const app = await buildApp({
    config,
    db,
    claude,
    push,
    exerciseImages: images,
    logger: {
      level: process.env.LOG_LEVEL ?? 'info',
      // Les jetons d'invitation / de réinitialisation présents dans le chemin ne sont jamais journalisés.
      serializers: {
        req: (req: { method: string; url: string }) => ({ method: req.method, url: redactUrl(req.url) }),
      },
    },
  });
  if (applied.length) app.log.info({ applied }, 'Migrations appliquées');
  if (!swiss.skipped) app.log.info({ count: swiss.imported, version: swiss.version, ms: swissMs }, 'Base suisse des aliments importée');
  if (!ciqual.skipped) app.log.info({ count: ciqual.imported, version: ciqual.version, ms: ciqualMs }, 'Table Ciqual (plats composés) importée');
  if (!exercises.skipped) {
    app.log.info({ count: exercises.imported, version: exercises.version, ms: exercisesMs }, 'Exercices importés');
  }
  if (programs.inserted || programs.updated) app.log.info(programs, 'Programmes tout faits importés');
  if (defaultReminders) app.log.info({ count: defaultReminders }, 'Rappels par défaut créés (désactivés)');
  if (!config.webDistDir) app.log.warn('Frontend compilé introuvable : seule l’API est servie.');
  // Phase 10 : Cloudflare Access désactivé par défaut (incompatible avec l'inscription libre).
  if (config.cfAccess) {
    app.log.warn('Cloudflare Access est vérifié par le serveur : l’inscription libre et les liens reçus par e-mail ne fonctionnent que pour les identités Access autorisées.');
  }
  // Services facultatifs (configurés en fin de chantier) : avertissements uniquement, jamais d'erreur au démarrage.
  if (!emailsEnabled(config)) {
    app.log.warn('RESEND_API_KEY absente : e-mails désactivés (aucune vérification d’adresse exigée, « mot de passe oublié » non proposé).');
  }
  if (!config.turnstile) app.log.warn('Cloudflare Turnstile non configuré : anti-robots désactivé (les limites par IP restent actives).');
  if (!config.donationLinks.length) app.log.info('Aucun lien de don configuré : la page « Soutenir » affiche « bientôt disponible ».');
  // Ancien cache disque des photos de recettes (supprimé en phase 10 : photos chargées depuis les sites).
  rmSync(join(config.dataDir, 'recipe-images'), { recursive: true, force: true });
  const bootstrapUrl = ensureBootstrapInvitation(db, config.publicUrl, new Date());
  if (bootstrapUrl) {
    // Journal structuré + cadre en texte brut (lisible tel quel dans `docker logs`).
    app.log.warn({ invitation_url: bootstrapUrl }, 'Aucun administrateur actif : invitation administrateur d’amorçage créée (1 h)');
    process.stderr.write(`${bootstrapBanner(bootstrapUrl)}\n`);
  }

  // Purge quotidienne : journal d'audit (> 365 j), échecs, défis, tickets et sessions expirés.
  const purge = () => {
    try {
      const now = new Date();
      purgeAudit(db, now);
      purgeExpiredAuthData(db, now);
      if (emailsEnabled(config)) {
        const purged = purgeUnverifiedAccounts(db, now);
        if (purged) app.log.info({ count: purged }, 'Comptes jamais vérifiés supprimés (7 jours)');
      }
    } catch (err) {
      app.log.error({ err }, 'Purge des données d’authentification impossible');
    }
  };
  purge();
  const purgeTimer = setInterval(purge, 24 * 60 * 60 * 1000);
  purgeTimer.unref();

  // Supervision : vérifications périodiques, ping sortant facultatif (HEALTHCHECK_PING_URL), alertes super admin.
  const monitorDeps: MonitorDeps = {
    db,
    push,
    tz: config.tz,
    dataDir: config.dataDir,
    monitoring: config.monitoring,
    fetch: globalThis.fetch.bind(globalThis),
    now: () => new Date(),
    startedAt: new Date(),
    expectedMigration: loadMigrations().at(-1)?.version ?? 0,
    log: (msg, extra) => app.log.warn(extra ?? {}, msg),
  };
  const stopMonitoring = startMonitoring(monitorDeps);
  if (config.monitoring.pingUrl) app.log.info('Supervision : ping périodique activé (HEALTHCHECK_PING_URL).');

  const stopBackups = scheduleBackups(db, join(config.dataDir, 'backups'), {
    keep: config.backupRetentionDays,
    log: (msg, extra) => (msg.startsWith('Échec') ? app.log.error(extra ?? {}, msg) : app.log.info(extra ?? {}, msg)),
    onResult: (result) => void onBackupResult(monitorDeps, result),
  });
  const stopScheduler = startScheduler({
    db,
    push,
    tz: config.tz,
    log: (msg, extra) => app.log.warn(extra ?? {}, msg),
  });

  // Arrêt propre (SIGTERM de Docker / Watchtower) : requêtes en cours terminées, point de contrôle WAL, base fermée.
  const shutdown = createShutdown({
    app,
    db,
    stoppers: [() => images.stop(), stopScheduler, stopBackups, stopMonitoring, () => clearInterval(purgeTimer)],
    log: (msg, extra) => app.log.info(extra ?? {}, msg),
    exit: (code) => process.exit(code),
  });
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  await app.listen({ host: '0.0.0.0', port: config.port });

  // Images d'exercices : en tâche de fond, après le démarrage (n'empêche pas l'écoute).
  images.start().catch((err: unknown) => app.log.error({ err }, 'Téléchargement des images d’exercices interrompu'));
}

/** Masque les jetons d'invitation et de réinitialisation d'une URL journalisée. */
function redactUrl(url: string): string {
  return url.replace(/^(\/api\/(?:invitations|reset)\/)(?!accept\b)[^/?#]+/, '$1[masqué]');
}

main().catch((err: unknown) => {
  console.error('Échec du démarrage :', err);
  process.exit(1);
});
