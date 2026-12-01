import { z } from 'zod';
import { all, get, run, type Db } from '../db/index';
import type { PushSender, PushSendOptions, PushTarget } from '../types';

/** Contenu d'une notification, tel qu'attendu par le service worker (web/src/sw.ts). */
export interface PushPayload {
  title: string;
  body: string;
  tag?: string;
  url?: string;
}

export interface SendResult {
  sent: number;
  failed: number;
}

/** Minuteur de repos : court TTL (inutile après coup), urgence haute. */
export const REST_TIMER_OPTIONS: PushSendOptions = { ttl: 60, urgency: 'high' };
/** Rappels : 1 h de conservation si l'appareil est injoignable. */
export const REMINDER_OPTIONS: PushSendOptions = { ttl: 3600, urgency: 'normal' };

/**
 * Hôtes des services push connus (protection SSRF : le serveur n'envoie des requêtes qu'à ces hôtes).
 * `exact` : nom d'hôte exact ; `suffix` : sous-domaine de ce domaine.
 */
const ALLOWED_PUSH_HOSTS: ReadonlyArray<{ exact?: string; suffix?: string }> = [
  { suffix: '.push.apple.com' },
  { exact: 'fcm.googleapis.com' },
  { suffix: '.push.services.mozilla.com' },
  { exact: 'updates.push.services.mozilla.com' },
  { suffix: '.notify.windows.com' },
];

/** Vrai si l'URL est un point de terminaison https d'un service push connu (port par défaut, sans identifiants). */
export function isAllowedPushEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  if (url.username || url.password) return false;
  if (url.port !== '' && url.port !== '443') return false;
  const host = url.hostname.toLowerCase();
  return ALLOWED_PUSH_HOSTS.some((h) =>
    h.exact ? host === h.exact : h.suffix ? host.endsWith(h.suffix) && host.length > h.suffix.length : false,
  );
}

const base64url = (field: string, max: number) =>
  z
    .string({ error: `Clé ${field} obligatoire.` })
    .min(1, `Clé ${field} obligatoire.`)
    .max(max, `Clé ${field} trop longue.`)
    .regex(/^[A-Za-z0-9_-]+={0,2}$/, `Clé ${field} invalide (base64url attendu).`);

export const subscriptionSchema = z.object({
  endpoint: z
    .string({ error: 'Point de terminaison obligatoire.' })
    .max(2048, 'Point de terminaison trop long.')
    .refine(isAllowedPushEndpoint, 'Point de terminaison refusé : URL https d’un service push connu attendue.'),
  keys: z.object({
    p256dh: base64url('p256dh', 200),
    auth: base64url('auth', 100),
  }),
});

export const unsubscribeSchema = z.object({
  endpoint: z.string({ error: 'Point de terminaison obligatoire.' }).min(1, 'Point de terminaison obligatoire.').max(2048),
});

interface SubscriptionRow {
  id: number;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export function countSubscriptions(db: Db, userId: number): number {
  return get<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?', userId)?.n ?? 0;
}

/**
 * Enregistre (ou met à jour, par endpoint) un abonnement de l'utilisateur. Un endpoint identifie un navigateur :
 * s'il était rattaché à un autre utilisateur (changement de compte sur l'appareil), il passe à l'utilisateur
 * courant — seul le navigateur qui détient l'abonnement connaît cette URL de capacité.
 */
export function upsertSubscription(
  db: Db,
  userId: number,
  input: z.infer<typeof subscriptionSchema>,
  userAgent: string | null,
  nowIso: string,
): void {
  run(
    db,
    `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
       user_agent = excluded.user_agent`,
    userId,
    input.endpoint,
    input.keys.p256dh,
    input.keys.auth,
    userAgent,
    nowIso,
  );
}

export function deleteSubscription(db: Db, userId: number, endpoint: string): void {
  run(db, 'DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?', endpoint, userId);
}

function statusCodeOf(err: unknown): number | undefined {
  if (typeof err === 'object' && err !== null && 'statusCode' in err) {
    const code = (err as { statusCode: unknown }).statusCode;
    return typeof code === 'number' ? code : undefined;
  }
  return undefined;
}

/**
 * Envoie la notification à tous les appareils abonnés d'UN utilisateur, en parallèle.
 * Un abonnement expiré (404/410) est supprimé ; les autres erreurs sont comptées sans supprimer.
 */
export async function sendToUser(
  db: Db,
  push: PushSender,
  userId: number,
  payload: PushPayload,
  options: PushSendOptions = REMINDER_OPTIONS,
  log?: (msg: string, extra?: Record<string, unknown>) => void,
): Promise<SendResult> {
  const rows = all<SubscriptionRow>(
    db,
    'SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ? ORDER BY id',
    userId,
  );
  // Défense en profondeur (SSRF) : un abonnement enregistré hors validation (base restaurée, ancienne version…)
  // vers un hôte non autorisé n'est jamais contacté ; il est supprimé.
  const subs = rows.filter((s) => {
    if (isAllowedPushEndpoint(s.endpoint)) return true;
    run(db, 'DELETE FROM push_subscriptions WHERE id = ?', s.id);
    log?.('Abonnement push vers un hôte non autorisé supprimé', { id: s.id });
    return false;
  });
  const body = JSON.stringify(payload);
  const results = await Promise.allSettled(
    subs.map((s) => {
      const target: PushTarget = { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } };
      return push.send(target, body, options);
    }),
  );
  let sent = 0;
  let failed = 0;
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') {
      sent++;
      return;
    }
    failed++;
    const sub = subs[i]!;
    const code = statusCodeOf(r.reason);
    if (code === 404 || code === 410) {
      run(db, 'DELETE FROM push_subscriptions WHERE id = ?', sub.id);
      log?.('Abonnement push expiré supprimé', { id: sub.id, statusCode: code });
    } else {
      log?.('Échec d’envoi push', { id: sub.id, statusCode: code, err: String(r.reason) });
    }
  });
  return { sent, failed };
}
