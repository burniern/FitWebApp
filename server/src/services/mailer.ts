/**
 * Envoi d'e-mails (phase 10). Interface `Mailer` injectée dans `buildApp` (simulée dans tous les tests).
 * - Production : API REST de Resend (`POST https://api.resend.com/emails`, en-tête `Authorization: Bearer
 *   <RESEND_API_KEY>`, corps JSON `{ from, to: [..], subject, html, text }`, en-tête `Idempotency-Key`), via le
 *   `fetch` injecté ; réponse `{ id }`.
 * - Sans clé : mode « e-mails désactivés » (phase amis, docs/LANCEMENT_PUBLIC.md) — voir `emailsEnabled` : aucune
 *   vérification d'adresse exigée, « mot de passe oublié » non proposé. En développement, le message (et donc le
 *   lien) est écrit dans le journal du serveur ; en production, `MailerError` claire (« envoi d'e-mails non
 *   configuré »), journalisée par l'appelant (aucune erreur au démarrage, avertissement seulement).
 */
import { randomUUID } from 'node:crypto';
import type { Config } from '../config';
import type { FetchFn } from '../types';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Catégorie (statistiques, journal) : verify, reset, email_change… */
  kind: string;
}

export interface Mailer {
  /** Vrai si les e-mails partent réellement (ou sont journalisés en développement). */
  readonly configured: boolean;
  send(message: MailMessage): Promise<void>;
}

export class MailerError extends Error {
  override name = 'MailerError';
}

/** Les e-mails partent réellement (RESEND_API_KEY) ; sinon mode « e-mails désactivés ». */
export const emailsEnabled = (config: Pick<Config, 'resendApiKey'>): boolean => config.resendApiKey !== undefined;

export const RESEND_ENDPOINT = 'https://api.resend.com/emails';
const TIMEOUT_MS = 10_000;

export class ResendMailer implements Mailer {
  readonly configured = true;
  constructor(
    private readonly opts: { apiKey: string; from: string; fetch: FetchFn; timeoutMs?: number },
  ) {}

  async send(m: MailMessage): Promise<void> {
    let res: Response;
    try {
      res = await this.opts.fetch(RESEND_ENDPOINT, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.opts.apiKey}`,
          'content-type': 'application/json',
          'idempotency-key': randomUUID(),
        },
        body: JSON.stringify({ from: this.opts.from, to: [m.to], subject: m.subject, html: m.html, text: m.text }),
        signal: AbortSignal.timeout(this.opts.timeoutMs ?? TIMEOUT_MS),
      });
    } catch {
      throw new MailerError('Service d’envoi d’e-mails injoignable (Resend).');
    }
    if (!res.ok) {
      // Le corps peut contenir des détails utiles (domaine non vérifié…) ; jamais la clé.
      const detail = (await res.text().catch(() => '')).slice(0, 300);
      throw new MailerError(`Envoi d’e-mail refusé par Resend (HTTP ${res.status}) ${detail}`.trim());
    }
  }
}

/** Développement sans clé : le contenu texte (avec le lien) est journalisé. */
export class LogMailer implements Mailer {
  readonly configured = true;
  constructor(private readonly log: (msg: string, extra: Record<string, unknown>) => void) {}
  async send(m: MailMessage): Promise<void> {
    this.log('E-mail (développement, non envoyé)', { to: m.to, subject: m.subject, text: m.text });
  }
}

/** Production sans clé : aucune adresse n'est contactée. */
export class DisabledMailer implements Mailer {
  readonly configured = false;
  async send(): Promise<void> {
    throw new MailerError('Envoi d’e-mails non configuré : renseignez RESEND_API_KEY et MAIL_FROM.');
  }
}

export function createMailer(config: Config, fetch: FetchFn, log: (msg: string, extra: Record<string, unknown>) => void): Mailer {
  if (config.resendApiKey) return new ResendMailer({ apiKey: config.resendApiKey, from: config.mailFrom, fetch });
  return config.production ? new DisabledMailer() : new LogMailer(log);
}
