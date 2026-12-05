/**
 * Arrêt propre du serveur (SIGTERM envoyé par Docker, Watchtower ou Container Manager) :
 * 1. arrêt des tâches périodiques (rappels, sauvegardes, supervision, téléchargements) ;
 * 2. fermeture de Fastify : plus de nouvelles connexions, attente des requêtes en cours ;
 * 3. fermeture de la base (`closeDb` : point de contrôle WAL PASSIVE puis fermeture) ;
 * 4. sortie avec le code 0.
 * Un délai de garde (20 s, inférieur au `stop_grace_period` de 30 s de docker-compose.yml) force la fermeture de la
 * base et la sortie (code 1) si une requête ne se termine pas : Docker n'a jamais à tuer le processus (SIGKILL).
 */
import type { Db } from '../db/index';
import { closeDb } from '../db/index';

export const SHUTDOWN_TIMEOUT_MS = 20_000;

export interface ShutdownDeps {
  app: { close(): Promise<unknown> };
  db: Db;
  /** Fonctions d'arrêt des tâches périodiques. */
  stoppers: Array<() => void>;
  log: (msg: string, extra?: Record<string, unknown>) => void;
  exit: (code: number) => void;
  timeoutMs?: number;
}

/** Crée le gestionnaire d'arrêt (idempotent : un second signal est ignoré). */
export function createShutdown(deps: ShutdownDeps): (signal: string) => Promise<void> {
  let closing = false;
  return async (signal: string) => {
    if (closing) return;
    closing = true;
    const t0 = Date.now();
    deps.log(`${signal} reçu, arrêt en cours…`);
    const guard = setTimeout(() => {
      deps.log('Arrêt trop long : fermeture forcée de la base', { ms: Date.now() - t0 });
      closeDb(deps.db);
      deps.exit(1);
    }, deps.timeoutMs ?? SHUTDOWN_TIMEOUT_MS);
    guard.unref();
    for (const stop of deps.stoppers) {
      try {
        stop();
      } catch {
        // une tâche qui refuse de s'arrêter n'empêche pas la fermeture de la base
      }
    }
    let code = 0;
    try {
      await deps.app.close();
    } catch (err) {
      code = 1;
      deps.log('Fermeture du serveur HTTP en erreur', { err: String(err) });
    }
    const checkpoint = closeDb(deps.db);
    clearTimeout(guard);
    deps.log('Base fermée, arrêt terminé', { ms: Date.now() - t0, checkpoint });
    deps.exit(code);
  };
}
