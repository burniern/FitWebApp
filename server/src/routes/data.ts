/**
 * Données (phase 21, docs/DONNEES.md) :
 * - GET /api/report?from=&to=&sections=a,b → HealthReport (rapport imprimable pour le médecin ou le coach) ;
 * - GET /api/data/export?domain=&from=&to=&sep=semicolon|comma → CSV (réauthentification, comme l'export JSON) ;
 * - POST /api/data/import/preview → ImportPreview ; POST /api/data/import → ImportResult (une transaction).
 * Tout est filtré par l'utilisateur de la session ; aucune donnée ne sort de l'instance (ni service externe).
 * Imports : 5 Mo et 20 000 lignes au plus, 30 analyses / heure par compte (mémoire).
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { HealthReport, ImportPreview, ImportResult } from '../../../shared/types';
import { EXPORT_DOMAINS, IMPORT_KINDS, REPORT_SECTIONS } from '../../../shared/types';
import { AppError, badRequest } from '../errors';
import { requireRecentReauth, userIdOf } from '../plugins/auth';
import { audit } from '../services/audit';
import { commitImport, IMPORT_MAX_BYTES, ImportFileError, parseImport, previewImport } from '../services/dataImport';
import { exportCsv } from '../services/dataExport';
import { isoDateSchema, localDate } from '../services/dates';
import { SlidingWindowLimiter } from '../services/memoryLimiter';
import { getPreferences } from '../services/preferences';
import { rateLimitedError } from '../services/rateLimit';
import { buildReport } from '../services/report';

export const REPORT_MAX_DAYS = 731;
export const IMPORTS_PER_HOUR = 30;
/** Corps JSON d'un import : 5 Mo de contenu + l'échappement JSON (guillemets, retours à la ligne). */
export const IMPORT_BODY_LIMIT = 8 * 1024 * 1024;

const rangeSchema = (maxDays: number) =>
  z
    .object({ from: isoDateSchema, to: isoDateSchema })
    .refine((v) => v.from <= v.to, { message: 'La date de début doit précéder la date de fin.' })
    .refine((v) => (Date.parse(v.to) - Date.parse(v.from)) / 86_400_000 + 1 <= maxDays, {
      message: `Période trop longue (${maxDays} jours au maximum).`,
    });

const reportQuerySchema = z
  .object({
    from: isoDateSchema,
    to: isoDateSchema,
    sections: z
      .string({ error: 'Sections du rapport attendues.' })
      .max(200)
      .transform((s) => s.split(',').filter(Boolean))
      .pipe(z.array(z.enum(REPORT_SECTIONS, { error: 'Section de rapport inconnue.' })).min(1, 'Choisissez au moins une section.')),
  })
  .strict();

const exportQuerySchema = z
  .object({
    domain: z.enum(EXPORT_DOMAINS, { error: 'Domaine d’export inconnu.' }),
    from: isoDateSchema.optional(),
    to: isoDateSchema.optional(),
    sep: z.enum(['semicolon', 'comma'], { error: 'Séparateur inconnu.' }).optional(),
  })
  .strict();

const importSchema = z
  .object({
    source: z.enum(['csv', 'json', 'mfp'], { error: 'Source d’import inconnue.' }),
    kind: z.enum(IMPORT_KINDS, { error: 'Type de données inconnu.' }).optional(),
    content: z
      .string({ error: 'Contenu du fichier attendu.' })
      .min(1, 'Fichier vide.')
      .max(IMPORT_MAX_BYTES, 'Fichier trop volumineux (5 Mo au maximum).'),
    mode: z.enum(['skip', 'replace'], { error: 'Mode d’import inconnu.' }).optional(),
    origin: z.enum(['file', 'apple_health']).optional(),
  })
  .strict();

