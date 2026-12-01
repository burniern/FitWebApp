/** Purge des données d'authentification expirées (appelée au démarrage puis chaque jour). */
import { run, type Db } from '../db/index';
import { purgeFailures } from './rateLimit';

const DAY_MS = 24 * 60 * 60 * 1000;

export function purgeExpiredAuthData(db: Db, now: Date): void {
  const iso = now.toISOString();
  purgeFailures(db, now);
  run(db, 'DELETE FROM webauthn_challenges WHERE expires_at <= ?', iso);
  run(db, 'DELETE FROM login_tickets WHERE expires_at <= ?', iso);
  run(db, 'DELETE FROM auth_sessions WHERE expires_at <= ? OR idle_expires_at <= ?', iso, iso);
  run(db, 'DELETE FROM reset_tokens WHERE expires_at <= ?', new Date(now.getTime() - 30 * DAY_MS).toISOString());
  run(db, 'DELETE FROM invitations WHERE expires_at <= ?', new Date(now.getTime() - 365 * DAY_MS).toISOString());
  run(
    db,
    'UPDATE users SET totp_pending_enc = NULL, totp_pending_at = NULL WHERE totp_pending_at IS NOT NULL AND totp_pending_at <= ?',
    new Date(now.getTime() - DAY_MS).toISOString(),
  );
}
