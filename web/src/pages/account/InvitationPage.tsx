import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import type { AcceptInvitationRequest, InvitationPreview, MeResponse } from '@shared/types';
import { api, errorMessage, isApiError } from '../../api/client';
import { useStartSession } from '../../api/account';
import { Button, Input, PageSpinner } from '../../components';
import { CredentialChoice, type CredentialMethod } from '../../components/account/CredentialChoice';
import { PublicShell } from '../../components/account/PublicShell';
import {
  assessPassword,
  displayNameError,
  RULES,
  forgetToken,
  normalizeUsername,
  takeTokenFromHash,
  usernameError,
} from '../../lib/accountRules';
import { ROLE_LABELS } from '../../lib/audit';
import { formatDateTime } from '../../lib/datetime';
import { Trans, useTranslation } from 'react-i18next';
import { passkeysSupported } from '../../lib/passkey';
import { detectTimeZone, getPreferences, intlLocale } from '../../lib/preferences';

export const INVITE_TOKEN_KEY = 'fw-invite-token';

export { PublicShell };

export function InvalidLink({ kind }: { kind: 'invitation' | 'reset' }) {
  const { t } = useTranslation('auth');
  const navigate = useNavigate();
  return (
    <PublicShell title={kind === 'invitation' ? t('invitation.invalidTitle') : t('invitation.invalidLinkTitle')}>
      <p className="text-center text-muted" role="alert">
        {kind === 'invitation' ? t('invitation.invalidText') : t('invitation.invalidResetText')}
      </p>
      <Button variant="secondary" block onClick={() => navigate('/connexion')}>
        {t('invitation.goToLogin')}
      </Button>
    </PublicShell>
  );
}

/** `/invitation#<jeton>` : création de compte sur invitation, puis assistant 2FA obligatoire. */
export function InvitationPage() {
  const { t } = useTranslation(['auth', 'common']);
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
      <PublicShell title={t('invitation.title')}>
        <p role="alert" className="text-center text-danger">
          {errorMessage(preview.error)}
        </p>
        <Button variant="secondary" block onClick={() => void preview.refetch()}>
          {t('common:actions.retry')}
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
  const { t } = useTranslation('auth');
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
    // Langue choisie (ou détectée) avant la connexion et fuseau de l'appareil : préférences initiales du compte.
    const body: AcceptInvitationRequest = {
      token,
      username: u,
      display_name: displayName.trim(),
      locale: intlLocale(getPreferences()),
      timezone: detectTimeZone(),
      theme: getPreferences().theme,
      comfort: getPreferences().comfort,
    };
    if (method === 'password') body.password = password;
    accept.mutate(body, {
      onSuccess: async (me) => {
        forgetToken(INVITE_TOKEN_KEY);
        setPassword('');
        await startSession(me);
        // 2FA facultative pour les utilisateurs : l'assistant ne s'impose que si le serveur l'exige.
        if (me.needs_2fa_setup) {
          navigate('/securite/configurer', { replace: true, state: { method: method === 'passkey' ? 'passkey' : 'totp' } });
        } else {
          navigate('/', { replace: true });
        }
      },
      onError: (err) => {
        if (isApiError(err) && err.code === 'CONFLICT') setErrors({ username: t('invitation.usernameTaken') });
        else if (isApiError(err) && err.code === 'VALIDATION' && /mot de passe/i.test(err.message)) setErrors({ password: err.message });
        else setErrors({ form: errorMessage(err) });
      },
    });
  };

  return (
    <PublicShell
      title={t('invitation.welcome')}
      display
      subtitle={
        <>
          <Trans
            t={t}
            i18nKey="invitation.invitedAs"
            values={{ role: ROLE_LABELS[preview.role].toLowerCase() }}
            components={{ strong: <strong className="text-text" /> }}
          />
          <br />
          <span className="text-sm">{t('invitation.validUntil', { date: formatDateTime(preview.expires_at) })}</span>
        </>
      }
    >
      {preview.claims_existing_data && (
        <p className="rounded-xl border border-accent/40 bg-accent/10 p-3 text-sm" data-testid="inv-claims-data">
          {t('invitation.claims')}
        </p>
      )}
      <form onSubmit={onSubmit} className="flex flex-col gap-4 pb-8" noValidate>
        <Input
          label={t('account.username')}
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          value={username}
          onChange={(e) => setUsername(e.target.value.toLowerCase())}
          hint={RULES.username}
          error={errors.username}
          data-testid="inv-username"
        />
        <Input
          label={t('account.displayName')}
          name="display-name"
          autoComplete="nickname"
          maxLength={40}
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          hint={RULES.displayName}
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
          {t('signup.submit')}
        </Button>
        {method === 'passkey' && <p className="text-center text-xs text-muted">{t('signup.nextPasskey')}</p>}
      </form>
    </PublicShell>
  );
}
