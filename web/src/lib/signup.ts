/**
 * Inscription libre (phase 10) : validations côté client (le serveur reste seul juge) et construction de la requête.
 * Textes regroupés pour l'extraction i18n.
 */
import { detectTimeZone, getPreferences, intlLocale } from './preferences';
import type { PublicConfig, SignupRequest } from '@shared/types';
import { assessPassword, displayNameError, normalizeUsername, usernameError } from './accountRules';

export const SIGNUP_TEXTS = {
  emailRequired: 'Indiquez votre adresse e-mail.',
  emailInvalid: 'Adresse e-mail invalide.',
  birthYearRequired: 'Indiquez votre année de naissance.',
  birthYearInvalid: 'Année de naissance invalide.',
  tooYoung: (minAge: number) =>
    `FitWebApp est réservée aux personnes de ${minAge} ans et plus, car elle traite des données de santé.`,
  inviteRequired: 'Saisissez votre code d’invitation.',
  termsRequired: 'Acceptez les conditions d’utilisation et la politique de confidentialité pour continuer.',
  healthRequired: 'Votre accord est nécessaire : sans lui, l’app ne peut pas enregistrer vos repas, votre poids ni vos séances.',
  turnstileWaiting: 'Vérification anti-robots en cours… Réessayez dans un instant.',
} as const;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const normalizeEmail = (v: string): string => v.trim();

export function emailError(v: string): string | null {
  const e = normalizeEmail(v);
  if (!e) return SIGNUP_TEXTS.emailRequired;
  if (e.length > 254 || !EMAIL_RE.test(e)) return SIGNUP_TEXTS.emailInvalid;
  return null;
}

/**
 * Âge minimum vérifié sur l'année seule : on accepte l'année limite (anniversaire possiblement à venir),
 * le serveur applique la règle définitive.
 */
export function birthYearError(raw: string, minAge: number, now: Date = new Date()): string | null {
  const t = raw.trim();
  if (!t) return SIGNUP_TEXTS.birthYearRequired;
  if (!/^\d{4}$/.test(t)) return SIGNUP_TEXTS.birthYearInvalid;
  const year = Number(t);
  const current = now.getFullYear();
  if (year < 1900 || year > current) return SIGNUP_TEXTS.birthYearInvalid;
  if (current - year < minAge) return SIGNUP_TEXTS.tooYoung(minAge);
  return null;
}

/** Code d'invitation : majuscules, sans espaces. */
export const normalizeInviteCode = (v: string): string => v.toUpperCase().replace(/\s+/g, '');

export type SignupMethod = 'passkey' | 'password';

export interface SignupForm {
  email: string;
  username: string;
  displayName: string;
  birthYear: string;
  method: SignupMethod;
  password: string;
  inviteCode: string;
  acceptTerms: boolean;
  consentHealth: boolean;
}

export type SignupErrors = Partial<
  Record<'email' | 'username' | 'displayName' | 'birthYear' | 'password' | 'inviteCode' | 'terms' | 'health' | 'form', string>
>;

export function validateSignup(
  f: SignupForm,
  config: Pick<PublicConfig, 'signup_mode' | 'min_age'>,
  now: Date = new Date(),
): SignupErrors {
  const errors: SignupErrors = {};
  const set = (k: keyof SignupErrors, v: string | null) => {
    if (v) errors[k] = v;
  };
  set('email', emailError(f.email));
  set('username', usernameError(f.username));
  set('displayName', displayNameError(f.displayName));
  set('birthYear', birthYearError(f.birthYear, config.min_age, now));
  if (f.method === 'password') {
    const a = assessPassword(f.password, normalizeUsername(f.username));
    if (!a.valid) errors.password = a.label;
  }
  if (config.signup_mode === 'invite_only' && !normalizeInviteCode(f.inviteCode)) errors.inviteCode = SIGNUP_TEXTS.inviteRequired;
  if (!f.acceptTerms) errors.terms = SIGNUP_TEXTS.termsRequired;
  if (!f.consentHealth) errors.health = SIGNUP_TEXTS.healthRequired;
  return errors;
}

export function buildSignupRequest(f: SignupForm, turnstileToken: string | null): SignupRequest {
  const body: SignupRequest = {
    email: normalizeEmail(f.email),
    username: normalizeUsername(f.username),
    display_name: f.displayName.trim(),
    birth_year: Number(f.birthYear.trim()),
    accept_terms: f.acceptTerms,
    consent_health_data: f.consentHealth,
    // Langue, thème et confort choisis sur l'écran d'inscription (ou détectés) et fuseau de l'appareil.
    locale: intlLocale(getPreferences()),
    timezone: detectTimeZone(),
    theme: getPreferences().theme,
    comfort: getPreferences().comfort,
  };
  if (f.method === 'password') body.password = f.password;
  const code = normalizeInviteCode(f.inviteCode);
  if (code) body.invite_code = code;
  if (turnstileToken) body.turnstile_token = turnstileToken;
  return body;
}
