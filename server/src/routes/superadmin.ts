/**
 * Super administration (phase 10, docs/LANCEMENT_PUBLIC.md) : réglages de la plateforme, statistiques **agrégées
 * uniquement** (aucune donnée de santé individuelle : ni profil, ni poids, ni journal, ni séance), état de la
 * configuration, comptes (recherche, statut donateur, lien de réinitialisation par e-mail), codes d'invitation.
 * Garde : rôle `superadmin` lu en base (un autre rôle reçoit 404 sur toute route /api/superadmin/*), 2FA obligatoire
 * (session restreinte sinon), réauthentification de moins de 10 minutes (403 REAUTH_REQUIRED).
 * Les actions sur les comptes existantes (désactivation, suppression, retrait de la 2FA) restent sous /api/admin/*.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type {
  AdminDonation,
  AdminUser,
  DonationStats,
  InviteCodeInfo,
  PlatformHealth,
  PlatformHealthKey,
  PlatformSettings,
  PlatformStats,
} from '../../../shared/types';
import { all, get, run, transaction } from '../db/index';
import { AppError, notFound } from '../errors';
import { currentUser, requireRecentReauth } from '../plugins/auth';
import { aiCallsThisMonth, aiMonthCostChf, periodBounds } from '../services/aiQuota';
import { audit } from '../services/audit';
import { localDate } from '../services/dates';
import { computeReadiness, type ReadinessReport } from '../services/monitoring';
import { resetPasswordMail } from '../services/emailTemplates';
import { ADMIN_RESET_HOURS, createEmailToken, resetPasswordUrl } from '../services/emailTokens';
import { createInviteCode, listInviteCodes, toInviteCodeInfo } from '../services/inviteCodes';
import { deliver, emailsSentSince, recipientFor } from '../services/mailDelivery';
import { emailsEnabled } from '../services/mailer';
import {
  adminDonation,
  donationStats,
  getDonation,
  insertDonation,
  listAdminDonations,
  refreshAllSupporters,
  refreshSupporter,
  stripeLinkUrl,
} from '../services/donations';
import { getSettings, saveSettings, settingsInputSchema } from '../services/platformSettings';
import { getUserRow, toAdminUser, type UserRow } from '../services/users';

const DAY_MS = 24 * 60 * 60 * 1000;
const MONTH_MS = 30 * DAY_MS;

const userIdParams = z.object({ id: z.coerce.number().int().positive() }).strict();
const usersQuerySchema = z
  .object({
    q: z.string().trim().max(100, 'Recherche : 100 caractères au maximum.').optional(),
    status: z.enum(['pending', 'active', 'disabled']).optional(),
    role: z.enum(['superadmin', 'admin', 'user']).optional(),
    supporter: z.enum(['true', 'false']).optional(),
    before: z.coerce.number().int().positive().optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();
const supporterSchema = z
  .object({ months: z.number({ error: 'Durée : nombre de mois attendu.' }).int('Durée : nombre entier de mois.').min(0, 'Durée : 0 à 24 mois.').max(24, 'Durée : 0 à 24 mois.') })
  .strict();
const inviteCodeSchema = z
  .object({
    uses: z.number({ error: 'Usages : nombre entier attendu.' }).int().min(1, 'Usages : 1 à 1000.').max(1000, 'Usages : 1 à 1000.'),
    expires_in_days: z.number({ error: 'Validité : nombre de jours attendu.' }).int().min(1, 'Validité : 1 à 365 jours.').max(365, 'Validité : 1 à 365 jours.'),
  })
  .strict();
const emptySchema = z.object({}).strict();
const donationIdParams = z.object({ id: z.coerce.number().int().positive() }).strict();
const donationUserParams = z.object({ id: z.coerce.number().int().positive(), userId: z.coerce.number().int().positive() }).strict();
const donationsQuerySchema = z
  .object({
    status: z.enum(['completed', 'refunded', 'cancelled']).optional(),
    unlinked: z.enum(['true', 'false']).optional(),
    user: z.coerce.number().int().positive().optional(),
    before: z.coerce.number().int().positive().optional(),
    limit: z.coerce.number().int().min(1).max(200).default(100),
  })
  .strict();
const manualDonationSchema = z
  .object({
    source: z.enum(['twint', 'paypal', 'manual'], { error: 'Moyen de paiement : TWINT, PayPal ou autre.' }),
    amount_cents: z
      .number({ error: 'Montant : nombre entier de centimes attendu.' })
      .int('Montant : nombre entier de centimes attendu.')
      .min(1, 'Montant : 0,01 à 100 000.')
      .max(10_000_000, 'Montant : 0,01 à 100 000.'),
    currency: z.enum(['CHF', 'EUR', 'USD'], { error: 'Devise : CHF, EUR ou USD.' }),
    donated_on: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date du don : format AAAA-MM-JJ attendu.')
      .refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)), 'Date du don : format AAAA-MM-JJ attendu.')
      .optional(),
    external_ref: z
      .string()
      .trim()
      .max(100, 'Référence : 100 caractères au maximum.')
      .regex(/^[\w .:/#-]*$/, 'Référence : lettres, chiffres et . : / # - _ uniquement.')
      .nullable()
      .optional(),
  })
  .strict();

/** Ajoute `months` mois civils à une date (UTC). */
function addMonths(d: Date, months: number): Date {
  const r = new Date(d.getTime());
  r.setUTCMonth(r.getUTCMonth() + months);
  return r;
}

