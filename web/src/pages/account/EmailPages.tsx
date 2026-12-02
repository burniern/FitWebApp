/**
 * Phase 10 : « Vérifiez votre e-mail » (après inscription), vérification par lien (`/verifier-email#jeton`),
 * mot de passe oublié (`/mot-de-passe-oublie`) et nouveau mot de passe par lien (`/reinitialiser#jeton`).
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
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

const TEXTS = {
  check: {
    title: 'Vérifiez votre e-mail',
    sent: 'Nous avons envoyé un lien de confirmation à',
    sentNoEmail: 'Nous avons envoyé un lien de confirmation à votre adresse.',
    open: 'Ouvrez-le pour confirmer votre adresse. Pensez à regarder dans les indésirables.',
    meanwhile: 'Vous pouvez déjà utiliser l’app. L’assistant IA sera disponible une fois l’adresse vérifiée.',
    verified: 'Votre adresse est vérifiée. Tout est prêt.',
    resend: 'Renvoyer l’e-mail',
    resent: 'E-mail renvoyé. Il peut mettre quelques minutes à arriver.',
    change: 'Changer d’adresse',
    changeTitle: 'Changer d’adresse e-mail',
    changed: (email: string) => `Lien de vérification envoyé à ${email}.`,
    continue: 'Continuer vers l’app',
  },
  verify: {
    title: 'Vérification de l’adresse',
    progress: 'Vérification en cours…',
    ok: 'Adresse e-mail vérifiée. Merci !',
    invalid: 'Ce lien de vérification a expiré ou a déjà été utilisé. Connectez-vous puis demandez un nouvel e-mail.',
    missing: 'Lien incomplet. Ouvrez à nouveau le lien reçu par e-mail.',
    continue: 'Continuer',
    retry: 'Réessayer',
  },
  forgot: {
    title: 'Mot de passe oublié',
    intro: 'Saisissez l’adresse e-mail de votre compte. Nous vous enverrons un lien pour choisir un nouveau mot de passe.',
    email: 'Adresse e-mail',
    submit: 'Envoyer le lien',
    done: 'Si un compte correspond à cette adresse, un e-mail vient d’être envoyé. Le lien est valable peu de temps : pensez à regarder dans les indésirables.',
    back: 'Retour à la connexion',
    noEmail: 'Votre compte n’a pas d’adresse e-mail ? Demandez un lien de réinitialisation à l’administrateur.',
    disabled: 'En cas d’oubli, contactez l’administrateur : il pourra vous envoyer un lien de réinitialisation.',
  },
  reset: {
    title: 'Nouveau mot de passe',
    intro: 'Choisissez un nouveau mot de passe pour votre compte.',
    label: 'Nouveau mot de passe',
    submit: 'Enregistrer le mot de passe',
    done: 'Mot de passe modifié. Connectez-vous avec votre nouveau mot de passe.',
    login: 'Se connecter',
    invalid: 'Ce lien a expiré ou a déjà été utilisé. Demandez un nouveau lien.',
    again: 'Demander un nouveau lien',
  },
} as const;

// ───────────── Vérifiez votre e-mail ─────────────

/** `/inscription/e-mail` (connecté) : après l'inscription. L'app reste utilisable sans vérification. */
export function CheckEmailPage() {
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
        <Link to="/connexion" className="inline-flex min-h-[48px] items-center justify-center font-semibold text-accent">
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
          <Link to="/connexion" className="inline-flex min-h-[48px] items-center justify-center font-semibold text-accent">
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
          <Link to="/connexion" className="inline-flex min-h-[48px] items-center justify-center font-semibold text-accent">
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
