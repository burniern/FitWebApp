import type { FastifyError, FastifyInstance, FastifyReply } from 'fastify';
import { ZodError } from 'zod';
import type { ApiError, ErrorCode } from '../../../shared/types';
import { AppError } from '../errors';

export function sendError(reply: FastifyReply, status: number, code: ErrorCode, message: string, details?: unknown) {
  const body: ApiError = { error: details === undefined ? { code, message } : { code, message, details } };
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
      return sendError(reply, err.statusCode, err.code, err.message, err.details);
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
