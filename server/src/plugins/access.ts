/**
 * Phase 10 (lancement public) : Cloudflare Access est **retiré** devant l'application et ce plugin est désactivé
 * par défaut (variables absentes). L'inscription libre exige de le laisser désactivé : avec Access actif, seules les
 * identités autorisées par Access atteindraient l'application (inscription, liens reçus par e-mail). Le Tunnel
 * Cloudflare et la confiance limitée à `cloudflared` pour l'IP cliente (TRUSTED_PROXIES) sont conservés.
 *
 * Vérification du JWT Cloudflare Access (docs/SECURITE.md §4), si CF_ACCESS_TEAM_DOMAIN et CF_ACCESS_AUD sont
 * définis : chaque requête doit porter `Cf-Access-Jwt-Assertion` (RS256, clés JWKS de l'équipe mises en cache,
 * `aud`, `iss`, `exp`, horloge ±60 s), sinon 403 ACCESS_DENIED (+ audit `access_denied`, limité en fréquence).
 * Exemptions : `GET /api/health` depuis la boucle locale (healthcheck), icônes et manifeste publics, sources
 * listées dans CF_ACCESS_EXEMPT_CIDRS (IP de la connexion). L'e-mail du JWT est exposé dans `request.accessEmail`
 * (comparé à `users.access_email` par le plugin d'authentification).
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { createRemoteJWKSet, customFetch, jwtVerify, type FetchImplementation } from 'jose';
import { audit, auditedSince } from '../services/audit';
import { sendError } from './errors';
import { buildBlockList, ipInList } from './network';

declare module 'fastify' {
  interface FastifyRequest {
    /** E-mail du JWT Cloudflare Access vérifié (minuscules), null si absent ou Access désactivé. */
    accessEmail: string | null;
    /** Requête dispensée du JWT Access (source de secours, ressources publiques). */
    accessExempt: boolean;
  }
}

export const ACCESS_HEADER = 'cf-access-jwt-assertion';
const LOOPBACK = new Set(['127.0.0.1', '::1']);
const PUBLIC_ASSETS = /^\/(manifest\.webmanifest|apple-touch-icon\.png|favicon\.svg|pwa-[\w-]+\.png)$/;
/** Au plus un événement d'audit `access_denied` par IP toutes les 10 minutes. */
const AUDIT_INTERVAL_MS = 10 * 60 * 1000;
const AUDIT_MEMORY_MAX = 1000;

export const ACCESS_DENIED_MESSAGE = 'Accès refusé : authentification Cloudflare Access requise.';

function isExempt(request: FastifyRequest, exempt: ReturnType<typeof buildBlockList>): boolean {
  if (ipInList(exempt, request.socketIp)) return true;
  if (request.method !== 'GET' && request.method !== 'HEAD') return false;
  const q = request.url.indexOf('?');
  const path = q === -1 ? request.url : request.url.slice(0, q);
  if (path === '/api/health') return LOOPBACK.has(request.socketIp);
  return PUBLIC_ASSETS.test(path);
}

export function registerAccess(app: FastifyInstance): void {
  app.decorateRequest('accessEmail', null);
  app.decorateRequest('accessExempt', false);
  const cf = app.deps.config.cfAccess;
  if (!cf) return;
  const exempt = buildBlockList(app.deps.config.cfAccessExemptCidrs);
  const issuer = `https://${cf.teamDomain}`;
  const jwks = createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`), {
    [customFetch]: app.deps.fetch as unknown as FetchImplementation,
    timeoutDuration: 5000,
    cacheMaxAge: 10 * 60 * 1000,
    cooldownDuration: 30 * 1000,
  });
  const lastAudit = new Map<string, number>();

  const deny = (request: FastifyRequest, reason: string) => {
    const now = app.deps.now();
    const last = lastAudit.get(request.clientIp);
    if (last === undefined || now.getTime() - last >= AUDIT_INTERVAL_MS) {
      if (lastAudit.size >= AUDIT_MEMORY_MAX) lastAudit.clear();
      lastAudit.set(request.clientIp, now.getTime());
      audit(app.deps.db, now, { event: 'access_denied', ip: request.clientIp, details: { reason } });
    }
  };

  app.addHook('onRequest', async (request, reply) => {
    if (isExempt(request, exempt)) {
      request.accessExempt = true;
      return;
    }
    const header = request.headers[ACCESS_HEADER];
    const token = typeof header === 'string' ? header.trim() : '';
    if (!token) {
      deny(request, 'missing');
      return sendError(reply, 403, 'ACCESS_DENIED', ACCESS_DENIED_MESSAGE);
    }
    try {
      const { payload } = await jwtVerify(token, jwks, {
        issuer,
        audience: cf.aud,
        algorithms: ['RS256'],
        clockTolerance: 60,
        requiredClaims: ['exp'],
        currentDate: app.deps.now(),
      });
      request.accessEmail = typeof payload.email === 'string' ? payload.email.toLowerCase() : null;
    } catch {
      deny(request, 'invalid');
      return sendError(reply, 403, 'ACCESS_DENIED', ACCESS_DENIED_MESSAGE);
    }
  });
}

/** Refus lié à l'e-mail Access d'un compte (journalisé au plus une fois par compte toutes les 10 minutes). */
export function accessEmailMismatch(app: FastifyInstance, request: FastifyRequest, userId: number | null): void {
  const now = app.deps.now();
  if (auditedSince(app.deps.db, 'access_denied', userId, new Date(now.getTime() - AUDIT_INTERVAL_MS))) return;
  audit(app.deps.db, now, { event: 'access_denied', userId, ip: request.clientIp, details: { reason: 'email_mismatch' } });
}

/** Vrai si le compte est utilisable avec le JWT Access de la requête (e-mail lié identique, ou pas de liaison). */
export function accessEmailMatches(app: FastifyInstance, request: FastifyRequest, accessEmail: string | null): boolean {
  if (!app.deps.config.cfAccess || !accessEmail || request.accessExempt) return true;
  return request.accessEmail !== null && request.accessEmail === accessEmail.toLowerCase();
}
