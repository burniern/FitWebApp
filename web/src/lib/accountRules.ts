/**
 * Règles et mises en forme des comptes (docs/SECURITE.md §2–3), côté client.
 * Le serveur reste seul juge : ces fonctions servent à guider la saisie.
 */
import i18n from '../i18n';
import { getFormatLocale } from './format';
import { userTimeZone } from './datetime';

/** Règles affichées sous les champs (langue courante, relue à chaque accès). */
export const RULES = {
  get username(): string {
    return i18n.t('auth:rules.username');
  },
  get displayName(): string {
    return i18n.t('auth:rules.displayName');
  },
};
/** @deprecated Préférer `RULES.username` (traduit). */
export const USERNAME_RULES = '3 à 32 caractères : lettres minuscules sans accent, chiffres, point, tiret ou tiret bas.'; // i18n-ignore
/** @deprecated Préférer `RULES.displayName` (traduit). */
export const DISPLAY_NAME_RULES = '1 à 40 caractères : lettres, chiffres, espaces et - _ . \''; // i18n-ignore
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

const USERNAME_RE = /^[a-z0-9._-]{3,32}$/;
const DISPLAY_NAME_RE = /^[\p{L}\p{M}\p{N} _.'’-]{1,40}$/u;

/** Normalise la saisie du nom d'utilisateur (minuscules, sans espaces). */
export const normalizeUsername = (v: string): string => v.trim().toLowerCase().replace(/\s+/g, '');

export function usernameError(v: string): string | null {
  const u = normalizeUsername(v);
  if (!u) return i18n.t('auth:rules.usernameRequired');
  if (u.length < 3) return i18n.t('auth:rules.minChars', { n: 3 });
  if (u.length > 32) return i18n.t('auth:rules.maxChars', { n: 32 });
  if (!USERNAME_RE.test(u)) return i18n.t('auth:rules.usernameChars');
  return null;
}

export function displayNameError(v: string): string | null {
  const d = v.trim();
  if (!d) return i18n.t('auth:rules.displayNameRequired');
  if (d.length > 40) return i18n.t('auth:rules.maxChars', { n: 40 });
  if (!DISPLAY_NAME_RE.test(d)) return i18n.t('auth:rules.displayNameChars');
  return null;
}

export type PasswordStrength = 'empty' | 'too_short' | 'contains_username' | 'ok' | 'good' | 'strong';

export interface PasswordAssessment {
  strength: PasswordStrength;
  /** 0 à 3 (segments remplis de l'indicateur). */
  score: number;
  label: string;
  valid: boolean;
}

/**
 * Indicateur simple (NIST) : seule la longueur compte (≥ 12), pas de règle de composition.
 * Le refus des mots de passe courants est fait par le serveur (message affiché tel quel).
 */
export function assessPassword(password: string, username = ''): PasswordAssessment {
  const len = [...password].length;
  if (len === 0) return { strength: 'empty', score: 0, label: i18n.t('auth:rules.minChars', { n: PASSWORD_MIN }), valid: false };
  const u = normalizeUsername(username);
  if (u.length >= 3 && password.toLowerCase().includes(u)) {
    return { strength: 'contains_username', score: 0, label: i18n.t('auth:rules.containsUsername'), valid: false };
  }
  if (len < PASSWORD_MIN) {
    const missing = PASSWORD_MIN - len;
    return {
      strength: 'too_short',
      score: 0,
      label: i18n.t('auth:rules.tooShort', { count: missing }),
      valid: false,
    };
  }
  if (len > PASSWORD_MAX) return { strength: 'too_short', score: 0, label: i18n.t('auth:rules.maxChars', { n: PASSWORD_MAX }), valid: false };
  if (len < 16) return { strength: 'ok', score: 1, label: i18n.t('auth:rules.passwordOk'), valid: true };
  if (len < 20) return { strength: 'good', score: 2, label: i18n.t('auth:rules.passwordGood'), valid: true };
  return { strength: 'strong', score: 3, label: i18n.t('auth:rules.passwordStrong'), valid: true };
}

/** Code TOTP : uniquement les chiffres, 6 au maximum (gère le collage « 123 456 »). */
export const normalizeOtp = (v: string): string => v.replace(/\D/g, '').slice(0, 6);

/** Code de secours `XXXX-XXXX` (base32) : majuscules, tiret inséré automatiquement. */
export function normalizeRecoveryCode(v: string): string {
  const raw = v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  return raw.length > 4 ? `${raw.slice(0, 4)}-${raw.slice(4)}` : raw;
}

export const isCompleteRecoveryCode = (v: string): boolean => /^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(v);

/** Secret TOTP base32 groupé par 4 pour la saisie manuelle (« ABCD EFGH … »). */
export function groupSecret(secret: string): string {
  return (secret.replace(/\s+/g, '').toUpperCase().match(/.{1,4}/g) ?? []).join(' ');
}

/** Contenu du fichier .txt des codes de secours. */
export function recoveryCodesText(codes: string[], username: string | null, date: Date = new Date()): string {
  const when = new Intl.DateTimeFormat(getFormatLocale(), { dateStyle: 'long', timeStyle: 'short', timeZone: userTimeZone() }).format(date);
  return [
    i18n.t('auth:recoveryFile.title'),
    username ? i18n.t('auth:recoveryFile.account', { username }) : null,
    i18n.t('auth:recoveryFile.generated', { date: when }),
    '',
    i18n.t('auth:recoveryFile.line1'),
    i18n.t('auth:recoveryFile.line2'),
    '',
    ...codes.map((c, i) => `${String(i + 1).padStart(2, ' ')}. ${c}`),
    '',
  ]
    .filter((l): l is string => l !== null)
    .join('\n');
}

/** Télécharge un texte ou un JSON (Blob + lien `download`, compatible Safari iOS ≥ 13). */
export function downloadFile(filename: string, content: string, type = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Copie dans le presse-papiers ; `false` si refusé (contexte non sécurisé, permission). */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // repli ci-dessous
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

function safeSession(): Storage | null {
  try {
    return typeof sessionStorage !== 'undefined' ? sessionStorage : null;
  } catch {
    return null;
  }
}

/**
 * Lit le jeton dans le fragment (`#jeton`, jamais envoyé au serveur ni dans le Referer), le retire de l'URL
 * (`history.replaceState`) et le garde pour l'onglet (sessionStorage) afin de survivre à un rechargement.
 * Idempotent (double rendu de React StrictMode).
 */
export function takeTokenFromHash(path: string, storageKey: string): string | null {
  if (typeof window === 'undefined') return null;
  const raw = window.location.hash.replace(/^#/, '').trim();
  const store = safeSession();
  if (raw) {
    let token = raw;
    try {
      token = decodeURIComponent(raw);
    } catch {
      // jeton laissé tel quel
    }
    window.history.replaceState(window.history.state, '', path);
    if (store) store.setItem(storageKey, token);
    else return token;
  }
  return store?.getItem(storageKey) ?? null;
}

export function forgetToken(storageKey: string): void {
  safeSession()?.removeItem(storageKey);
}
