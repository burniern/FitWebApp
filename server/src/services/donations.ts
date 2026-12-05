/**
 * Dons et statut « Soutien » calculé (phase 15, docs/DONS.md).
 *
 * - Le statut d'un compte court jusqu'à max(COALESCE(valid_until, donated_at + N mois)) sur ses dons `completed`
 *   (N = réglage `supporter_months`). `users.supporter_until` en est le cache, rafraîchi par `refreshSupporter`
 *   à chaque changement (don, annulation, remboursement, rattachement, changement de N).
 * - Références opaques Stripe : jeton aléatoire de 256 bits (base64url) placé dans `client_reference_id`, seul son
 *   SHA-256 est stocké avec le compte et l'expiration (24 h) ; au plus `MAX_ACTIVE_REFS` jetons actifs par compte.
 * - Montants en centimes (entiers), devise ISO 4217 en majuscules ; aucune donnée de carte ni adresse e-mail.
 */
import type {
  AdminDonation,
  DonationSource,
  DonationStats,
  DonationStatus,
  SupportOverview,
  UserDonation,
} from '../../../shared/types';
import type { Config } from '../config';
import { all, get, run, type Db } from '../db/index';
import { aiMonthCostChf, periodBounds } from './aiQuota';
import { randomToken, sha256Hex } from './crypto';
import { localDate } from './dates';
import { getSettings } from './platformSettings';

export const STRIPE_REF_HOURS = 24;
export const MAX_ACTIVE_REFS = 5;
/** Les événements Stripe traités sont oubliés après 90 jours (Stripe ne relivre pas au-delà de 3 jours). */
export const STRIPE_EVENTS_RETENTION_DAYS = 90;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export interface DonationRow {
  id: number;
  user_id: number | null;
  account_deleted: number;
  source: DonationSource;
  amount_cents: number | null;
  currency: string;
  external_ref: string | null;
  payment_ref: string | null;
  donated_at: string;
  valid_until: string | null;
  status: DonationStatus;
  created_by: number | null;
  created_at: string;
  updated_at: string;
}

/** Ajoute `months` mois civils (UTC) à une date ISO. */
export function addMonthsIso(iso: string, months: number): string {
  const d = new Date(iso);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString();
}

export function supporterMonths(db: Db, config: Config): number {
  return getSettings(db, config).supporter_months;
}

/** Fin du statut apportée par un don (null s'il ne compte pas). */
export function donationEnd(d: Pick<DonationRow, 'status' | 'valid_until' | 'donated_at'>, months: number): string | null {
  if (d.status !== 'completed') return null;
  return d.valid_until ?? addMonthsIso(d.donated_at, months);
}

/** Recalcule et enregistre le statut « Soutien » d'un compte ; renvoie la nouvelle fin (null : aucun don). */
export function refreshSupporter(db: Db, config: Config, userId: number, nowIso: string, months = supporterMonths(db, config)): string | null {
  const rows = all<Pick<DonationRow, 'status' | 'valid_until' | 'donated_at'>>(
    db,
    "SELECT status, valid_until, donated_at FROM donations WHERE user_id = ? AND status = 'completed'",
    userId,
  );
  let until: string | null = null;
  for (const r of rows) {
    const end = donationEnd(r, months);
    if (end && (until === null || end > until)) until = end;
  }
  run(db, 'UPDATE users SET supporter_until = ?, updated_at = ? WHERE id = ? AND supporter_until IS NOT ?', until, nowIso, userId, until);
  return until;
}

/** Recalcule tous les comptes ayant des dons (changement de la durée du statut). */
export function refreshAllSupporters(db: Db, config: Config, nowIso: string): void {
  const months = supporterMonths(db, config);
  for (const r of all<{ user_id: number }>(db, 'SELECT DISTINCT user_id FROM donations WHERE user_id IS NOT NULL')) {
    refreshSupporter(db, config, r.user_id, nowIso, months);
  }
}

export interface NewDonation {
  userId: number | null;
  source: DonationSource;
  amountCents: number | null;
  currency: string;
  externalRef: string | null;
  paymentRef?: string | null;
  donatedAt: string;
  validUntil?: string | null;
  createdBy: number | null;
}

/**
 * Enregistre un don. Idempotent par (source, external_ref) : si la référence existe déjà, rien n'est inséré et la
 * ligne existante est renvoyée avec `created: false`.
 */
export function insertDonation(db: Db, d: NewDonation, nowIso: string): { row: DonationRow; created: boolean } {
  if (d.externalRef !== null) {
    const existing = get<DonationRow>(db, 'SELECT * FROM donations WHERE source = ? AND external_ref = ?', d.source, d.externalRef);
    if (existing) return { row: existing, created: false };
  }
  const id = Number(
    run(
      db,
      `INSERT INTO donations (user_id, source, amount_cents, currency, external_ref, payment_ref, donated_at, valid_until, status,
         created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'completed', ?, ?, ?)`,
      d.userId,
      d.source,
      d.amountCents,
      d.currency.toUpperCase(),
      d.externalRef,
      d.paymentRef ?? null,
      d.donatedAt,
      d.validUntil ?? null,
      d.createdBy,
      nowIso,
      nowIso,
    ).lastInsertRowid,
  );
  return { row: getDonation(db, id)!, created: true };
}

