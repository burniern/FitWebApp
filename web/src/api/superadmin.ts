/** Super admin (rôle `superadmin` + réauthentification ; aucune donnée de santé). */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AdminDonation,
  AdminUser,
  DonationStats,
  DonationStatus,
  InviteCodeInfo,
  ManualDonationRequest,
  PlatformHealth,
  PlatformSettings,
  PlatformStats,
  UserRole,
  UserStatus,
} from '@shared/types';
import { api } from './client';
import { adminKeys } from './admin';
import { publicKeys } from './public';
import { supportKeys } from './support';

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
  donations: ['superadmin', 'donations'] as const,
  donationList: (f: DonationFilter) => ['superadmin', 'donations', 'list', f] as const,
  donationStats: ['superadmin', 'donations', 'stats'] as const,
};

/** Filtre de la liste des dons (super admin). */
export interface DonationFilter {
  view: 'all' | 'unlinked' | DonationStatus;
  user?: number;
}

export function donationsPath(f: DonationFilter): string {
  const p = new URLSearchParams();
  if (f.view === 'unlinked') p.set('unlinked', 'true');
  else if (f.view !== 'all') p.set('status', f.view);
  if (f.user !== undefined) p.set('user', String(f.user));
  const qs = p.toString();
  return `/api/superadmin/donations${qs ? `?${qs}` : ''}`;
}

/** `GET /api/superadmin/health` : état de la configuration des services externes (contrat partagé). */
export type { PlatformHealth };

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
      void qc.invalidateQueries({ queryKey: superKeys.donations });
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

// ───────────── Dons (phase 15) ─────────────

export function useDonations(filter: DonationFilter, enabled = true) {
  return useQuery<AdminDonation[]>({
    queryKey: superKeys.donationList(filter),
    queryFn: () => api<AdminDonation[]>('GET', donationsPath(filter)),
    enabled,
  });
}

export function useDonationStats() {
  return useQuery<DonationStats>({
    queryKey: superKeys.donationStats,
    queryFn: () => api<DonationStats>('GET', '/api/superadmin/donations/stats'),
  });
}

/** Après tout changement : dons, statistiques, comptes (statut « Soutien »), « Mon soutien ». */
function useInvalidateDonations() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: superKeys.donations });
    void qc.invalidateQueries({ queryKey: adminKeys.users });
    void qc.invalidateQueries({ queryKey: superKeys.stats });
    void qc.invalidateQueries({ queryKey: supportKeys.overview });
  };
}

export function useRecordDonation() {
  const invalidate = useInvalidateDonations();
  return useMutation({
    mutationFn: ({ userId, body }: { userId: number; body: ManualDonationRequest }) =>
      api<AdminDonation>('POST', `/api/superadmin/users/${userId}/donations`, body),
    onSuccess: invalidate,
  });
}

export function useCancelDonation() {
  const invalidate = useInvalidateDonations();
  return useMutation({
    mutationFn: (id: number) => api<AdminDonation>('POST', `/api/superadmin/donations/${id}/cancel`, {}),
    onSuccess: invalidate,
  });
}

export function useLinkDonation() {
  const invalidate = useInvalidateDonations();
  return useMutation({
    mutationFn: ({ id, userId }: { id: number; userId: number }) => api<AdminDonation>('PUT', `/api/superadmin/donations/${id}/user/${userId}`, {}),
    onSuccess: invalidate,
  });
}
