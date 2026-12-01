import type { ApiError, ErrorCode } from '@shared/types';

export type ClientErrorCode = ErrorCode | 'NETWORK' | 'HTTP';

/** Erreur normalisée renvoyée par `api()` : code + message français prêt à afficher. */
export class ApiErrorClass extends Error {
  readonly code: ClientErrorCode;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: ClientErrorCode, message: string, status = 0, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export const isApiError = (e: unknown): e is ApiErrorClass => e instanceof ApiErrorClass;

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export const SESSION_EXPIRED_MESSAGE = 'Session expirée, veuillez vous reconnecter.';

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

function isApiErrorBody(v: unknown): v is ApiError {
  if (typeof v !== 'object' || v === null || !('error' in v)) return false;
  const err = (v as { error: unknown }).error;
  return typeof err === 'object' && err !== null && 'code' in err && 'message' in err;
}

/**
 * Appel typé à l'API. `body` : objet sérialisé en JSON, ou FormData (multipart) transmis tel quel.
 * Lève toujours une `ApiErrorClass` en cas d'échec.
 */
export async function api<T>(method: HttpMethod, path: string, body?: unknown, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  headers.set('Accept', 'application/json');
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
    if (res.status === 401 && !path.startsWith('/api/auth/')) {
      unauthorizedHandler();
    }
    if (isApiErrorBody(data)) {
      throw new ApiErrorClass(data.error.code, data.error.message, res.status, data.error.details);
    }
    const code: ClientErrorCode = res.status === 401 ? 'UNAUTHORIZED' : res.status >= 500 ? 'INTERNAL' : 'HTTP';
    throw new ApiErrorClass(code, FALLBACK_MESSAGES[res.status] ?? `Erreur du serveur (${res.status}).`, res.status);
  }

  return data as T;
}

/** Message français à afficher pour n'importe quelle erreur. */
export function errorMessage(e: unknown): string {
  if (isApiError(e)) return e.message;
  return 'Une erreur inattendue est survenue.';
}
