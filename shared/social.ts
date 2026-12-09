/**
 * Social (phase 22, docs/SOCIAL.md) : règles pures partagées par le serveur et le client.
 * TypeScript pur, sans dépendance.
 *
 * - Pseudo : distinct du nom d'utilisateur (identifiant de connexion) et de l'adresse e-mail, choisi par
 *   l'utilisateur, unique (insensible à la casse), 3 à 24 caractères ASCII (lettres, chiffres, « _ », « . », « - »),
 *   commençant par une lettre ou un chiffre, sans séparateurs doublés ni noms réservés. ASCII seulement : aucun
 *   homographe Unicode (« аlice » cyrillique) ni caractère invisible.
 * - Défis : mesures d'activité seulement (jamais le poids ni une donnée de santé), période de 1 à 92 jours.
 * - Classement : rang « compétition » (1, 1, 3) seulement si activé.
 */
import type { ChallengeMetric, ChallengeStatus, ShareCategory } from './types';

export const PSEUDO_MIN = 3;
export const PSEUDO_MAX = 24;
/** Taille maximale d'un groupe (membres + invitations en attente). */
export const GROUP_MAX_MEMBERS = 20;
export const GROUP_NAME_MAX = 40;
/** Groupes dont un utilisateur peut être membre. */
export const MAX_GROUPS_PER_USER = 20;
export const MAX_FRIENDS = 200;
export const CHALLENGE_TITLE_MAX = 60;
export const CHALLENGE_MAX_DAYS = 92;
/** Participants invités au plus dans un défi entre amis (créateur compris). */
export const CHALLENGE_MAX_PARTICIPANTS = 20;
/** Délai pendant lequel une demande refusée ne peut pas être renvoyée (anti-harcèlement). */
export const DECLINED_COOLDOWN_DAYS = 30;

export const CHALLENGE_METRICS: readonly ChallengeMetric[] = ['workouts', 'cardio_minutes', 'logged_days', 'active_days'];
/** Plafond de l'objectif selon la mesure (valeurs plausibles sur 92 jours). */
export const CHALLENGE_TARGET_MAX: Readonly<Record<ChallengeMetric, number>> = {
  workouts: 200,
  cardio_minutes: 20_000,
  logged_days: CHALLENGE_MAX_DAYS,
  active_days: CHALLENGE_MAX_DAYS,
};

export const SHARE_CATEGORIES: readonly ShareCategory[] = ['training', 'nutrition', 'weight', 'measurements'];

/** Pseudos réservés (forme canonique) : rôles, nom de l'application, termes trompeurs. */
export const RESERVED_PSEUDOS: ReadonlySet<string> = new Set([
  'admin',
  'administrateur',
  'administrator',
  'superadmin',
  'root',
  'system',
  'systeme',
  'support',
  'aide',
  'help',
  'moderateur',
  'moderator',
  'fitwebapp',
  'coach',
  'staff',
  'equipe',
  'team',
  'officiel',
  'official',
  'null',
  'undefined',
  'anonyme',
  'anonymous',
]);

const PSEUDO_RE = /^[A-Za-z0-9](?:[A-Za-z0-9]|[._-](?=[A-Za-z0-9]))*$/;

export type PseudoProblem = 'length' | 'characters' | 'reserved' | 'login';

/** Pseudo saisi, espaces de début et de fin retirés (aucune autre transformation : ce qui est affiché est saisi). */
export const cleanPseudo = (raw: string): string => raw.trim();

/** Forme canonique (unicité, recherche exacte) : minuscules ASCII. */
export const canonicalPseudo = (pseudo: string): string => cleanPseudo(pseudo).toLowerCase();

/**
 * Problème d'un pseudo, ou null s'il est valable. `login` : identique au nom d'utilisateur ou à l'adresse e-mail (ou
 * à sa partie locale) du compte, qui ne doivent jamais être exposés.
 */
export function pseudoProblem(raw: string, account?: { username?: string | null; email?: string | null }): PseudoProblem | null {
  const p = cleanPseudo(raw);
  if (p.length < PSEUDO_MIN || p.length > PSEUDO_MAX) return 'length';
  if (!PSEUDO_RE.test(p)) return 'characters';
  const c = p.toLowerCase();
  if (RESERVED_PSEUDOS.has(c.replace(/[._-]/g, ''))) return 'reserved';
  if (account) {
    const username = account.username?.toLowerCase();
    const email = account.email?.toLowerCase();
    if (username && c === username) return 'login';
    if (email && (c === email || c === email.split('@')[0])) return 'login';
  }
  return null;
}

// ───────────── Défis ─────────────

const DAY_MS = 86_400_000;
const dayNumber = (iso: string): number => Date.parse(`${iso}T00:00:00Z`) / DAY_MS;

/** Nombre de jours d'une période (bornes incluses). */
export const periodDays = (start: string, end: string): number => dayNumber(end) - dayNumber(start) + 1;

export type ChallengePeriodProblem = 'order' | 'too_long' | 'too_old' | 'too_far';

/**
 * Période d'un défi : fin ≥ début, 92 jours au plus, début au plus 7 jours dans le passé et au plus 92 jours dans
 * le futur (par rapport au jour local du créateur).
 */
export function challengePeriodProblem(start: string, end: string, today: string): ChallengePeriodProblem | null {
  if (dayNumber(end) < dayNumber(start)) return 'order';
  if (periodDays(start, end) > CHALLENGE_MAX_DAYS) return 'too_long';
  if (dayNumber(start) < dayNumber(today) - 7) return 'too_old';
  if (dayNumber(start) > dayNumber(today) + CHALLENGE_MAX_DAYS) return 'too_far';
  return null;
}

export function challengeStatus(start: string, end: string, today: string): ChallengeStatus {
  if (today < start) return 'upcoming';
  if (today > end) return 'finished';
  return 'running';
}

/** Rang « compétition » (valeurs égales → même rang, le suivant saute) ; ordre décroissant. */
export function competitionRanks(values: readonly number[]): number[] {
  const sorted = [...values].sort((a, b) => b - a);
  return values.map((v) => sorted.indexOf(v) + 1);
}

// ───────────── Activité d'un participant (valeur d'une mesure) ─────────────

/** Activité d'un utilisateur dans une période, en dates locales (fuseau de l'utilisateur). */
export interface ActivityInput {
  /** Dates locales des séances de musculation terminées (une entrée par séance). */
  workoutDates: readonly string[];
  /** Séances de cardio : date locale et durée en secondes. */
  cardio: ReadonlyArray<{ date: string; duration_s: number }>;
  /** Dates locales ayant au moins une entrée de journal alimentaire. */
  loggedDates: readonly string[];
}

/** Valeur d'une mesure de défi sur [start, end] (bornes incluses). */
export function challengeValue(metric: ChallengeMetric, a: ActivityInput, start: string, end: string): number {
  const inRange = (d: string) => d >= start && d <= end;
  switch (metric) {
    case 'workouts':
      return a.workoutDates.filter(inRange).length + a.cardio.filter((c) => inRange(c.date)).length;
    case 'cardio_minutes':
      return Math.floor(a.cardio.filter((c) => inRange(c.date)).reduce((s, c) => s + c.duration_s, 0) / 60);
    case 'logged_days':
      return new Set(a.loggedDates.filter(inRange)).size;
    case 'active_days':
      return new Set([...a.workoutDates, ...a.cardio.map((c) => c.date)].filter(inRange)).size;
  }
}
