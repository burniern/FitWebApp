import type { ErrorCode } from '../../shared/types';
import type { ErrorMessageKey } from './services/errorMessages';

/** Clé de message stable et ses paramètres (traduits par le client, espace `server`, phase 14). */
export interface ErrorI18n {
  key: ErrorMessageKey;
  params?: Record<string, string | number>;
}

/**
 * Erreur applicative convertie en réponse `{ error: { code, message, key?, params? } }`. `message` reste le texte
 * français ; `key` (facultative) est une clé stable du catalogue `ERROR_MESSAGES` (services/errorMessages.ts), que
 * le client traduit. Sans clé explicite, la clé est retrouvée d'après le texte français s'il figure au catalogue.
 */
export class AppError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: ErrorCode,
    message: string,
    readonly details?: unknown,
    readonly i18n?: ErrorI18n,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const notFound = (message = 'Ressource introuvable.') => new AppError(404, 'NOT_FOUND', message);
export const unauthorized = (message = 'Authentification requise.') => new AppError(401, 'UNAUTHORIZED', message);
export const badRequest = (message: string, details?: unknown, i18n?: ErrorI18n) =>
  new AppError(400, 'VALIDATION', message, details, i18n);
