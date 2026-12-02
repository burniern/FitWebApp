/** Super admin (rôle `superadmin` + réauthentification ; aucune donnée de santé). */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AdminUser, InviteCodeInfo, PlatformSettings, PlatformStats, UserRole, UserStatus } from '@shared/types';
import { api } from './client';
import { adminKeys } from './admin';
import { publicKeys } from './public';

export interface SuperUserFilter {
  q: string;
  status: UserStatus | '';
  role: UserRole | '';
}

export const superKeys = {
  stats: ['superadmin', 'stats'] as const,
  settings: ['superadmin', 'settings'] as const,
  // Sous `admin/users` : les actions admin réutilisées invalident aussi cette liste.
  users: (f: SuperUserFilter) => [...adminKeys.users, 'superadmin', f] as const,
  inviteCodes: ['superadmin', 'invite-codes'] as const,
  health: ['superadmin', 'health'] as const,
};

/** `GET /api/superadmin/health` : état de la configuration des services externes. */
export type PlatformHealth = Record<string, { ok: boolean; message: string }>;

export function usePlatformHealth() {
  return useQuery<PlatformHealth>({
    queryKey: superKeys.health,
    queryFn: () => api<PlatformHealth>('GET', '/api/superadmin/health'),
  });
}

export function superUsersPath(f: SuperUserFilter): string {
  const p = new URLSearchParams();
  if (f.q.trim()) p.set('q', f.q.trim());
  if (f.status) p.set('status', f.status);
  if (f.role) p.set('role', f.role);
  const qs = p.toString();
  return `/api/superadmin/users${qs ? `?${qs}` : ''}`;
}

export function usePlatformStats() {
  return useQuery<PlatformStats>({
    queryKey: superKeys.stats,
    queryFn: () => api<PlatformStats>('GET', '/api/superadmin/stats'),
  });
}

export function usePlatformSettings() {
  return useQuery<PlatformSettings>({
    queryKey: superKeys.settings,
    queryFn: () => api<PlatformSettings>('GET', '/api/superadmin/settings'),
  });
}

export function useSavePlatformSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: PlatformSettings) => api<PlatformSettings>('PUT', '/api/superadmin/settings', body),
    onSuccess: (s) => {
      qc.setQueryData(superKeys.settings, s);
      void qc.invalidateQueries({ queryKey: publicKeys.config });
      void qc.invalidateQueries({ queryKey: superKeys.stats });
    },
  });
}

export function useSuperUsers(filter: SuperUserFilter) {
  return useQuery<AdminUser[]>({
    queryKey: superKeys.users(filter),
    queryFn: () => api<AdminUser[]>('GET', superUsersPath(filter)),
  });
}

export function useSetSupporter() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, months }: { id: number; months: number }) =>
      api<AdminUser>('POST', `/api/superadmin/users/${id}/supporter`, { months }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: adminKeys.users });
      void qc.invalidateQueries({ queryKey: superKeys.stats });
    },
  });
}

export function useSendResetEmail() {
  return useMutation({
    mutationFn: (id: number) => api<void>('POST', `/api/superadmin/users/${id}/reset-email`, {}),
  });
}

export function useInviteCodes() {
  return useQuery<InviteCodeInfo[]>({
    queryKey: superKeys.inviteCodes,
    queryFn: () => api<InviteCodeInfo[]>('GET', '/api/superadmin/invite-codes'),
  });
}

export function useCreateInviteCode() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { uses: number; expires_in_days: number }) =>
      api<InviteCodeInfo>('POST', '/api/superadmin/invite-codes', body),
    onSuccess: () => void qc.invalidateQueries({ queryKey: superKeys.inviteCodes }),
  });
}

export function useDeleteInviteCode() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api<void>('DELETE', `/api/superadmin/invite-codes/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: superKeys.inviteCodes }),
  });
}
