/**
 * Vérification de la signature des webhooks Stripe (en-tête `Stripe-Signature`), sans le SDK Stripe.
 *
 * Schéma documenté par Stripe : `Stripe-Signature: t=<horodatage unix>,v1=<signature>[,v1=<autre>][,v0=…]` ; la
 * signature v1 est le HMAC-SHA256 (hexadécimal) de `<t>.<corps brut>` avec le secret du point de terminaison
 * (`whsec_…`, utilisé tel quel comme clé). Plusieurs v1 coexistent pendant une rotation du secret ; v0 (ancien
 * schéma de test) est ignoré.
 *
 * - corps **brut** (octets reçus, jamais un JSON re-sérialisé) ;
 * - tolérance de 5 minutes autour de l'heure du serveur (rejeu d'une requête capturée refusé au-delà, horodatage
 *   futur refusé aussi) ; dans la fenêtre, le rejeu est neutralisé par l'idempotence (identifiant d'événement) ;
 * - comparaison en temps constant (`timingSafeEqual` sur des tampons de même longueur).
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export const STRIPE_TOLERANCE_S = 5 * 60;

export type SignatureCheck =
  | { ok: true; timestamp: number }
  | { ok: false; reason: 'missing' | 'malformed' | 'timestamp' | 'mismatch' };

/** Signature v1 attendue pour un corps et un horodatage (sert aussi à fabriquer des vecteurs de test). */
export function stripeSignature(secret: string, timestamp: number, rawBody: Buffer | string): string {
  const mac = createHmac('sha256', secret);
  mac.update(`${timestamp}.`, 'utf8');
  mac.update(typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : rawBody);
  return mac.digest('hex');
}

/** En-tête complet `t=…,v1=…` (tests, E2E). */
export function stripeSignatureHeader(secret: string, timestamp: number, rawBody: Buffer | string): string {
  return `t=${timestamp},v1=${stripeSignature(secret, timestamp, rawBody)}`;
}

/** Vérifie l'en-tête `Stripe-Signature` pour le corps brut reçu, à l'instant `nowS` (secondes unix). */
export function verifyStripeSignature(
  header: string | string[] | undefined,
  rawBody: Buffer,
  secret: string,
  nowS: number,
  toleranceS: number = STRIPE_TOLERANCE_S,
): SignatureCheck {
  if (typeof header !== 'string' || header.length === 0) return { ok: false, reason: 'missing' };
  if (header.length > 2048) return { ok: false, reason: 'malformed' };
  let timestamp: number | null = null;
  const v1: string[] = [];
  for (const part of header.split(',')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k === 't') {
      if (!/^\d{1,12}$/.test(v) || timestamp !== null) return { ok: false, reason: 'malformed' };
      timestamp = Number(v);
    } else if (k === 'v1' && /^[0-9a-f]{64}$/i.test(v)) {
      v1.push(v.toLowerCase());
    }
  }
  if (timestamp === null || v1.length === 0 || v1.length > 8) return { ok: false, reason: 'malformed' };
  if (Math.abs(nowS - timestamp) > toleranceS) return { ok: false, reason: 'timestamp' };
  const expected = Buffer.from(stripeSignature(secret, timestamp, rawBody), 'hex');
  // Toutes les signatures sont comparées (pas d'arrêt anticipé révélant laquelle correspond).
  let match = false;
  for (const sig of v1) {
    const got = Buffer.from(sig, 'hex');
    if (got.length === expected.length && timingSafeEqual(got, expected)) match = true;
  }
  return match ? { ok: true, timestamp } : { ok: false, reason: 'mismatch' };
}
