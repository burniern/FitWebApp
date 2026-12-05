/**
 * Phase 15 : dons et statut « Soutien » calculé (docs/DONS.md).
 * - signature Stripe maison (vecteurs fabriqués) : valide, secret/corps altérés, horodatage hors tolérance, rotation ;
 * - webhook : désactivé sans secret (404), exemption CSRF/session limitée à cette route, rejeu, double livraison,
 *   référence opaque (jeton haché, expiré, inconnu → don non rattaché), paiement différé, remboursement, corps énorme,
 *   limitation de débit, aucune donnée personnelle de l'événement conservée, remerciement push traduit ;
 * - super admin : saisie manuelle, annulation, rattachement, statistiques, réglages (durée, coûts), compatibilité ;
 * - utilisateur : « Mon soutien » (les siens uniquement), transparence des coûts, expiration ;
 * - migration 014 sur une base peuplée (statuts manuels repris sans perte) et suppression de compte.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { AdminDonation, AdminUser, DonationStats, MeResponse, PlatformHealth, PlatformSettings, PublicConfig, StripeLinkResponse, SupportOverview } from '../../shared/types';
import { all, get, openDb, run } from '../src/db/index';
import { loadMigrations, migrate } from '../src/db/migrate';
import { refreshSupporter } from '../src/services/donations';
import { SlidingWindowLimiter } from '../src/services/memoryLimiter';
import { stripeSignature, stripeSignatureHeader, verifyStripeSignature } from '../src/services/stripe';
import type { PushSender } from '../src/types';
import { WEBHOOK_BODY_LIMIT } from '../src/routes/webhooks';
import { advance, createAccount, errorOf, loginFull } from './auth.helpers';
import { request } from './fixtures';
import { createUserWithSession, makeApp, makeConfig, sessionFor, userIdByName, type TestContext } from './helpers';

const SECRET = 'whsec_test_0123456789abcdefABCDEF';
const LINK = 'https://buy.stripe.com/test_00g5kv';
const APPLE = 'https://web.push.apple.com/QGuQyavXutnMcRo';

let ctx: TestContext;
afterEach(async () => {
  await ctx?.app.close();
});

const nowS = () => Math.floor(ctx.clock.now.getTime() / 1000);

interface SessionOpts {
  eventId?: string;
  type?: string;
  sessionId?: string;
  ref?: string | null;
  amount?: number;
  currency?: string;
  paymentStatus?: string;
  created?: number;
}

function sessionEvent(o: SessionOpts = {}) {
  return {
    id: o.eventId ?? `evt_${Math.random().toString(36).slice(2, 12)}`,
    object: 'event',
    type: o.type ?? 'checkout.session.completed',
    created: o.created ?? nowS(),
    livemode: false,
    data: {
      object: {
        id: o.sessionId ?? 'cs_test_a1B2c3',
        object: 'checkout.session',
        client_reference_id: o.ref === undefined ? null : o.ref,
        amount_total: o.amount ?? 2000,
        currency: o.currency ?? 'chf',
        payment_status: o.paymentStatus ?? 'paid',
        payment_intent: 'pi_test_123',
        mode: 'payment',
        // Données que l'application ne doit jamais conserver.
        customer_details: { email: 'payeur.secret@example.ch', name: 'Payeur Secret', address: { country: 'CH' } },
        payment_method_types: ['card'],
      },
    },
  };
}

/** Envoie un événement signé (corps brut exact) ; options pour falsifier la signature ou l'horodatage. */
async function deliver(body: unknown, o: { secret?: string; ts?: number; header?: string | null; raw?: string; contentType?: string } = {}) {
  const raw = o.raw ?? JSON.stringify(body);
  const ts = o.ts ?? nowS();
  const headers: Record<string, string> = { 'content-type': o.contentType ?? 'application/json; charset=utf-8' };
  if (o.header !== null) headers['stripe-signature'] = o.header ?? stripeSignatureHeader(o.secret ?? SECRET, ts, raw);
  return ctx.app.inject({ method: 'POST', url: '/api/webhooks/stripe', payload: raw, headers });
}

async function superadmin(username = 'patron') {
  const account = await createAccount(ctx, { username, role: 'superadmin', email: `${username}@example.ch` });
  const cookie = await loginFull(ctx, account);
  return { account, call: request(ctx.app, cookie) };
}

async function donor(username = 'donatrice') {
  const cookie = await createUserWithSession(ctx.app, { username });
  return { id: userIdByName(ctx.db, username), call: request(ctx.app, cookie) };
}

const stripeApp = (extra: Parameters<typeof makeApp>[1] = {}, testOpts: Parameters<typeof makeApp>[2] = {}) =>
  makeApp({ stripeWebhookSecret: SECRET, donationLinks: [{ kind: 'stripe', url: LINK, label: 'Carte' }] }, extra, testOpts);

const csrf = { 'x-fw-requested-with': 'fitwebapp' };

async function stripeLink(cookie: string): Promise<{ token: string; res: StripeLinkResponse }> {
  const r = await ctx.app.inject({ method: 'POST', url: '/api/support/stripe-link', payload: {}, cookies: { fw_session: cookie }, headers: csrf });
  expect(r.statusCode, r.body).toBe(200);
  const res = r.json<StripeLinkResponse>();
  const token = new URL(res.url).searchParams.get('client_reference_id')!;
  return { token, res };
}

const donations = () => all<Record<string, unknown>>(ctx.db, 'SELECT * FROM donations ORDER BY id');

// ───────────── Signature ─────────────

