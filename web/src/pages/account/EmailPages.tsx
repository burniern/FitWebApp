import i18n, { lazyTexts } from '../../i18n';
/**
 * Phase 10 : « Vérifiez votre e-mail » (après inscription), vérification par lien (`/verifier-email#jeton`),
 * mot de passe oublié (`/mot-de-passe-oublie`) et nouveau mot de passe par lien (`/reinitialiser#jeton`).
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { errorMessage, isApiError } from '../../api/client';
import { useMe } from '../../api/hooks';
import { useEmailPasswordReset, useForgotPassword, usePublicConfig, useResendVerification, useVerifyEmail } from '../../api/public';
import { BottomSheet, Button, Input, PageSpinner, Spinner, useToast } from '../../components';
import { IconCheck, IconMail } from '../../components/icons';
import { EmailChangeForm } from '../../components/account/EmailChangeForm';
import { PasswordField } from '../../components/account/PasswordField';
import { TurnstileWidget } from '../../components/account/TurnstileWidget';
import { assessPassword, forgetToken, takeTokenFromHash } from '../../lib/accountRules';
import { emailError, normalizeEmail } from '../../lib/signup';
import { TURNSTILE_TEXTS } from '../../lib/turnstile';
import { PublicShell } from '../../components/account/PublicShell';

export const VERIFY_TOKEN_KEY = 'fw-verify-token';
export const EMAIL_RESET_TOKEN_KEY = 'fw-email-reset-token';

const TEXTS = lazyTexts(() => ({
  check: {
    title: i18n.t('auth:email.check.title'),
    sent: i18n.t('auth:email.check.sent'),
    sentNoEmail: i18n.t('auth:email.check.sentNoEmail'),
    open: i18n.t('auth:email.check.open'),
    meanwhile: i18n.t('auth:email.check.meanwhile'),
    verified: i18n.t('auth:email.check.verified'),
    resend: i18n.t('auth:email.check.resend'),
    resent: i18n.t('auth:email.check.resent'),
    change: i18n.t('auth:email.check.change'),
    changeTitle: i18n.t('auth:email.check.changeTitle'),
    changed: (email: string) => i18n.t('auth:email.check.changed', { email }),
    continue: i18n.t('auth:email.check.continue'),
  },
  verify: {
    title: i18n.t('auth:email.verify.title'),
    progress: i18n.t('auth:email.verify.progress'),
    ok: i18n.t('auth:email.verify.ok'),
    invalid: i18n.t('auth:email.verify.invalid'),
    missing: i18n.t('auth:email.verify.missing'),
    continue: i18n.t('auth:email.verify.continue'),
    retry: i18n.t('auth:email.verify.retry'),
  },
  forgot: {
    title: i18n.t('auth:email.forgot.title'),
    intro: i18n.t('auth:email.forgot.intro'),
    email: i18n.t('auth:email.forgot.email'),
    submit: i18n.t('auth:email.forgot.submit'),
    done: i18n.t('auth:email.forgot.done'),
    back: i18n.t('auth:email.forgot.back'),
    noEmail: i18n.t('auth:email.forgot.noEmail'),
    disabled: i18n.t('auth:email.forgot.disabled'),
  },
  reset: {
    title: i18n.t('auth:email.reset.title'),
    intro: i18n.t('auth:email.reset.intro'),
    label: i18n.t('auth:email.reset.label'),
    submit: i18n.t('auth:email.reset.submit'),
    done: i18n.t('auth:email.reset.done'),
    login: i18n.t('auth:email.reset.login'),
    invalid: i18n.t('auth:email.reset.invalid'),
    again: i18n.t('auth:email.reset.again'),
  },
}));

// ───────────── Vérifiez votre e-mail ─────────────

/** `/inscription/e-mail` (connecté) : après l'inscription. L'app reste utilisable sans vérification. */
export function CheckEmailPage() {
  useTranslation('auth');
  const me = useMe();
  const config = usePublicConfig();
  const navigate = useNavigate();
  const toast = useToast();
  const resend = useResendVerification();
  const [changing, setChanging] = useState(false);
  const user = me.data?.user;
  if (me.isPending || config.isPending) return <PageSpinner />;
  // E-mails pas encore configurés sur le serveur : aucune vérification possible ni exigée.
  if (config.data && !config.data.emails_enabled) return <Navigate to="/" replace />;
  const verified = user?.email_verified === true;

  return (
    <PublicShell title={TEXTS.check.title}>
      <div className="flex flex-col items-center gap-3 text-center" data-testid="check-email">
        <span className="flex h-16 w-16 items-center justify-center rounded-full bg-surface2 text-accent">
          {verified ? <IconCheck size={32} /> : <IconMail size={32} />}
        </span>
        {verified ? (
          <p className="text-lg">{TEXTS.check.verified}</p>
        ) : (
          <>
            <p className="text-lg">
              {user?.email ? (
                <>
                  {TEXTS.check.sent} <strong className="break-all text-text">{user.email}</strong>.
                </>
              ) : (
                TEXTS.check.sentNoEmail
              )}
            </p>
            <p className="text-muted">{TEXTS.check.open}</p>
            <p className="rounded-xl bg-surface2 p-3 text-sm text-muted">{TEXTS.check.meanwhile}</p>
          </>
        )}
      </div>
      <div className="mt-auto flex flex-col gap-3 pb-8">
        {!verified && (
          <>
            <Button
              variant="secondary"
              block
              loading={resend.isPending}
              data-testid="verify-resend"
              onClick={() =>
                resend.mutate(undefined, {
                  onSuccess: () => toast.show(TEXTS.check.resent, { variant: 'success' }),
                  onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
                })
              }
            >
              {TEXTS.check.resend}
            </Button>
            <Button variant="ghost" block onClick={() => setChanging(true)} data-testid="verify-change-email">
              {TEXTS.check.change}
            </Button>
          </>
        )}
        <Button size="lg" block onClick={() => navigate('/', { replace: true })} data-testid="verify-continue">
          {TEXTS.check.continue}
        </Button>
      </div>
      <BottomSheet open={changing} onClose={() => setChanging(false)} title={TEXTS.check.changeTitle}>
        {changing && (
          <EmailChangeForm
            current={user?.email ?? null}
            onDone={(email) => {
              setChanging(false);
              toast.show(TEXTS.check.changed(email), { variant: 'success' });
            }}
          />
        )}
      </BottomSheet>
    </PublicShell>
  );
}

