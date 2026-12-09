import type { FastifyInstance } from 'fastify';
import type { PhotoAnalysis, ProgramDraft } from '../../../shared/types';
import { AppError, badRequest } from '../errors';
import { userIdOf } from '../plugins/auth';
import { assertAiAvailable, withAiQuota } from '../services/aiQuota';
import { profileForAi } from '../services/aiProfile';
import { generateProgram } from '../services/aiTraining';
import { analyzeMealPhoto, type ImageMediaType } from '../services/claude';
import { programGenerateSchema } from '../services/trainingSchemas';
import { applyCorrections } from '../services/photoMemory';
import { userLocale } from '../services/preferences';

export const MAX_PHOTO_BYTES = 4 * 1024 * 1024;

/** Type réel de l'image d'après sa signature (on ne se fie pas au type MIME annoncé). */
export function sniffImage(buf: Buffer): ImageMediaType | 'heic' | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  if (buf.length >= 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') {
    return 'image/webp';
  }
  if (buf.length >= 12 && buf.toString('latin1', 4, 8) === 'ftyp') {
    const brand = buf.toString('latin1', 8, 12);
    if (/^(heic|heix|hevc|hevx|heim|heis|mif1|msf1|avif)$/.test(brand)) return 'heic';
  }
  return null;
}

const tooLarge = () => new AppError(413, 'VALIDATION', 'Photo trop volumineuse (4 Mo au maximum).');

export async function aiRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/ai/analyze-photo', async (request): Promise<PhotoAnalysis> => {
    const userId = userIdOf(request);
    // Capacité vérifiée avant de lire la photo (clé, coupures, e-mail vérifié, budget, quota).
    assertAiAvailable(app.deps, userId, 'photo');
    if (!request.isMultipart()) throw badRequest('Envoyez la photo en multipart/form-data (champ « photo »).');

    let file;
    try {
      file = await request.file({ limits: { fileSize: MAX_PHOTO_BYTES, files: 1 } });
    } catch (err) {
      if ((err as { statusCode?: number }).statusCode === 413) throw tooLarge();
      throw badRequest('Envoi de la photo invalide.');
    }
    if (!file || file.fieldname !== 'photo') throw badRequest('Photo manquante (champ « photo »).');

    let buf: Buffer;
    try {
      buf = await file.toBuffer();
    } catch (err) {
      if ((err as { statusCode?: number }).statusCode === 413 || file.file.truncated) throw tooLarge();
      throw badRequest('Lecture de la photo impossible.');
    }
    if (buf.length === 0) throw badRequest('La photo est vide.');

    const type = sniffImage(buf);
    if (type === 'heic') {
      throw new AppError(
        415,
        'VALIDATION',
        'Format HEIC non pris en charge : envoyez la photo en JPEG (l’application la convertit automatiquement).',
      );
    }
    if (!type) throw new AppError(415, 'VALIDATION', 'Format d’image non pris en charge (JPEG, PNG ou WebP).');

    const claude = app.deps.claude;
    const analysis = await withAiQuota(app.deps, userId, 'photo', () =>
      analyzeMealPhoto(
        { claude, db: app.deps.db, userId, model: app.deps.config.claudeModelPhoto, now: app.deps.now },
        buf,
        type,
      ),
    );
    // Mémoire des corrections de l'utilisateur, appliquée côté serveur sans nouvel appel à l'IA (phase 19).
    return applyCorrections(app.deps.db, userId, analysis, userLocale(app.deps.db, userId), app.deps.now().toISOString());
  });

  app.post('/api/ai/generate-program', async (request): Promise<ProgramDraft> => {
    const userId = userIdOf(request);
    assertAiAvailable(app.deps, userId, 'program');
    const input = programGenerateSchema.parse(request.body);
    const claude = app.deps.claude;
    return withAiQuota(app.deps, userId, 'program', () =>
      generateProgram(
        { claude, db: app.deps.db, userId, model: app.deps.config.claudeModelProgram, now: app.deps.now },
        input,
        profileForAi(app.deps.db, userId),
      ),
    );
  });
}
