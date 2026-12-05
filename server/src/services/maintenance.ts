/** Purge des données d'authentification expirées (appelée au démarrage puis chaque jour). */
import { all, run, transaction, type Db } from '../db/index';
import { audit, detachAuditUser } from './audit';
import { purgeStripeEvents } from './donations';
import { purgeFailures } from './rateLimit';

const DAY_MS = 24 * 60 * 60 * 1000;

export function purgeExpiredAuthData(db: Db, now: Date): void {
  const iso = now.toISOString();
  purgeFailures(db, now);
  purgeStripeEvents(db, now);
  run(db, 'DELETE FROM webauthn_challenges WHERE expires_at <= ?', iso);
  run(db, 'DELETE FROM login_tickets WHERE expires_at <= ?', iso);
  run(db, 'DELETE FROM auth_sessions WHERE expires_at <= ? OR idle_expires_at <= ?', iso, iso);
  run(db, 'DELETE FROM reset_tokens WHERE expires_at <= ?', new Date(now.getTime() - 30 * DAY_MS).toISOString());
  run(db, 'DELETE FROM invitations WHERE expires_at <= ?', new Date(now.getTime() - 365 * DAY_MS).toISOString());
  run(db, 'DELETE FROM email_tokens WHERE expires_at <= ?', new Date(now.getTime() - 30 * DAY_MS).toISOString());
  run(db, 'DELETE FROM signup_attempts WHERE created_at <= ?', new Date(now.getTime() - 2 * DAY_MS).toISOString());
  run(db, 'DELETE FROM email_log WHERE created_at <= ?', new Date(now.getTime() - 400 * DAY_MS).toISOString());
  run(
    db,
    'UPDATE users SET totp_pending_enc = NULL, totp_pending_at = NULL WHERE totp_pending_at IS NOT NULL AND totp_pending_at <= ?',
    new Date(now.getTime() - DAY_MS).toISOString(),
  );
}

/** Délai après lequel un compte inscrit dont l'adresse n'a jamais été vérifiée est supprimé. */
export const UNVERIFIED_RETENTION_DAYS = 7;

/**
 * Supprime (avec toutes leurs données) les comptes `user` créés par inscription dont l'adresse n'a jamais été
 * vérifiée après 7 jours. À n'appeler que si les e-mails sont activés (sinon aucune vérification n'est possible).
 * Seuls les comptes à qui un lien de vérification a été envoyé **à l'inscription** (jeton `verify` créé dans les
 * 10 minutes suivant la création du compte) sont concernés : les comptes créés en mode « e-mails désactivés »
 * (phase amis), les comptes historiques sans adresse et ceux dont l'adresse a été ajoutée plus tard ne sont jamais
 * supprimés automatiquement lorsque RESEND_API_KEY est configurée ensuite. Renvoie le nombre de comptes supprimés.
 */
export function purgeUnverifiedAccounts(db: Db, now: Date): number {
  const limit = new Date(now.getTime() - UNVERIFIED_RETENTION_DAYS * DAY_MS).toISOString();
  const users = all<{ id: number; username: string }>(
    db,
    `SELECT u.id, u.username FROM users u
      WHERE u.role = 'user' AND u.email IS NOT NULL AND u.email_verified_at IS NULL AND u.created_at <= ?
        AND EXISTS (SELECT 1 FROM email_tokens t WHERE t.user_id = u.id AND t.purpose = 'verify'
                     AND julianday(t.created_at) <= julianday(u.created_at) + 10.0 / 1440)`,
    limit,
  );
  for (const u of users) {
    transaction(db, () => {
      run(db, 'DELETE FROM users WHERE id = ?', u.id);
      run(db, 'DELETE FROM meta WHERE key = ?', `reminders_defaults_seeded:${u.id}`);
      detachAuditUser(db, u.id);
    });
    audit(db, now, { event: 'account_purged', username: u.username, details: { reason: 'email_unverified' } });
  }
  return users.length;
}
