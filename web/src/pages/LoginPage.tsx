import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import i18n from '../i18n';
import type { MeResponse, PasskeyOptionsResponse } from '@shared/types';
import { errorMessage, isApiError, sessionExpiredMessage } from '../api/client';
import { useMe } from '../api/hooks';
import { usePublicConfig } from '../api/public';
import { LegalLinks } from '../components/LegalLinks';
import { usePasswordLogin, useStartSession, useTotpLogin } from '../api/account';
import { Button, Input, PageSpinner } from '../components';
import { OtpInput } from '../components/account/OtpInput';
import { PasswordField } from '../components/account/PasswordField';
import { isCompleteRecoveryCode, normalizeRecoveryCode } from '../lib/accountRules';
import {
  cancelPasskeyCeremony,
  fetchLoginOptions,
  isPasskeyCancel,
  loginWithPasskey,
  passkeyAutofillSupported,
  passkeyErrorMessage,
  passkeysSupported,
} from '../lib/passkey';

type Mode = 'passkey' | 'password' | 'totp' | 'recovery';

/** Message d'échec de connexion (jamais d'indication sur l'existence du compte). */
export function loginErrorMessage(e: unknown): string {
  if (isApiError(e)) {
    if (e.status === 401 && (e.message === sessionExpiredMessage() || e.code === 'UNAUTHORIZED')) return i18n.t('auth:login.wrongCredentials');
    if (e.status === 429 || e.code === 'RATE_LIMITED') return e.message;
  }
  return errorMessage(e);
}

function codeErrorMessage(e: unknown): string {
  if (isApiError(e) && e.status === 401) return i18n.t('auth:login.wrongCode');
  return loginErrorMessage(e);
}