describe('signature Stripe (implémentation maison, vecteurs fabriqués)', () => {
  const body = Buffer.from('{"id":"evt_1","type":"ping"}');
  const t = 1_765_000_000;

  it('vecteur connu : HMAC-SHA256 hexadécimal de « t.corps » avec le secret tel quel', () => {
    // Calculé indépendamment : printf '%s' '1765000000.{"id":"evt_1","type":"ping"}' | openssl dgst -sha256 -hmac 'whsec_test_0123456789abcdefABCDEF'
    expect(stripeSignature(SECRET, t, body)).toBe('e48f681306002263edd4b136acf7052ce715bde018156bf6bb525c9781ed3776');
    expect(stripeSignature(SECRET, t, body)).toBe(stripeSignature(SECRET, t, body.toString()));
    expect(verifyStripeSignature(stripeSignatureHeader(SECRET, t, body), body, SECRET, t)).toEqual({ ok: true, timestamp: t });
  });

  it('refuse : en-tête absent, mal formé, mauvais secret, corps altéré (un octet), v0 seul', () => {
    const good = stripeSignatureHeader(SECRET, t, body);
    expect(verifyStripeSignature(undefined, body, SECRET, t)).toEqual({ ok: false, reason: 'missing' });
    expect(verifyStripeSignature(['a', 'b'], body, SECRET, t)).toEqual({ ok: false, reason: 'missing' });
    for (const h of ['n’importe quoi', `t=abc,v1=${'0'.repeat(64)}`, `v1=${'0'.repeat(64)}`, `t=${t}`, `t=${t},t=${t},v1=${'0'.repeat(64)}`, 'x'.repeat(3000)]) {
      expect(verifyStripeSignature(h, body, SECRET, t).ok, h.slice(0, 40)).toBe(false);
    }
    expect(verifyStripeSignature(stripeSignatureHeader('whsec_autre_secret_000000', t, body), body, SECRET, t)).toEqual({ ok: false, reason: 'mismatch' });
    const altered = Buffer.from(body);
    altered[5] = altered[5]! ^ 1;
    expect(verifyStripeSignature(good, altered, SECRET, t)).toEqual({ ok: false, reason: 'mismatch' });
    expect(verifyStripeSignature(`t=${t},v0=${stripeSignature(SECRET, t, body)}`, body, SECRET, t).ok).toBe(false);
    // Signature tronquée ou en majuscules d'une autre longueur : refusée sans exception.
    expect(verifyStripeSignature(`t=${t},v1=${stripeSignature(SECRET, t, body).slice(0, 63)}`, body, SECRET, t).ok).toBe(false);
  });

  it('tolérance de 5 minutes dans les deux sens (rejeu ancien, horodatage futur)', () => {
    const h = stripeSignatureHeader(SECRET, t, body);
    expect(verifyStripeSignature(h, body, SECRET, t + 300).ok).toBe(true);
    expect(verifyStripeSignature(h, body, SECRET, t + 301)).toEqual({ ok: false, reason: 'timestamp' });
    expect(verifyStripeSignature(h, body, SECRET, t - 301)).toEqual({ ok: false, reason: 'timestamp' });
  });

  it('rotation du secret : plusieurs v1, une seule valide suffit', () => {
    const header = `t=${t},v1=${stripeSignature('whsec_ancien_secret_0000000', t, body)},v1=${stripeSignature(SECRET, t, body)}`;
    expect(verifyStripeSignature(header, body, SECRET, t).ok).toBe(true);
  });

  it('limiteur en mémoire : fenêtre glissante', () => {
    const l = new SlidingWindowLimiter(2, 1000);
    expect(l.hit('a', 0)).toBe(0);
    expect(l.hit('a', 10)).toBe(0);
    expect(l.hit('a', 20)).toBe(1);
    expect(l.hit('b', 20)).toBe(0);
    expect(l.hit('a', 1001)).toBe(0);
  });
});

// ───────────── Webhook ─────────────

describe('webhook Stripe : configuration et surface', () => {
  it('sans STRIPE_WEBHOOK_SECRET : 404 même signé, rien enregistré ; l’app fonctionne (config publique, Soutenir)', async () => {
    ctx = await makeApp({ donationLinks: [{ kind: 'stripe', url: LINK, label: 'Carte' }] }, {}, { csrfHeader: false });
    const res = await deliver(sessionEvent());
    expect(res.statusCode).toBe(404);
    expect(errorOf(res).code).toBe('NOT_FOUND');
    expect(donations()).toEqual([]);
    expect(all(ctx.db, 'SELECT * FROM stripe_events')).toEqual([]);
    const pub = (await ctx.app.inject({ url: '/api/public/config' })).json<PublicConfig>();
    expect(pub).toMatchObject({ donations_auto: false, donation_links: [{ kind: 'stripe', url: LINK }] });
    const u = await donor();
    const overview = await u.call('GET', '/api/support');
    expect(overview.statusCode).toBe(200);
    expect(overview.json<SupportOverview>()).toMatchObject({ stripe_auto: false, active: false, donations: [] });
    const link = await ctx.app.inject({ method: 'POST', url: '/api/support/stripe-link', payload: {}, cookies: { fw_session: (await createUserWithSession(ctx.app)) }, headers: csrf });
    expect(link.statusCode).toBe(404);
  });

  it('secret sans lien Stripe : webhook actif mais pas de lien personnel (donations_auto faux)', async () => {
    ctx = await makeApp({ stripeWebhookSecret: SECRET }, {}, { csrfHeader: false });
    expect((await ctx.app.inject({ url: '/api/public/config' })).json<PublicConfig>().donations_auto).toBe(false);
    expect((await deliver(sessionEvent())).statusCode).toBe(200);
  });

  it('exemption CSRF et session limitée au webhook ; autres routes toujours protégées', async () => {
    // Comme Stripe : aucune en-tête anti-CSRF ajoutée automatiquement.
    ctx = await stripeApp({}, { csrfHeader: false });
    // Sans en-tête anti-CSRF, sans cookie, avec une origine étrangère : accepté (signature valide).
    const raw = JSON.stringify(sessionEvent());
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/webhooks/stripe',
      payload: raw,
      headers: { 'content-type': 'application/json', origin: 'https://evil.example', 'sec-fetch-site': 'cross-site', 'stripe-signature': stripeSignatureHeader(SECRET, nowS(), raw) },
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers['set-cookie']).toBeUndefined();
    // Une route voisine reste soumise à la protection CSRF puis à la session.
    const other = await ctx.app.inject({ method: 'POST', url: '/api/support/stripe-link', payload: {} });
    expect(other.statusCode).toBe(403);
    const other2 = await ctx.app.inject({ method: 'POST', url: '/api/support/stripe-link', payload: {}, headers: csrf });
    expect(other2.statusCode).toBe(401);
    // Préfixe : /api/webhooks/stripe/x n'existe pas et n'hérite pas de l'exemption (CSRF d'abord).
    expect((await ctx.app.inject({ method: 'POST', url: '/api/webhooks/stripe/x', payload: {} })).statusCode).toBe(403);
  });

  it('signature invalide, absente, horodatage hors tolérance (rejeu) : 400, rien enregistré', async () => {
    ctx = await stripeApp();
    const ev = sessionEvent();
    expect((await deliver(ev, { secret: 'whsec_mauvais_secret_00000000' })).statusCode).toBe(400);
    expect((await deliver(ev, { header: null })).statusCode).toBe(400);
    expect((await deliver(ev, { header: 't=1,v1=zz' })).statusCode).toBe(400);
    expect((await deliver(ev, { ts: nowS() - 301 })).statusCode).toBe(400);
    expect((await deliver(ev, { ts: nowS() + 301 })).statusCode).toBe(400);
    // Corps modifié après signature (montant gonflé).
    const raw = JSON.stringify(ev);
    const header = stripeSignatureHeader(SECRET, nowS(), raw);
    expect((await deliver(null, { raw: raw.replace('"amount_total":2000', '"amount_total":999999'), header })).statusCode).toBe(400);
    expect(errorOf(await deliver(ev, { header: null })).message).toBe('Signature du webhook invalide.');
    expect(donations()).toEqual([]);
    // Rejeu d'une requête valide capturée, 6 minutes plus tard : refusée.
    const ok = await deliver(null, { raw, header });
    expect(ok.statusCode).toBe(200);
    advance(ctx, 6 * 60_000);
    expect((await deliver(null, { raw, header })).statusCode).toBe(400);
    expect(donations()).toHaveLength(1);
  });

  it('corps énorme (> 64 Kio) : 413 sans traitement ; JSON illisible ou type de contenu autre : refusé', async () => {
    ctx = await stripeApp();
    const big = JSON.stringify({ ...sessionEvent(), pad: 'x'.repeat(WEBHOOK_BODY_LIMIT) });
    const res = await deliver(null, { raw: big });
    expect(res.statusCode).toBe(413);
    expect((await deliver(null, { raw: '{pas du json' })).statusCode).toBe(400);
    expect((await deliver(null, { raw: '{"id":"evt_x"}' })).statusCode).toBe(400);
    const form = await deliver(null, { raw: 'a=b', contentType: 'application/x-www-form-urlencoded' });
    expect([400, 415]).toContain(form.statusCode);
    expect(donations()).toEqual([]);
  });

  it('limitation de débit : 60 requêtes / min par IP puis 429 (Retry-After)', async () => {
    ctx = await stripeApp();
    let last = 0;
    for (let i = 0; i < 60; i++) last = (await deliver(null, { raw: '{}', header: null })).statusCode;
    expect(last).toBe(400);
    const limited = await deliver(sessionEvent());
    expect(limited.statusCode).toBe(429);
    expect(limited.headers['retry-after']).toBeDefined();
    advance(ctx, 61_000);
    expect((await deliver(sessionEvent())).statusCode).toBe(200);
  });
});