export const getDonation = (db: Db, id: number): DonationRow | undefined => get<DonationRow>(db, 'SELECT * FROM donations WHERE id = ?', id);

export function setDonationStatus(db: Db, id: number, status: DonationStatus, nowIso: string): void {
  run(db, 'UPDATE donations SET status = ?, updated_at = ? WHERE id = ?', status, nowIso, id);
}

// ───────────── Vues ─────────────

export function toUserDonation(r: DonationRow, months: number): UserDonation {
  return {
    id: r.id,
    source: r.source,
    amount_cents: r.amount_cents,
    currency: r.currency,
    donated_at: r.donated_at,
    status: r.status,
    supporter_until: donationEnd(r, months),
  };
}

type AdminDonationRow = DonationRow & { username: string | null; display_name: string | null };

const toAdminDonation = (r: AdminDonationRow): AdminDonation => ({
  id: r.id,
  user_id: r.user_id,
  username: r.username,
  display_name: r.display_name,
  account_deleted: r.account_deleted === 1,
  source: r.source,
  amount_cents: r.amount_cents,
  currency: r.currency,
  external_ref: r.external_ref,
  donated_at: r.donated_at,
  valid_until: r.valid_until,
  status: r.status,
  created_by: r.created_by,
  created_at: r.created_at,
});

export interface AdminDonationFilter {
  status?: DonationStatus;
  unlinked?: boolean;
  user?: number;
  before?: number;
  limit: number;
}

export function listAdminDonations(db: Db, f: AdminDonationFilter): AdminDonation[] {
  const where: string[] = [];
  const params: Array<string | number> = [];
  if (f.status) {
    where.push('d.status = ?');
    params.push(f.status);
  }
  if (f.unlinked) where.push('d.user_id IS NULL AND d.account_deleted = 0');
  if (f.user !== undefined) {
    where.push('d.user_id = ?');
    params.push(f.user);
  }
  if (f.before !== undefined) {
    where.push('d.id < ?');
    params.push(f.before);
  }
  return all<AdminDonationRow>(
    db,
    `SELECT d.*, u.username, u.display_name FROM donations d LEFT JOIN users u ON u.id = d.user_id
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY d.donated_at DESC, d.id DESC LIMIT ?`,
    ...params,
    f.limit,
  ).map(toAdminDonation);
}

export function adminDonation(db: Db, id: number): AdminDonation | null {
  const r = get<AdminDonationRow>(
    db,
    'SELECT d.*, u.username, u.display_name FROM donations d LEFT JOIN users u ON u.id = d.user_id WHERE d.id = ?',
    id,
  );
  return r ? toAdminDonation(r) : null;
}

// ───────────── Montants ─────────────

