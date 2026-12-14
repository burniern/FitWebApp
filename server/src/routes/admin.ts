/**
 * Administration (docs/SECURITE.md §2) : comptes (sans accès à leurs données), invitations, réinitialisations,
 * journal d'audit. Garde : rôle lu en base (session) — un non-admin reçoit 404 sur toute route /api/admin/* —,
 * 2FA obligatoire (session restreinte sinon, plugin d'authentification), puis réauthentification de moins de
 * 10 minutes (403 REAUTH_REQUIRED). Il reste toujours au moins un admin actif.
 * Phase 10 : routes accessibles au `superadmin` ; un `admin` ne voit pas de différence de rôle mais ne peut ni
 * modifier, ni réinitialiser, ni supprimer un `superadmin` (404), et aucun schéma n'accepte le rôle `superadmin`
 * (promotion par la CLI uniquement). Il reste toujours au moins un super admin actif.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AdminUser, AuditEntry, AuditEvent, InvitationInfo, ResetLinkResponse } from '../../../shared/types';
import { get, run, transaction } from '../db/index';
import { AppError, notFound } from '../errors';
import { currentUser, requireRecentReauth, revokeUserSessions } from '../plugins/auth';
import { audit, listAudit } from '../services/audit';
import {
  INVITATION_DEFAULT_HOURS,
  INVITATION_MAX_HOURS,
  createInvitation,
  createReset,
  invitationUrl,
  listInvitations,
  resetUrl,
  toInvitationInfo,
  type InvitationRow,
} from '../services/invitations';
import {
  accessEmailSchema,
  activeAdminCount,
  activeSuperadminCount,
  displayNameSchema,
  getUserRow,
  isAdminRole,
  listUsers,
  needsSecondFactorSetup,
  toAdminUser,
  type UserRow,
} from '../services/users';
import { auditQuerySchema, deleteUser } from './account';

const AUDIT_EVENTS: readonly AuditEvent[] = [
  'login_success', 'login_failure', 'logout', 'password_changed', 'totp_enabled', 'totp_disabled', 'passkey_added',
  'passkey_removed', 'recovery_codes_regenerated', 'recovery_code_used', 'session_revoked', 'invitation_created',
  'invitation_revoked', 'invitation_accepted', 'user_disabled', 'user_enabled', 'user_role_changed', 'user_reset',
  'user_deleted', 'ai_limit_changed', 'ai_quota_exceeded', 'access_denied', 'account_exported', 'signup',
  'signup_rejected', 'email_verified', 'email_change_requested', 'email_changed', 'password_reset_requested',
  'consent_accepted', 'supporter_changed', 'platform_settings_changed', 'invite_code_created', 'invite_code_revoked',
  'account_purged', 'donation_recorded', 'donation_linked', 'donation_cancelled', 'donation_refunded',
  'share_created', 'share_revoked',
];

const userIdParams = z.object({ id: z.coerce.number().int().positive() }).strict();
const userUpdateSchema = z
  .object({
    status: z.enum(['active', 'disabled']).optional(),
    role: z.enum(['admin', 'user']).optional(),
    ai_daily_limit: z.number().int().min(0).max(10000).nullable().optional(),
    access_email: accessEmailSchema.nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Aucune modification demandée.');
const resetSchema = z.object({ remove_2fa: z.boolean() }).strict();
const invitationSchema = z
  .object({
    role: z.enum(['admin', 'user']),
    suggested_name: displayNameSchema.nullable().optional(),
    access_email: accessEmailSchema.nullable().optional(),
    expires_in_hours: z.number().int().min(1).max(INVITATION_MAX_HOURS).optional(),
  })
  .strict();
const adminAuditQuerySchema = auditQuerySchema.extend({
  event: z.enum(AUDIT_EVENTS as [AuditEvent, ...AuditEvent[]]).optional(),
  user_id: z.coerce.number().int().positive().optional(),
});

const lastSuperadmin = () =>
  new AppError(409, 'CONFLICT', 'Il doit rester au moins un super administrateur actif : promouvez d’abord un autre compte (CLI).');

const lastAdmin = () =>
  new AppError(409, 'CONFLICT', 'Il doit rester au moins un administrateur actif : nommez d’abord un autre administrateur.');

export async function adminRoutes(app: FastifyInstance): Promise<void> {
  const { db } = app.deps;

  // Garde (hooks encapsulés : seulement les routes de ce plugin, après l'authentification).
  app.addHook('onRequest', async (request) => {
    const user = request.user;
    if (!user || !isAdminRole(user.role)) throw notFound();
    requireRecentReauth(app, request);
  });

  /** Compte cible ; un `admin` ne peut agir sur un `superadmin` (404, comme une ressource inexistante). */
  const findUser = (id: number, actorRole?: string): UserRow => {
    const u = getUserRow(db, id);
    if (!u || (actorRole !== 'superadmin' && u.role === 'superadmin')) throw notFound('Utilisateur introuvable.');
    return u;
  };

  app.get('/api/admin/users', async (): Promise<AdminUser[]> => listUsers(db).map((u) => toAdminUser(app.deps, u)));

  app.patch('/api/admin/users/:id', async (request): Promise<AdminUser> => {
    const { id } = userIdParams.parse(request.params);
    const body = userUpdateSchema.parse(request.body ?? {});
    const actor = currentUser(request);
    const target = findUser(id, actor.role);
    const now = app.deps.now();
    const iso = now.toISOString();
    const role = body.role ?? target.role;
    // Statut effectif : réactiver un compte qui doit encore configurer sa 2FA le remet « en attente ».
    const status =
      body.status === undefined
        ? target.status
        : body.status === 'disabled'
          ? 'disabled'
          : needsSecondFactorSetup(db, { ...target, role })
            ? 'pending'
            : 'active';
    const wasActiveAdmin = isAdminRole(target.role) && target.status === 'active';
    const staysActiveAdmin = isAdminRole(role) && status === 'active';
    if (wasActiveAdmin && !staysActiveAdmin && activeAdminCount(db, target.id) === 0) throw lastAdmin();
    if (target.role === 'superadmin' && target.status === 'active' && !(role === 'superadmin' && status === 'active') && activeSuperadminCount(db, target.id) === 0) {
      throw lastSuperadmin();
    }

    transaction(db, () => {
      run(
        db,
        `UPDATE users SET status = ?, role = ?, ai_daily_limit = ?, access_email = ?, updated_at = ? WHERE id = ?`,
        status,
        role,
        body.ai_daily_limit === undefined ? target.ai_daily_limit : body.ai_daily_limit,
        body.access_email === undefined ? target.access_email : body.access_email,
        iso,
        target.id,
      );
      if (status === 'disabled' && target.status !== 'disabled') revokeUserSessions(db, target.id);
    });
    const base = { userId: target.id, actorId: actor.id, ip: request.clientIp };
    if (status !== target.status) {
      audit(db, now, { ...base, event: status === 'disabled' ? 'user_disabled' : 'user_enabled', details: { to: status } });
    }
    if (role !== target.role) audit(db, now, { ...base, event: 'user_role_changed', details: { from: target.role, to: role } });
    if (body.ai_daily_limit !== undefined && body.ai_daily_limit !== target.ai_daily_limit) {
      audit(db, now, { ...base, event: 'ai_limit_changed', details: { from: target.ai_daily_limit, to: body.ai_daily_limit } });
    }
    return toAdminUser(app.deps, getUserRow(db, target.id)!);
  });

  app.post('/api/admin/users/:id/reset', async (request): Promise<ResetLinkResponse> => {
    const { id } = userIdParams.parse(request.params);
    const body = resetSchema.parse(request.body ?? {});
    const actor = currentUser(request);
    const target = findUser(id, actor.role);
    const now = app.deps.now();
    const { token, row } = createReset(db, now, { userId: target.id, remove2fa: body.remove_2fa, createdBy: actor.id });
    // Toutes les sessions du compte sont révoquées (appareil perdu ou volé).
    revokeUserSessions(db, target.id, target.id === actor.id ? request.sessionId : null);
    audit(db, now, {
      event: 'user_reset',
      userId: target.id,
      actorId: actor.id,
      ip: request.clientIp,
      details: { step: 'created', remove_2fa: body.remove_2fa },
    });
    return { url: resetUrl(app.deps.config.publicUrl, token), expires_at: row.expires_at };
  });

  app.delete('/api/admin/users/:id', async (request, reply) => {
    const { id } = userIdParams.parse(request.params);
    const actor = currentUser(request);
    const target = findUser(id, actor.role);
    if (target.id === actor.id) {
      throw new AppError(409, 'CONFLICT', 'Pour supprimer votre propre compte, utilisez « Mon compte ».');
    }
    if (isAdminRole(target.role) && target.status === 'active' && activeAdminCount(db, target.id) === 0) throw lastAdmin();
    if (target.role === 'superadmin' && target.status === 'active' && activeSuperadminCount(db, target.id) === 0) throw lastSuperadmin();
    deleteUser(app, target, actor.id, request.clientIp);
    return reply.status(204).send();
  });

  // ───────────── Invitations ─────────────

  app.get('/api/admin/invitations', async (): Promise<InvitationInfo[]> => listInvitations(db).map((r) => toInvitationInfo(r)));

  app.post('/api/admin/invitations', async (request, reply): Promise<InvitationInfo> => {
    const body = invitationSchema.parse(request.body ?? {});
    const actor = currentUser(request);
    const now = app.deps.now();
    const { token, row } = createInvitation(db, now, {
      role: body.role,
      suggestedName: body.suggested_name ?? null,
      accessEmail: body.access_email ?? null,
      hours: body.expires_in_hours ?? INVITATION_DEFAULT_HOURS,
      createdBy: actor.id,
    });
    audit(db, now, {
      event: 'invitation_created',
      actorId: actor.id,
      ip: request.clientIp,
      details: { invitation: row.id, role: row.role, hours: body.expires_in_hours ?? INVITATION_DEFAULT_HOURS },
    });
    reply.status(201);
    return toInvitationInfo(row, invitationUrl(app.deps.config.publicUrl, token));
  });

  app.delete('/api/admin/invitations/:id', async (request, reply) => {
    const { id } = userIdParams.parse(request.params);
    const actor = currentUser(request);
    const row = get<InvitationRow>(db, 'SELECT * FROM invitations WHERE id = ?', id);
    if (!row) throw notFound('Invitation introuvable.');
    if (!row.revoked_at && !row.used_at) {
      run(db, 'UPDATE invitations SET revoked_at = ? WHERE id = ?', app.deps.now().toISOString(), id);
      audit(db, app.deps.now(), { event: 'invitation_revoked', actorId: actor.id, ip: request.clientIp, details: { invitation: id } });
    }
    return reply.status(204).send();
  });

  // ───────────── Journal ─────────────

  app.get('/api/admin/audit', async (request): Promise<AuditEntry[]> => {
    const q = adminAuditQuerySchema.parse(request.query ?? {});
    return listAudit(db, { event: q.event, userId: q.user_id, before: q.before, limit: q.limit });
  });
}