describe('webhook Stripe : dons et référence opaque', () => {
  it('lien personnel : jeton opaque 256 bits, haché en base, jamais l’identifiant du compte ; ≤ 5 actifs', async () => {
    ctx = await stripeApp();
    const cookie = await createUserWithSession(ctx.app, { username: 'donatrice' });
    const uid = userIdByName(ctx.db, 'donatrice');
    const { token, res } = await stripeLink(cookie);
    expect(res.url.startsWith(`${LINK}?client_reference_id=`)).toBe(true);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(res.url).not.toMatch(new RegExp(`[=_-]${uid}(&|$)`));
    expect(res.expires_at).toBe(new Date(ctx.clock.now.getTime() + 24 * 3600_000).toISOString());
    const rows = all<{ token_hash: string; user_id: number }>(ctx.db, 'SELECT token_hash, user_id FROM donation_refs');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(all(ctx.db, 'SELECT * FROM donation_refs'))).not.toContain(token);
    for (let i = 0; i < 6; i++) await stripeLink(cookie);
    expect(get<{ n: number }>(ctx.db, 'SELECT COUNT(*) AS n FROM donation_refs WHERE user_id = ?', uid)!.n).toBe(5);
    // Corps strict : rien ne peut être imposé (ni user_id, ni montant).
    const bad = await ctx.app.inject({ method: 'POST', url: '/api/support/stripe-link', payload: { user_id: 1 }, cookies: { fw_session: cookie }, headers: csrf });
    expect(bad.statusCode).toBe(400);
  });

  it('paiement réussi : don rattaché par la référence, statut 3 mois, audit, remerciement push traduit ; aucune donnée du payeur', async () => {
    const sent: Array<{ endpoint: string; payload: string }> = [];
    const push: PushSender = { send: async (target, payload) => void sent.push({ endpoint: target.endpoint, payload }) };
    ctx = await stripeApp({ push });
    const cookie = await createUserWithSession(ctx.app, { username: 'donatrice' });
    const uid = userIdByName(ctx.db, 'donatrice');
    run(ctx.db, "INSERT INTO user_preferences (user_id, locale, updated_at) VALUES (?, 'de', ?) ON CONFLICT(user_id) DO UPDATE SET locale = 'de'", uid, ctx.clock.now.toISOString());
    run(ctx.db, "INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, created_at) VALUES (?, ?, 'k', 'a', ?)", uid, APPLE, ctx.clock.now.toISOString());
    const { token } = await stripeLink(cookie);
    advance(ctx, 10 * 60_000);
    const res = await deliver(sessionEvent({ eventId: 'evt_ok', ref: token, amount: 2500, currency: 'chf' }));
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toEqual({ received: true });
    const [d] = donations();
    expect(d).toMatchObject({ user_id: uid, source: 'stripe', amount_cents: 2500, currency: 'CHF', external_ref: 'cs_test_a1B2c3', payment_ref: 'pi_test_123', status: 'completed', valid_until: null });
    const expected = new Date(ctx.clock.now.getTime());
    expected.setUTCMonth(expected.getUTCMonth() + 3);
    const me = (await ctx.app.inject({ url: '/api/auth/me', cookies: { fw_session: cookie } })).json<MeResponse>();
    expect(me.user.supporter_until).toBe(expected.toISOString());
    // Confidentialité : ni e-mail, ni nom, ni pays du payeur, ni le jeton, nulle part en base.
    const dump = JSON.stringify([donations(), all(ctx.db, 'SELECT * FROM stripe_events'), all(ctx.db, 'SELECT * FROM audit_log')]);
    for (const secret of ['payeur.secret@example.ch', 'Payeur Secret', token]) expect(dump).not.toContain(secret);
    const auditRow = get<{ details: string; user_id: number }>(ctx.db, "SELECT details, user_id FROM audit_log WHERE event = 'donation_recorded'")!;
    expect(auditRow.user_id).toBe(uid);
    expect(JSON.parse(auditRow.details)).toMatchObject({ source: 'stripe', linked: true, amount_cents: 2500 });
    await new Promise((r) => setImmediate(r));
    expect(sent).toHaveLength(1);
    expect(JSON.parse(sent[0]!.payload)).toMatchObject({ title: 'Danke für Ihre Spende 💚', url: '/profil/soutien' });
    // Mon soutien : le don apparaît avec la fin de statut.
    const overview = (await ctx.app.inject({ url: '/api/support', cookies: { fw_session: cookie } })).json<SupportOverview>();
    expect(overview).toMatchObject({ active: true, supporter_until: expected.toISOString(), stripe_auto: true, supporter_months: 3 });
    expect(overview.donations).toEqual([
      { id: d!.id, source: 'stripe', amount_cents: 2500, currency: 'CHF', donated_at: ctx.clock.now.toISOString(), status: 'completed', supporter_until: expected.toISOString() },
    ]);
  });

  it('double livraison (même événement, ou même session par un autre événement) : un seul don', async () => {
    ctx = await stripeApp();
    const cookie = await createUserWithSession(ctx.app, { username: 'donatrice' });
    const { token } = await stripeLink(cookie);
    const ev = sessionEvent({ eventId: 'evt_dup', ref: token });
    expect((await deliver(ev)).statusCode).toBe(200);
    expect((await deliver(ev)).statusCode).toBe(200);
    expect((await deliver(sessionEvent({ eventId: 'evt_autre', ref: token, type: 'checkout.session.async_payment_succeeded' }))).statusCode).toBe(200);
    expect(donations()).toHaveLength(1);
    expect(all(ctx.db, "SELECT id FROM audit_log WHERE event = 'donation_recorded'")).toHaveLength(1);
    expect(all(ctx.db, 'SELECT id FROM stripe_events ORDER BY id')).toEqual([{ id: 'evt_autre' }, { id: 'evt_dup' }]);
  });

  it('paiement différé : session « unpaid » ignorée, puis async_payment_succeeded enregistre le don', async () => {
    ctx = await stripeApp();
    const cookie = await createUserWithSession(ctx.app, { username: 'donatrice' });
    const { token } = await stripeLink(cookie);
    expect((await deliver(sessionEvent({ ref: token, paymentStatus: 'unpaid' }))).statusCode).toBe(200);
    expect(donations()).toEqual([]);
    advance(ctx, 2 * 24 * 3600_000); // le paiement aboutit deux jours plus tard : la référence était valable au départ
    expect((await deliver(sessionEvent({ ref: token, type: 'checkout.session.async_payment_succeeded', created: nowS() - 2 * 24 * 3600 }))).statusCode).toBe(200);
    expect(donations()[0]).toMatchObject({ user_id: userIdByName(ctx.db, 'donatrice') });
  });

  it('jeton expiré ou inconnu : don enregistré NON rattaché, visible et rattachable par le super admin', async () => {
    ctx = await stripeApp();
    const cookie = await createUserWithSession(ctx.app, { username: 'donatrice' });
    const uid = userIdByName(ctx.db, 'donatrice');
    const { token } = await stripeLink(cookie);
    advance(ctx, 25 * 3600_000);
    expect((await deliver(sessionEvent({ sessionId: 'cs_expire', ref: token }))).statusCode).toBe(200);
    expect((await deliver(sessionEvent({ sessionId: 'cs_inconnu', ref: 'A'.repeat(43) }))).statusCode).toBe(200);
    expect((await deliver(sessionEvent({ sessionId: 'cs_forme', ref: `${uid}` }))).statusCode).toBe(200);
    expect((await deliver(sessionEvent({ sessionId: 'cs_aucun', ref: null, currency: 'eur', amount: 1000 }))).statusCode).toBe(200);
    expect(donations().map((d) => d.user_id)).toEqual([null, null, null, null]);
    expect(get<{ s: string | null }>(ctx.db, 'SELECT supporter_until AS s FROM users WHERE id = ?', uid)!.s).toBeNull();
    // Le super admin voit les dons à rattacher et en rattache un (compte cible = paramètre d'URL validé).
    const { call } = await superadmin();
    const unlinked = (await call('GET', '/api/superadmin/donations?unlinked=true')).json<AdminDonation[]>();
    expect(unlinked).toHaveLength(4);
    expect((await call('GET', '/api/superadmin/donations/stats')).json<DonationStats>().unlinked).toBe(4);
    const target = unlinked.find((d) => d.external_ref === 'cs_expire')!;
    expect((await call('PUT', `/api/superadmin/donations/${target.id}/user/999999`, {})).statusCode).toBe(404);
    expect((await call('PUT', `/api/superadmin/donations/abc/user/${uid}`, {})).statusCode).toBe(400);
    expect((await call('PUT', `/api/superadmin/donations/${target.id}/user/${uid}`, { user_id: 1 })).statusCode).toBe(400);
    const linked = await call('PUT', `/api/superadmin/donations/${target.id}/user/${uid}`, {});
    expect(linked.statusCode, linked.body).toBe(200);
    expect(linked.json<AdminDonation>()).toMatchObject({ user_id: uid, username: 'donatrice' });
    expect(get<{ s: string | null }>(ctx.db, 'SELECT supporter_until AS s FROM users WHERE id = ?', uid)!.s).not.toBeNull();
    // Déjà rattaché : 409 vers un autre compte, idempotent vers le même.
    const other = await donor('autre');
    expect((await call('PUT', `/api/superadmin/donations/${target.id}/user/${other.id}`, {})).statusCode).toBe(409);
    expect((await call('PUT', `/api/superadmin/donations/${target.id}/user/${uid}`, {})).statusCode).toBe(200);
    expect(get(ctx.db, "SELECT COUNT(*) AS n FROM audit_log WHERE event = 'donation_linked'")).toEqual({ n: 1 });
  });

  it('autres événements acquittés sans effet ; remboursement total → don remboursé, statut recalculé ; partiel ignoré', async () => {
    ctx = await stripeApp();
    const cookie = await createUserWithSession(ctx.app, { username: 'donatrice' });
    const uid = userIdByName(ctx.db, 'donatrice');
    const { token } = await stripeLink(cookie);
    const ping = { id: 'evt_ping', type: 'customer.created', created: nowS(), data: { object: { id: 'cus_1', email: 'x@example.ch' } } };
    expect((await deliver(ping)).statusCode).toBe(200);
    await deliver(sessionEvent({ ref: token }));
    const charge = (refunded: boolean, id: string) => ({
      id,
      type: 'charge.refunded',
      created: nowS(),
      data: { object: { id: 'ch_1', object: 'charge', payment_intent: 'pi_test_123', refunded, amount: 2000, amount_refunded: refunded ? 2000 : 500 } },
    });
    expect((await deliver(charge(false, 'evt_partiel'))).statusCode).toBe(200);
    expect(donations()[0]!.status).toBe('completed');
    expect(get<{ s: string | null }>(ctx.db, 'SELECT supporter_until AS s FROM users WHERE id = ?', uid)!.s).not.toBeNull();
    expect((await deliver(charge(true, 'evt_total'))).statusCode).toBe(200);
    expect(donations()[0]!.status).toBe('refunded');
    expect(get<{ s: string | null }>(ctx.db, 'SELECT supporter_until AS s FROM users WHERE id = ?', uid)!.s).toBeNull();
    expect(get(ctx.db, "SELECT COUNT(*) AS n FROM audit_log WHERE event = 'donation_refunded'")).toEqual({ n: 1 });
    // Un don remboursé ne peut plus être annulé.
    const { call } = await superadmin();
    expect((await call('POST', `/api/superadmin/donations/${donations()[0]!.id as number}/cancel`, {})).statusCode).toBe(409);
  });
});

