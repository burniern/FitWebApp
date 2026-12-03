/**
 * Modèles d'e-mails (texte + HTML simple), dans la langue du destinataire (services/i18n.ts, repli français). Aucun contenu distant (ni image, ni
 * police, ni feuille de style externe), aucun pixel ni lien de suivi : uniquement le lien d'action vers PUBLIC_URL.
 * Toutes les valeurs insérées dans le HTML sont échappées.
 */
import { languageOf, t, type MessageKey } from './i18n';

export interface MailContent {
  subject: string;
  text: string;
  html: string;
}

export type MailKind = 'verify' | 'reset' | 'email_change' | 'email_changed' | 'login_alert' | 'signup_existing';

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

interface Block {
  paragraphs: string[];
  action?: { label: string; url: string };
  after?: string[];
}

function render(locale: string | null, publicUrl: string, name: string, subject: string, b: Block): MailContent {
  const greeting = t(locale, 'mail.greeting', { name });
  const footer = t(locale, 'mail.footer', { url: publicUrl });
  const signature = t(locale, 'mail.signature');
  const text = [
    greeting,
    '',
    ...b.paragraphs.flatMap((p) => [p, '']),
    ...(b.action ? [b.action.url, ''] : []),
    ...(b.after ?? []).flatMap((p) => [p, '']),
    signature,
    '',
    '—',
    footer,
  ].join('\n');
  const p = (s: string) => `<p style="margin:0 0 16px">${escapeHtml(s)}</p>`;
  const button = b.action
    ? `<p style="margin:24px 0"><a href="${escapeHtml(b.action.url)}" style="display:inline-block;background:#C6FF3D;color:#111111;` +
      `padding:12px 20px;border-radius:8px;font-weight:bold;text-decoration:none">${escapeHtml(b.action.label)}</a></p>` +
      `<p style="margin:0 0 16px;font-size:13px;color:#555555;word-break:break-all">${escapeHtml(b.action.url)}</p>`
    : '';
  const html =
    `<!doctype html><html lang="${languageOf(locale)}"><head><meta charset="utf-8"><title>${escapeHtml(subject)}</title></head>` +
    `<body style="margin:0;padding:24px;background:#ffffff;color:#111111;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:16px;line-height:1.5">` +
    `<div style="max-width:560px;margin:0 auto">` +
    p(greeting) +
    b.paragraphs.map(p).join('') +
    button +
    (b.after ?? []).map(p).join('') +
    p(signature) +
    `<hr style="border:none;border-top:1px solid #dddddd;margin:24px 0"><p style="margin:0;font-size:12px;color:#777777">${escapeHtml(footer)}</p>` +
    `</div></body></html>`;
  return { subject, text, html };
}

export interface TemplateContext {
  locale: string | null;
  publicUrl: string;
  /** Nom affiché du destinataire. */
  name: string;
  username: string;
}

export function verifyEmailMail(c: TemplateContext, url: string, hours: number): MailContent {
  return render(c.locale, c.publicUrl, c.name, t(c.locale, 'mail.verify.subject'), {
    paragraphs: [t(c.locale, 'mail.verify.intro')],
    action: { label: t(c.locale, 'mail.verify.button'), url },
    after: [t(c.locale, 'mail.link_validity', { hours }), t(c.locale, 'mail.verify.after'), t(c.locale, 'mail.ignore')],
  });
}

export function resetPasswordMail(c: TemplateContext, url: string, hours: number, byAdmin: boolean): MailContent {
  return render(c.locale, c.publicUrl, c.name, t(c.locale, 'mail.reset.subject'), {
    paragraphs: [t(c.locale, 'mail.reset.intro', { username: c.username }), ...(byAdmin ? [t(c.locale, 'mail.reset.by_admin')] : [])],
    action: { label: t(c.locale, 'mail.reset.button'), url },
    after: [t(c.locale, 'mail.link_validity', { hours }), t(c.locale, 'mail.reset.after'), t(c.locale, 'mail.ignore')],
  });
}

export function emailChangeMail(c: TemplateContext, url: string, hours: number): MailContent {
  return render(c.locale, c.publicUrl, c.name, t(c.locale, 'mail.change.subject'), {
    paragraphs: [t(c.locale, 'mail.change.intro', { username: c.username })],
    action: { label: t(c.locale, 'mail.change.button'), url },
    after: [t(c.locale, 'mail.link_validity', { hours }), t(c.locale, 'mail.ignore')],
  });
}

export function emailChangedMail(c: TemplateContext): MailContent {
  return simple(c, 'mail.changed.subject', 'mail.changed.intro', 'mail.changed.after');
}

export function loginAlertMail(c: TemplateContext, when: string, ip: string): MailContent {
  return render(c.locale, c.publicUrl, c.name, t(c.locale, 'mail.login.subject'), {
    paragraphs: [t(c.locale, 'mail.login.intro', { username: c.username, date: when, ip })],
    after: [t(c.locale, 'mail.login.after')],
  });
}

export function signupExistingMail(c: TemplateContext): MailContent {
  return simple(c, 'mail.exists.subject', 'mail.exists.intro', 'mail.exists.after');
}

function simple(c: TemplateContext, subject: MessageKey, intro: MessageKey, after: MessageKey): MailContent {
  return render(c.locale, c.publicUrl, c.name, t(c.locale, subject), {
    paragraphs: [t(c.locale, intro, { username: c.username })],
    after: [t(c.locale, after)],
  });
}