// ───────────── Vérification par lien ─────────────

/** `/verifier-email#<jeton>` (public) : le jeton est lu dans le fragment puis retiré de l'URL. */
export function VerifyEmailPage() {
  useTranslation('auth');
  const navigate = useNavigate();
  const [token] = useState(() => takeTokenFromHash('/verifier-email', VERIFY_TOKEN_KEY));
  const verify = useVerifyEmail();
  const started = useRef(false);

  const run = () => {
    if (!token) return;
    verify.mutate(
      { token },
      {
        onSuccess: () => forgetToken(VERIFY_TOKEN_KEY),
        onError: (e) => {
          if (isApiError(e) && e.status >= 400 && e.status < 500 && e.code !== 'RATE_LIMITED') forgetToken(VERIFY_TOKEN_KEY);
        },
      },
    );
  };

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    run();
  }, []);

  if (!token) {
    return (
      <PublicShell title={TEXTS.verify.title}>
        <p role="alert" className="text-center text-muted">
          {TEXTS.verify.missing}
        </p>
        <Button variant="secondary" block onClick={() => navigate('/connexion')}>
          {TEXTS.verify.continue}
        </Button>
      </PublicShell>
    );
  }

  const invalid =
    verify.isError && isApiError(verify.error) && verify.error.status >= 400 && verify.error.status < 500 && verify.error.code !== 'RATE_LIMITED';

  return (
    <PublicShell title={TEXTS.verify.title}>
      {verify.isSuccess ? (
        <div className="flex flex-col items-center gap-4 text-center" data-testid="verify-ok">
          <span className="flex h-16 w-16 items-center justify-center rounded-full bg-accent/15 text-accent">
            <IconCheck size={32} />
          </span>
          <p className="text-lg">{TEXTS.verify.ok}</p>
          <Button size="lg" block onClick={() => navigate('/', { replace: true })}>
            {TEXTS.verify.continue}
          </Button>
        </div>
      ) : verify.isError ? (
        <div className="flex flex-col gap-3">
          <p role="alert" className="text-center text-muted" data-testid="verify-error">
            {invalid ? TEXTS.verify.invalid : errorMessage(verify.error)}
          </p>
          {!invalid && (
            <Button variant="secondary" block onClick={run}>
              {TEXTS.verify.retry}
            </Button>
          )}
          <Button variant="ghost" block onClick={() => navigate('/', { replace: true })}>
            {TEXTS.verify.continue}
          </Button>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-3 py-6 text-center">
          <Spinner size={36} className="text-accent" label={TEXTS.verify.progress} />
          <p className="text-muted">{TEXTS.verify.progress}</p>
        </div>
      )}
    </PublicShell>
  );
}

// ───────────── Mot de passe oublié ─────────────

