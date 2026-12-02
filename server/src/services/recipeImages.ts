/**
 * Proxy d'images des recettes (`GET /api/batch/image/:recipeId`) : seule l'URL d'image enregistrée pour une recette
 * de l'utilisateur est récupérée, avec les protections SSRF du RecipeFetcher (hôtes = sites autorisés + hôte de
 * l'image issu du JSON-LD de la recette), 2 Mo au plus, type vérifié par signature (JPEG, PNG, WebP, AVIF),
 * cache disque partagé dans DATA_DIR/recipe-images/.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { get, run, type Db } from '../db/index';
import { notFound } from '../errors';
import type { RecipeFetcher } from './recipeFetcher';

export const IMAGE_CACHE_MS = 30 * 24 * 60 * 60 * 1000;

export type ImageType = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/avif';

/** Type d'image d'après la signature binaire, null si ce n'est pas une image autorisée. */
export function sniffImage(b: Buffer): ImageType | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (b.length >= 16 && b.toString('latin1', 4, 8) === 'ftyp') {
    const size = Math.min(b.readUInt32BE(0), b.length, 64);
    const brands = [b.toString('latin1', 8, 12)];
    for (let i = 16; i + 4 <= size; i += 4) brands.push(b.toString('latin1', i, i + 4));
    if (brands.some((x) => x === 'avif' || x === 'avis')) return 'image/avif';
  }
  return null;
}

const EXT: Record<ImageType, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif' };
const unavailable = () => notFound('Image indisponible.');

export async function recipeImage(
  db: Db,
  fetcher: RecipeFetcher,
  dataDir: string,
  userId: number,
  recipeId: number,
  now: Date,
): Promise<{ body: Buffer; contentType: ImageType }> {
  const row = get<{ image_source_url: string | null }>(
    db,
    'SELECT image_source_url FROM batch_library WHERE id = ? AND user_id = ?',
    recipeId,
    userId,
  );
  if (!row?.image_source_url) throw notFound('Image introuvable.');
  const url = row.image_source_url;
  const dir = join(dataDir, 'recipe-images');
  const cached = get<{ file: string; content_type: string; fetched_at: string }>(
    db,
    'SELECT file, content_type, fetched_at FROM recipe_image_cache WHERE url = ?',
    url,
  );
  if (cached && now.getTime() - Date.parse(cached.fetched_at) < IMAGE_CACHE_MS && /^[a-f0-9]{64}\.(jpg|png|webp|avif)$/.test(cached.file)) {
    try {
      const body = readFileSync(join(dir, cached.file));
      const type = sniffImage(body);
      if (type) return { body, contentType: type };
    } catch {
      /* fichier absent : nouvelle récupération */
    }
  }
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    throw unavailable();
  }
  let body: Buffer;
  try {
    body = (await fetcher.fetchImage(url, host)).body;
  } catch {
    throw unavailable();
  }
  const type = sniffImage(body);
  if (!type) throw unavailable();
  const file = `${createHash('sha256').update(url).digest('hex')}.${EXT[type]}`;
  try {
    mkdirSync(dir, { recursive: true });
    const tmp = join(dir, `${file}.tmp`);
    writeFileSync(tmp, body);
    renameSync(tmp, join(dir, file));
    run(
      db,
      `INSERT INTO recipe_image_cache (url, file, content_type, bytes, fetched_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(url) DO UPDATE SET file = excluded.file, content_type = excluded.content_type, bytes = excluded.bytes,
         fetched_at = excluded.fetched_at`,
      url,
      file,
      type,
      body.length,
      now.toISOString(),
    );
  } catch {
    /* cache disque indisponible : l'image est servie quand même */
  }
  return { body, contentType: type };
}
