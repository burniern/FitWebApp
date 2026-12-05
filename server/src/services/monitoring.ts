/**
 * Supervision de production (docs/SUPERVISION.md) :
 * - état de préparation (« readiness ») : base, migrations, espace disque, âge de la dernière sauvegarde locale,
 *   réplication Litestream (si elle est utilisée) ;
 * - ping sortant facultatif (HEALTHCHECK_PING_URL) à intervalle régulier et après chaque sauvegarde ;
 * - alerte push aux super admins (au plus une par jour et par motif) : sauvegarde en échec, disque presque plein,
 *   réplication arrêtée.
 * Les détails (âges, pourcentages) ne sont exposés qu'au super admin ; la route publique ne renvoie que des états.
 */
import { existsSync, readdirSync, statfsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { ReadinessCheckKey, ReadinessResponse, ReadinessStatus } from '../../../shared/types';
import type { MonitoringConfig } from '../config';
import { all, get, getMeta, setMeta, type Db } from '../db/index';
import type { FetchFn, PushSender } from '../types';
import { backupState, type BackupResult } from './backup';
import { sendPing } from './healthPing';
import { t, type MessageKey } from './i18n';
import { getPreferences } from './preferences';
import { REMINDER_OPTIONS, sendToUser } from './push';

const HOUR_MS = 60 * 60 * 1000;
const GIB = 1024 ** 3;

/** Seuils (constantes documentées dans docs/SUPERVISION.md). */
export const THRESHOLDS = {
  /** Copie quotidienne : faite à 03:00, réessayée toutes les 10 min ; « en retard » au-delà de 30 h, en échec au-delà de 54 h. */
  backupWarnHours: 30,
  backupFailHours: 54,
  /** Disque : alerte sous 10 % ou 5 Gio libres, échec sous 3 % ou 1 Gio. */
  diskWarnRatio: 0.1,
  diskWarnBytes: 5 * GIB,
  diskFailRatio: 0.03,
  diskFailBytes: 1 * GIB,
  /** Réplication : base modifiée depuis plus de 15 min sans nouveau fichier Litestream → arrêtée. */
  replicationStaleMs: 15 * 60 * 1000,
} as const;

/** Dossier de travail de Litestream à côté de la base (présent dès que Litestream a répliqué une fois). */
export const LITESTREAM_META_DIR = '.fitwebapp.db-litestream';
export const DB_FILE = 'fitwebapp.db';

export interface DiskUsage {
  freeBytes: number;
  totalBytes: number;
}

export interface ReadinessReport {
  ok: boolean;
  status: ReadinessResponse['status'];
  checks: Record<ReadinessCheckKey, ReadinessStatus>;
  details: {
    migrations: { applied: number; expected: number };
    disk: (DiskUsage & { freeRatio: number }) | null;
    backup: { lastDate: string | null; ageHours: number | null; count: number; failedSinceLastSuccess: boolean };
    replication: { lagMinutes: number | null; lastActivityAt: string | null };
  };
}

export interface ReadinessInput {
  db: Db;
  dataDir: string;
  now: Date;
  /** Démarrage du processus : une installation neuve n'a pas encore de copie quotidienne. */
  startedAt: Date;
  /** Numéro de la dernière migration livrée avec le code. */
  expectedMigration: number;
  /** Espace disque du volume de données (injectable pour les tests). */
  disk?: (path: string) => DiskUsage;
}

export function diskUsage(path: string): DiskUsage {
  const s = statfsSync(path);
  return { freeBytes: s.bavail * s.bsize, totalBytes: s.blocks * s.bsize };
}

function mtimeMs(path: string): number | null {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return null;
  }
}

/** Instant (ms) du fichier le plus récent sous `dir` (profondeur et nombre d'entrées bornés), ou null. */
function newestFileMs(dir: string, depth = 4, budget = { n: 20_000 }): number | null {
  let newest: number | null = null;
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const e of entries) {
    if (--budget.n < 0) break;
    const p = join(dir, e.name);
    const m = e.isDirectory() ? (depth > 0 ? newestFileMs(p, depth - 1, budget) : null) : mtimeMs(p);
    if (m !== null && (newest === null || m > newest)) newest = m;
  }
  return newest;
}

