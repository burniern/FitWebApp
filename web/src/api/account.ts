/**
 * Comptes (phase 7) : connexion, déconnexion, mon compte, sécurité (passkeys, TOTP, mot de passe, codes de secours,
 * sessions, journal), export et suppression. Les routes sensibles déclenchent la réauthentification via le client.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AuditEntry,
  AuthUser,
  LoginRequest,
  LoginResponse,
  LoginTotpRequest,
  MeResponse,
  PasskeyInfo,
  RecoveryCodesResponse,
  SessionInfo,
  TotpSetupResponse,
} from '@shared/types';
import { api, isApiError } from './client';
import { queryKeys } from './hooks';
import { loginWithPasskey, registerPasskey, type PasskeyRegistrationResult } from '../lib/passkey';
import { normalizeAuditList } from '../lib/audit';
import { clearLocalUserData, onSessionStarted } from '../lib/session';
import { workoutStore } from '../lib/workoutStore';
import { unsubscribe as unsubscribePush } from '../lib/push';

export const accountKeys = {
  passkeys: ['account', 'passkeys'] as const,
  sessions: ['account', 'sessions'] as const,
  audit: ['account', 'audit'] as const,
};

// ───────────── Requêtes non typées par le contrat (voir rapport) ─────────────

/** POST /api/auth/reauth — mot de passe + code TOTP (ou code de secours). */
export interface ReauthPasswordRequest {
  password: string;
  code?: string;
  recovery_code?: string;
}
/** POST /api/account/password */
export interface ChangePasswordRequest {
  current_password?: string;
  new_password: string;
}
/** PUT /api/account */
export interface AccountUpdate {
  display_name: string;
}
/** GET /api/reset/:token */
export interface ResetPreview {
  valid: boolean;
  username?: string | null;
  display_name?: string | null;
  remove_2fa?: boolean;
  expires_at?: string;
}
/** POST /api/reset/accept */
export interface AcceptResetRequest {
  token: string;
  password?: string;
}

/** Codes de secours d'une réponse (null si absents : 2FA déjà configurée auparavant). */
export function extractRecoveryCodes(raw: unknown): string[] | null {
  if (typeof raw === 'object' && raw !== null && Array.isArray((raw as RecoveryCodesResponse).recovery_codes)) {
    const codes = (raw as RecoveryCodesResponse).recovery_codes.filter((c) => typeof c === 'string');
    return codes.length ? codes : null;
  }
  return null;
}

// ───────────── Connexion / déconnexion ─────────────

/** Installe une nouvelle session (nettoyage si changement d'utilisateur). */
export function useStartSession() {
  const qc = useQueryClient();
  return (me: MeResponse | null | undefined) => onSessionStarted(qc, me, queryKeys.me);
}

export function usePasswordLogin() {
  return useMutation({
    mutationFn: (body: LoginRequest) => api<LoginResponse>('POST', '/api/auth/login', body),
  });
}

export function useTotpLogin() {
  return useMutation({
    mutationFn: (body: LoginTotpRequest) => api<MeResponse>('POST', '/api/auth/login/totp', body),
  });
}

export function usePasskeyLogin() {
  return useMutation({ mutationFn: loginWithPasskey });
}

/**
 * Déconnexion : pousse la séance en cours, désabonne les notifications de cet appareil (elles appartiennent
 * au compte), ferme la session serveur, puis efface toutes les données locales.
 */
export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      await workoutStore.flush().catch(() => false);
      await unsubscribePush().catch(() => undefined);
      try {
        await api<unknown>('POST', '/api/auth/logout');
      } catch (e) {
        // Session déjà expirée : la déconnexion est acquise.
        if (!(isApiError(e) && e.status === 401)) throw e;
      }
    },
    onSettled: async (_d, error) => {
      // Même si le serveur est injoignable, on n'affiche plus les données de cet utilisateur.
      if (!error) {
        await clearLocalUserData(qc);
        qc.setQueryData(queryKeys.me, null);
      }
    },
  });
}

// ───────────── Mon compte ─────────────

export function useUpdateAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: AccountUpdate) => api<AuthUser | undefined>('PUT', '/api/account', body),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.me }),
  });
}

