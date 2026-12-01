/**
 * Règles et mises en forme des comptes (docs/SECURITE.md §2–3), côté client.
 * Le serveur reste seul juge : ces fonctions servent à guider la saisie.
 */

export const USERNAME_RULES = '3 à 32 caractères : lettres minuscules sans accent, chiffres, point, tiret ou tiret bas.';
export const DISPLAY_NAME_RULES = '1 à 40 caractères : lettres, chiffres, espaces et - _ . \'';
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

const USERNAME_RE = /^[a-z0-9._-]{3,32}$/;
const DISPLAY_NAME_RE = /^[\p{L}\p{M}\p{N} _.'’-]{1,40}$/u;

/** Normalise la saisie du nom d'utilisateur (minuscules, sans espaces). */
export const normalizeUsername = (v: string): string => v.trim().toLowerCase().replace(/\s+/g, '');

export function usernameError(v: string): string | null {
  const u = normalizeUsername(v);
  if (!u) return 'Choisissez un nom d’utilisateur.';
  if (u.length < 3) return 'Au moins 3 caractères.';
  if (u.length > 32) return '32 caractères au maximum.';
  if (!USERNAME_RE.test(u)) return 'Caractères autorisés : a–z, 0–9, point, tiret et tiret bas.';
  return null;
}

export function displayNameError(v: string): string | null {
  const d = v.trim();
  if (!d) return 'Indiquez un nom affiché.';
  if (d.length > 40) return '40 caractères au maximum.';
  if (!DISPLAY_NAME_RE.test(d)) return 'Caractères autorisés : lettres, chiffres, espaces et - _ . \'';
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
  if (len === 0) return { strength: 'empty', score: 0, label: `Au moins ${PASSWORD_MIN} caractères.`, valid: false };
  const u = normalizeUsername(username);
  if (u.length >= 3 && password.toLowerCase().includes(u)) {
    return { strength: 'contains_username', score: 0, label: 'Ne doit pas contenir votre nom d’utilisateur.', valid: false };
  }
  if (len < PASSWORD_MIN) {
    const missing = PASSWORD_MIN - len;
    return {
      strength: 'too_short',
      score: 0,
      label: `Trop court : encore ${missing} caractère${missing > 1 ? 's' : ''}.`,
      valid: false,
    };
  }
  if (len > PASSWORD_MAX) return { strength: 'too_short', score: 0, label: `${PASSWORD_MAX} caractères au maximum.`, valid: false };
  if (len < 16) return { strength: 'ok', score: 1, label: 'Correct. Une phrase plus longue est encore mieux.', valid: true };
  if (len < 20) return { strength: 'good', score: 2, label: 'Bon mot de passe.', valid: true };
  return { strength: 'strong', score: 3, label: 'Excellent mot de passe.', valid: true };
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
  const when = new Intl.DateTimeFormat('fr-CH', { dateStyle: 'long', timeStyle: 'short' }).format(date);
  return [
    'FitWebApp — codes de secours',
    username ? `Compte : ${username}` : null,
    `Générés le ${when}`,
    '',
    'Chaque code ne peut être utilisé qu’une seule fois, à la place du code de',
    'l’application d’authentification. Conservez-les en lieu sûr.',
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
