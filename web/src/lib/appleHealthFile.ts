/**
 * Import Apple Santé dans le navigateur (docs/DONNEES.md) : le fichier `export.zip` ou `export.xml` ne quitte
 * jamais l'appareil. Lecture en flux (Blob.slice + DecompressionStream « deflate-raw »), sans charger le fichier
 * en mémoire ; seuls les agrégats retenus (poids, pas par jour, FC au repos, tension, sommeil) sont envoyés au
 * serveur au format `fitwebapp-import`, avec l'aperçu et le rapport d'erreurs habituels.
 *
 * Sécurité : aucune entité XML n'est résolue (le lecteur de `shared/appleHealth.ts` refuse `<!ENTITY` et toute
 * référence non prédéfinie) ; taille du fichier et volume décompressé bornés.
 */
import { AppleHealthError, AppleHealthParser, type AppleHealthData } from '@shared/appleHealth';

/** Taille maximale du fichier choisi (un export de plusieurs années pèse souvent 100 à 500 Mo compressé). */
export const APPLE_MAX_FILE_BYTES = 1024 * 1024 * 1024;
/** Volume décompressé maximal lu (protection contre les « bombes » de décompression). */
export const APPLE_MAX_XML_BYTES = 4 * 1024 * 1024 * 1024;

export type AppleFileErrorCode = 'tooLarge' | 'notZip' | 'noExport' | 'unsupported' | 'entities' | 'malformed' | 'not_health' | 'tooBig';

export class AppleFileError extends Error {
  constructor(readonly code: AppleFileErrorCode) {
    super(`Apple Santé : ${code}`);
    this.name = 'AppleFileError';
  }
}

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

async function bytes(blob: Blob, start: number, end: number): Promise<DataView> {
  const part = blob.slice(Math.max(0, start), Math.min(blob.size, end));
  const buf = typeof part.arrayBuffer === 'function' ? await part.arrayBuffer() : await new Response(part).arrayBuffer();
  return new DataView(buf);
}

const u64 = (v: DataView, at: number): number => Number(v.getBigUint64(at, true));

/** Répertoire central d'une archive ZIP (ZIP64 compris). */
export async function readZipDirectory(blob: Blob): Promise<ZipEntry[]> {
  // Fin du répertoire central : 22 octets + commentaire (65 535 au plus).
  const tailStart = Math.max(0, blob.size - (22 + 65_535 + 20));
  const tail = await bytes(blob, tailStart, blob.size);
  let eocd = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd === -1) throw new AppleFileError('notZip');
  let count = tail.getUint16(eocd + 10, true);
  let cdSize = tail.getUint32(eocd + 12, true);
  let cdOffset = tail.getUint32(eocd + 16, true);
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    // Localisateur ZIP64 juste avant la fin du répertoire central.
    const loc = eocd - 20;
    if (loc < 0 || tail.getUint32(loc, true) !== 0x07064b50) throw new AppleFileError('notZip');
    const eocd64At = u64(tail, loc + 8);
    const e64 = await bytes(blob, eocd64At, eocd64At + 56);
    if (e64.getUint32(0, true) !== 0x06064b50) throw new AppleFileError('notZip');
    count = u64(e64, 32);
    cdSize = u64(e64, 40);
    cdOffset = u64(e64, 48);
  }
  if (cdOffset + cdSize > blob.size || count > 1_000_000) throw new AppleFileError('notZip');
  const cd = await bytes(blob, cdOffset, cdOffset + cdSize);
  const entries: ZipEntry[] = [];
  const decoder = new TextDecoder();
  let p = 0;
  for (let n = 0; n < count && p + 46 <= cd.byteLength; n++) {
    if (cd.getUint32(p, true) !== 0x02014b50) throw new AppleFileError('notZip');
    const method = cd.getUint16(p + 10, true);
    let compressedSize = cd.getUint32(p + 20, true);
    let uncompressedSize = cd.getUint32(p + 24, true);
    const nameLen = cd.getUint16(p + 28, true);
    const extraLen = cd.getUint16(p + 30, true);
    const commentLen = cd.getUint16(p + 32, true);
    let localHeaderOffset = cd.getUint32(p + 42, true);
    const name = decoder.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLen));
    // Champ supplémentaire ZIP64 (0x0001) : tailles et position sur 64 bits, dans cet ordre, si saturées.
    let e = p + 46 + nameLen;
    const extraEnd = e + extraLen;
    while (e + 4 <= extraEnd) {
      const id = cd.getUint16(e, true);
      const size = cd.getUint16(e + 2, true);
      if (id === 0x0001) {
        let q = e + 4;
        if (uncompressedSize === 0xffffffff) {
          uncompressedSize = u64(cd, q);
          q += 8;
        }
        if (compressedSize === 0xffffffff) {
          compressedSize = u64(cd, q);
          q += 8;
        }
        if (localHeaderOffset === 0xffffffff) localHeaderOffset = u64(cd, q);
      }
      e += 4 + size;
    }
    entries.push({ name, method, compressedSize, uncompressedSize, localHeaderOffset });
    p = extraEnd + commentLen;
  }
  return entries;
}

