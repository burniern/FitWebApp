import type { ApiError, ErrorCode } from '@shared/types';

/** Codes d'erreur côté client : ceux du contrat (`ErrorCode`) + erreurs locales (réseau, HTTP sans corps JSON). */
export type ClientErrorCode = ErrorCode | 'NETWORK' | 'HTTP';

/** Erreur normalisée renvoyée par `api()` : code + message français prêt à afficher. */
export class ApiErrorClass extends Error {
  readonly code: ClientErrorCode;
  readonly status: number;
  readonly details?: unknown;
  /** Délai d'attente demandé par le serveur (en-tête `Retry-After`), en secondes. */
  readonly retryAfter: number | null;

  constructor(code: ClientErrorCode, message: string, status = 0, details?: unknown, retryAfter: number | null = null) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = details;
    this.retryAfter = retryAfter;
  }
}

export const isApiError = (e: unknown): e is ApiErrorClass => e instanceof ApiErrorClass;

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export const SESSION_EXPIRED_MESSAGE = 'Session expirée, veuillez vous reconnecter.';

/** En-tête anti-CSRF exigé par le serveur sur toute méthode non sûre (docs/SECURITE.md §4). */
export const CSRF_HEADER = 'X-FW-Requested-With';
export const CSRF_VALUE = 'fitwebapp';

export const CSRF_MESSAGE =
  'Requête refusée par la protection de sécurité. Rechargez la page puis réessayez.';
export const ACCESS_DENIED_MESSAGE =
  'Accès refusé par la protection d’accès (Cloudflare Access). Rechargez la page pour vous identifier à nouveau.';
export const REAUTH_CANCELLED_MESSAGE = 'Cette action nécessite de confirmer votre identité.';

const FALLBACK_MESSAGES: Record<number, string> = {
  400: 'Requête invalide.',
  401: SESSION_EXPIRED_MESSAGE,
  403: 'Accès refusé.',
  404: 'Élément introuvable.',
  409: 'Conflit avec des données existantes.',
  413: 'Fichier trop volumineux.',
  429: 'Trop de tentatives, réessayez dans un moment.',
  503: 'Service momentanément indisponible.',
};

const NETWORK_MESSAGE = 'Pas de connexion réseau';

/** « Trop de tentatives, réessayez dans 3 min » (arrondi à la minute supérieure, au moins 1). */
export function rateLimitMessage(retryAfterSeconds: number | null): string {
  if (retryAfterSeconds === null || !Number.isFinite(retryAfterSeconds) || retryAfterSeconds <= 0) {
    return FALLBACK_MESSAGES[429] as string;
  }
  const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
  return `Trop de tentatives, réessayez dans ${minutes} min.`;
}

/** `Retry-After` : nombre de secondes ou date HTTP. */
export function parseRetryAfter(value: string | null, now: number = Date.now()): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed);
  const at = Date.parse(trimmed);
  if (Number.isNaN(at)) return null;
  return Math.max(0, Math.round((at - now) / 1000));
}

// ───────────── Gestionnaires globaux (branchés par l'application) ─────────────

/** Action exécutée sur un 401 hors /api/auth/* (par défaut : redirection vers /connexion). */
let unauthorizedHandler: () => void = () => {
  if (typeof window !== 'undefined' && window.location.pathname !== '/connexion') {
    window.location.assign('/connexion');
  }
};

/** Permet à l'application (routeur) de gérer la redirection sans rechargement complet. */
export function setUnauthorizedHandler(handler: () => void): void {
  unauthorizedHandler = handler;
}

/** Action exécutée sur un 403 `CONSENT_REQUIRED` (par défaut : aucune ; l'application rafraîchit la session). */
let consentRequiredHandler: () => void = () => {};

/** Branché par l'application : rafraîchit `/api/auth/me`, ce qui affiche l'écran de consentement. */
export function setConsentRequiredHandler(handler: () => void): void {
  consentRequiredHandler = handler;
}

/** Ouvre la feuille de réauthentification ; résout `true` si l'identité est confirmée, `false` si annulé. */
export type ReauthHandler = () => Promise<boolean>;
let reauthHandler: ReauthHandler | null = null;
let pendingReauth: Promise<boolean> | null = null;

/** Branché par `ReauthProvider`. `null` : pas de réauthentification interactive (l'erreur remonte). */
export function setReauthHandler(handler: ReauthHandler | null): void {
  reauthHandler = handler;
}

/**
 * Demande une réauthentification. Plusieurs requêtes refusées en même temps partagent la même
 * demande (une seule feuille, une seule promesse en attente).
 */
