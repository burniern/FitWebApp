/**
 * Envoi des e-mails du compte (phase 10) : construction du message (modèles FR), envoi par le `Mailer` injecté,
 * journal minimal `email_log` (catégorie, succès, date — jamais l'adresse ni le contenu), erreurs journalisées.
 * `dispatch` n'attend pas l'envoi (durée de réponse identique, anti-énumération) ; `deliver` l'attend.
 */
import type { FastifyInstance } from 'fastify';
import { get, run, type Db } from '../db/index';
import type { MailContent, TemplateContext } from './emailTemplates';
import { intlLocale } from './i18n';
import { MailerError } from './mailer';
import { getPreferences } from './preferences';

export interface Recipient {
  to: string;
  ctx: TemplateContext;
  /** Fuseau horaire du compte (dates affichées dans les e-mails). */
  timeZone: string;
}

/** Contexte de modèle pour un compte (nom affiché, langue + pays et fuseau de ses préférences). */
export function recipientFor(app: FastifyInstance, userId: number, to?: string): Recipient | null {
  const u = get<{ email: string | null; display_name: string; username: string }>(
    app.deps.db,
    'SELECT email, display_name, username FROM users WHERE id = ?',
    userId,
  );
  const address = to ?? u?.email ?? null;
  if (!u || !address) return null;
  const prefs = getPreferences(app.deps.db, userId, app.deps.config.tz);
  return {
    to: address,
    timeZone: prefs.timezone,
    ctx: { locale: intlLocale(prefs.locale, prefs.region), publicUrl: app.deps.config.publicUrl, name: u.display_name, username: u.username },
  };
}

function logEmail(db: Db, kind: string, ok: boolean, now: Date): void {
  run(db, 'INSERT INTO email_log (kind, ok, created_at) VALUES (?, ?, ?)', kind, ok ? 1 : 0, now.toISOString());
}

/** Envoie et attend ; lève MailerError en cas d'échec (journalisé). */
export async function deliver(app: FastifyInstance, to: string, kind: string, content: MailContent): Promise<void> {
  try {
    await app.deps.mailer.send({ to, kind, ...content });
    logEmail(app.deps.db, kind, true, app.deps.now());
  } catch (err) {
    logEmail(app.deps.db, kind, false, app.deps.now());
    app.log.error({ kind, err: err instanceof Error ? err.message : String(err) }, 'Envoi d’e-mail impossible');
    throw err instanceof MailerError ? err : new MailerError('Envoi d’e-mail impossible.');
  }
}

/** Envoie sans attendre (l'appel au Mailer est fait immédiatement ; erreurs journalisées). */
export function dispatch(app: FastifyInstance, to: string, kind: string, content: MailContent): void {
  deliver(app, to, kind, content).catch(() => undefined);
}

/** Nombre d'e-mails envoyés avec succès depuis `since` (statistiques). */
export function emailsSentSince(db: Db, since: Date): number {
  return get<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM email_log WHERE ok = 1 AND created_at >= ?', since.toISOString())!.n;
}

// ───────────── Limitation des demandes (inscription, mot de passe oublié, renvoi) ─────────────

export type AttemptKind = 'signup' | 'forgot' | 'resend';

export function recordAttempt(db: Db, kind: AttemptKind, prefix: string, now: Date): void {
  run(db, 'INSERT INTO signup_attempts (kind, ip_prefix, created_at) VALUES (?, ?, ?)', kind, prefix, now.toISOString());
}

export function attemptsSince(db: Db, kind: AttemptKind, prefix: string, since: Date): number {
  return get<{ n: number }>(
    db,
    'SELECT COUNT(*) AS n FROM signup_attempts WHERE kind = ? AND ip_prefix = ? AND created_at >= ?',
    kind,
    prefix,
    since.toISOString(),
  )!.n;
}