/** Montant en CHF (EUR et USD convertis au taux de la configuration ; autre devise ou montant inconnu : 0). */
export function toChf(config: Config, amountCents: number | null, currency: string): number {
  if (amountCents === null) return 0;
  const rate = currency === 'CHF' ? 1 : currency === 'EUR' ? config.eurToChf : currency === 'USD' ? config.usdToChf : 0;
  return (amountCents / 100) * rate;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Dons `completed` reçus dans [start, end), en CHF. */
function receivedChf(db: Db, config: Config, start: Date, end: Date): number {
  const rows = all<{ amount_cents: number | null; currency: string }>(
    db,
    "SELECT amount_cents, currency FROM donations WHERE status = 'completed' AND donated_at >= ? AND donated_at < ?",
    start.toISOString(),
    end.toISOString(),
  );
  return rows.reduce((s, r) => s + toChf(config, r.amount_cents, r.currency), 0);
}

/** Transparence des coûts du mois courant (agrégats anonymes). */
export function monthCosts(db: Db, config: Config, now: Date): SupportOverview['costs'] {
  const { start, end } = periodBounds(now, config.tz, 'month');
  const ai = aiMonthCostChf(db, config, now);
  const hosting = getSettings(db, config).hosting_cost_chf;
  return {
    month: localDate(now, config.tz).slice(0, 7),
    ai_chf: round2(ai),
    hosting_chf: round2(hosting),
    total_chf: round2(ai + hosting),
    covered_chf: round2(receivedChf(db, config, start, end)),
  };
}

export function supportOverview(db: Db, config: Config, userId: number, now: Date): SupportOverview {
  const months = supporterMonths(db, config);
  const user = get<{ supporter_until: string | null }>(db, 'SELECT supporter_until FROM users WHERE id = ?', userId);
  const until = user?.supporter_until ?? null;
  const donations = all<DonationRow>(db, 'SELECT * FROM donations WHERE user_id = ? ORDER BY donated_at DESC, id DESC LIMIT 100', userId);
  return {
    supporter_until: until,
    active: until !== null && Date.parse(until) > now.getTime(),
    supporter_months: months,
    donations: donations.map((d) => toUserDonation(d, months)),
    costs: monthCosts(db, config, now),
    stripe_auto: stripeAutoEnabled(db, config),
  };
}

export function donationStats(db: Db, config: Config, now: Date): DonationStats {
  // 12 mois civils (fuseau du serveur), du plus ancien au plus récent.
  const months: Array<{ month: string; start: Date; end: Date }> = [];
  let cursor = now;
  for (let i = 0; i < 12; i++) {
    const b = periodBounds(cursor, config.tz, 'month');
    months.unshift({ month: localDate(b.start, config.tz).slice(0, 7), start: b.start, end: b.end });
    cursor = new Date(b.start.getTime() - DAY_MS);
  }
  const rows = all<{ amount_cents: number | null; currency: string; donated_at: string }>(
    db,
    "SELECT amount_cents, currency, donated_at FROM donations WHERE status = 'completed' AND donated_at >= ?",
    months[0]!.start.toISOString(),
  );
  const byMonth = months.map((m) => ({ month: m.month, count: 0, total_chf: 0 }));
  for (const r of rows) {
    const t = Date.parse(r.donated_at);
    const i = months.findIndex((m) => t >= m.start.getTime() && t < m.end.getTime());
    if (i === -1) continue;
    byMonth[i]!.count++;
    byMonth[i]!.total_chf += toChf(config, r.amount_cents, r.currency);
  }
  for (const m of byMonth) m.total_chf = round2(m.total_chf);
  return {
    by_month: byMonth,
    supporters_active: get<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM users WHERE supporter_until > ?', now.toISOString())!.n,
    unlinked: get<{ n: number }>(db, "SELECT COUNT(*) AS n FROM donations WHERE user_id IS NULL AND account_deleted = 0 AND status = 'completed'")!.n,
    total_chf_12m: round2(byMonth.reduce((s, m) => s + m.total_chf, 0)),
  };
}

// ───────────── Stripe : lien et référence opaque ─────────────

/** Premier lien Stripe des réglages (https), ou null. */
export function stripeLinkUrl(db: Db, config: Config): string | null {
  return getSettings(db, config).donation_links.find((l) => l.kind === 'stripe')?.url ?? null;
}

/** Reconnaissance automatique possible : secret du webhook ET lien Stripe configurés. */
export function stripeAutoEnabled(db: Db, config: Config): boolean {
  return config.stripeWebhookSecret !== null && stripeLinkUrl(db, config) !== null;
}

/** Crée une référence opaque pour le compte (24 h) ; ne conserve que les `MAX_ACTIVE_REFS` plus récentes. */
export function createStripeRef(db: Db, userId: number, now: Date): { token: string; expiresAt: string } {
  const token = randomToken();
  const expiresAt = new Date(now.getTime() + STRIPE_REF_HOURS * HOUR_MS).toISOString();
  run(db, 'DELETE FROM donation_refs WHERE expires_at <= ?', new Date(now.getTime() - 30 * DAY_MS).toISOString());
  run(db, 'INSERT INTO donation_refs (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)', sha256Hex(token), userId, now.toISOString(), expiresAt);
  run(
    db,
    `DELETE FROM donation_refs WHERE user_id = ? AND token_hash NOT IN (
       SELECT token_hash FROM donation_refs WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?)`,
    userId,
    userId,
    MAX_ACTIVE_REFS,
  );
  return { token, expiresAt };
}

/** Lien Payment Link + `client_reference_id` (paramètre documenté par Stripe pour les Payment Links). */
export function stripeLinkWithRef(base: string, token: string): string {
  const url = new URL(base);
  url.searchParams.set('client_reference_id', token);
  return url.toString();
}

/**
 * Compte associé à une référence, si elle était valable au moment `at` (début du paiement, horodatage signé par
 * Stripe) ; null si inconnue, mal formée ou expirée.
 */
export function resolveStripeRef(db: Db, token: unknown, at: Date): number | null {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const row = get<{ user_id: number; created_at: string; expires_at: string }>(
    db,
    'SELECT user_id, created_at, expires_at FROM donation_refs WHERE token_hash = ?',
    sha256Hex(token),
  );
  if (!row) return null;
  const t = at.getTime();
  // Petite marge avant la création (horloges) ; aucune après l'expiration.
  if (t < Date.parse(row.created_at) - 5 * 60_000 || t > Date.parse(row.expires_at)) return null;
  return row.user_id;
}

export function purgeStripeEvents(db: Db, now: Date): void {
  run(db, 'DELETE FROM stripe_events WHERE received_at < ?', new Date(now.getTime() - STRIPE_EVENTS_RETENTION_DAYS * DAY_MS).toISOString());
  run(db, 'DELETE FROM donation_refs WHERE expires_at <= ?', new Date(now.getTime() - 30 * DAY_MS).toISOString());
}