export function requestReauth(): Promise<boolean> {
  if (!reauthHandler) return Promise.resolve(false);
  if (!pendingReauth) {
    const handler = reauthHandler;
    pendingReauth = (async () => {
      try {
        return await handler();
      } catch {
        return false;
      } finally {
        pendingReauth = null;
      }
    })();
  }
  return pendingReauth;
}

function isApiErrorBody(v: unknown): v is ApiError {
  if (typeof v !== 'object' || v === null || !('error' in v)) return false;
  const err = (v as { error: unknown }).error;
  return typeof err === 'object' && err !== null && 'code' in err && 'message' in err;
}

/** Les routes publiques ou d'authentification gèrent elles-mêmes leurs 401. */
const isAuthPath = (path: string) =>
  path.startsWith('/api/auth/') ||
  path.startsWith('/api/invitations') ||
  path.startsWith('/api/reset') ||
  path.startsWith('/api/public/');

/** Pas de réauthentification interactive sur les routes de réauthentification elles-mêmes (boucle). */
const isReauthPath = (path: string) => path.startsWith('/api/auth/');

export interface ApiOptions {
  /** Ne pas ouvrir la feuille de réauthentification sur `REAUTH_REQUIRED`. */
  noReauth?: boolean;
}

/**
 * Appel typé à l'API. `body` : objet sérialisé en JSON, ou FormData (multipart) transmis tel quel.
 * - ajoute `X-FW-Requested-With: fitwebapp` sur toute méthode non GET ;
 * - 401 → redirection vers /connexion ; 403 `REAUTH_REQUIRED` → feuille de réauthentification puis rejeu (une fois) ;
 * - lève toujours une `ApiErrorClass` en cas d'échec.
 */
export async function api<T>(
  method: HttpMethod,
  path: string,
  body?: unknown,
  init?: RequestInit,
  options: ApiOptions = {},
): Promise<T> {
  try {
    return await rawApi<T>(method, path, body, init);
  } catch (e) {
    if (
      isApiError(e) &&
      e.code === 'REAUTH_REQUIRED' &&
      !options.noReauth &&
      !isReauthPath(path) &&
      reauthHandler !== null
    ) {
      const ok = await requestReauth();
      if (!ok) throw new ApiErrorClass('REAUTH_REQUIRED', REAUTH_CANCELLED_MESSAGE, 403);
      // Rejoue une seule fois (FormData et JSON sont réutilisables).
      return rawApi<T>(method, path, body, init);
    }
    throw e;
  }
}

async function rawApi<T>(method: HttpMethod, path: string, body?: unknown, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  headers.set('Accept', 'application/json');
  if (method !== 'GET') headers.set(CSRF_HEADER, CSRF_VALUE);
  let payload: BodyInit | undefined;
  if (body instanceof FormData) {
    payload = body;
  } else if (body !== undefined) {
    headers.set('Content-Type', 'application/json');
    payload = JSON.stringify(body);
  }

  let res: Response;
  try {
    res = await fetch(path, { ...init, method, headers, body: payload, credentials: 'include' });
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e;
    throw new ApiErrorClass('NETWORK', NETWORK_MESSAGE);
  }

  if (res.status === 204) return undefined as T;

  const text = await res.text();
  let data: unknown = undefined;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = undefined;
    }
  }

  if (!res.ok) {
    if (res.status === 401 && !isAuthPath(path)) {
      unauthorizedHandler();
    }
    const retryAfter = parseRetryAfter(res.headers.get('Retry-After'));
    if (isApiErrorBody(data)) {
      const code = data.error.code as ClientErrorCode;
      if (code === 'CONSENT_REQUIRED') consentRequiredHandler();
      let message = data.error.message;
      if (code === 'CSRF') message = CSRF_MESSAGE;
      else if (code === 'ACCESS_DENIED') message = ACCESS_DENIED_MESSAGE;
      else if (code === 'RATE_LIMITED' && retryAfter !== null) message = rateLimitMessage(retryAfter);
      throw new ApiErrorClass(code, message, res.status, data.error.details, retryAfter);
    }
    const code: ClientErrorCode =
      res.status === 401 ? 'UNAUTHORIZED' : res.status === 429 ? 'RATE_LIMITED' : res.status >= 500 ? 'INTERNAL' : 'HTTP';
    const message =
      res.status === 429 ? rateLimitMessage(retryAfter) : (FALLBACK_MESSAGES[res.status] ?? `Erreur du serveur (${res.status}).`);
    throw new ApiErrorClass(code, message, res.status, undefined, retryAfter);
  }

  return data as T;
}

/** Message français à afficher pour n'importe quelle erreur. */
export function errorMessage(e: unknown): string {
  if (isApiError(e)) return e.message;
  return 'Une erreur inattendue est survenue.';
}
