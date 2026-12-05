import type { FastifyInstance } from 'fastify';
import type { HealthResponse, ReadinessResponse } from '../../../shared/types';
import { loadMigrations } from '../db/migrate';
import { computeReadiness, publicReadiness, type ReadinessReport } from '../services/monitoring';

/** Durée de mise en cache de l'état de préparation (une requête ne déclenche jamais plus d'un calcul par période). */
export const READINESS_CACHE_MS = 10_000;

export async function healthRoutes(app: FastifyInstance): Promise<void> {
  // Vivacité (HEALTHCHECK Docker) : le processus répond. Volontairement indépendant de la base et du disque,
  // pour qu'un disque plein ou une sauvegarde en retard ne fasse pas redémarrer le conteneur en boucle.
  app.get('/api/health', { logLevel: 'silent' }, async (): Promise<HealthResponse> => ({
    ok: true,
    version: app.deps.config.version,
    aiEnabled: Boolean(app.deps.config.anthropicApiKey),
    exerciseImages: app.deps.exerciseImages?.state() ?? { total: 0, downloaded: 0, status: 'idle' },
  }));

  // Préparation (supervision) : base, migrations, disque, sauvegarde, réplication. États seulement.
  const expectedMigration = loadMigrations().at(-1)?.version ?? 0;
  const startedAt = app.deps.now();
  let cache: { at: number; report: ReadinessReport } | null = null;
  app.get('/api/health/ready', { logLevel: 'silent' }, async (_req, reply): Promise<ReadinessResponse> => {
    const now = app.deps.now();
    if (!cache || Math.abs(now.getTime() - cache.at) >= READINESS_CACHE_MS) {
      cache = {
        at: now.getTime(),
        report: computeReadiness({ db: app.deps.db, dataDir: app.deps.config.dataDir, now, startedAt, expectedMigration }),
      };
    }
    reply.header('cache-control', 'no-store');
    reply.code(cache.report.ok ? 200 : 503);
    return publicReadiness(cache.report);
  });
}
