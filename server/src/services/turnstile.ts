/**
 * Cloudflare Turnstile (anti-robots) — vérification côté serveur (phase 10) :
 * `POST https://challenges.cloudflare.com/turnstile/v0/siteverify`, corps JSON `{ secret, response, remoteip }`,
 * réponse `{ success, "error-codes", hostname, action, … }`. Jeton : 2048 caractères au plus, valable 5 minutes,
 * usage unique. Contrôles : `success === true` (strictement), `hostname` égal à celui d'une origine autorisée
 * (PUBLIC_URL + EXTRA_ORIGINS : un jeton obtenu sur un autre site avec la même clé est refusé), `action` égale à
 * celle du formulaire (« signup », « forgot ») si Cloudflare la renvoie, et rejeu refusé localement (empreinte du
 * jeton mémorisée 10 minutes) en plus du refus `timeout-or-duplicate` de Cloudflare.
 * `fetch` injecté (simulé dans les tests). Sans TURNSTILE_SECRET_KEY : vérification désactivée (développement).
 */
import { createHash } from 'node:crypto';
import { AppError } from '../errors';
import type { AppDeps } from '../types';

export const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const TIMEOUT_MS = 10_000;
/** Durée de mémorisation des jetons déjà présentés (le jeton lui-même expire après 5 minutes). */
const REPLAY_MS = 10 * 60 * 1000;
const REPLAY_MAX = 10_000;

export type TurnstileAction = 'signup' | 'forgot';

export const turnstileFailed = () =>
  new AppError(400, 'VALIDATION', 'La vérification anti-robot a échoué ou a expiré. Recommencez la vérification puis réessayez.');

/** Empreintes des jetons déjà présentés → instant de présentation (par instance de configuration). */
const seen = new WeakMap<object, Map<string, number>>();

function markSeen(scope: object, token: string, now: number): boolean {
  let m = seen.get(scope);
  if (!m) {
    m = new Map();
    seen.set(scope, m);
  }
  for (const [k, at] of m) {
    if (now - at < REPLAY_MS && m.size < REPLAY_MAX) break; // insertion chronologique : le reste est récent
    m.delete(k);
  }
  const key = createHash('sha256').update(token).digest('hex');
  if (m.has(key)) return false;
  m.set(key, now);
  return true;
}

/** Noms d'hôte acceptés dans la réponse de Cloudflare (origines autorisées de l'application). */
function expectedHostnames(origins: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const o of origins) {
    try {
      out.add(new URL(o).hostname.toLowerCase());
    } catch {
      /* origine invalide ignorée (validée par la configuration) */
    }
  }
  return out;
}

/** Vérifie le jeton (si Turnstile est configuré). Lève 400 si refusé, 503 si Cloudflare est injoignable. */
export async function verifyTurnstile(
  deps: Pick<AppDeps, 'config' | 'fetch'> & Partial<Pick<AppDeps, 'now'>>,
  token: string | undefined,
  ip: string,
  action?: TurnstileAction,
): Promise<void> {
  const cfg = deps.config.turnstile;
  if (!cfg) return;
  if (!token || token.length > 2048) throw turnstileFailed();
  const now = (deps.now ?? (() => new Date()))().getTime();
  // Rejeu : un jeton ne sert qu'une fois, même si Cloudflare n'a pas encore enregistré sa première utilisation.
  if (!markSeen(cfg, token, now)) throw turnstileFailed();
  let body: { success?: unknown; hostname?: unknown; action?: unknown };
  try {
    const res = await deps.fetch(TURNSTILE_VERIFY_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ secret: cfg.secretKey, response: token, ...(ip ? { remoteip: ip } : {}) }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    body = (await res.json()) as typeof body;
  } catch {
    throw new AppError(503, 'UPSTREAM_UNAVAILABLE', 'La vérification anti-robot est momentanément indisponible. Réessayez dans un instant.');
  }
  if (body.success !== true) throw turnstileFailed();
  // Clés de test de Cloudflare : hostname « example.com » ; en production, le nom d'hôte doit être le nôtre.
  if (typeof body.hostname !== 'string' || !expectedHostnames(deps.config.allowedOrigins).has(body.hostname.toLowerCase())) {
    throw turnstileFailed();
  }
  if (action && typeof body.action === 'string' && body.action !== '' && body.action !== action) throw turnstileFailed();
}
