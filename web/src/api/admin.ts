/** Administration (rôle admin + réauthentification récente, contrôlés par le serveur). */
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AdminUser,
  AdminUserUpdate,
  AuditEntry,
  AuditEvent,
  CreateInvitationRequest,
  InvitationInfo,
  ResetLinkResponse,
} from '@shared/types';
import { api } from './client';
import i18n, { lazyTexts } from '../i18n';
import { queryKeys } from './hooks';

export const adminKeys = {
  users: ['admin', 'users'] as const,
  invitations: ['admin', 'invitations'] as const,
  audit: (f: AdminAuditFilter) => ['admin', 'audit', f] as const,
};

export const AUDIT_PAGE_SIZE = 50;

export interface AdminAuditFilter {
  event: AuditEvent | '';
  user_id: number | null;
}

/** Paramètres de `GET /api/admin/audit` : filtres + pagination par curseur (`before` = id du dernier élément). */
export function adminAuditPath(f: AdminAuditFilter, before: number | null, limit = AUDIT_PAGE_SIZE): string {
  const p = new URLSearchParams();
  if (f.event) p.set('event', f.event);
  if (f.user_id !== null) p.set('user_id', String(f.user_id));
  if (before !== null) p.set('before', String(before));
  p.set('limit', String(limit));
  return `/api/admin/audit?${p.toString()}`;
}

export function useAdminUsers() {
  return useQuery<AdminUser[]>({
    queryKey: adminKeys.users,
    queryFn: () => api<AdminUser[]>('GET', '/api/admin/users'),
  });
}

export function useUpdateAdminUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: number; patch: AdminUserUpdate }) =>
      api<AdminUser>('PATCH', `/api/admin/users/${id}`, patch),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: adminKeys.users });
      void qc.invalidateQueries({ queryKey: queryKeys.me });
    },
  });
}

export function useResetAdminUser() {
  return useMutation({
    mutationFn: ({ id, remove_2fa }: { id: number; remove_2fa: boolean }) =>
      api<ResetLinkResponse>('POST', `/api/admin/users/${id}/reset`, { remove_2fa }),
  });
}

export function useDeleteAdminUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api<void>('DELETE', `/api/admin/users/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: adminKeys.users }),
  });
}

export function useInvitations() {
  return useQuery<InvitationInfo[]>({
    queryKey: adminKeys.invitations,
    queryFn: () => api<InvitationInfo[]>('GET', '/api/admin/invitations'),
  });
}

export function useCreateInvitation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateInvitationRequest) => api<InvitationInfo>('POST', '/api/admin/invitations', body),
    onSuccess: () => void qc.invalidateQueries({ queryKey: adminKeys.invitations }),
  });
}

export function useRevokeInvitation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api<void>('DELETE', `/api/admin/invitations/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: adminKeys.invitations }),
  });
}

export function useAdminAudit(filter: AdminAuditFilter, enabled = true) {
  return useInfiniteQuery<AuditEntry[], unknown, { pages: AuditEntry[][] }, ReturnType<typeof adminKeys.audit>, number | null>({
    queryKey: adminKeys.audit(filter),
    initialPageParam: null,
    queryFn: ({ pageParam }) => api<AuditEntry[]>('GET', adminAuditPath(filter, pageParam)),
    getNextPageParam: (last) => (last.length >= AUDIT_PAGE_SIZE ? (last[last.length - 1]?.id ?? null) : null),
    enabled,
  });
}

/** Statut lisible d'une invitation. */
export type InvitationStatus = 'pending' | 'used' | 'expired' | 'revoked';

export function invitationStatus(inv: InvitationInfo, now: number = Date.now()): InvitationStatus {
  if (inv.revoked) return 'revoked';
  if (inv.used_at) return 'used';
  if (Date.parse(inv.expires_at) <= now) return 'expired';
  return 'pending';
}

export const INVITATION_STATUS_LABELS: Record<InvitationStatus, string> = lazyTexts(() => ({
  pending: i18n.t('admin:invite.status.pending'),
  used: i18n.t('admin:invite.status.used'),
  expired: i18n.t('admin:invite.status.expired'),
  revoked: i18n.t('admin:invite.status.revoked'),
}));