export async function superadminRoutes(app: FastifyInstance): Promise<void> {
  const { db } = app.deps;

  app.addHook('onRequest', async (request) => {
    const user = request.user;
    if (!user || user.role !== 'superadmin') throw notFound();
    requireRecentReauth(app, request);
  });

  const findUser = (id: number): UserRow => {
    const u = getUserRow(db, id);
    if (!u) throw notFound('Utilisateur introuvable.');
    return u;
  };

  // ───────────── Réglages ─────────────

  app.get('/api/superadmin/settings', async (): Promise<PlatformSettings> => getSettings(db, app.deps.config));

  app.put('/api/superadmin/settings', async (request): Promise<PlatformSettings> => {
    const input = settingsInputSchema.parse(request.body ?? {});
    const actor = currentUser(request);
    const before = getSettings(db, app.deps.config);
    const body: PlatformSettings = {
      ...input,
      supporter_months: input.supporter_months ?? before.supporter_months,
      hosting_cost_chf: input.hosting_cost_chf ?? before.hosting_cost_chf,
    };
    const now = app.deps.now();
    transaction(db, () => {
      saveSettings(db, body, now.toISOString(), actor.id);
      // Durée du statut modifiée : statut recalculé pour tous les donateurs.
      if (body.supporter_months !== before.supporter_months) refreshAllSupporters(db, app.deps.config, now.toISOString());
    });
    const changed = (Object.keys(body) as Array<keyof PlatformSettings>).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(body[k]));
    audit(db, now, {
      event: 'platform_settings_changed',
      actorId: actor.id,
      ip: request.clientIp,
      details: {
        changed: changed.join(',') || 'aucun',
        signup_mode: body.signup_mode,
        ai_enabled: body.ai_enabled,
        ai_free_enabled: body.ai_free_enabled,
        budget_chf: body.ai_monthly_budget_chf,
        supporter_months: body.supporter_months,
      },
    });
    return getSettings(db, app.deps.config);
  });

  // ───────────── Statistiques agrégées ─────────────

  app.get('/api/superadmin/stats', async (): Promise<PlatformStats> => {
    const { config } = app.deps;
    const now = app.deps.now();
    const iso = now.toISOString();
    const count = (sql: string, ...p: string[]) => get<{ n: number }>(db, sql, ...p)!.n;
    const activeSince = (ms: number) =>
      count(
        `SELECT COUNT(*) AS n FROM users u WHERE u.status <> 'disabled' AND (u.last_login_at >= ?1
           OR EXISTS (SELECT 1 FROM auth_sessions s WHERE s.user_id = u.id AND s.last_seen_at >= ?1))`,
        new Date(now.getTime() - ms).toISOString(),
      );
    // Inscriptions des 30 derniers jours (date locale), jours sans inscription compris.
    const days: string[] = [];
    for (let i = 29; i >= 0; i--) days.push(localDate(new Date(now.getTime() - i * DAY_MS), config.tz));
    const byDay = new Map(days.map((d) => [d, 0]));
    for (const r of all<{ created_at: string }>(db, 'SELECT created_at FROM users WHERE created_at >= ?', new Date(now.getTime() - 31 * DAY_MS).toISOString())) {
      const d = localDate(new Date(r.created_at), config.tz);
      if (byDay.has(d)) byDay.set(d, byDay.get(d)! + 1);
    }
    const pageCount = get<{ page_count: number }>(db, 'PRAGMA page_count')!.page_count;
    const pageSize = get<{ page_size: number }>(db, 'PRAGMA page_size')!.page_size;
    const month = periodBounds(now, config.tz, 'month');
    return {
      users_total: count('SELECT COUNT(*) AS n FROM users'),
      users_active_7d: activeSince(7 * DAY_MS),
      users_active_30d: activeSince(30 * DAY_MS),
      signups_by_day: days.map((date) => ({ date, count: byDay.get(date)! })),
      supporters_active: count('SELECT COUNT(*) AS n FROM users WHERE supporter_until > ?', iso),
      ai_cost_month_chf: Math.round(aiMonthCostChf(db, config, now) * 100) / 100,
      ai_calls_month: aiCallsThisMonth(db, config, now),
      ai_budget_chf: getSettings(db, config).ai_monthly_budget_chf,
      db_size_mb: Math.round(((pageCount * pageSize) / (1024 * 1024)) * 10) / 10,
      emails_sent_month: emailsSentSince(db, month.start),
    };
  });

  // ───────────── Configuration (services actifs ou manquants) ─────────────

  app.get('/api/superadmin/health', async (): Promise<PlatformHealth> => {
    const { config } = app.deps;
    const settings = getSettings(db, config);
    const ready = computeReadiness({ db, dataDir: config.dataDir, now: app.deps.now(), startedAt: app.deps.now(), expectedMigration: 0 });
    const lastBackup = ready.details.backup.lastDate;
    const items: Array<{ key: PlatformHealthKey; active: boolean; message: string }> = [
      {
        key: 'emails',
        active: emailsEnabled(config),
        message: emailsEnabled(config)
          ? `E-mails actifs (Resend, expéditeur ${config.mailFrom}).`
          : 'RESEND_API_KEY absente : e-mails désactivés (aucune vérification d’adresse exigée, pas de « mot de passe oublié » ; liens de réinitialisation générés par un admin).',
      },
      {
        key: 'turnstile',
        active: config.turnstile !== null,
        message: config.turnstile
          ? 'Anti-robots Cloudflare Turnstile actif (inscription, mot de passe oublié).'
          : 'TURNSTILE_SITE_KEY / TURNSTILE_SECRET_KEY absentes : anti-robots désactivé (les limites par IP et le plafond global restent actifs).',
      },
      {
        key: 'donations',
        active: settings.donation_links.length > 0,
        message:
          (settings.donation_links.length
            ? `${settings.donation_links.length} lien(s) de don configuré(s).`
            : 'Aucun lien de don : la page « Soutenir » affiche « bientôt disponible ».') +
          (config.stripeWebhookSecret === null
            ? ' Webhook Stripe non configuré (STRIPE_WEBHOOK_SECRET absente) : dons reconnus à la main.'
            : stripeLinkUrl(db, config) === null
              ? ' Webhook Stripe configuré, mais aucun lien Stripe : ajoutez le lien de paiement.'
              : ' Webhook Stripe actif : dons par carte reconnus automatiquement.'),
      },
      {
        key: 'ai',
        active: app.deps.claude !== null && settings.ai_enabled,
        message:
          app.deps.claude === null
            ? 'ANTHROPIC_API_KEY absente : fonctions IA désactivées.'
            : settings.ai_enabled
              ? `IA active (photo : ${config.claudeModelPhoto}, programmes : ${config.claudeModelProgram}).`
              : 'IA coupée par le super admin.',
      },
      {
        key: 'backups',
        active: lastBackup !== null && ready.checks.backup !== 'fail',
        message: backupsMessage(ready),
      },
      {
        key: 'cloudflare_access',
        active: config.cfAccess === null,
        message: config.cfAccess
          ? 'Cloudflare Access est vérifié par le serveur : incompatible avec l’inscription libre (retirez CF_ACCESS_TEAM_DOMAIN et CF_ACCESS_AUD).'
          : 'Cloudflare Access désactivé (inscription libre possible) ; Tunnel et protections Cloudflare conservés.',
      },
    ];
    return Object.fromEntries(items.map((i) => [i.key, { ok: i.active, message: i.message }])) as PlatformHealth;
  });

  // ───────────── Comptes ─────────────

  app.get('/api/superadmin/users', async (request): Promise<AdminUser[]> => {
    const q = usersQuerySchema.parse(request.query ?? {});
    const where: string[] = [];
    const params: Array<string | number> = [];
    if (q.q) {
      const like = `%${q.q.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      where.push("(lower(username) LIKE ? ESCAPE '\\' OR lower(display_name) LIKE ? ESCAPE '\\' OR lower(COALESCE(email, '')) LIKE ? ESCAPE '\\')");
      params.push(like, like, like);
    }
    if (q.status) {
      where.push('status = ?');
      params.push(q.status);
    }
    if (q.role) {
      where.push('role = ?');
      params.push(q.role);
    }
    if (q.supporter !== undefined) {
      where.push(q.supporter === 'true' ? 'supporter_until > ?' : '(supporter_until IS NULL OR supporter_until <= ?)');
      params.push(app.deps.now().toISOString());
    }
    if (q.before !== undefined) {
      where.push('id < ?');
      params.push(q.before);
    }
    const rows = all<UserRow>(
      db,
      `SELECT * FROM users ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`,
      ...params,
      q.limit,
    );
    return rows.map((u) => toAdminUser(app.deps, u));
  });

  /**
   * Compatibilité (phase 10) : statut « Soutien » de `months` mois. Depuis la phase 15, crée un don manuel sans
   * montant (valable jusqu'à la date calculée comme avant) ; 0 annule tous les dons actifs du compte.
   */
  app.post('/api/superadmin/users/:id/supporter', async (request): Promise<AdminUser> => {
    const { id } = userIdParams.parse(request.params);
    const { months } = supporterSchema.parse(request.body ?? {});
    const actor = currentUser(request);
    const target = findUser(id);
    const now = app.deps.now();
    const iso = now.toISOString();
    let until: string | null = null;
    transaction(db, () => {
      if (months > 0) {
        // Prolonge un statut en cours, sinon part de maintenant.
        const current = target.supporter_until ? Date.parse(target.supporter_until) : NaN;
        const from = Number.isFinite(current) && current > now.getTime() ? new Date(current) : now;
        let validUntil = addMonths(from, months).toISOString();
        // Garde-fou : jamais plus de 24 mois devant soi.
        if (Date.parse(validUntil) - now.getTime() > 24 * MONTH_MS + 31 * DAY_MS) validUntil = addMonths(now, 24).toISOString();
        insertDonation(
          db,
          { userId: target.id, source: 'manual', amountCents: null, currency: 'CHF', externalRef: null, donatedAt: iso, validUntil, createdBy: actor.id },
          iso,
        );
      } else {
        run(db, "UPDATE donations SET status = 'cancelled', updated_at = ? WHERE user_id = ? AND status = 'completed'", iso, target.id);
      }
      until = refreshSupporter(db, app.deps.config, target.id, iso);
      if (months === 0) run(db, 'UPDATE users SET supporter_until = NULL WHERE id = ?', target.id);
    });
    audit(db, now, {
      event: 'supporter_changed',
      userId: target.id,
      actorId: actor.id,
      ip: request.clientIp,
      details: { months, until: months === 0 ? null : until },
    });
    return toAdminUser(app.deps, getUserRow(db, target.id)!);
  });

  // ───────────── Dons (phase 15) ─────────────

  app.get('/api/superadmin/donations', async (request): Promise<AdminDonation[]> => {
    const q = donationsQuerySchema.parse(request.query ?? {});
    return listAdminDonations(db, { status: q.status, unlinked: q.unlinked === 'true', user: q.user, before: q.before, limit: q.limit });
  });

  app.get('/api/superadmin/donations/stats', async (): Promise<DonationStats> => donationStats(db, app.deps.config, app.deps.now()));

  app.post('/api/superadmin/users/:id/donations', async (request, reply): Promise<AdminDonation> => {
    const { id } = userIdParams.parse(request.params);
    const body = manualDonationSchema.parse(request.body ?? {});
    const actor = currentUser(request);
    const target = findUser(id);
    const now = app.deps.now();
    const iso = now.toISOString();
    const today = localDate(now, app.deps.config.tz);
    const day = body.donated_on ?? today;
    if (day > today) throw new AppError(400, 'VALIDATION', 'Date du don : pas dans le futur.');
    if (Date.parse(`${day}T00:00:00Z`) < now.getTime() - 2 * 366 * DAY_MS) throw new AppError(400, 'VALIDATION', 'Date du don : deux ans au plus.');
    const ref = body.external_ref ? body.external_ref : null;
    const donation = transaction(db, () => {
      const { row, created } = insertDonation(
        db,
        {
          userId: target.id,
          source: body.source,
          amountCents: body.amount_cents,
          currency: body.currency,
          externalRef: ref,
          donatedAt: day === today ? iso : `${day}T12:00:00.000Z`,
          createdBy: actor.id,
        },
        iso,
      );
      if (!created) throw new AppError(409, 'CONFLICT', 'Cette référence de don est déjà enregistrée.');
      refreshSupporter(db, app.deps.config, target.id, iso);
      return row;
    });
    audit(db, now, {
      event: 'donation_recorded',
      userId: target.id,
      actorId: actor.id,
      ip: request.clientIp,
      details: { donation: donation.id, source: donation.source, linked: true, amount_cents: donation.amount_cents, currency: donation.currency },
    });
    reply.status(201);
    return adminDonation(db, donation.id)!;
  });

  app.post('/api/superadmin/donations/:id/cancel', async (request): Promise<AdminDonation> => {
    const { id } = donationIdParams.parse(request.params);
    emptySchema.parse(request.body ?? {});
    const actor = currentUser(request);
    const row = getDonation(db, id);
    if (!row) throw notFound('Don introuvable.');
    if (row.status === 'refunded') throw new AppError(409, 'CONFLICT', 'Ce don a déjà été remboursé.');
    if (row.status === 'completed') {
      const now = app.deps.now();
      transaction(db, () => {
        run(db, "UPDATE donations SET status = 'cancelled', updated_at = ? WHERE id = ?", now.toISOString(), id);
        if (row.user_id !== null) refreshSupporter(db, app.deps.config, row.user_id, now.toISOString());
      });
      audit(db, now, { event: 'donation_cancelled', userId: row.user_id, actorId: actor.id, ip: request.clientIp, details: { donation: id, source: row.source } });
    }
    return adminDonation(db, id)!;
  });

  app.put('/api/superadmin/donations/:id/user/:userId', async (request): Promise<AdminDonation> => {
    const { id, userId } = donationUserParams.parse(request.params);
    emptySchema.parse(request.body ?? {});
    const actor = currentUser(request);
    const row = getDonation(db, id);
    if (!row) throw notFound('Don introuvable.');
    const target = findUser(userId);
    if (row.user_id === target.id) return adminDonation(db, id)!;
    if (row.user_id !== null) throw new AppError(409, 'CONFLICT', 'Ce don est déjà rattaché à un compte.');
    // Don d'un compte supprimé : anonymisé pour la comptabilité, jamais réattribué à quelqu'un d'autre.
    if (row.account_deleted === 1) throw new AppError(409, 'CONFLICT', 'Ce don provient d’un compte supprimé.');
    const now = app.deps.now();
    transaction(db, () => {
      run(db, 'UPDATE donations SET user_id = ?, updated_at = ? WHERE id = ?', target.id, now.toISOString(), id);
      refreshSupporter(db, app.deps.config, target.id, now.toISOString());
    });
    audit(db, now, { event: 'donation_linked', userId: target.id, actorId: actor.id, ip: request.clientIp, details: { donation: id, source: row.source } });
    return adminDonation(db, id)!;
  });

  app.post('/api/superadmin/users/:id/reset-email', async (request, reply) => {
    const { id } = userIdParams.parse(request.params);
    emptySchema.parse(request.body ?? {});
    const actor = currentUser(request);
    const target = findUser(id);
    if (!emailsEnabled(app.deps.config)) {
      throw new AppError(
        409,
        'CONFLICT',
        'Les e-mails sont désactivés (RESEND_API_KEY absente) : générez plutôt un lien de réinitialisation dans l’administration des comptes.',
      );
    }
    if (!target.email) throw new AppError(409, 'CONFLICT', 'Ce compte n’a pas d’adresse e-mail : générez un lien de réinitialisation dans l’administration des comptes.');
    if (target.status === 'disabled') throw new AppError(409, 'CONFLICT', 'Ce compte est désactivé : réactivez-le d’abord.');
    const now = app.deps.now();
    const { token } = createEmailToken(db, now, {
      userId: target.id,
      purpose: 'reset',
      email: target.email,
      hours: ADMIN_RESET_HOURS,
      createdBy: actor.id,
    });
    const r = recipientFor(app, target.id)!;
    try {
      await deliver(app, r.to, 'reset', resetPasswordMail(r.ctx, resetPasswordUrl(app.deps.config.publicUrl, token), ADMIN_RESET_HOURS, true));
    } catch {
      throw new AppError(503, 'UPSTREAM_UNAVAILABLE', 'L’e-mail n’a pas pu être envoyé. Réessayez plus tard ou générez un lien dans l’administration des comptes.');
    }
    audit(db, now, { event: 'user_reset', userId: target.id, actorId: actor.id, ip: request.clientIp, details: { step: 'created', via: 'email' } });
    return reply.status(204).send();
  });

  // ───────────── Codes d'invitation ─────────────

  app.get('/api/superadmin/invite-codes', async (): Promise<InviteCodeInfo[]> => listInviteCodes(db).map((r) => toInviteCodeInfo(r)));

  app.post('/api/superadmin/invite-codes', async (request, reply): Promise<InviteCodeInfo> => {
    const body = inviteCodeSchema.parse(request.body ?? {});
    const actor = currentUser(request);
    const now = app.deps.now();
    const { code, row } = createInviteCode(db, app.deps.config.encryptionKey, now, { uses: body.uses, days: body.expires_in_days, createdBy: actor.id });
    audit(db, now, {
      event: 'invite_code_created',
      actorId: actor.id,
      ip: request.clientIp,
      details: { invite: row.id, uses: body.uses, days: body.expires_in_days },
    });
    reply.status(201);
    return toInviteCodeInfo(row, code);
  });

  app.delete('/api/superadmin/invite-codes/:id', async (request, reply) => {
    const { id } = userIdParams.parse(request.params);
    const actor = currentUser(request);
    const row = get<{ revoked_at: string | null }>(db, 'SELECT revoked_at FROM invite_codes WHERE id = ?', id);
    if (!row) throw notFound('Code d’invitation introuvable.');
    if (!row.revoked_at) {
      run(db, 'UPDATE invite_codes SET revoked_at = ? WHERE id = ?', app.deps.now().toISOString(), id);
      audit(db, app.deps.now(), { event: 'invite_code_revoked', actorId: actor.id, ip: request.clientIp, details: { invite: id } });
    }
    return reply.status(204).send();
  });
}

/** Message de l'état des sauvegardes (super admin, français) : copie locale, réplication hors site, disque. */
export function backupsMessage(r: ReadinessReport): string {
  const b = r.details.backup;
  const parts: string[] = [];
  if (b.lastDate) {
    parts.push(`Dernière sauvegarde locale : ${b.lastDate} (${b.count} conservée(s))${b.failedSinceLastSuccess ? ', ÉCHEC de la dernière tentative (voir le journal du conteneur)' : ''}.`);
  } else {
    parts.push(
      b.failedSinceLastSuccess
        ? 'ÉCHEC de la sauvegarde locale (voir le journal du conteneur).'
        : 'Aucune sauvegarde locale trouvée (copie quotidienne à 03:00 dans DATA_DIR/backups).',
    );
  }
  const rep = r.checks.replication;
  parts.push(
    rep === 'disabled'
      ? 'Réplication hors site (Litestream) non configurée : voir docs/SAUVEGARDES.md.'
      : rep === 'ok'
        ? 'Réplication hors site (Litestream) active.'
        : `Réplication hors site (Litestream) ARRÊTÉE (aucune activité depuis ${r.details.replication.lagMinutes ?? '?'} min alors que la base change).`,
  );
  if (r.details.disk) {
    const pct = Math.round(r.details.disk.freeRatio * 1000) / 10;
    const gib = Math.round((r.details.disk.freeBytes / 1024 ** 3) * 10) / 10;
    parts.push(`Espace libre : ${gib} Gio (${pct} %)${r.checks.disk === 'ok' ? '' : r.checks.disk === 'warn' ? ', presque plein' : ', CRITIQUE'}.`);
  }
  return parts.join(' ');
}
