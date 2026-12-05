import { existsSync, mkdirSync, readdirSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { getMeta, setMeta, type Db } from '../db/index';

const PREFIX = 'fitwebapp-';
const SUFFIX = '.db';
/** Copies quotidiennes : fitwebapp-AAAA-MM-JJ.db (les copies manuelles « manuel-… » ne sont jamais supprimées). */
export const BACKUP_FILE_RE = /^fitwebapp-\d{4}-\d{2}-\d{2}\.db$/;

/** Clés de la table meta : dernier succès / dernier échec de la sauvegarde quotidienne (horodatages ISO). */
export const META_BACKUP_OK = 'backup_last_ok_at';
export const META_BACKUP_ERROR = 'backup_last_error_at';

/** Date locale 'YYYY-MM-DD' (fuseau du processus, TZ=Europe/Zurich dans l'image). */
export function localISODate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Crée une copie cohérente de la base (VACUUM INTO) dans `dir` si celle du jour n'existe pas,
 * puis ne conserve que les `keep` copies les plus récentes. Renvoie le chemin créé ou null.
 * VACUUM INTO lit la base dans une transaction de lecture : compatible avec Litestream et sans bloquer les écritures.
 */
export function runBackup(db: Db, dir: string, now: Date, keep = 14): string | null {
  mkdirSync(dir, { recursive: true });
  const target = join(dir, `${PREFIX}${localISODate(now)}${SUFFIX}`);
  let created: string | null = null;
  if (!existsSync(target)) {
    const tmp = `${target}.partiel`;
    if (existsSync(tmp)) unlinkSync(tmp);
    try {
      db.prepare('VACUUM INTO ?').run(tmp);
      // Copie relue avant d'être retenue : une copie illisible ne remplace jamais une bonne copie.
      verifyBackupFile(tmp);
    } catch (err) {
      if (existsSync(tmp)) unlinkSync(tmp);
      throw err;
    }
    renameSync(tmp, target);
    created = target;
  }
  const files = readdirSync(dir)
    .filter((f) => BACKUP_FILE_RE.test(f))
    .sort();
  for (const f of files.slice(0, Math.max(0, files.length - keep))) unlinkSync(join(dir, f));
  return created;
}

/** Copie manuelle (commande `node dist/cli.js backup`) : manuel-fitwebapp-AAAAMMJJ-HHMMSS.db, jamais supprimée automatiquement. */
export function runManualBackup(db: Db, dir: string, now: Date): string {
  mkdirSync(dir, { recursive: true });
  const stamp = `${localISODate(now).replaceAll('-', '')}-${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
  const target = join(dir, `manuel-${PREFIX}${stamp}${SUFFIX}`);
  if (existsSync(target)) throw new Error(`La copie ${target} existe déjà.`);
  db.prepare('VACUUM INTO ?').run(target);
  verifyBackupFile(target);
  return target;
}

/** Ouvre une copie en lecture seule et vérifie son intégrité rapide (`PRAGMA quick_check`). Lève une erreur sinon. */
export function verifyBackupFile(path: string): void {
  const copy = new DatabaseSync(path, { readOnly: true });
  try {
    const row = copy.prepare('PRAGMA quick_check').get() as { quick_check?: string } | undefined;
    if (row?.quick_check !== 'ok') throw new Error(`copie corrompue (${row?.quick_check ?? 'résultat vide'})`);
  } finally {
    copy.close();
  }
}

export interface BackupState {
  /** Date (AAAA-MM-JJ) et instant de création de la copie quotidienne la plus récente, ou null. */
  lastFile: { date: string; mtime: Date } | null;
  count: number;
  lastOkAt: Date | null;
  lastErrorAt: Date | null;
}

/** État des sauvegardes locales (fichiers présents + derniers résultats enregistrés). */
export function backupState(db: Db, dir: string): BackupState {
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => BACKUP_FILE_RE.test(f)).sort() : [];
  const last = files.at(-1);
  let lastFile: BackupState['lastFile'] = null;
  if (last) {
    try {
      lastFile = { date: last.slice(PREFIX.length, PREFIX.length + 10), mtime: statSync(join(dir, last)).mtime };
    } catch {
      lastFile = null;
    }
  }
  const parse = (v: string | undefined) => (v ? new Date(v) : null);
  return { lastFile, count: files.length, lastOkAt: parse(getMeta(db, META_BACKUP_OK)), lastErrorAt: parse(getMeta(db, META_BACKUP_ERROR)) };
}

export type BackupResult = { ok: true; path: string } | { ok: false; error: string };

export interface ScheduleBackupsOptions {
  log: (msg: string, extra?: Record<string, unknown>) => void;
  now?: () => Date;
  keep?: number;
  /** Appelé après chaque tentative effective (copie créée ou échec) : ping de supervision, alerte. */
  onResult?: (result: BackupResult) => void;
}

/** Une vérification : la copie du jour est faite à partir de 03:00 (heure locale) si elle manque. */
export function backupTick(db: Db, dir: string, opts: ScheduleBackupsOptions): BackupResult | null {
  const d = (opts.now ?? (() => new Date()))();
  if (d.getHours() < 3) return null;
  let result: BackupResult | null = null;
  try {
    const created = runBackup(db, dir, d, opts.keep);
    if (created) {
      setMeta(db, META_BACKUP_OK, d.toISOString());
      opts.log('Sauvegarde créée', { path: created });
      result = { ok: true, path: created };
    }
  } catch (err) {
    const error = (err as Error).message;
    try {
      setMeta(db, META_BACKUP_ERROR, d.toISOString());
    } catch {
      // base indisponible : l'échec reste journalisé
    }
    opts.log('Échec de la sauvegarde', { error });
    result = { ok: false, error };
  }
  if (result) opts.onResult?.(result);
  return result;
}

/** Vérifie toutes les 10 minutes ; la copie du jour est faite à partir de 03:00 (heure locale). */
export function scheduleBackups(db: Db, dir: string, opts: ScheduleBackupsOptions): () => void {
  const timer = setInterval(() => backupTick(db, dir, opts), 10 * 60 * 1000);
  timer.unref();
  return () => clearInterval(timer);
}