// ───────────── Passkeys ─────────────

export function usePasskeys(enabled = true) {
  return useQuery<PasskeyInfo[]>({
    queryKey: accountKeys.passkeys,
    queryFn: () => api<PasskeyInfo[]>('GET', '/api/account/passkeys'),
    enabled,
  });
}

function useSecurityInvalidation() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: queryKeys.me });
    void qc.invalidateQueries({ queryKey: ['account'] });
  };
}

export function useAddPasskey() {
  const invalidate = useSecurityInvalidation();
  return useMutation<PasskeyRegistrationResult, unknown, string>({
    mutationFn: (name: string) => registerPasskey(name),
    onSuccess: invalidate,
  });
}

export function useRenamePasskey() {
  const invalidate = useSecurityInvalidation();
  return useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) =>
      api<unknown>('PATCH', `/api/account/passkeys/${encodeURIComponent(id)}`, { name }),
    onSuccess: invalidate,
  });
}

export function useDeletePasskey() {
  const invalidate = useSecurityInvalidation();
  return useMutation({
    mutationFn: (id: string) => api<unknown>('DELETE', `/api/account/passkeys/${encodeURIComponent(id)}`),
    onSuccess: invalidate,
  });
}

// ───────────── TOTP ─────────────

export function useTotpSetup() {
  return useMutation({ mutationFn: () => api<TotpSetupResponse>('POST', '/api/account/totp/setup', {}) });
}

export function useTotpEnable() {
  return useMutation({
    mutationFn: async (code: string) => extractRecoveryCodes(await api<unknown>('POST', '/api/account/totp/enable', { code })),
  });
}

export function useTotpDisable() {
  const invalidate = useSecurityInvalidation();
  return useMutation({
    mutationFn: () => api<unknown>('DELETE', '/api/account/totp'),
    onSuccess: invalidate,
  });
}

// ───────────── Mot de passe / codes de secours ─────────────

export function useChangePassword() {
  const invalidate = useSecurityInvalidation();
  return useMutation({
    mutationFn: (body: ChangePasswordRequest) => api<unknown>('POST', '/api/account/password', body),
    onSuccess: invalidate,
  });
}

export function useRegenerateRecoveryCodes() {
  const invalidate = useSecurityInvalidation();
  return useMutation({
    mutationFn: async () => extractRecoveryCodes(await api<unknown>('POST', '/api/account/recovery-codes', {})) ?? [],
    onSuccess: invalidate,
  });
}

// ───────────── Sessions ─────────────

export function useSessions() {
  return useQuery<SessionInfo[]>({
    queryKey: accountKeys.sessions,
    queryFn: () => api<SessionInfo[]>('GET', '/api/account/sessions'),
  });
}

export function useRevokeSession() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<unknown>('DELETE', `/api/account/sessions/${encodeURIComponent(id)}`),
    onSuccess: (_d, id) => {
      qc.setQueryData<SessionInfo[]>(accountKeys.sessions, (list) => list?.filter((s) => s.id !== id));
      void qc.invalidateQueries({ queryKey: accountKeys.sessions });
    },
  });
}

export function useRevokeOtherSessions() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<unknown>('DELETE', '/api/account/sessions'),
    onSuccess: () => {
      qc.setQueryData<SessionInfo[]>(accountKeys.sessions, (list) => list?.filter((s) => s.current));
      void qc.invalidateQueries({ queryKey: accountKeys.sessions });
    },
  });
}

// ───────────── Journal ─────────────

export function useAccountAudit() {
  return useQuery<AuditEntry[]>({
    queryKey: accountKeys.audit,
    queryFn: async () => normalizeAuditList(await api<unknown>('GET', '/api/account/audit')),
  });
}

// ───────────── Export / suppression ─────────────

export function useExportAccount() {
  return useMutation({ mutationFn: () => api<unknown>('GET', '/api/account/export') });
}

export function useDeleteAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<unknown>('DELETE', '/api/account'),
    onSuccess: async () => {
      await clearLocalUserData(qc);
      qc.setQueryData(queryKeys.me, null);
    },
  });
}
