import type { FastifyInstance } from 'fastify';
import { recipeImageCspSources } from '../services/recipeImageHosts';

export const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com';

/**
 * Politique de sécurité du contenu compatible avec l'application :
 * - scripts et styles servis par l'application uniquement (aucun script en ligne dans index.html), plus le script
 *   et le cadre de Cloudflare Turnstile (anti-robots de l'inscription) quand il est configuré ;
 * - images locales + `data:` (icônes) + `blob:` (aperçu de la photo du repas) + photos des recettes chargées
 *   depuis les sites autorisés et leurs hôtes d'images (services/recipeImageHosts.ts, phase 10) ;
 * - `media-src blob:` pour le flux de la caméra (scanner ZXing) ;
 * - `worker-src 'self'` pour le service worker.
 * Les attributs `style` posés par React/recharts passent par le CSSOM et ne sont pas concernés.
 */
export function contentSecurityPolicy(opts: { imageSources?: readonly string[]; turnstile?: boolean } = {}): string {
  const images = (opts.imageSources ?? []).join(' ');
  return [
    "default-src 'self'",
    `script-src 'self'${opts.turnstile ? ` ${TURNSTILE_ORIGIN}` : ''}`,
    "style-src 'self'",
    `img-src 'self' data: blob:${images ? ` ${images}` : ''}`,
    "font-src 'self'",
    "connect-src 'self'",
    ...(opts.turnstile ? [`frame-src ${TURNSTILE_ORIGIN}`] : []),
    "worker-src 'self'",
    "manifest-src 'self'",
    "media-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

/** CSP de base (sans site de recettes ni Turnstile). */
export const CONTENT_SECURITY_POLICY = contentSecurityPolicy();

/** Le « Referer » n'est jamais envoyé aux autres origines (photos des recettes chargées depuis les sites). */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': CONTENT_SECURITY_POLICY,
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Permissions-Policy':
    'camera=(self), microphone=(), geolocation=(), publickey-credentials-get=(self), publickey-credentials-create=(self)',
};

export const HSTS = 'max-age=31536000; includeSubDomains';

function isApiPath(url: string): boolean {
  const q = url.indexOf('?');
  let path = q === -1 ? url : url.slice(0, q);
  try {
    path = decodeURIComponent(path);
  } catch {
    return true;
  }
  return path === '/api' || path.startsWith('/api/');
}

/**
 * En-têtes de sécurité ajoutés à toutes les réponses (API, fichiers statiques, erreurs) ; HSTS si la requête est
 * en HTTPS ; `Cache-Control: no-store` sur toute réponse de l'API (données personnelles).
 */
export function registerSecurityHeaders(app: FastifyInstance): void {
  const headers: Record<string, string> = {
    ...SECURITY_HEADERS,
    'Content-Security-Policy': contentSecurityPolicy({
      imageSources: recipeImageCspSources(app.deps.config.recipeSites),
      turnstile: app.deps.config.turnstile !== null,
    }),
  };
  app.addHook('onSend', async (request, reply, payload) => {
    for (const [name, value] of Object.entries(headers)) {
      if (!reply.hasHeader(name)) reply.header(name, value);
    }
    if (request.isHttps) reply.header('Strict-Transport-Security', HSTS);
    // Exception explicite par route (`config: { cacheable: true }`) : réponse publique mise en cache (aucune à ce jour).
    if (
      isApiPath(request.url) &&
      (reply.statusCode >= 400 || !(request.routeOptions.config as { cacheable?: boolean } | undefined)?.cacheable)
    ) {
      reply.header('Cache-Control', 'no-store');
    }
    return payload;
  });
}
