/**
 * Téléchargement en tâche de fond des images d'exercices (free-exercise-db) vers DATA_DIR/exercises/<id>/<n>.jpg.
 * - concurrence limitée, 3 tentatives par image avec attente croissante ;
 * - écriture atomique (fichier temporaire puis rename) : jamais d'image tronquée servie ;
 * - arrêt après N échecs réseau consécutifs (réseau indisponible) : reprise au prochain démarrage ;
 * - état consultable (exposé par /api/health).
 */
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { HealthResponse } from '../../../shared/types';
import { all, type Db } from '../db/index';
import type { FetchFn } from '../types';
import { IMAGE_PATH_RE, parseStringArray } from './exercises';

export type ExerciseImagesState = HealthResponse['exerciseImages'];

export interface ExerciseImagesOptions {
  db: Db;
  dataDir: string;
  baseUrl: string;
  fetch: FetchFn;
  concurrency?: number;
  attempts?: number;
  /** Attente avant la tentative n+1 : retryDelayMs × n. */
  retryDelayMs?: number;
  /** Nombre d'échecs (réseau / serveur) consécutifs au-delà duquel on abandonne jusqu'au prochain démarrage. */
  maxConsecutiveFailures?: number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  log?: (msg: string, extra?: Record<string, unknown>) => void;
}

/** Erreur définitive (404, contenu invalide) : inutile de réessayer, et ce n'est pas une panne réseau. */
class PermanentError extends Error {}

const JPEG_MAGIC = [0xff, 0xd8, 0xff];

export class ExerciseImageDownloader {
  private readonly opts: Required<Omit<ExerciseImagesOptions, 'log'>> & Pick<ExerciseImagesOptions, 'log'>;
  private current: ExerciseImagesState = { total: 0, downloaded: 0, status: 'idle' };
  private readonly abort = new AbortController();
  private running: Promise<ExerciseImagesState> | null = null;

  constructor(options: ExerciseImagesOptions) {
    this.opts = {
      concurrency: 4,
      attempts: 3,
      retryDelayMs: 2000,
      maxConsecutiveFailures: 12,
      timeoutMs: 30_000,
      sleep: (ms) => new Promise((r) => setTimeout(r, ms).unref?.()),
      ...options,
      baseUrl: options.baseUrl.endsWith('/') ? options.baseUrl : `${options.baseUrl}/`,
    };
  }

  state(): ExerciseImagesState {
    return { ...this.current };
  }

  /** Lance (une seule fois) le téléchargement des images manquantes. */
  start(): Promise<ExerciseImagesState> {
    this.running ??= this.run();
    return this.running;
  }

  /** Interrompt les téléchargements en cours (arrêt du serveur). */
  stop(): void {
    this.abort.abort();
  }

  private target(rel: string): string {
    return join(this.opts.dataDir, 'exercises', rel);
  }

  private listImages(): string[] {
    const rows = all<{ images: string }>(this.opts.db, 'SELECT images FROM exercises WHERE custom = 0 ORDER BY id');
    const out: string[] = [];
    for (const r of rows) for (const p of parseStringArray(r.images)) if (IMAGE_PATH_RE.test(p)) out.push(p);
    return out;
  }

  private async run(): Promise<ExerciseImagesState> {
    const images = this.listImages();
    const missing = images.filter((p) => !existsSync(this.target(p)));
    this.current = { total: images.length, downloaded: images.length - missing.length, status: 'running' };
    if (missing.length === 0) {
      this.current.status = 'done';
      return this.state();
    }
    this.opts.log?.('Téléchargement des images d’exercices', { missing: missing.length, total: images.length });

    let next = 0;
    let consecutive = 0;
    let transientFailures = 0;
    let permanentFailures = 0;
    let gaveUp = false;

    const worker = async () => {
      while (!gaveUp && !this.abort.signal.aborted) {
        const rel = missing[next++];
        if (rel === undefined) return;
        try {
          await this.download(rel);
          this.current.downloaded++;
          consecutive = 0;
        } catch (err) {
          if (this.abort.signal.aborted) return;
          if (err instanceof PermanentError) {
            permanentFailures++;
            continue;
          }
          transientFailures++;
          consecutive++;
          if (consecutive >= this.opts.maxConsecutiveFailures) gaveUp = true;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, this.opts.concurrency) }, worker));

    if (this.abort.signal.aborted) {
      this.current.status = 'idle';
    } else if (gaveUp || transientFailures > 0) {
      this.current.status = 'error';
      this.opts.log?.(
        gaveUp
          ? 'Images d’exercices : source injoignable, nouvel essai au prochain démarrage'
          : 'Images d’exercices : certaines images n’ont pas pu être téléchargées',
        { downloaded: this.current.downloaded, total: this.current.total },
      );
    } else {
      this.current.status = 'done';
      this.opts.log?.('Images d’exercices téléchargées', {
        downloaded: this.current.downloaded,
        total: this.current.total,
        unavailable: permanentFailures,
      });
    }
    return this.state();
  }

  private async download(rel: string): Promise<void> {
    const m = IMAGE_PATH_RE.exec(rel)!;
    const url = `${this.opts.baseUrl}${encodeURIComponent(m[1]!)}/${m[2]}.jpg`;
    let lastErr: unknown;
    for (let attempt = 1; attempt <= this.opts.attempts; attempt++) {
      if (this.abort.signal.aborted) throw new Error('interrompu');
      try {
        const body = await this.fetchImage(url);
        await this.writeAtomic(rel, body);
        return;
      } catch (err) {
        if (err instanceof PermanentError) throw err;
        lastErr = err;
        if (attempt < this.opts.attempts) await this.opts.sleep(this.opts.retryDelayMs * attempt);
      }
    }
    throw lastErr;
  }

  private async fetchImage(url: string): Promise<Buffer> {
    const signal = AbortSignal.any([this.abort.signal, AbortSignal.timeout(this.opts.timeoutMs)]);
    const res = await this.opts.fetch(url, { signal });
    if (res.status === 404 || res.status === 410) throw new PermanentError(`HTTP ${res.status}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < JPEG_MAGIC.length || JPEG_MAGIC.some((b, i) => buf[i] !== b)) {
      throw new PermanentError('contenu non JPEG');
    }
    return buf;
  }

  private async writeAtomic(rel: string, body: Buffer): Promise<void> {
    const file = this.target(rel);
    await mkdir(dirname(file), { recursive: true });
    const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
    try {
      await writeFile(tmp, body);
      await rename(tmp, file);
    } catch (err) {
      await rm(tmp, { force: true });
      throw err;
    }
  }
}
