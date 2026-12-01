import { useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import type { AcceptInvitationRequest, InvitationPreview, MeResponse } from '@shared/types';
import { api, errorMessage, isApiError } from '../../api/client';
import { useStartSession } from '../../api/account';
import { Button, Input, PageSpinner } from '../../components';
import { CredentialChoice, type CredentialMethod } from '../../components/account/CredentialChoice';
import {
  assessPassword,
  displayNameError,
  DISPLAY_NAME_RULES,
  forgetToken,
  normalizeUsername,
  takeTokenFromHash,
  usernameError,
  USERNAME_RULES,
} from '../../lib/accountRules';
import { ROLE_LABELS } from '../../lib/audit';
import { formatDateTime } from '../../lib/datetime';
import { passkeysSupported } from '../../lib/passkey';

export const INVITE_TOKEN_KEY = 'fw-invite-token';

/** Mise en page commune des pages publiques (invitation, réinitialisation). */
export function PublicShell({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-[100dvh] max-w-md flex-col gap-5 px-5 pb-safe pt-safe">
      <header className="flex flex-col items-center gap-3 pt-8 text-center">
        <img src="/favicon.svg" alt="" width={64} height={64} className="rounded-2xl" />
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        {subtitle && <div className="text-muted">{subtitle}</div>}
      </header>
      {children}
    </main>
  );
}

export function InvalidLink({ kind }: { kind: 'invitation' | 'reset' }) {
  const navigate = useNavigate();
  return (
    <PublicShell title={kind === 'invitation' ? 'Invitation non valable' : 'Lien non valable'}>
      <p className="text-center text-muted" role="alert">
        {kind === 'invitation'
          ? 'Ce lien d’invitation a expiré, a déjà été utilisé ou a été révoqué. Demandez un nouveau lien à l’administrateur.'
          : 'Ce lien de réinitialisation a expiré, a déjà été utilisé ou a été révoqué. Demandez un nouveau lien à l’administrateur.'}
      </p>
      <Button variant="secondary" block onClick={() => navigate('/connexion')}>
        Aller à la connexion
      </Button>
    </PublicShell>
  );
}

/** `/invitation#<jeton>` : création de compte sur invitation, puis assistant 2FA obligatoire. */
export function InvitationPage() {
  const [token] = useState(() => takeTokenFromHash('/invitation', INVITE_TOKEN_KEY));
  const preview = useQuery<InvitationPreview | null>({
    queryKey: ['invitation-preview', token],
    enabled: token !== null,
    retry: false,
    staleTime: Infinity,
    queryFn: async () => {
      try {
        return await api<InvitationPreview>('GET', `/api/invitations/${encodeURIComponent(token ?? '')}`);
      } catch (e) {
        if (isApiError(e) && (e.status === 404 || e.status === 410)) return null;
        throw e;
      }
    },
  });

  if (!token) return <InvalidLink kind="invitation" />;
  if (preview.isPending) return <PageSpinner />;
  if (preview.isError) {
    return (
      <PublicShell title="Invitation">
        <p role="alert" className="text-center text-danger">
          {errorMessage(preview.error)}
        </p>
        <Button variant="secondary" block onClick={() => void preview.refetch()}>
          Réessayer
        </Button>
      </PublicShell>
    );
  }
  if (!preview.data || !preview.data.valid || Date.parse(preview.data.expires_at) <= Date.now()) {
    return <InvalidLink kind="invitation" />;
  }
  return <InvitationForm token={token} preview={preview.data} />;
}

function InvitationForm({ token, preview }: { token: string; preview: InvitationPreview }) {
  const navigate = useNavigate();
  const startSession = useStartSession();
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState(preview.suggested_name ?? '');
  const [method, setMethod] = useState<CredentialMethod>(passkeysSupported() ? 'passkey' : 'password');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ username?: string | null; display?: string | null; password?: string | null; form?: string | null }>({});

  const accept = useMutation({
    mutationFn: (body: AcceptInvitationRequest) => api<MeResponse>('POST', '/api/invitations/accept', body),
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const u = normalizeUsername(username);
    const next = {
      username: usernameError(u),
      display: displayNameError(displayName),
      password: method === 'password' && !assessPassword(password, u).valid ? assessPassword(password, u).label : null,
      form: null,
    };
    setErrors(next);
    if (next.username || next.display || next.password) return;
    const body: AcceptInvitationRequest = { token, username: u, display_name: displayName.trim() };
    if (method === 'password') body.password = password;
    accept.mutate(body, {
      onSuccess: async (me) => {
        forgetToken(INVITE_TOKEN_KEY);
        setPassword('');
        await startSession(me);
        navigate('/securite/configurer', { replace: true, state: { method: method === 'passkey' ? 'passkey' : 'totp' } });
      },
      onError: (err) => {
        if (isApiError(err) && err.code === 'CONFLICT') setErrors({ username: 'Ce nom d’utilisateur est déjà pris.' });
        else if (isApiError(err) && err.code === 'VALIDATION' && /mot de passe/i.test(err.message)) setErrors({ password: err.message });
        else setErrors({ form: errorMessage(err) });
      },
    });
  };

  return (
    <PublicShell
      title="Bienvenue sur FitWebApp"
      subtitle={
        <>
          Vous êtes invité en tant que <strong className="text-text">{ROLE_LABELS[preview.role].toLowerCase()}</strong>.
          <br />
          <span className="text-sm">Lien valable jusqu’au {formatDateTime(preview.expires_at)}.</span>
        </>
      }
    >
      {preview.claims_existing_data && (
        <p className="rounded-xl border border-accent/40 bg-accent/10 p-3 text-sm" data-testid="inv-claims-data">
          Vos données existantes seront rattachées à ce compte.
        </p>
      )}
      <form onSubmit={onSubmit} className="flex flex-col gap-4 pb-8" noValidate>
        <Input
          label="Nom d’utilisateur"
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          value={username}
          onChange={(e) => setUsername(e.target.value.toLowerCase())}
          hint={USERNAME_RULES}
          error={errors.username}
          data-testid="inv-username"
        />
        <Input
          label="Nom affiché"
          name="display-name"
          autoComplete="nickname"
          maxLength={40}
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          hint={DISPLAY_NAME_RULES}
          error={errors.display}
          data-testid="inv-display-name"
        />
        <CredentialChoice
          method={method}
          onMethod={setMethod}
          password={password}
          onPassword={setPassword}
          username={username}
          passwordError={errors.password}
        />
        {errors.form && (
          <p role="alert" className="rounded-xl bg-danger/15 p-3 text-sm text-danger">
            {errors.form}
          </p>
        )}
        <Button type="submit" size="lg" block loading={accept.isPending} data-testid="inv-submit">
          Créer mon compte
        </Button>
        <p className="text-center text-xs text-muted">
          Étape suivante : {method === 'passkey' ? 'création de votre passkey' : 'configuration du code à 6 chiffres'}, puis
          codes de secours.
        </p>
      </form>
    </PublicShell>
  );
}
