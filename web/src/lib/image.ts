/**
 * Compression des photos de repas côté client avant envoi à l'analyse IA (docs/ARCHITECTURE.md §11) :
 * côté le plus long 1280 px, JPEG qualité 0,8, qualité réduite jusqu'à ≤ 1,5 Mo, orientation EXIF respectée.
 * La logique de calcul (dimensions, boucle de qualité) est pure et testée séparément.
 */

export const MAX_SIDE_PX = 1280;
export const MAX_BYTES = 1.5 * 1024 * 1024;
export const START_QUALITY = 0.8;
export const MIN_QUALITY = 0.4;
export const QUALITY_STEP = 0.1;

/** Dimensions cibles : réduit (jamais n'agrandit) pour que le côté le plus long fasse au plus `maxSide`. */
export function targetSize(width: number, height: number, maxSide = MAX_SIDE_PX): { width: number; height: number } {
  if (!(width > 0) || !(height > 0)) return { width: 0, height: 0 };
  const longest = Math.max(width, height);
  if (longest <= maxSide) return { width: Math.round(width), height: Math.round(height) };
  const scale = maxSide / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** Suite des qualités essayées : 0,8 ; 0,7 ; … ; 0,4. */
export function qualitySteps(start = START_QUALITY, min = MIN_QUALITY, step = QUALITY_STEP): number[] {
  const out: number[] = [];
  for (let q = start; q >= min - 1e-9; q -= step) out.push(Math.round(q * 100) / 100);
  return out;
}

/**
 * Encode avec une qualité décroissante jusqu'à passer sous `maxBytes`.
 * Si aucune qualité ne suffit, renvoie le plus petit résultat obtenu (le serveur accepte jusqu'à 4 Mo).
 */
export async function encodeUnderLimit(
  encode: (quality: number) => Promise<Blob>,
  maxBytes = MAX_BYTES,
  qualities: number[] = qualitySteps(),
): Promise<{ blob: Blob; quality: number }> {
  let best: { blob: Blob; quality: number } | null = null;
  for (const quality of qualities) {
    const blob = await encode(quality);
    if (!best || blob.size < best.blob.size) best = { blob, quality };
    if (blob.size <= maxBytes) return { blob, quality };
  }
  if (!best) throw new Error('Aucune qualité à essayer.');
  return best;
}

type Drawable = { source: CanvasImageSource; width: number; height: number; close: () => void };

/** Décode le fichier en respectant l'orientation EXIF (createImageBitmap, repli sur <img>). */
async function decode(file: Blob): Promise<Drawable> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
    } catch {
      // Options non prises en charge ou format illisible : repli sur <img>.
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Image illisible.'));
      img.src = url;
    });
    // Les navigateurs récents (dont Safari ≥ 13.1) appliquent l'orientation EXIF à <img> (image-orientation: from-image).
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
}

function canvasToBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Encodage JPEG impossible.'))), 'image/jpeg', quality);
  });
}

export class ImageCompressionError extends Error {
  constructor() {
    super('Impossible de lire cette photo. Essayez avec une autre image (JPEG ou PNG).');
    this.name = 'ImageCompressionError';
  }
}

/** Redimensionne et compresse une photo en JPEG prêt à l'envoi. */
export async function compressImage(file: Blob): Promise<Blob> {
  let img: Drawable;
  try {
    img = await decode(file);
  } catch {
    throw new ImageCompressionError();
  }
  try {
    const { width, height } = targetSize(img.width, img.height);
    if (width === 0 || height === 0) throw new ImageCompressionError();
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new ImageCompressionError();
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img.source, 0, 0, width, height);
    const { blob } = await encodeUnderLimit((q) => canvasToBlob(canvas, q));
    // Libère la mémoire du canvas (important sur iOS).
    canvas.width = 0;
    canvas.height = 0;
    return blob;
  } catch (e) {
    if (e instanceof ImageCompressionError) throw e;
    throw new ImageCompressionError();
  } finally {
    img.close();
  }
}
