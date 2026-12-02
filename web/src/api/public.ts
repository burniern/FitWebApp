/**
 * Lancement public (phase 10) : configuration publique, inscription, vérification d'e-mail, mot de passe oublié,
 * consentements, changement d'adresse e-mail.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ConsentRequest,
  EmailChangeRequest,
  EmailResetRequest,
  EmailVerifyRequest,
  EmailVerifyResponse,
  ForgotPasswordRequest,
  MeResponse,
  PublicConfig,
  SignupRequest,
} from '@shared/types';
import { api } from './client';
import { queryKeys } from './hooks';

export const publicKeys = {
  config: ['public', 'config'] as const,
};

/** `GET /api/public/config` (sans connexion). */
export function usePublicConfig() {
  return useQuery<PublicConfig>({
    queryKey: publicKeys.config,
    queryFn: () => api<PublicConfig>('GET', '/api/public/config'),
    staleTime: 5 * 60_000,
  });
}

export function useSignup() {
  return useMutation({
    mutationFn: (body: SignupRequest) => api<MeResponse>('POST', '/api/auth/signup', body),
  });
}

/** Vérification d'e-mail : le jeton vient du lien reçu. La session (si ouverte) est rafraîchie. */
export function useVerifyEmail() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: EmailVerifyRequest) => api<EmailVerifyResponse>('POST', '/api/auth/email/verify', body),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.me }),
  });
}

export function useResendVerification() {
  return useMutation({
    mutationFn: () => api<void>('POST', '/api/auth/email/resend', {}),
  });
}

export function useForgotPassword() {
  return useMutation({
    mutationFn: (body: ForgotPasswordRequest) => api<void>('POST', '/api/auth/password/forgot', body),
  });
}

export function useEmailPasswordReset() {
  return useMutation({
    mutationFn: (body: EmailResetRequest) => api<{ status: 'password_reset' }>('POST', '/api/auth/password/reset', body),
  });
}

export function useAcceptConsent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: ConsentRequest) => api<MeResponse>('POST', '/api/account/consent', body),
    onSuccess: (me) => {
      qc.setQueryData(queryKeys.me, me);
      void qc.invalidateQueries({ queryKey: queryKeys.me });
    },
  });
}

/** `PUT /api/account/email` (réauthentification gérée par le client) → e-mail de vérification envoyé. */
export function useChangeEmail() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: EmailChangeRequest) => api<void>('PUT', '/api/account/email', body),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.me }),
  });
}