export function LoginPage() {
  const { t } = useTranslation(['auth', 'common']);
  const me = useMe();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? '/';
  const startSession = useStartSession();
  const supported = passkeysSupported();

  const [mode, setMode] = useState<Mode>(supported ? 'passkey' : 'password');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [ticket, setTicket] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const prepared = useRef<PasskeyOptionsResponse | null>(null);

  const passwordLogin = usePasswordLogin();
  const totpLogin = useTotpLogin();

  const done = useCallback(async (session: MeResponse) => {
    setPassword('');
    setCode('');
    setRecovery('');
    await startSession(session);
  }, [startSession]);

  // Options de passkey préparées à l'avance (le toucher déclenche directement Face ID sur iOS).
  const prepare = useCallback(() => {
    if (!supported) return;
    fetchLoginOptions()
      .then((o) => {
        prepared.current = o;
      })
      .catch(() => {
        prepared.current = null;
      });
  }, [supported]);

  const authenticated = Boolean(me.data);
  useEffect(() => {
    if (!authenticated && !me.isPending) prepare();
  }, [authenticated, me.isPending, prepare]);

  // Remplissage automatique (conditional UI) sur le champ nom d'utilisateur, si le navigateur le permet.
  useEffect(() => {
    if (mode !== 'password' || authenticated) return;
    let cancelled = false;
    void (async () => {
      if (!(await passkeyAutofillSupported()) || cancelled) return;
      try {
        const session = await loginWithPasskey({ autofill: true });
        if (!cancelled) await done(session);
      } catch (e) {
        // Remplissage automatique en arrière-plan : seul un refus du serveur (passkey choisie mais rejetée) est
        // signalé. Les échecs de la cérémonie elle-même (navigateur sans authentificateur, annulation…) restent
        // silencieux : ils masqueraient le message du formulaire de mot de passe.
        if (!cancelled && isApiError(e)) setError(loginErrorMessage(e));
      }
    })();
    return () => {
      cancelled = true;
      cancelPasskeyCeremony();
    };
  }, [mode, authenticated, done]);

  if (me.isPending) return <PageSpinner />;
  if (me.data) return <Navigate to={from === '/connexion' ? '/' : from} replace />;

  const onPasskey = async () => {
    setError(null);
    setPasskeyBusy(true);
    const p = prepared.current;
    prepared.current = null;
    try {
      const session = await loginWithPasskey({ prepared: p ?? undefined });
      await done(session);
    } catch (e) {
      if (!isPasskeyCancel(e)) setError(isApiError(e) ? loginErrorMessage(e) : passkeyErrorMessage(e));
      prepare();
    } finally {
      setPasskeyBusy(false);
    }
  };

  const onPassword = (e: FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) {
      setError(t('login.missing'));
      return;
    }
    setError(null);
    passwordLogin.mutate(
      { username: username.trim().toLowerCase(), password },
      {
        onSuccess: (res) => {
          if (res.status === 'totp_required') {
            setTicket(res.ticket);
            setPassword('');
            setMode('totp');
          } else {
            void done(res.me);
          }
        },
        onError: (err) => setError(loginErrorMessage(err)),
      },
    );
  };

  const submitCode = (value: { code?: string; recovery_code?: string }) => {
    if (!ticket || totpLogin.isPending) return;
    setError(null);
    totpLogin.mutate(
      { ticket, ...value },
      {
        onSuccess: (session) => void done(session),
        onError: (err) => {
          setCode('');
          // Ticket expiré (5 min) : retour au mot de passe.
          if (isApiError(err) && err.status === 401 && /expir/i.test(err.message)) {
            setTicket(null);
            setMode('password');
          }
          setError(codeErrorMessage(err));
        },
      },
    );
  };

  const switchMode = (m: Mode) => {
    setError(null);
    setMode(m);
  };

  return (
    <main className="mx-auto flex min-h-[100dvh] max-w-md flex-col px-6 pb-safe pt-safe">
      <div className="flex flex-1 flex-col items-center justify-center gap-4 pb-6 pt-10 text-center">
        <img src="/favicon.svg" alt="" width={88} height={88} className="rounded-2xl" />
        <h1 className="text-3xl font-bold tracking-tight">{t('common:appName')}</h1>
        <p className="text-muted">
          {mode === 'totp' ? t('login.totpIntro') : mode === 'recovery' ? t('login.recoveryIntro') : t('login.tagline')}
        </p>
      </div>

      <div className="flex flex-col gap-4 pb-8">
        {error && (
          <p role="alert" className="rounded-xl bg-danger/15 p-3 text-sm text-danger" data-testid="login-error">
            {error}
          </p>
        )}

        {mode === 'passkey' && (
          <>
            <Button size="lg" block loading={passkeyBusy} onClick={() => void onPasskey()} data-testid="login-passkey">
              {t('login.withPasskey')}
            </Button>
            <p className="text-center text-sm text-muted">{t('login.passkeyExplain')}</p>
            <Button variant="ghost" block onClick={() => switchMode('password')} data-testid="login-use-password">
              {t('login.usePassword')}
            </Button>
          </>
        )}

        {mode === 'password' && (
          <form onSubmit={onPassword} className="flex flex-col gap-4" noValidate>
            {!supported && (
              <p className="text-sm text-muted">{t('login.passkeyUnsupported')}</p>
            )}
            <Input
              label={t('login.identifier')}
              name="username"
              autoComplete="username webauthn"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="next"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              data-testid="login-username"
            />
            <PasswordField
              label={t('login.password')}
              name="password"
              autoComplete="current-password"
              enterKeyHint="go"
              value={password}
              onChange={setPassword}
              data-testid="login-password"
            />
            <Button type="submit" size="lg" block loading={passwordLogin.isPending} data-testid="login-submit">
              {t('login.submit')}
            </Button>
            <ForgotLink />
            {supported && (
              <Button variant="ghost" block onClick={() => switchMode('passkey')}>
                {t('login.usePasskey')}
              </Button>
            )}
          </form>
        )}

        {mode === 'totp' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (code.length === 6) submitCode({ code });
            }}
            className="flex flex-col gap-4"
            noValidate
          >
            <OtpInput
              id="login-otp"
              value={code}
              onChange={setCode}
              onComplete={(c) => submitCode({ code: c })}
              disabled={totpLogin.isPending}
              autoFocus
              testId="totp-input"
            />
            <Button type="submit" size="lg" block loading={totpLogin.isPending} disabled={code.length !== 6}>
              {t('login.validate')}
            </Button>
            <Button variant="ghost" block onClick={() => switchMode('recovery')} data-testid="totp-use-recovery">
              {t('reauth.useRecovery')}
            </Button>
          </form>
        )}

        {mode === 'recovery' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!isCompleteRecoveryCode(recovery)) {
                setError(t('login.recoveryFormat'));
                return;
              }
              submitCode({ recovery_code: recovery });
            }}
            className="flex flex-col gap-4"
            noValidate
          >
            <Input
              label={t('reauth.recoveryCode')}
              value={recovery}
              onChange={(e) => setRecovery(normalizeRecoveryCode(e.target.value))}
              autoCapitalize="characters"
              autoCorrect="off"
              autoComplete="off"
              spellCheck={false}
              placeholder={t('reauth.recoveryPlaceholder')}
              className="font-mono"
              autoFocus
              data-testid="recovery-input"
            />
            <Button type="submit" size="lg" block loading={totpLogin.isPending}>
              {t('login.validate')}
            </Button>
            <Button variant="ghost" block onClick={() => switchMode('totp')}>
              {t('reauth.useAppCode')}
            </Button>
          </form>
        )}

        {(mode === 'totp' || mode === 'recovery') && (
          <Button
            variant="ghost"
            block
            onClick={() => {
              setTicket(null);
              setCode('');
              switchMode('password');
            }}
          >
            {t('login.restart')}
          </Button>
        )}

        {(mode === 'passkey' || mode === 'password') && <SignupLink />}
      </div>
      <LegalLinks className="pb-4" />
    </main>
  );
}

/** « Créer un compte » (inscription ouverte) ou « J'ai un code d'invitation » (inscription sur invitation). */
function SignupLink() {
  const { t } = useTranslation('auth');
  const config = usePublicConfig();
  if (!config.data) return null;
  const open = config.data.signup_mode === 'open';
  return (
    <div className="flex flex-col items-center border-t border-divider pt-4">
      <p className="text-sm text-muted">{open ? t('login.noAccount') : t('login.inviteOnly')}</p>
      <Link
        to={open ? '/inscription' : '/inscription?invitation=1'}
        data-testid="signup-link"
        className="inline-flex min-h-touch items-center justify-center font-semibold text-accent"
      >
        {open ? t('login.createAccount') : t('login.haveCode')}
      </Link>
    </div>
  );
}

/** « Mot de passe oublié ? » si le serveur envoie des e-mails, sinon une indication simple. */
function ForgotLink() {
  const { t } = useTranslation('auth');
  const config = usePublicConfig();
  if (!config.data) return null;
  if (!config.data.emails_enabled) {
    return <p className="text-center text-sm text-muted" data-testid="forgot-contact-admin">{t('login.contactAdmin')}</p>;
  }
  return (
    <Link to="/mot-de-passe-oublie" data-testid="forgot-link" className="inline-flex min-h-touch items-center justify-center font-semibold text-accent">
      {t('login.forgot')}
    </Link>
  );
}
