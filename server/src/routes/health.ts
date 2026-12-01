import type { FastifyInstance } from 'fastify';
import type { HealthResponse } from '../../../shared/types';

export async function healthRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/health', { logLevel: 'silent' }, async (): Promise<HealthResponse> => ({
    ok: true,
    version: app.deps.config.version,
    aiEnabled: Boolean(app.deps.config.anthropicApiKey),
    // Téléchargement des images d'exercices : implémenté en phase 4.
    exerciseImages: { total: 0, downloaded: 0, status: 'idle' },
  }));
}
