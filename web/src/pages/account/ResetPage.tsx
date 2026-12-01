import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import type { MeResponse } from '@shared/types';
import { api, errorMessage, isApiError } from '../../api/client';
import { useStartSession, type AcceptResetRequest, type ResetPreview } from '../../api/account';
import { Button, PageSpinner } from '../../components';
import { CredentialChoice, type CredentialMethod } from '../../components/account/CredentialChoice';
import { assessPassword, forgetToken, takeTokenFromHash } from '../../lib/accountRules';
import { formatDateTime } from '../../lib/datetime';
import { passkeysSupported } from '../../lib/passkey';
import { InvalidLink, PublicShell } from './InvitationPage';

export const RESET_TOKEN_KEY = 'fw-reset-token';

/** `/reinitialisation#<jeton>` : lien de réinitialisation créé par un administrateur. */
export function ResetPage() {
  const [token] = useState(() => takeTokenFromHash('/reinitialisation', RESET_TOKEN_KEY));
  const preview = useQuery<ResetPreview | null>({
    queryKey: ['reset-preview', token],
    enabled: token !== null,
    retry: false,
    staleTime: Infinity,
    queryFn: async () => {
      try {
        return await api<ResetPreview>('GET', `/api/reset/${encodeURIComponent(token ?? '')}`);
      } catch (e) {
        if (isApiError(e) && (e.status === 404 || e.status === 410)) return null;
        throw e;
      }
    },
  });

  if (!token) return <InvalidLink kind="reset" />;
  if (preview.isPending) return <PageSpinner />;
  if (preview.isError) {
    return (
      <PublicShell title="Réinitialisation">
        <p role="alert" className="text-center text-danger">
          {errorMessage(preview.error)}
        </p>
        <Button variant="secondary" block onClick={() => void preview.refetch()}>
          Réessayer
        </Button>
      </PublicShell>
    );
  }
  if (!preview.data || preview.data.valid === false) return <InvalidLink kind="reset" />;
  return <ResetForm token={token} preview={preview.data} />;
}

function ResetForm({ token, preview }: { token: string; preview: ResetPreview }) {
  const navigate = useNavigate();
  const startSession = useStartSession();
  const [method, setMethod] = useState<CredentialMethod>(passkeysSupported() ? 'passkey' : 'password');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const username = preview.username ?? '';

  const accept = useMutation({
    mutationFn: (body: AcceptResetRequest) => api<MeResponse>('POST', '/api/reset/accept', body),
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setPasswordError(null);
    if (method === 'password') {
      const a = assessPassword(password, username);
      if (!a.valid) return setPasswordError(a.label);
    }
    const body: AcceptResetRequest = { token };
    if (method === 'password') body.password = password;
    accept.mutate(body, {
      onSuccess: async (me) => {
        forgetToken(RESET_TOKEN_KEY);
        setPassword('');
        await startSession(me);
        if (me?.needs_2fa_setup || method === 'passkey') {
          navigate('/securite/configurer', { replace: true, state: { method: method === 'passkey' ? 'passkey' : 'totp' } });
        } else {
          navigate('/', { replace: true });
        }
      },
      onError: (err) => {
        if (isApiError(err) && err.code === 'VALIDATION' && /mot de passe/i.test(err.message)) setPasswordError(err.message);
        else setError(errorMessage(err));
      },
    });
  };

  return (
    <PublicShell
      title="Réinitialiser l’accès"
      subtitle={
        <>
          {preview.username ? (
            <>
              Compte <strong className="text-text">{preview.username}</strong>.
            </>
          ) : null}{' '}
          {preview.expires_at && <span className="text-sm">Lien valable jusqu’au {formatDateTime(preview.expires_at)}.</span>}
        </>
      }
    >
      {preview.remove_2fa && (
        <p className="rounded-xl border border-carbs/40 bg-carbs/10 p-3 text-sm">
          Vos passkeys et votre application d’authentification ont été retirées : vous allez configurer une nouvelle
          double authentification.
        </p>
      )}
      <form onSubmit={onSubmit} className="flex flex-col gap-4 pb-8" noValidate>
        <CredentialChoice
          method={method}
          onMethod={setMethod}
          password={password}
          onPassword={setPassword}
          username={username}
          passwordError={passwordError}
        />
        {error && (
          <p role="alert" className="rounded-xl bg-danger/15 p-3 text-sm text-danger">
            {error}
          </p>
        )}
        <Button type="submit" size="lg" block loading={accept.isPending} data-testid="inv-submit">
          Continuer
        </Button>
      </form>
    </PublicShell>
  );
}