// ───────────── Super admin ─────────────

describe('super admin : dons manuels, annulation, statistiques, réglages', () => {
  it('saisie manuelle TWINT : validation, statut, historique de l’utilisateur, doublon de référence, annulation', async () => {
    ctx = await makeApp();
    const { call, account } = await superadmin();
    const u = await donor();
    const url = `/api/superadmin/users/${u.id}/donations`;
    for (const bad of [
      { source: 'twint', amount_cents: 0, currency: 'CHF' },
      { source: 'twint', amount_cents: 10.5, currency: 'CHF' },
      { source: 'twint', amount_cents: 100, currency: 'GBP' },
      { source: 'stripe', amount_cents: 100, currency: 'CHF' },
      { source: 'twint', amount_cents: 100, currency: 'CHF', donated_on: '2026-12-02' },
      { source: 'twint', amount_cents: 100, currency: 'CHF', donated_on: '2024-01-01' },
      { source: 'twint', amount_cents: 100, currency: 'CHF', donated_on: '01.12.2026' },
      { source: 'twint', amount_cents: 100, currency: 'CHF', user_id: 1 },
      { source: 'twint', amount_cents: 100, currency: 'CHF', created_by: 1 },
      { source: 'twint', amount_cents: 100, currency: 'CHF', external_ref: '<script>' },
    ]) {
      expect((await call('POST', url, bad)).statusCode, JSON.stringify(bad)).toBe(400);
    }
    expect((await call('POST', '/api/superadmin/users/999999/donations', { source: 'twint', amount_cents: 100, currency: 'CHF' })).statusCode).toBe(404);
    const res = await call('POST', url, { source: 'twint', amount_cents: 3000, currency: 'CHF', donated_on: '2026-11-15', external_ref: 'TW-2026-001' });
    expect(res.statusCode, res.body).toBe(201);
    const d = res.json<AdminDonation>();
    expect(d).toMatchObject({ user_id: u.id, source: 'twint', amount_cents: 3000, currency: 'CHF', donated_at: '2026-11-15T12:00:00.000Z', status: 'completed', created_by: account.id });
    expect((await call('POST', url, { source: 'twint', amount_cents: 3000, currency: 'CHF', external_ref: 'TW-2026-001' })).statusCode).toBe(409);
    const overview = (await u.call('GET', '/api/support')).json<SupportOverview>();
    expect(overview).toMatchObject({ active: true, supporter_until: '2027-02-15T12:00:00.000Z' });
    expect(overview.donations).toHaveLength(1);
    // Un don PayPal plus récent prolonge le statut (3 mois après le dernier don).
    await call('POST', url, { source: 'paypal', amount_cents: 1500, currency: 'EUR' });
    expect((await u.call('GET', '/api/support')).json<SupportOverview>().supporter_until).toBe('2027-03-01T10:00:00.000Z');
    // Annulation du plus récent : retour au précédent ; annulation idempotente.
    const list = (await call('GET', `/api/superadmin/donations?user=${u.id}`)).json<AdminDonation[]>();
    expect(list.map((x) => x.source)).toEqual(['paypal', 'twint']);
    const cancel = await call('POST', `/api/superadmin/donations/${list[0]!.id}/cancel`, {});
    expect(cancel.json<AdminDonation>().status).toBe('cancelled');
    expect((await call('POST', `/api/superadmin/donations/${list[0]!.id}/cancel`, {})).statusCode).toBe(200);
    expect((await u.call('GET', '/api/support')).json<SupportOverview>().supporter_until).toBe('2027-02-15T12:00:00.000Z');
    expect((await call('POST', '/api/superadmin/donations/999999/cancel', {})).statusCode).toBe(404);
    expect(all(ctx.db, "SELECT event FROM audit_log WHERE event LIKE 'donation_%' ORDER BY id").map((r) => (r as { event: string }).event)).toEqual([
      'donation_recorded',
      'donation_recorded',
      'donation_cancelled',
    ]);
    // Statut expiré au-delà de la date : palier gratuit.
    advance(ctx, 80 * 24 * 3600_000);
    const later = request(ctx.app, sessionFor(ctx.app, 'donatrice'));
    expect((await later('GET', '/api/support')).json<SupportOverview>()).toMatchObject({ active: false, supporter_until: '2027-02-15T12:00:00.000Z' });
  });

  it('statistiques par mois et soutiens actifs ; aucune donnée de santé dans les réponses', async () => {
    ctx = await makeApp();
    const { call } = await superadmin();
    const u = await donor();
    await u.call('PUT', '/api/profile', { sex: 'female', birth_date: '1990-05-05', height_cm: 168, weight_kg: 61.3, activity_level: 'light', goal: 'maintain', weekly_rate_kg: 0, targets_mode: 'auto' });
    await call('POST', `/api/superadmin/users/${u.id}/donations`, { source: 'twint', amount_cents: 2000, currency: 'CHF' });
    await call('POST', `/api/superadmin/users/${u.id}/donations`, { source: 'paypal', amount_cents: 1000, currency: 'EUR', donated_on: '2026-10-20' });
    const stats = (await call('GET', '/api/superadmin/donations/stats')).json<DonationStats>();
    expect(stats.by_month).toHaveLength(12);
    expect(stats.by_month.at(-1)).toEqual({ month: '2026-12', count: 1, total_chf: 20 });
    expect(stats.by_month.at(-3)).toEqual({ month: '2026-10', count: 1, total_chf: 9.5 });
    expect(stats.by_month[0]!.month).toBe('2026-01');
    expect(stats).toMatchObject({ supporters_active: 1, unlinked: 0, total_chf_12m: 29.5 });
    const bodies = [(await call('GET', '/api/superadmin/donations')).body, (await call('GET', '/api/superadmin/donations/stats')).body];
    for (const b of bodies) expect(b).not.toMatch(/weight|kcal|birth|height|61\.3/);
    expect((await call('GET', '/api/superadmin/donations?status=perdu')).statusCode).toBe(400);
    expect((await call('GET', '/api/superadmin/donations?status=cancelled')).json<AdminDonation[]>()).toEqual([]);
  });

  it('réglages : durée du statut recalculée pour tous ; coûts fixes affichés en transparence ; état de la configuration', async () => {
    ctx = await makeApp({ anthropicApiKey: 'sk-test' }, { claude: {} as never });
    const { call } = await superadmin();
    const u = await donor();
    await call('POST', `/api/superadmin/users/${u.id}/donations`, { source: 'twint', amount_cents: 5000, currency: 'CHF' });
    expect((await u.call('GET', '/api/support')).json<SupportOverview>().supporter_until).toBe('2027-03-01T10:00:00.000Z');
    const s = (await call('GET', '/api/superadmin/settings')).json<PlatformSettings>();
    const put = await call('PUT', '/api/superadmin/settings', { ...s, supporter_months: 6, hosting_cost_chf: 12.5 });
    expect(put.statusCode, put.body).toBe(200);
    expect(put.json<PlatformSettings>()).toMatchObject({ supporter_months: 6, hosting_cost_chf: 12.5 });
    const overview = (await u.call('GET', '/api/support')).json<SupportOverview>();
    expect(overview.supporter_until).toBe('2027-06-01T10:00:00.000Z');
    expect(overview.donations[0]!.supporter_until).toBe('2027-06-01T10:00:00.000Z');
    // Client antérieur (sans les champs de la phase 15) : valeurs conservées.
    const { supporter_months: _m, hosting_cost_chf: _h, ...legacy } = s;
    void _m;
    void _h;
    expect((await call('PUT', '/api/superadmin/settings', legacy)).json<PlatformSettings>()).toMatchObject({ supporter_months: 6, hosting_cost_chf: 12.5 });
    // Transparence : IA du mois (ai_usage), hébergement, couvert par les dons ; agrégats seulement.
    run(ctx.db, "INSERT INTO ai_usage (user_id, kind, model, input_tokens, output_tokens, created_at) VALUES (NULL, 'photo', 'claude-haiku-5-5', 1000000, 1000000, ?)", ctx.clock.now.toISOString());
    const costs = (await u.call('GET', '/api/support')).json<SupportOverview>().costs;
    expect(costs).toEqual({ month: '2026-12', ai_chf: 0.54, hosting_chf: 12.5, total_chf: 13.04, covered_chf: 50 });
    const health = (await call('GET', '/api/superadmin/health')).json<PlatformHealth>();
    expect(health.donations.message).toContain('STRIPE_WEBHOOK_SECRET');
  });

  it('compatibilité : …/supporter crée un don manuel sans montant ; 0 annule les dons actifs', async () => {
    ctx = await makeApp();
    const { call } = await superadmin();
    const u = await donor();
    const r = await call('POST', `/api/superadmin/users/${u.id}/supporter`, { months: 12 });
    expect(r.json<AdminUser>().supporter_until).toBe('2027-12-01T10:00:00.000Z');
    expect(donations()).toEqual([expect.objectContaining({ source: 'manual', amount_cents: null, valid_until: '2027-12-01T10:00:00.000Z', status: 'completed' })]);
    await call('POST', `/api/superadmin/users/${u.id}/donations`, { source: 'twint', amount_cents: 100, currency: 'CHF' });
    expect((await call('POST', `/api/superadmin/users/${u.id}/supporter`, { months: 0 })).json<AdminUser>().supporter_until).toBeNull();
    expect(donations().map((d) => d.status)).toEqual(['cancelled', 'cancelled']);
  });
});

