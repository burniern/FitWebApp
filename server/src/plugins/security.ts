import type { FastifyInstance } from 'fastify';

/**
 * Politique de sécurité du contenu compatible avec l'application :
 * - scripts et styles servis par l'application uniquement (aucun script en ligne dans index.html) ;
 * - images locales + `data:` (icônes) + `blob:` (aperçu de la photo du repas) ;
 * - `media-src blob:` pour le flux de la caméra (scanner ZXing) ;
 * - `worker-src 'self'` pour le service worker.
 * Les attributs `style` posés par React/recharts passent par le CSSOM et ne sont pas concernés.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "media-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': CONTENT_SECURITY_POLICY,
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()',
};

/** En-têtes de sécurité ajoutés à toutes les réponses (API, fichiers statiques, erreurs). */
export function registerSecurityHeaders(app: FastifyInstance): void {
  app.addHook('onSend', async (_request, reply, payload) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      if (!reply.hasHeader(name)) reply.header(name, value);
    }
    return payload;
  });
}
