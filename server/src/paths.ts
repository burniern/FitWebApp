import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Dossier « code » du serveur, résolu depuis l'URL de ce module :
 * - en dev (tsx) : server/src
 * - en prod (bundle esbuild, tout est dans dist/index.js) : server/dist
 * build.mjs copie les ressources dans dist/ avec la même arborescence relative que src/,
 * donc les chemins ci-dessous sont valables dans les deux cas.
 */
export const CODE_DIR = dirname(fileURLToPath(import.meta.url));
/** Racine du package server/ (contient package.json). */
export const SERVER_DIR = resolve(CODE_DIR, '..');

export const MIGRATIONS_DIR = join(CODE_DIR, 'db', 'migrations');
export const SEED_DIR = join(CODE_DIR, 'seed');

/**
 * Dossier du frontend compilé (doit contenir index.html). Ordre : WEB_DIST_DIR (si fourni), sinon
 * <server>/../web/dist (dev : dépôt), <server>/web/dist (image Docker : /app/dist + /app/web/dist),
 * puis /app/web/dist. null si introuvable (API seule).
 */
export function resolveWebDist(explicit?: string): string | null {
  const candidates = explicit
    ? [resolve(explicit)]
    : [resolve(SERVER_DIR, '..', 'web', 'dist'), resolve(SERVER_DIR, 'web', 'dist'), '/app/web/dist'];
  for (const dir of candidates) {
    if (existsSync(join(dir, 'index.html'))) return dir;
  }
  return null;
}

/** Version de l'application : APP_VERSION, sinon server/package.json, sinon 0.0.0. */
export function readVersion(envVersion?: string): string {
  if (envVersion) return envVersion;
  try {
    const pkg = JSON.parse(readFileSync(join(SERVER_DIR, 'package.json'), 'utf8')) as { version?: unknown };
    return typeof pkg.version === 'string' ? pkg.version : '0.0.0';
  } catch {
    return '0.0.0';
  }
}
