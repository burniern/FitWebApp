/**
 * Cloudflare Turnstile (anti-robots) — vérification côté serveur (phase 10) :
 * `POST https://challenges.cloudflare.com/turnstile/v0/siteverify`, corps JSON `{ secret, response, remoteip }`,
 * réponse `{ success, "error-codes", hostname, … }`. Jeton : 2048 caractères au plus, valable 5 minutes, usage unique.
 * `fetch` injecté (simulé dans les tests). Sans TURNSTILE_SECRET_KEY : vérification désactivée (développement).
 */
import { AppError } from '../errors';
import type { AppDeps } from '../types';

export const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const TIMEOUT_MS = 10_000;

export const turnstileFailed = () =>
  new AppError(400, 'VALIDATION', 'La vérification anti-robot a échoué ou a expiré. Recommencez la vérification puis réessayez.');

/** Vérifie le jeton (si Turnstile est configuré). Lève 400 si refusé, 503 si Cloudflare est injoignable. */
export async function verifyTurnstile(deps: Pick<AppDeps, 'config' | 'fetch'>, token: string | undefined, ip: string): Promise<void> {
  const cfg = deps.config.turnstile;
  if (!cfg) return;
  if (!token || token.length > 2048) throw turnstileFailed();
  let body: { success?: unknown };
  try {
    const res = await deps.fetch(TURNSTILE_VERIFY_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ secret: cfg.secretKey, response: token, ...(ip ? { remoteip: ip } : {}) }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    body = (await res.json()) as { success?: unknown };
  } catch {
    throw new AppError(503, 'UPSTREAM_UNAVAILABLE', 'La vérification anti-robot est momentanément indisponible. Réessayez dans un instant.');
  }
  if (body.success !== true) throw turnstileFailed();
}
