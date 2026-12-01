import type { ErrorCode } from '../../shared/types';

/** Erreur applicative convertie en réponse `{ error: { code, message } }`. */
export class AppError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: ErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const notFound = (message = 'Ressource introuvable.') => new AppError(404, 'NOT_FOUND', message);
export const unauthorized = (message = 'Authentification requise.') => new AppError(401, 'UNAUTHORIZED', message);
export const badRequest = (message: string, details?: unknown) => new AppError(400, 'VALIDATION', message, details);
