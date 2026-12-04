import type { FastifyError, FastifyInstance, FastifyReply } from 'fastify';
import { ZodError } from 'zod';
import type { ApiError, ErrorCode } from '../../../shared/types';
import { AppError, type ErrorI18n } from '../errors';
import { errorKeyOf } from '../services/errorMessages';

/**
 * Réponse d'erreur `{ error: { code, message, key?, params?, details? } }`. `key` : clé stable du catalogue
 * (services/errorMessages.ts), explicite ou retrouvée d'après le texte français ; traduite par le client.
 */
export function sendError(
  reply: FastifyReply,
  status: number,
  code: ErrorCode,
  message: string,
  details?: unknown,
  i18n?: ErrorI18n,
) {
  const key = i18n?.key ?? errorKeyOf(message);
  const error: ApiError['error'] = { code, message };
  if (key) error.key = key;
  if (key && i18n?.params) error.params = i18n.params;
  if (details !== undefined) error.details = details;
  const body: ApiError = { error };
  return reply.status(status).type('application/json; charset=utf-8').send(body);
}

function formatZod(err: ZodError): { message: string; details: unknown } {
  const details = err.issues.map((i) => ({ path: i.path.map(String).join('.'), message: i.message }));
  const first = details[0];
  const message = first
    ? `Données invalides${first.path ? ` (${first.path})` : ''} : ${first.message}`
    : 'Données invalides.';
  return { message, details };
}

/** Gestion centralisée des erreurs (format `{error:{code,message}}`, messages en français). */
export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((err: FastifyError | Error, request, reply) => {
    if (err instanceof AppError) {
      return sendError(reply, err.statusCode, err.code, err.message, err.details, err.i18n);
    }
    if (err instanceof ZodError) {
      const { message, details } = formatZod(err);
      return sendError(reply, 400, 'VALIDATION', message, details);
    }
    const status = (err as FastifyError).statusCode ?? 500;
    if (status === 413) return sendError(reply, 413, 'VALIDATION', 'Requête ou fichier trop volumineux.');
    if (status === 415) return sendError(reply, 415, 'VALIDATION', 'Type de contenu non pris en charge.');
    if (status === 429) return sendError(reply, 429, 'RATE_LIMITED', 'Trop de requêtes. Réessayez plus tard.');
    if (status === 404) return sendError(reply, 404, 'NOT_FOUND', 'Ressource introuvable.');
    if (status >= 400 && status < 500) {
      return sendError(reply, status, 'VALIDATION', 'Requête invalide.');
    }
    request.log.error({ err }, 'Erreur interne');
    return sendError(reply, 500, 'INTERNAL', 'Erreur interne du serveur.');
  });
}
