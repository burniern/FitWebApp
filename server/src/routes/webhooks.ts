/**
 * Webhook Stripe (phase 15, docs/DONS.md) : `POST /api/webhooks/stripe`.
 *
 * Exemptions (seule route concernée, documentée dans docs/SECURITE.md) : pas de session (route publique, appelée
 * par Stripe) et pas de contrôle anti-CSRF (aucun cookie n'est lu ni posé ; l'authenticité vient de la signature
 * `Stripe-Signature`, HMAC-SHA256 du corps brut avec STRIPE_WEBHOOK_SECRET, tolérance 5 min, temps constant).
 *
 * - STRIPE_WEBHOOK_SECRET absent : 404 avant toute lecture du corps (l'application fonctionne sans Stripe).
 * - Limitation : 60 requêtes / min par IP (/64 en IPv6) et 600 / min au total ; corps ≤ 64 Kio, JSON uniquement.
 * - Idempotence : identifiant d'événement (`stripe_events`) puis identifiant de session (`donations`, unique).
 * - Événements traités : `checkout.session.completed` et `checkout.session.async_payment_succeeded` (payé
 *   seulement) → don ; `charge.refunded` (remboursement total) → don remboursé, statut recalculé. Les autres
 *   événements sont acquittés (200) sans effet.
 * - Rattachement : `client_reference_id` = jeton opaque (services/donations.ts) valable au début du paiement ;
 *   inconnu ou expiré → don enregistré **non rattaché**, visible par le super admin pour un rattachement manuel.
 * - Rien d'autre n'est conservé de l'événement : ni adresse e-mail, ni nom, ni carte, ni identifiant client.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { get, run, transaction } from '../db/index';
import { AppError, notFound } from '../errors';
import { audit } from '../services/audit';
import {
  insertDonation,
  refreshSupporter,
  resolveStripeRef,
  setDonationStatus,
  type DonationRow,
} from '../services/donations';
import { ipPrefix } from '../services/emailAddress';
import { t } from '../services/i18n';
import { SlidingWindowLimiter } from '../services/memoryLimiter';
import { getPreferences } from '../services/preferences';
import { sendToUser } from '../services/push';
import { rateLimitedError } from '../services/rateLimit';
import { verifyStripeSignature } from '../services/stripe';

export const STRIPE_WEBHOOK_PATH = '/api/webhooks/stripe';
export const WEBHOOK_BODY_LIMIT = 64 * 1024;
export const WEBHOOK_IP_PER_MIN = 60;
export const WEBHOOK_GLOBAL_PER_MIN = 600;

const eventSchema = z.object({
  id: z.string().min(1).max(255),
  type: z.string().min(1).max(100),
  created: z.number().int().positive(),
  data: z.object({ object: z.record(z.string(), z.unknown()) }),
});

const idOrNull = z
  .unknown()
  .transform((v) => (typeof v === 'string' && v.length > 0 && v.length <= 255 ? v : null));

const sessionSchema = z.object({
  id: z.string().regex(/^cs_[A-Za-z0-9_]{1,250}$/),
  client_reference_id: z.string().max(200).nullable().optional(),
  amount_total: z.number().int().min(0).max(100_000_000).nullable().optional(),
  currency: z.string().regex(/^[a-zA-Z]{3}$/).nullable().optional(),
  payment_status: z.string().max(40).optional(),
  payment_intent: idOrNull.optional(),
  created: z.number().int().positive().optional(),
});

const chargeSchema = z.object({
  id: z.string().min(1).max(255),
  payment_intent: idOrNull.optional(),
  refunded: z.boolean().optional(),
});

export async function webhookRoutes(app: FastifyInstance): Promise<void> {
  const { db } = app.deps;
  const perIp = new SlidingWindowLimiter(WEBHOOK_IP_PER_MIN, 60_000);
  const global = new SlidingWindowLimiter(WEBHOOK_GLOBAL_PER_MIN, 60_000);

  // Corps brut (Buffer) pour cette route seulement : la signature porte sur les octets reçus.
  app.addContentTypeParser('application/json', { parseAs: 'buffer', bodyLimit: WEBHOOK_BODY_LIMIT }, (_req, body, done) => done(null, body));

  // Avant toute lecture du corps : route inexistante sans secret, puis limitation de débit.
  app.addHook('onRequest', async (request, reply) => {
    if (app.deps.config.stripeWebhookSecret === null) throw notFound();
    const now = app.deps.now().getTime();
    // Par IP d'abord : une IP déjà bloquée ne consomme pas le budget global (sinon une seule source suffirait à
    // bloquer les livraisons légitimes de Stripe).
    let wait = perIp.hit(ipPrefix(request.clientIp), now);
    if (wait === 0) wait = global.hit('*', now);
    if (wait > 0) {
      reply.header('Retry-After', String(wait));
      throw rateLimitedError(wait);
    }
  });

  const thank = (userId: number) => {
    const push = app.deps.push;
    if (!push) return;
    const lang = getPreferences(db, userId, app.deps.config.tz).locale;
    void sendToUser(
      db,
      push,
      userId,
      { title: t(lang, 'push.donation.title'), body: t(lang, 'push.donation.body'), tag: 'donation', url: '/profil/soutien' },
      { ttl: 24 * 3600, urgency: 'normal' },
      (msg, extra) => app.log.warn(extra ?? {}, msg),
    ).catch((err: unknown) => app.log.warn({ err: String(err) }, 'Remerciement push non envoyé'));
  };

  app.post(STRIPE_WEBHOOK_PATH, { bodyLimit: WEBHOOK_BODY_LIMIT }, async (request) => {
    const secret = app.deps.config.stripeWebhookSecret;
    if (secret === null) throw notFound();
    const raw = request.body;
    if (!Buffer.isBuffer(raw)) throw new AppError(400, 'VALIDATION', 'Corps de requête JSON attendu.');
    const now = app.deps.now();
    const check = verifyStripeSignature(request.headers['stripe-signature'], raw, secret, Math.floor(now.getTime() / 1000));
    if (!check.ok) {
      app.log.warn({ reason: check.reason, ip: request.clientIp }, 'Webhook Stripe refusé (signature)');
      throw new AppError(400, 'VALIDATION', 'Signature du webhook invalide.');
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw.toString('utf8'));
    } catch {
      throw new AppError(400, 'VALIDATION', 'Corps de requête JSON attendu.');
    }
    const ev = eventSchema.safeParse(parsed);
    if (!ev.success) throw new AppError(400, 'VALIDATION', 'Événement Stripe illisible.');
    const event = ev.data;
    const iso = now.toISOString();

    // Double livraison : déjà traité → acquitté sans effet.
    if (get(db, 'SELECT 1 AS x FROM stripe_events WHERE id = ?', event.id)) return { received: true };

    const after = { thank: null as number | null };
    transaction(db, () => {
      run(db, 'INSERT INTO stripe_events (id, type, received_at) VALUES (?, ?, ?)', event.id, event.type, iso);
      if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
        const s = sessionSchema.safeParse(event.data.object);
        if (!s.success) {
          app.log.warn({ event: event.id }, 'Session Stripe illisible : événement ignoré');
          return;
        }
        const session = s.data;
        if (session.payment_status !== 'paid') return; // paiement différé : attendu par async_payment_succeeded
        // Date du paiement : horodatage de l'événement (signé). La référence doit être valable au début du paiement :
        // création de la session (signée elle aussi, paiement différé compris), à défaut l'événement.
        const at = new Date(event.created * 1000);
        const startedS = session.created !== undefined && session.created <= event.created ? session.created : event.created;
        const userId = resolveStripeRef(db, session.client_reference_id, new Date(startedS * 1000));
        const { row, created } = insertDonation(
          db,
          {
            userId,
            source: 'stripe',
            amountCents: session.amount_total ?? null,
            currency: (session.currency ?? 'chf').toUpperCase(),
            externalRef: session.id,
            paymentRef: session.payment_intent ?? null,
            donatedAt: (at.getTime() > now.getTime() ? now : at).toISOString(),
            createdBy: null,
          },
          iso,
        );
        if (!created) return; // même session livrée par un autre événement
        if (userId !== null) {
          refreshSupporter(db, app.deps.config, userId, iso);
          after.thank = userId;
        }
        audit(db, now, {
          event: 'donation_recorded',
          userId,
          ip: request.clientIp,
          details: { donation: row.id, source: 'stripe', linked: userId !== null, amount_cents: row.amount_cents, currency: row.currency },
        });
      } else if (event.type === 'charge.refunded') {
        const c = chargeSchema.safeParse(event.data.object);
        if (!c.success || c.data.refunded !== true || !c.data.payment_intent) return; // remboursement partiel : sans effet
        const row = get<DonationRow>(db, "SELECT * FROM donations WHERE source = 'stripe' AND payment_ref = ?", c.data.payment_intent);
        if (!row || row.status === 'refunded') return;
        setDonationStatus(db, row.id, 'refunded', iso);
        if (row.user_id !== null) refreshSupporter(db, app.deps.config, row.user_id, iso);
        audit(db, now, {
          event: 'donation_refunded',
          userId: row.user_id,
          ip: request.clientIp,
          details: { donation: row.id, previous: row.status },
        });
      }
    });
    if (after.thank !== null) thank(after.thank);
    return { received: true };
  });
}