// ───────────── Migration et suppression ─────────────

describe('migration 014 et suppression de compte', () => {
  it('base peuplée : chaque statut manuel devient un don « manual » de même fin, recalcul identique', () => {
    const db = openDb(':memory:');
    migrate(db, loadMigrations().filter((m) => m.version <= 13));
    const ins = (name: string, until: string | null) =>
      Number(
        run(
          db,
          `INSERT INTO users (username, display_name, role, status, created_at, updated_at, supporter_until)
           VALUES (?, ?, 'user', 'active', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', ?)`,
          name,
          name,
          until,
        ).lastInsertRowid,
      );
    const futur = ins('futur', '2027-05-17T08:30:00.000Z');
    const passe = ins('passe', '2026-06-01T00:00:00.000Z');
    const aucun = ins('aucun', null);
    const applied = migrate(db);
    expect(applied).toEqual(['014_donations.sql']);
    const rows = all<{ user_id: number; source: string; amount_cents: number | null; valid_until: string; status: string; external_ref: string }>(
      db,
      'SELECT user_id, source, amount_cents, valid_until, status, external_ref FROM donations ORDER BY user_id',
    );
    expect(rows).toEqual([
      { user_id: futur, source: 'manual', amount_cents: null, valid_until: '2027-05-17T08:30:00.000Z', status: 'completed', external_ref: `legacy-${futur}` },
      { user_id: passe, source: 'manual', amount_cents: null, valid_until: '2026-06-01T00:00:00.000Z', status: 'completed', external_ref: `legacy-${passe}` },
    ]);
    // Le recalcul redonne exactement les anciennes dates (aucune perte, aucun allongement).
    for (const id of [futur, passe, aucun]) refreshSupporter(db, makeConfig(), id, '2026-12-05T00:00:00.000Z', 3);
    expect(all(db, "SELECT username, supporter_until FROM users WHERE username IN ('futur', 'passe', 'aucun') ORDER BY id")).toEqual([
      { username: 'futur', supporter_until: '2027-05-17T08:30:00.000Z' },
      { username: 'passe', supporter_until: '2026-06-01T00:00:00.000Z' },
      { username: 'aucun', supporter_until: null },
    ]);
    // Migration rejouée : rien de plus.
    expect(migrate(db)).toEqual([]);
  });

  it('suppression du compte : dons conservés pour les totaux, anonymisés, absents de la liste « à rattacher » ; références effacées', async () => {
    ctx = await stripeApp();
    const cookie = await createUserWithSession(ctx.app, { username: 'partante', reauth: true });
    const uid = userIdByName(ctx.db, 'partante');
    const { token } = await stripeLink(cookie);
    await deliver(sessionEvent({ ref: token }));
    const del = await ctx.app.inject({ method: 'DELETE', url: '/api/account', cookies: { fw_session: cookie }, headers: csrf });
    expect(del.statusCode, del.body).toBe(204);
    expect(donations()).toEqual([expect.objectContaining({ user_id: null, account_deleted: 1, amount_cents: 2000 })]);
    expect(all(ctx.db, 'SELECT * FROM donation_refs WHERE user_id = ?', uid)).toEqual([]);
    const { call } = await superadmin();
    expect((await call('GET', '/api/superadmin/donations?unlinked=true')).json<AdminDonation[]>()).toEqual([]);
    expect((await call('GET', '/api/superadmin/donations')).json<AdminDonation[]>()[0]).toMatchObject({ account_deleted: true, username: null });
  });
});

