import type { FastifyInstance } from 'fastify';
import type { HealthResponse } from '../../../shared/types';

export async function healthRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/health', { logLevel: 'silent' }, async (): Promise<HealthResponse> => ({
    ok: true,
    version: app.deps.config.version,
    aiEnabled: Boolean(app.deps.config.anthropicApiKey),
    exerciseImages: app.deps.exerciseImages?.state() ?? { total: 0, downloaded: 0, status: 'idle' },
  }));
}
