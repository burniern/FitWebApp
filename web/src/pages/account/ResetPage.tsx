import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ResetAcceptRequest, ResetAcceptResponse, ResetPreview } from '@shared/types';
import { api, errorMessage, isApiError } from '../../api/client';
import { useStartSession } from '../../api/account';
import { queryKeys } from '../../api/hooks';
import { Button, PageSpinner, useToast } from '../../components';
import { CredentialChoice, type CredentialMethod } from '../../components/account/CredentialChoice';
import { PasswordField } from '../../components/account/PasswordField';
import { assessPassword, forgetToken, takeTokenFromHash } from '../../lib/accountRules';
import { formatDateTime } from '../../lib/datetime';
import { passkeysSupported } from '../../lib/passkey';
import { InvalidLink, PublicShell } from './InvitationPage';

export const RESET_TOKEN_KEY = 'fw-reset-token';

/**
 * `/reinitialisation#<jeton>` : lien de réinitialisation créé par un administrateur.
 * - 2FA retirée : nouvelle méthode (passkey ou mot de passe), puis configuration d'une nouvelle 2FA ;
 * - 2FA conservée : nouveau mot de passe seulement, puis connexion normale.
 */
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
  if (!preview.data.remove_2fa) return <PasswordOnlyResetForm token={token} preview={preview.data} />;
  return <ResetForm token={token} preview={preview.data} />;
}

export const PASSWORD_RESET_MESSAGE = 'Mot de passe modifié, connectez-vous avec votre nouvelle méthode.';

function ResetSubtitle({ preview }: { preview: ResetPreview }) {
  return (
    <>
      {preview.username ? (
        <>
          Compte <strong className="text-text">{preview.username}</strong>.
        </>
      ) : null}{' '}
      {preview.expires_at && <span className="text-sm">Lien valable jusqu’au {formatDateTime(preview.expires_at)}.</span>}
    </>
  );
}

/**
 * 2FA conservée : le lien ne sert qu'à choisir un nouveau mot de passe. Aucune session n'est ouverte ; l'utilisateur
 * se connecte ensuite normalement (nouveau mot de passe + passkey, code à 6 chiffres ou code de secours).
 */
function PasswordOnlyResetForm({ token, preview }: { token: string; preview: ResetPreview }) {
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const username = preview.username ?? '';

  const accept = useMutation({
    mutationFn: (body: ResetAcceptRequest) => api<ResetAcceptResponse>('POST', '/api/reset/accept', body),
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setPasswordError(null);
    const a = assessPassword(password, username);
    if (!a.valid) return setPasswordError(a.label);
    accept.mutate(
      { token, password },
      {
        onSuccess: async () => {
          forgetToken(RESET_TOKEN_KEY);
          setPassword('');
          // Les sessions du compte ont été révoquées : plus aucune donnée de session en cache.
          qc.removeQueries();
          await qc.invalidateQueries({ queryKey: queryKeys.me });
          toast.show(PASSWORD_RESET_MESSAGE, { variant: 'success', duration: 6000 });
          navigate('/connexion', { replace: true });
        },
        onError: (err) => {
          if (isApiError(err) && err.code === 'VALIDATION' && /mot de passe/i.test(err.message)) setPasswordError(err.message);
          else setError(errorMessage(err));
        },
      },
    );
  };

  return (
    <PublicShell title="Nouveau mot de passe" subtitle={<ResetSubtitle preview={preview} />}>
      <p className="rounded-xl border border-border bg-surface2 p-3 text-sm">
        Votre double authentification est conservée : après ce changement, connectez-vous avec votre nouveau mot de
        passe puis votre passkey, votre code à 6 chiffres ou un code de secours.
      </p>
      <form onSubmit={onSubmit} className="flex flex-col gap-4 pb-8" noValidate>
        <PasswordField
          label="Nouveau mot de passe"
          name="new-password"
          autoComplete="new-password"
          value={password}
          onChange={setPassword}
          username={username}
          showStrength
          hint="Une phrase de plusieurs mots est idéale. Les mots de passe trop courants sont refusés."
          error={passwordError}
          data-testid="reset-password"
        />
        {error && (
          <p role="alert" className="rounded-xl bg-danger/15 p-3 text-sm text-danger">
            {error}
          </p>
        )}
        <Button type="submit" size="lg" block loading={accept.isPending} data-testid="reset-submit">
          Enregistrer le mot de passe
        </Button>
      </form>
    </PublicShell>
  );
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
    mutationFn: (body: ResetAcceptRequest) => api<ResetAcceptResponse>('POST', '/api/reset/accept', body),
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setPasswordError(null);
    if (method === 'password') {
      const a = assessPassword(password, username);
      if (!a.valid) return setPasswordError(a.label);
    }
    const body: ResetAcceptRequest = { token };
    if (method === 'password') body.password = password;
    accept.mutate(body, {
      onSuccess: async (res) => {
        forgetToken(RESET_TOKEN_KEY);
        setPassword('');
        if ('status' in res) {
          // Ne devrait pas arriver (lien avec retrait de la 2FA) : connexion normale.
          navigate('/connexion', { replace: true });
          return;
        }
        const me = res;
        await startSession(me);
        if (me.needs_2fa_setup || method === 'passkey') {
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
    <PublicShell title="Réinitialiser l’accès" subtitle={<ResetSubtitle preview={preview} />}>
      <p className="rounded-xl border border-carbs/40 bg-carbs/10 p-3 text-sm">
        Vos passkeys et votre application d’authentification ont été retirées : vous allez configurer une nouvelle
        double authentification.
      </p>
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
