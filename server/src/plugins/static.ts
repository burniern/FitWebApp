import { join } from 'node:path';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';
import { sendError } from './errors';

const NO_CACHE = 'no-cache';
const IMMUTABLE = 'public, max-age=31536000, immutable';

/** En-têtes de cache du frontend : shell et service worker toujours revalidés, assets hachés en cache long. */
export function webCacheControl(filePath: string): string {
  const normalized = filePath.replaceAll('\\', '/');
  const name = normalized.slice(normalized.lastIndexOf('/') + 1);
  if (name === 'index.html' || name === 'sw.js' || name.endsWith('.webmanifest') || name === 'registerSW.js') {
    return NO_CACHE;
  }
  if (normalized.includes('/assets/')) return IMMUTABLE;
  return 'public, max-age=3600';
}

function isApiOrMedia(path: string): boolean {
  return path === '/api' || path.startsWith('/api/') || path === '/media' || path.startsWith('/media/');
}

/**
 * Fichiers statiques : frontend (si compilé) avec repli SPA sur index.html, et images
 * d'exercices `/media/exercises/*` depuis DATA_DIR/exercises (session exigée par le hook d'auth).
 */
export async function registerStatic(app: FastifyInstance): Promise<void> {
  const { webDistDir, dataDir } = app.deps.config;

  if (webDistDir) {
    await app.register(fastifyStatic, {
      root: webDistDir,
      cacheControl: false,
      setHeaders: (reply, filePath) => {
        reply.header('Cache-Control', webCacheControl(filePath));
      },
    });
  }

  await app.register(fastifyStatic, {
    root: join(dataDir, 'exercises'),
    prefix: '/media/exercises/',
    decorateReply: !webDistDir,
    cacheControl: false,
    setHeaders: (reply) => {
      reply.header('Cache-Control', 'private, max-age=604800');
    },
  });

  app.setNotFoundHandler((request, reply) => {
    const path = request.url.split('?')[0] ?? '/';
    const lastSegment = path.slice(path.lastIndexOf('/') + 1);
    const spaRoute =
      webDistDir && (request.method === 'GET' || request.method === 'HEAD') && !isApiOrMedia(path) && !lastSegment.includes('.');
    if (spaRoute) {
      reply.header('Cache-Control', NO_CACHE).type('text/html; charset=utf-8').sendFile('index.html', webDistDir);
      return;
    }
    sendError(reply, 404, 'NOT_FOUND', 'Ressource introuvable.');
  });
}
