import { existsSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import type { Db } from '../db/index';

const PREFIX = 'fitwebapp-';
const SUFFIX = '.db';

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
 */
export function runBackup(db: Db, dir: string, now: Date, keep = 14): string | null {
  mkdirSync(dir, { recursive: true });
  const target = join(dir, `${PREFIX}${localISODate(now)}${SUFFIX}`);
  let created: string | null = null;
  if (!existsSync(target)) {
    db.prepare('VACUUM INTO ?').run(target);
    created = target;
  }
  const files = readdirSync(dir)
    .filter((f) => f.startsWith(PREFIX) && f.endsWith(SUFFIX))
    .sort();
  for (const f of files.slice(0, Math.max(0, files.length - keep))) unlinkSync(join(dir, f));
  return created;
}

/** Vérifie toutes les 10 minutes ; la copie du jour est faite à partir de 03:00 (heure locale). */
export function scheduleBackups(db: Db, dir: string, log: (msg: string) => void, now = () => new Date()): () => void {
  const tick = () => {
    const d = now();
    if (d.getHours() < 3) return;
    try {
      const created = runBackup(db, dir, d);
      if (created) log(`Sauvegarde créée : ${created}`);
    } catch (err) {
      log(`Échec de la sauvegarde : ${(err as Error).message}`);
    }
  };
  const timer = setInterval(tick, 10 * 60 * 1000);
  timer.unref();
  return () => clearInterval(timer);
}