/** `/mot-de-passe-oublie` (public) : même message quelle que soit l'adresse (anti-énumération). */
export function ForgotPasswordPage() {
  useTranslation('auth');
  const config = usePublicConfig();
  const forgot = useForgotPassword();
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [reset, setReset] = useState(0);
  const [done, setDone] = useState(false);
  const siteKey = config.data?.turnstile_site_key ?? null;

  if (config.data && !config.data.emails_enabled) {
    return (
      <PublicShell title={TEXTS.forgot.title}>
        <p role="status" className="rounded-xl bg-surface2 p-4 text-center" data-testid="forgot-disabled">
          {TEXTS.forgot.disabled}
        </p>
        <Link to="/connexion" className="inline-flex min-h-touch items-center justify-center font-semibold text-accent">
          {TEXTS.forgot.back}
        </Link>
      </PublicShell>
    );
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const v = normalizeEmail(email);
    const err = emailError(v);
    if (err) return setError(err);
    if (siteKey && !token) return setError(TURNSTILE_TEXTS.waiting);
    setError(null);
    forgot.mutate(
      { email: v, ...(token ? { turnstile_token: token } : {}) },
      {
        onSuccess: () => setDone(true),
        onError: (x) => {
          setToken(null);
          setReset((n) => n + 1);
          setError(errorMessage(x));
        },
      },
    );
  };

  return (
    <PublicShell title={TEXTS.forgot.title}>
      {done ? (
        <div className="flex flex-col gap-4">
          <p role="status" className="rounded-xl bg-surface2 p-4" data-testid="forgot-done">
            {TEXTS.forgot.done}
          </p>
          <Link to="/connexion" className="inline-flex min-h-touch items-center justify-center font-semibold text-accent">
            {TEXTS.forgot.back}
          </Link>
        </div>
      ) : (
        <form onSubmit={onSubmit} className="flex flex-col gap-4 pb-8" noValidate>
          <p className="text-muted">{TEXTS.forgot.intro}</p>
          <Input
            label={TEXTS.forgot.email}
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={error}
            data-testid="forgot-email"
          />
          {config.isPending ? null : <TurnstileWidget siteKey={siteKey} action="forgot" onToken={setToken} resetKey={reset} />}
          <Button type="submit" size="lg" block loading={forgot.isPending} data-testid="forgot-submit">
            {TEXTS.forgot.submit}
          </Button>
          <p className="text-center text-sm text-muted">{TEXTS.forgot.noEmail}</p>
          <Link to="/connexion" className="inline-flex min-h-touch items-center justify-center font-semibold text-accent">
            {TEXTS.forgot.back}
          </Link>
        </form>
      )}
    </PublicShell>
  );
}

// ───────────── Nouveau mot de passe (lien reçu par e-mail) ─────────────

/** `/reinitialiser#<jeton>` (public) → nouveau mot de passe → « Connectez-vous ». */
export function EmailResetPage() {
  useTranslation('auth');
  const navigate = useNavigate();
  const [token] = useState(() => takeTokenFromHash('/reinitialiser', EMAIL_RESET_TOKEN_KEY));
  const resetPw = useEmailPasswordReset();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);

  if (!token || invalid) {
    return (
      <PublicShell title={TEXTS.reset.title}>
        <p role="alert" className="text-center text-muted" data-testid="reset-invalid">
          {TEXTS.reset.invalid}
        </p>
        <Button variant="secondary" block onClick={() => navigate('/mot-de-passe-oublie')}>
          {TEXTS.reset.again}
        </Button>
      </PublicShell>
    );
  }

  if (resetPw.isSuccess) {
    return (
      <PublicShell title={TEXTS.reset.title}>
        <p role="status" className="rounded-xl bg-surface2 p-4 text-center" data-testid="reset-done">
          {TEXTS.reset.done}
        </p>
        <Button size="lg" block onClick={() => navigate('/connexion', { replace: true })}>
          {TEXTS.reset.login}
        </Button>
      </PublicShell>
    );
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const a = assessPassword(password);
    if (!a.valid) return setError(a.label);
    setError(null);
    resetPw.mutate(
      { token, password },
      {
        onSuccess: () => {
          forgetToken(EMAIL_RESET_TOKEN_KEY);
          setPassword('');
        },
        onError: (x) => {
          if (isApiError(x) && (x.status === 404 || x.status === 410 || x.code === 'UNAUTHORIZED')) {
            forgetToken(EMAIL_RESET_TOKEN_KEY);
            setInvalid(true);
          } else setError(errorMessage(x));
        },
      },
    );
  };

  return (
    <PublicShell title={TEXTS.reset.title} subtitle={TEXTS.reset.intro}>
      <form onSubmit={onSubmit} className="flex flex-col gap-4 pb-8" noValidate>
        <PasswordField
          label={TEXTS.reset.label}
          name="new-password"
          autoComplete="new-password"
          value={password}
          onChange={setPassword}
          showStrength
          error={error}
          data-testid="reset-password"
        />
        <Button type="submit" size="lg" block loading={resetPw.isPending} data-testid="reset-submit">
          {TEXTS.reset.submit}
        </Button>
      </form>
    </PublicShell>
  );
}