export async function dataRoutes(app: FastifyInstance): Promise<void> {
  const { db } = app.deps;
  const imports = new SlidingWindowLimiter(IMPORTS_PER_HOUR, 60 * 60_000);
  const prefsOf = (request: FastifyRequest) => getPreferences(db, userIdOf(request), app.deps.config.tz);

  app.get('/api/report', async (request): Promise<HealthReport> => {
    const q = reportQuerySchema.parse(request.query ?? {});
    const r = rangeSchema(REPORT_MAX_DAYS).safeParse(q);
    if (!r.success) throw badRequest(r.error.issues[0]?.message ?? 'Paramètres invalides.');
    const prefs = prefsOf(request);
    return buildReport(db, userIdOf(request), {
      from: q.from,
      to: q.to,
      sections: REPORT_SECTIONS.filter((s) => q.sections.includes(s)),
      today: localDate(app.deps.now(), prefs.timezone),
      tz: prefs.timezone,
      now: app.deps.now(),
    });
  });

  app.get('/api/data/export', async (request, reply) => {
    requireRecentReauth(app, request);
    const q = exportQuerySchema.parse(request.query ?? {});
    const prefs = prefsOf(request);
    const today = localDate(app.deps.now(), prefs.timezone);
    const to = q.to ?? today;
    const from = q.from ?? '1990-01-01';
    if (from > to) throw badRequest('La date de début doit précéder la date de fin.');
    const sep = q.sep ?? (prefs.locale === 'en' ? 'comma' : 'semicolon');
    const userId = userIdOf(request);
    const { csv, rows } = exportCsv(db, userId, q.domain, { from, to }, {
      separator: sep === 'comma' ? ',' : ';',
      decimal: sep === 'comma' ? '.' : ',',
      lang: prefs.locale,
      tz: prefs.timezone,
    });
    audit(db, app.deps.now(), { event: 'account_exported', userId, ip: request.clientIp, details: { format: 'csv', domain: q.domain, rows } });
    reply.header('Content-Type', 'text/csv; charset=utf-8');
    reply.header('Content-Disposition', `attachment; filename="fitwebapp-${q.domain}-${today}.csv"`);
    return reply.send(csv);
  });

  /** Validation commune de l'aperçu et de l'import (limite de débit par compte). */
  function parseRequest(request: FastifyRequest) {
    const userId = userIdOf(request);
    const wait = imports.hit(`u:${userId}`, app.deps.now().getTime());
    if (wait > 0) throw rateLimitedError(wait);
    const input = importSchema.parse(request.body ?? {});
    if (input.source === 'csv' && !input.kind) throw badRequest('Type de données à importer manquant ou inconnu.');
    const prefs = prefsOf(request);
    try {
      const parsed = parseImport(db, userId, input, prefs.timezone, localDate(app.deps.now(), prefs.timezone));
      return { userId, input, parsed };
    } catch (e) {
      if (e instanceof ImportFileError) {
        throw new AppError(e.error.key === 'tooLarge' ? 413 : 400, 'VALIDATION', e.error.message, { errors: [e.error] });
      }
      throw e;
    }
  }

  const opts = { bodyLimit: IMPORT_BODY_LIMIT };

  app.post('/api/data/import/preview', opts, async (request): Promise<ImportPreview> => {
    const { userId, parsed } = parseRequest(request);
    return previewImport(db, userId, parsed);
  });

  app.post('/api/data/import', opts, async (request): Promise<ImportResult> => {
    const { userId, input, parsed } = parseRequest(request);
    const result = commitImport(db, userId, parsed, input.mode ?? 'skip', app.deps.now().toISOString());
    audit(db, app.deps.now(), {
      event: 'data_imported',
      userId,
      ip: request.clientIp,
      details: {
        source: input.origin === 'apple_health' ? 'apple_health' : input.source,
        kind: input.kind ?? null,
        imported: result.imported,
        replaced: result.replaced,
        skipped: result.skipped,
        errors: result.errors,
      },
    });
    return result;
  });
}