/** `apple_health_export/export.xml` (ou `export.xml` à la racine) ; jamais `export_cda.xml`. */
export function findExportEntry(entries: ReadonlyArray<ZipEntry>): ZipEntry | null {
  return entries.find((e) => /(^|\/)export\.xml$/i.test(e.name) && !e.name.startsWith('__MACOSX')) ?? null;
}

async function entryStream(blob: Blob, entry: ZipEntry): Promise<ReadableStream<Uint8Array>> {
  const head = await bytes(blob, entry.localHeaderOffset, entry.localHeaderOffset + 30);
  if (head.getUint32(0, true) !== 0x04034b50) throw new AppleFileError('notZip');
  const start = entry.localHeaderOffset + 30 + head.getUint16(26, true) + head.getUint16(28, true);
  const raw = blob.slice(start, start + entry.compressedSize).stream() as ReadableStream<Uint8Array>;
  if (entry.method === 0) return raw;
  if (entry.method !== 8 || typeof DecompressionStream === 'undefined') throw new AppleFileError('unsupported');
  return raw.pipeThrough(new DecompressionStream('deflate-raw') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>);
}

const isZip = async (blob: Blob): Promise<boolean> => {
  if (blob.size < 4) return false;
  const v = await bytes(blob, 0, 4);
  return v.getUint32(0, true) === 0x04034b50;
};

export interface AppleReadOptions {
  /** Garder seulement les mesures à partir de ce jour inclus. */
  from?: string | null;
  /** Progression de 0 à 1 (octets lus / taille). */
  onProgress?: (ratio: number) => void;
  signal?: AbortSignal;
}

/** Lit un export Apple Santé (.zip ou .xml) en flux et renvoie les agrégats retenus. */
export async function readAppleHealthFile(file: Blob, options: AppleReadOptions = {}): Promise<AppleHealthData> {
  if (file.size > APPLE_MAX_FILE_BYTES) throw new AppleFileError('tooLarge');
  let stream: ReadableStream<Uint8Array>;
  let total: number;
  if (await isZip(file)) {
    const entry = findExportEntry(await readZipDirectory(file));
    if (!entry) throw new AppleFileError('noExport');
    if (entry.uncompressedSize > APPLE_MAX_XML_BYTES) throw new AppleFileError('tooBig');
    stream = await entryStream(file, entry);
    total = entry.uncompressedSize || entry.compressedSize;
  } else {
    stream = file.stream() as ReadableStream<Uint8Array>;
    total = file.size;
  }
  const parser = new AppleHealthParser({ from: options.from ?? null });
  const decoder = new TextDecoder('utf-8');
  const reader = stream.getReader();
  let read = 0;
  let lastReport = 0;
  try {
    for (;;) {
      if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const { value, done } = await reader.read();
      if (done) break;
      read += value.byteLength;
      if (read > APPLE_MAX_XML_BYTES) throw new AppleFileError('tooBig');
      parser.push(decoder.decode(value, { stream: true }));
      if (options.onProgress && read - lastReport > 4 * 1024 * 1024) {
        lastReport = read;
        options.onProgress(Math.min(1, total ? read / total : 0));
      }
    }
    parser.push(decoder.decode());
    options.onProgress?.(1);
    return parser.finish();
  } catch (e) {
    if (e instanceof AppleHealthError) throw new AppleFileError(e.code);
    if (e instanceof TypeError && !(e instanceof AppleFileError)) throw new AppleFileError('malformed');
    throw e;
  } finally {
    reader.releaseLock();
  }
}

/** Document `fitwebapp-import` envoyé au serveur (aperçu puis import). */
export function appleHealthImportContent(data: AppleHealthData): string {
  return JSON.stringify({
    format: 'fitwebapp-import',
    version: 1,
    weights: data.weights,
    wellbeing: data.wellbeing,
    blood_pressure: data.blood_pressure,
  });
}

export const appleHealthIsEmpty = (d: AppleHealthData): boolean =>
  d.weights.length === 0 && d.wellbeing.length === 0 && d.blood_pressure.length === 0;