/** Calcule l'état de préparation. Ne lève jamais d'exception : une vérification impossible vaut « fail ». */
export function computeReadiness(input: ReadinessInput): ReadinessReport {
  const { db, dataDir, now } = input;
  const checks: Record<ReadinessCheckKey, ReadinessStatus> = {
    database: 'fail',
    migrations: 'fail',
    disk: 'fail',
    backup: 'fail',
    replication: 'disabled',
  };
  const details: ReadinessReport['details'] = {
    migrations: { applied: 0, expected: input.expectedMigration },
    disk: null,
    backup: { lastDate: null, ageHours: null, count: 0, failedSinceLastSuccess: false },
    replication: { lagMinutes: null, lastActivityAt: null },
  };

  // Base : une lecture simple.
  try {
    const applied = get<{ v: number | null }>(db, 'SELECT MAX(version) AS v FROM schema_migrations')?.v ?? 0;
    checks.database = 'ok';
    details.migrations.applied = applied;
    checks.migrations = applied >= input.expectedMigration ? 'ok' : 'fail';
  } catch {
    checks.database = 'fail';
  }

  // Espace disque du volume de données.
  try {
    const d = (input.disk ?? diskUsage)(dataDir);
    const freeRatio = d.totalBytes > 0 ? d.freeBytes / d.totalBytes : 0;
    details.disk = { ...d, freeRatio };
    checks.disk =
      freeRatio < THRESHOLDS.diskFailRatio || d.freeBytes < THRESHOLDS.diskFailBytes
        ? 'fail'
        : freeRatio < THRESHOLDS.diskWarnRatio || d.freeBytes < THRESHOLDS.diskWarnBytes
          ? 'warn'
          : 'ok';
  } catch {
    checks.disk = 'fail';
  }

  // Sauvegarde locale quotidienne.
  try {
    const st = backupState(db, join(dataDir, 'backups'));
    const failed = st.lastErrorAt !== null && (st.lastOkAt === null || st.lastErrorAt > st.lastOkAt);
    details.backup = {
      lastDate: st.lastFile?.date ?? null,
      ageHours: st.lastFile ? Math.round(((now.getTime() - st.lastFile.mtime.getTime()) / HOUR_MS) * 10) / 10 : null,
      count: st.count,
      failedSinceLastSuccess: failed,
    };
    const age = details.backup.ageHours;
    if (failed) checks.backup = 'fail';
    else if (age === null) checks.backup = now.getTime() - input.startedAt.getTime() < 27 * HOUR_MS ? 'ok' : 'fail';
    else checks.backup = age <= THRESHOLDS.backupWarnHours ? 'ok' : age <= THRESHOLDS.backupFailHours ? 'warn' : 'fail';
  } catch {
    checks.backup = 'fail';
  }

  // Réplication Litestream : le conteneur litestream partage le dossier de données ; son dossier de travail
  // reçoit un nouveau fichier LTX à chaque transaction répliquée. Absent : réplication non utilisée.
  const metaDir = join(dataDir, LITESTREAM_META_DIR);
  if (existsSync(metaDir)) {
    const last = newestFileMs(metaDir);
    const changed = Math.max(mtimeMs(join(dataDir, DB_FILE)) ?? 0, mtimeMs(join(dataDir, `${DB_FILE}-wal`)) ?? 0);
    details.replication.lastActivityAt = last === null ? null : new Date(last).toISOString();
    const lag = last === null ? (changed > 0 ? changed : null) : changed - last;
    details.replication.lagMinutes = lag === null ? null : Math.max(0, Math.round(lag / 60_000));
    checks.replication = last === null || (lag !== null && lag > THRESHOLDS.replicationStaleMs) ? 'fail' : 'ok';
  }

  const values = Object.values(checks);
  const ok = !values.includes('fail');
  return { ok, status: !ok ? 'fail' : values.includes('warn') ? 'degraded' : 'ok', checks, details };
}

/** Vue publique : états seulement (aucun chemin, aucune taille, aucune date). */
export function publicReadiness(r: ReadinessReport): ReadinessResponse {
  return { ok: r.ok, status: r.status, checks: { ...r.checks } };
}

// ───────────────────────── Alertes aux super admins ─────────────────────────

export type OpsAlertKind = 'backup_failed' | 'disk_low' | 'replication_stale';

const ALERT_KEYS: Record<OpsAlertKind, MessageKey> = {
  backup_failed: 'push.ops.backup_failed',
  disk_low: 'push.ops.disk_low',
  replication_stale: 'push.ops.replication_stale',
};

/** Intervalle minimal entre deux alertes du même motif. */
export const ALERT_COOLDOWN_MS = 24 * HOUR_MS;