// ───────────── Relecture phase 15 : angle attaquant ─────────────

describe('webhook Stripe : relecture sécurité (angle attaquant)', () => {
  it('en-tête Stripe-Signature : t absent, non numérique, en double ; v1 multiples (bonne en dernier) ; v1 de longueur invalide', () => {
    const body = Buffer.from('{"id":"evt_1"}');
    const now = 1_800_000_000;
    const good = stripeSignature(SECRET, now, body);
    const bad = 'a'.repeat(64);
    expect(verifyStripeSignature(`v1=${good}`, body, SECRET, now)).toEqual({ ok: false, reason: 'malformed' });
    expect(verifyStripeSignature(`t=abc,v1=${good}`, body, SECRET, now)).toEqual({ ok: false, reason: 'malformed' });
    expect(verifyStripeSignature(`t=${now}.5,v1=${good}`, body, SECRET, now)).toEqual({ ok: false, reason: 'malformed' });
    expect(verifyStripeSignature(`t=-${now},v1=${good}`, body, SECRET, now)).toEqual({ ok: false, reason: 'malformed' });
    expect(verifyStripeSignature(`t=${now},t=${now},v1=${good}`, body, SECRET, now)).toEqual({ ok: false, reason: 'malformed' });
    expect(verifyStripeSignature(`t=,v1=${good}`, body, SECRET, now)).toEqual({ ok: false, reason: 'malformed' });
    // Plusieurs v1 : la bonne en dernier est acceptée ; aucune bonne → refus.
    expect(verifyStripeSignature(`t=${now},v1=${bad},v1=${bad},v1=${good}`, body, SECRET, now)).toEqual({ ok: true, timestamp: now });
    expect(verifyStripeSignature(`t=${now},v1=${bad},v1=${bad}`, body, SECRET, now)).toEqual({ ok: false, reason: 'mismatch' });
    // Préfixe de la bonne signature, ou signature tronquée : ignorée (pas de comparaison sur une longueur partielle).
    expect(verifyStripeSignature(`t=${now},v1=${good.slice(0, 32)}`, body, SECRET, now)).toEqual({ ok: false, reason: 'malformed' });
    expect(verifyStripeSignature(`t=${now},v1=${good}00`, body, SECRET, now)).toEqual({ ok: false, reason: 'malformed' });
    // Majuscules tolérées (hexadécimal), v0 ignoré même s'il vaut la signature.
    expect(verifyStripeSignature(`t=${now},v1=${good.toUpperCase()}`, body, SECRET, now).ok).toBe(true);
    expect(verifyStripeSignature(`t=${now},v0=${good}`, body, SECRET, now)).toEqual({ ok: false, reason: 'malformed' });
    // Plus de 8 v1 : refus (pas de calcul illimité).
    expect(verifyStripeSignature(`t=${now},${Array(9).fill(`v1=${good}`).join(',')}`, body, SECRET, now)).toEqual({ ok: false, reason: 'malformed' });
    // En-tête répété (tableau) : refusé.
    expect(verifyStripeSignature([`t=${now},v1=${good}`, `t=${now},v1=${good}`], body, SECRET, now)).toEqual({ ok: false, reason: 'missing' });
  });

  it('corps brut : aucun reformatage JSON avant la vérification (espaces, échappements, ordre des clés)', async () => {
    ctx = await stripeApp();
    const ev = sessionEvent({ sessionId: 'cs_brut' });
    // Corps volontairement « non canonique » : la signature porte sur ces octets exacts.
    const raw = `{\n  "data" : ${JSON.stringify(ev.data, null, 3)},\n  "type":"checkout.session.completed", "id":"${ev.id}",\t"created":${ev.created}, "note":"\\u00e9t\\u00e9"\n}`;
    const res = await deliver(null, { raw });
    expect(res.statusCode, res.body).toBe(200);
    expect(donations()).toHaveLength(1);
    // La même charge re-sérialisée (ce qu'un analyseur JSON aurait produit) ne correspond plus à la signature.
    const header = stripeSignatureHeader(SECRET, nowS(), raw);
    const reserialized = JSON.stringify(JSON.parse(raw));
    expect((await deliver(null, { raw: reserialized, header })).statusCode).toBe(400);
    // Types de contenu : JSON avec paramètres accepté ; text/plain refusé même signé.
    const ev2 = JSON.stringify(sessionEvent({ sessionId: 'cs_type' }));
    expect((await deliver(null, { raw: ev2, contentType: 'application/json;charset=UTF-8' })).statusCode).toBe(200);
    expect((await deliver(null, { raw: JSON.stringify(sessionEvent({ sessionId: 'cs_txt' })), contentType: 'text/plain' })).statusCode).toBe(400);
    expect(donations()).toHaveLength(2);
  });

  it('livraisons simultanées du même événement (ou de la même session) : un seul don, aucune erreur 500', async () => {
    ctx = await stripeApp();
    const cookie = await createUserWithSession(ctx.app, { username: 'donatrice' });
    const { token } = await stripeLink(cookie);
    const ev = sessionEvent({ eventId: 'evt_concurrent', ref: token, sessionId: 'cs_conc' });
    const other = sessionEvent({ eventId: 'evt_concurrent_2', ref: token, sessionId: 'cs_conc', type: 'checkout.session.async_payment_succeeded' });
    const results = await Promise.all([deliver(ev), deliver(ev), deliver(other), deliver(ev), deliver(other)]);
    expect(results.map((r) => r.statusCode)).toEqual([200, 200, 200, 200, 200]);
    expect(donations()).toHaveLength(1);
    expect(all(ctx.db, "SELECT id FROM audit_log WHERE event = 'donation_recorded'")).toHaveLength(1);
  });

  it('limitation : une IP bloquée ne consomme pas le budget global (Stripe reste servi depuis une autre IP)', async () => {
    ctx = await stripeApp();
    const from = (ip: string, raw = '{}', header: string | null = null) =>
      ctx.app.inject({
        method: 'POST',
        url: '/api/webhooks/stripe',
        payload: raw,
        remoteAddress: ip,
        headers: { 'content-type': 'application/json', ...(header ? { 'stripe-signature': header } : {}) },
      });
    const codes: number[] = [];
    for (let i = 0; i < 700; i++) codes.push((await from('203.0.113.66')).statusCode);
    expect(codes.filter((c) => c === 400)).toHaveLength(60);
    expect(codes.filter((c) => c === 429)).toHaveLength(640);
    const raw = JSON.stringify(sessionEvent({ sessionId: 'cs_legit' }));
    const legit = await from('198.51.100.7', raw, stripeSignatureHeader(SECRET, nowS(), raw));
    expect(legit.statusCode, legit.body).toBe(200);
  });

  it('chemins : barre finale ou « %xx » atteignent le même gestionnaire (signature toujours exigée) ; aucune autre route exemptée', async () => {
    ctx = await stripeApp({}, { csrfHeader: false });
    const raw = JSON.stringify(sessionEvent({ sessionId: 'cs_path' }));
    const post = (url: string, headers: Record<string, string> = {}) =>
      ctx.app.inject({ method: 'POST', url, payload: raw, headers: { 'content-type': 'application/json', ...headers } });
    for (const url of ['/api/webhooks/stripe/', '/api/webhooks/%73tripe', '/%61pi/webhooks/stripe', '/api/webhooks/stripe?x=1']) {
      const res = await post(url);
      expect(res.statusCode, url).toBe(400);
      expect(errorOf(res).message, url).toBe('Signature du webhook invalide.');
    }
    expect(donations()).toEqual([]);
    // Signature valide par un chemin encodé : même traitement (c'est la même route), un seul don.
    expect((await post('/api/webhooks/%73tripe', { 'stripe-signature': stripeSignatureHeader(SECRET, nowS(), raw) })).statusCode).toBe(200);
    expect(donations()).toHaveLength(1);
    // Les routes voisines, même déguisées, restent soumises à la protection CSRF.
    for (const url of ['/%61pi/support/stripe-link', '/api/support/stripe-link/', '/api/webhooks/stripe/../../support/stripe-link', '/api/webhooks/stripe%2F..%2F..%2Fsupport%2Fstripe-link', '/api/webhooks/Stripe', '/api/webhooks']) {
      expect((await post(url)).statusCode, url).toBe(403);
    }
    // Autres méthodes sur le chemin du webhook : ni exemption CSRF, ni accès public.
    expect((await ctx.app.inject({ method: 'PUT', url: '/api/webhooks/stripe', payload: raw, headers: { 'content-type': 'application/json' } })).statusCode).toBe(403);
    expect((await ctx.app.inject({ method: 'GET', url: '/api/webhooks/stripe' })).statusCode).toBe(401);
  });

  it('paiement différé réaliste : référence valable à la création de la session, événement plusieurs jours après', async () => {
    ctx = await stripeApp();
    const cookie = await createUserWithSession(ctx.app, { username: 'donatrice' });
    const { token } = await stripeLink(cookie);
    const startedS = nowS();
    advance(ctx, 3 * 24 * 3600_000); // référence expirée au moment de l'événement
    const ev = sessionEvent({ ref: token, type: 'checkout.session.async_payment_succeeded', sessionId: 'cs_async' });
    (ev.data.object as Record<string, unknown>).created = startedS;
    expect((await deliver(ev)).statusCode).toBe(200);
    expect(donations()[0]).toMatchObject({ user_id: userIdByName(ctx.db, 'donatrice'), donated_at: ctx.clock.now.toISOString() });
    // Une session « créée » dans le futur par rapport à l'événement n'étend rien : l'heure de l'événement fait foi.
    const late = sessionEvent({ ref: token, sessionId: 'cs_futur' });
    (late.data.object as Record<string, unknown>).created = nowS() + 3600;
    expect((await deliver(late)).statusCode).toBe(200);
    expect(donations().find((d) => d.external_ref === 'cs_futur')).toMatchObject({ user_id: null });
  });

  it('IDOR : un utilisateur ne peut ni lire ni s’attribuer le don d’un autre ; fabriquer un don sans le secret est impossible', async () => {
    ctx = await stripeApp();
    const alice = await donor('alice');
    const bob = await donor('bob');
    const aliceCookie = sessionFor(ctx.app, 'alice');
    const { token } = await stripeLink(aliceCookie);
    await deliver(sessionEvent({ ref: token, sessionId: 'cs_alice' }));
    // Bob ne voit que ses propres dons (aucun) ; les routes super admin lui sont invisibles (404).
    expect((await bob.call('GET', '/api/support')).json<SupportOverview>().donations).toEqual([]);
    const id = donations()[0]!.id as number;
    expect((await bob.call('PUT', `/api/superadmin/donations/${id}/user/${bob.id}`, {})).statusCode).toBe(404);
    expect((await bob.call('POST', `/api/superadmin/donations/${id}/cancel`, {})).statusCode).toBe(404);
    expect((await bob.call('GET', '/api/superadmin/donations')).statusCode).toBe(404);
    // Bob tente de fabriquer un don à son nom sans le secret : refusé, rien n'est enregistré.
    const { token: bobToken } = await stripeLink(sessionFor(ctx.app, 'bob'));
    const forged = sessionEvent({ ref: bobToken, sessionId: 'cs_forge', amount: 100_000 });
    expect((await deliver(forged, { secret: 'whsec_devine_0000000000000000' })).statusCode).toBe(400);
    expect((await deliver(forged, { header: `t=${nowS()},v1=${'0'.repeat(64)}` })).statusCode).toBe(400);
    expect(donations()).toHaveLength(1);
    expect(get<{ s: string | null }>(ctx.db, 'SELECT supporter_until AS s FROM users WHERE id = ?', bob.id)!.s).toBeNull();
  });

  it('super admin : le don d’un compte supprimé n’est jamais réattribué à un autre compte', async () => {
    ctx = await stripeApp();
    const cookie = await createUserWithSession(ctx.app, { username: 'partante', reauth: true });
    const { token } = await stripeLink(cookie);
    await deliver(sessionEvent({ ref: token, sessionId: 'cs_part' }));
    expect((await ctx.app.inject({ method: 'DELETE', url: '/api/account', cookies: { fw_session: cookie }, headers: csrf })).statusCode).toBe(204);
    const { call } = await superadmin();
    const other = await donor('opportuniste');
    const id = donations()[0]!.id as number;
    const res = await call('PUT', `/api/superadmin/donations/${id}/user/${other.id}`, {});
    expect(res.statusCode).toBe(409);
    expect(errorOf(res).message).toBe('Ce don provient d’un compte supprimé.');
    expect(donations()[0]).toMatchObject({ user_id: null, account_deleted: 1 });
  });
});
