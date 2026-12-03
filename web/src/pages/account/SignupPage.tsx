import { setPreferences, usePreferences } from '../../lib/preferences';
import { LanguageSelect } from '../../components/profile/DisplayPreferences';
import { useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import type { PublicConfig } from '@shared/types';
import { errorMessage, isApiError } from '../../api/client';
import { useMe } from '../../api/hooks';
import { useStartSession } from '../../api/account';
import { usePublicConfig, useSignup } from '../../api/public';
import { Button, Input, PageSpinner } from '../../components';
import { CredentialChoice } from '../../components/account/CredentialChoice';
import { ConsentCheckbox, HealthConsentLabel, TermsLabel } from '../../components/account/ConsentCheckbox';
import { TurnstileWidget } from '../../components/account/TurnstileWidget';
import { DISPLAY_NAME_RULES, normalizeUsername, USERNAME_RULES } from '../../lib/accountRules';
import { passkeysSupported } from '../../lib/passkey';
import {
  buildSignupRequest,
  normalizeInviteCode,
  SIGNUP_TEXTS,
  validateSignup,
  type SignupErrors,
  type SignupForm,
} from '../../lib/signup';
import { LegalLinks } from '../../components/LegalLinks';
import { SECURITY_SETUP_PATH } from '../RequireAuth';
import { PublicShell } from '../../components/account/PublicShell';

export const CHECK_EMAIL_PATH = '/inscription/e-mail';

const TEXTS = {
  title: 'Créer un compte',
  subtitle: 'Gratuit, sans publicité.',
  inviteTitle: 'Inscription sur invitation',
  inviteSubtitle: 'Les inscriptions sont pour l’instant réservées aux personnes invitées.',
  email: 'Adresse e-mail',
  emailHint: 'Pour vérifier votre compte et vous aider si vous oubliez votre mot de passe.',
  emailHintNoMail: 'Pour vous contacter au sujet de votre compte. En cas d’oubli du mot de passe, contactez l’administrateur.',
  username: 'Nom d’utilisateur',
  displayName: 'Nom affiché',
  birthYear: 'Année de naissance',
  birthYearHint: (min: number) => `L’app est réservée aux ${min} ans et plus.`,
  inviteCode: 'Code d’invitation',
  inviteToggle: 'J’ai un code d’invitation',
  passwordDescription: 'Un mot de passe d’au moins 12 caractères. Vous pourrez ajouter une double authentification ensuite.',
  submit: 'Créer mon compte',
  haveAccount: 'Déjà un compte ? Se connecter',
  configError: 'Impossible de charger la page d’inscription.',
  retry: 'Réessayer',
  nextPasskey: 'Étape suivante : création de votre passkey avec Face ID.',
} as const;

/** `/inscription` : inscription libre ou sur code d'invitation (selon `PublicConfig.signup_mode`). */
export function SignupPage() {
  const me = useMe();
  const config = usePublicConfig();
  const submitted = useRef(false);

  if (me.isPending || config.isPending) return <PageSpinner />;
  if (me.data && !submitted.current) return <Navigate to="/" replace />;
  if (config.isError) {
    return (
      <PublicShell title={TEXTS.title}>
        <p role="alert" className="text-center text-danger">
          {TEXTS.configError} {errorMessage(config.error)}
        </p>
        <Button variant="secondary" block onClick={() => void config.refetch()}>
          {TEXTS.retry}
        </Button>
      </PublicShell>
    );
  }
  return <SignupFormView config={config.data} onSubmitted={() => (submitted.current = true)} />;
}

function SignupFormView({ config, onSubmitted }: { config: PublicConfig; onSubmitted: () => void }) {
  const navigate = useNavigate();
  const prefs = usePreferences();
  const [params] = useSearchParams();
  const startSession = useStartSession();
  const signup = useSignup();
  const inviteOnly = config.signup_mode === 'invite_only';
  const [form, setForm] = useState<SignupForm>(() => ({
    email: '',
    username: '',
    displayName: '',
    birthYear: '',
    method: passkeysSupported() ? 'passkey' : 'password',
    password: '',
    inviteCode: normalizeInviteCode(params.get('code') ?? ''),
    acceptTerms: false,
    consentHealth: false,
  }));
  const [showInvite, setShowInvite] = useState(inviteOnly || params.has('code') || params.has('invitation'));
  const [errors, setErrors] = useState<SignupErrors>({});
  const [token, setToken] = useState<string | null>(null);
  const [turnstileReset, setTurnstileReset] = useState(0);

  const set = <K extends keyof SignupForm>(k: K, v: SignupForm[K]) => setForm((f) => ({ ...f, [k]: v }));

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const next = validateSignup(form, config);
    if (config.turnstile_site_key && !token && Object.keys(next).length === 0) next.form = SIGNUP_TEXTS.turnstileWaiting;
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    signup.mutate(buildSignupRequest(form, token), {
      onSuccess: async (session) => {
        onSubmitted();
        setForm((f) => ({ ...f, password: '' }));
        await startSession(session);
        const next = config.emails_enabled ? CHECK_EMAIL_PATH : '/';
        if (session.needs_2fa_setup || form.method === 'passkey') {
          navigate(SECURITY_SETUP_PATH, { replace: true, state: { method: 'passkey', next } });
        } else {
          navigate(next, { replace: true });
        }
      },
      onError: (err) => {
        // Un jeton Turnstile ne sert qu'une fois.
        setToken(null);
        setTurnstileReset((n) => n + 1);
        if (isApiError(err) && err.code === 'VALIDATION' && /mot de passe/i.test(err.message)) setErrors({ password: err.message });
        else if (isApiError(err) && err.code === 'VALIDATION' && /invitation|code/i.test(err.message)) setErrors({ inviteCode: err.message });
        else setErrors({ form: errorMessage(err) });
      },
    });
  };

  return (
    <PublicShell
      title={inviteOnly ? TEXTS.inviteTitle : TEXTS.title}
      subtitle={inviteOnly ? TEXTS.inviteSubtitle : TEXTS.subtitle}
    >
      <form onSubmit={onSubmit} className="flex flex-col gap-4 pb-4" noValidate>
        {/* Langue de l'interface (appliquée tout de suite, transmise à l'inscription). */}
        <LanguageSelect id="signup-locale" value={prefs.locale} onChange={(locale) => setPreferences({ locale })} />
        <Input
          label={TEXTS.email}
          type="email"
          name="email"
          inputMode="email"
          autoComplete="email"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          value={form.email}
          onChange={(e) => set('email', e.target.value)}
          hint={config.emails_enabled ? TEXTS.emailHint : TEXTS.emailHintNoMail}
          error={errors.email}
          data-testid="signup-email"
        />
        <Input
          label={TEXTS.username}
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          value={form.username}
          onChange={(e) => set('username', e.target.value.toLowerCase())}
          hint={USERNAME_RULES}
          error={errors.username}
          data-testid="signup-username"
        />
        <Input
          label={TEXTS.displayName}
          name="display-name"
          autoComplete="nickname"
          maxLength={40}
          value={form.displayName}
          onChange={(e) => set('displayName', e.target.value)}
          hint={DISPLAY_NAME_RULES}
          error={errors.displayName}
          data-testid="signup-display-name"
        />
        <Input
          label={TEXTS.birthYear}
          name="bday-year"
          inputMode="numeric"
          autoComplete="bday-year"
          maxLength={4}
          placeholder="1990"
          value={form.birthYear}
          onChange={(e) => set('birthYear', e.target.value.replace(/\D/g, '').slice(0, 4))}
          hint={TEXTS.birthYearHint(config.min_age)}
          error={errors.birthYear}
          className="tabular-nums"
          data-testid="signup-birth-year"
        />
        <CredentialChoice
          method={form.method}
          onMethod={(m) => set('method', m)}
          password={form.password}
          onPassword={(v) => set('password', v)}
          username={normalizeUsername(form.username)}
          passwordError={errors.password}
          testIdPrefix="signup"
          passwordDescription={TEXTS.passwordDescription}
        />
        {showInvite ? (
          <Input
            label={TEXTS.inviteCode}
            name="invite-code"
            autoComplete="off"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            value={form.inviteCode}
            onChange={(e) => set('inviteCode', normalizeInviteCode(e.target.value))}
            error={errors.inviteCode}
            className="font-mono"
            data-testid="signup-invite-code"
          />
        ) : (
          <Button variant="ghost" block onClick={() => setShowInvite(true)} data-testid="signup-show-invite">
            {TEXTS.inviteToggle}
          </Button>
        )}
        <ConsentCheckbox checked={form.acceptTerms} onChange={(v) => set('acceptTerms', v)} error={errors.terms} testId="signup-terms">
          <TermsLabel />
        </ConsentCheckbox>
        <ConsentCheckbox
          checked={form.consentHealth}
          onChange={(v) => set('consentHealth', v)}
          error={errors.health}
          testId="signup-health-consent"
        >
          <HealthConsentLabel />
        </ConsentCheckbox>
        <TurnstileWidget siteKey={config.turnstile_site_key} action="signup" onToken={setToken} resetKey={turnstileReset} />
        {errors.form && (
          <p role="alert" className="rounded-xl bg-danger/15 p-3 text-sm text-danger" data-testid="signup-error">
            {errors.form}
          </p>
        )}
        <Button type="submit" size="lg" block loading={signup.isPending} data-testid="signup-submit">
          {TEXTS.submit}
        </Button>
        {form.method === 'passkey' && <p className="text-center text-xs text-muted">{TEXTS.nextPasskey}</p>}
        <Link to="/connexion" className="inline-flex min-h-touch items-center justify-center font-semibold text-accent">
          {TEXTS.haveAccount}
        </Link>
      </form>
      <LegalLinks className="pb-6" />
    </PublicShell>
  );
}