export interface AlertDeps {
  db: Db;
  push: PushSender | null;
  tz: string;
  log: (msg: string, extra?: Record<string, unknown>) => void;
}

/**
 * Notifie (push) les super admins actifs, au plus une fois par 24 h et par motif (horodatage en table meta, donc
 * conservé après un redémarrage). Toujours journalisé. Renvoie le nombre de notifications envoyées.
 */
export async function alertSuperadmins(
  deps: AlertDeps,
  kind: OpsAlertKind,
  now: Date,
  params: Record<string, string | number> = {},
): Promise<number> {
  const key = `ops_alert:${kind}`;
  const last = getMeta(deps.db, key);
  if (last && now.getTime() - new Date(last).getTime() < ALERT_COOLDOWN_MS) return 0;
  setMeta(deps.db, key, now.toISOString());
  deps.log('Alerte d’exploitation', { kind, ...params });
  if (!deps.push) return 0;
  const admins = all<{ id: number }>(deps.db, "SELECT id FROM users WHERE role = 'superadmin' AND status = 'active'");
  let sent = 0;
  for (const a of admins) {
    const { locale } = getPreferences(deps.db, a.id, deps.tz);
    const r = await sendToUser(
      deps.db,
      deps.push,
      a.id,
      { title: t(locale, 'push.ops.title'), body: t(locale, ALERT_KEYS[kind], params), tag: `ops-${kind}`, url: '/superadmin' },
      REMINDER_OPTIONS,
      deps.log,
    );
    sent += r.sent;
  }
  return sent;
}

// ───────────────────────── Boucle de supervision ─────────────────────────

export interface MonitorDeps extends AlertDeps {
  dataDir: string;
  monitoring: MonitoringConfig;
  fetch: FetchFn;
  now: () => Date;
  startedAt: Date;
  expectedMigration: number;
  disk?: (path: string) => DiskUsage;
}

/** Une vérification : ping périodique (succès si prêt, sinon échec) et alertes. */
export async function monitorTick(deps: MonitorDeps): Promise<ReadinessReport> {
  const now = deps.now();
  const report = computeReadiness({
    db: deps.db,
    dataDir: deps.dataDir,
    now,
    startedAt: deps.startedAt,
    expectedMigration: deps.expectedMigration,
    disk: deps.disk,
  });
  if (deps.monitoring.pingUrl) {
    const r = await sendPing(deps.fetch, deps.monitoring.pingUrl, report.ok ? 'success' : 'fail', deps.monitoring.allowedHosts);
    if (!r.ok) deps.log('Ping de supervision sans succès', { status: r.status });
  }
  try {
    if (report.checks.disk === 'warn' || report.checks.disk === 'fail') {
      await alertSuperadmins(deps, 'disk_low', now, { free: Math.round((report.details.disk?.freeRatio ?? 0) * 1000) / 10 });
    }
    if (report.checks.backup === 'fail') await alertSuperadmins(deps, 'backup_failed', now);
    if (report.checks.replication === 'fail') await alertSuperadmins(deps, 'replication_stale', now);
  } catch (err) {
    deps.log('Alerte d’exploitation impossible', { err: String(err) });
  }
  return report;
}

/** À appeler après chaque tentative de sauvegarde quotidienne. */
export async function onBackupResult(deps: MonitorDeps, result: BackupResult): Promise<void> {
  const url = deps.monitoring.backupPingUrl ?? deps.monitoring.pingUrl;
  if (url) {
    const r = await sendPing(deps.fetch, url, result.ok ? 'success' : 'fail', deps.monitoring.allowedHosts);
    if (!r.ok) deps.log('Ping de supervision (sauvegarde) sans succès', { status: r.status });
  }
  if (!result.ok) {
    try {
      await alertSuperadmins(deps, 'backup_failed', deps.now());
    } catch (err) {
      deps.log('Alerte d’exploitation impossible', { err: String(err) });
    }
  }
}

/** Démarre la boucle (première vérification après 1 min, puis à chaque intervalle). Renvoie la fonction d'arrêt. */
export function startMonitoring(deps: MonitorDeps): () => void {
  let running = false;
  const run = () => {
    if (running) return;
    running = true;
    monitorTick(deps)
      .catch((err: unknown) => deps.log('Vérification de supervision impossible', { err: String(err) }))
      .finally(() => {
        running = false;
      });
  };
  const first = setTimeout(run, 60_000);
  const timer = setInterval(run, deps.monitoring.intervalMs);
  first.unref();
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
