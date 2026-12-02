/**
 * Capacité IA par utilisateur (phase 10, docs/LANCEMENT_PUBLIC.md) : l'IA est un bonus, jamais un passage obligé.
 * Fonctions pures : visibilité d'une fonction IA, quota restant, message positif si indisponible.
 * Textes regroupés ici pour faciliter l'extraction i18n (phase 11).
 */
import type { AiFeature, AiFeatureStatus, MeResponse } from '@shared/types';
import { isApiError } from '../api/client';
import { formatDate } from './format';

const nf = new Intl.NumberFormat('fr-CH');

/**
 * - `loading` : capacité encore inconnue (session en cours de chargement) → rien n'est affiché ;
 * - `hidden` : fonction désactivée par l'administrateur ou non configurée → masquée ;
 * - `unavailable` : visible mais désactivée, avec un message positif et des alternatives ;
 * - `available` : utilisable.
 */
export type AiVisibility = 'loading' | 'hidden' | 'unavailable' | 'available';

export function aiVisibility(status: AiFeatureStatus | null | undefined): AiVisibility {
  if (!status) return 'loading';
  if (status.available === true) return 'available';
  if (status.reason === 'quota' || status.reason === 'budget' || status.reason === 'email_unverified') return 'unavailable';
  return 'hidden';
}

/** Capacité d'une fonction dans la réponse `/api/auth/me` (null si absente). */
export function aiStatusOf(me: MeResponse | null | undefined, feature: AiFeature): AiFeatureStatus | null {
  return me?.ai_features?.[feature] ?? null;
}

export const aiLeft = (s: Pick<AiFeatureStatus, 'used' | 'limit'>): number => Math.max(0, s.limit - s.used);

const PERIOD_TEXT: Record<AiFeatureStatus['period'], string> = {
  day: 'aujourd’hui',
  week: 'cette semaine',
  month: 'ce mois-ci',
};

/** Date de renouvellement : « lundi 7 décembre ». */
export function formatResetDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return formatDate(d);
}

const TEXTS = {
  photo: {
    remaining: (n: number, period: string) =>
      n === 1 ? `1 analyse restante ${period}` : `${nf.format(n)} analyses restantes ${period}`,
    quota: (period: string, date: string) =>
      date ? `Plus d’analyses ${period}, renouvelées le ${date}.` : `Plus d’analyses ${period}.`,
    budget: 'L’assistant photo fait une pause ce mois-ci.',
  },
  program: {
    remaining: (n: number, period: string) =>
      n === 1 ? `1 programme restant ${period}` : `${nf.format(n)} programmes restants ${period}`,
    quota: (period: string, date: string) =>
      date ? `Plus de programmes ${period}, renouvelés le ${date}.` : `Plus de programmes ${period}.`,
    budget: 'L’assistant programmes fait une pause ce mois-ci.',
  },
  emailUnverified: 'Vérifiez votre e-mail pour utiliser l’assistant.',
  generic: 'L’assistant n’est pas disponible pour le moment.',
} as const;

/** « 2 analyses restantes cette semaine » (null si la fonction n'est pas utilisable). */
export function aiRemainingText(feature: AiFeature, status: AiFeatureStatus | null | undefined): string | null {
  if (!status || !status.available || !Number.isFinite(status.limit)) return null;
  return TEXTS[feature].remaining(aiLeft(status), PERIOD_TEXT[status.period]);
}

/** Message positif expliquant pourquoi l'assistant n'est pas disponible (null si disponible ou masqué). */
export function aiUnavailableMessage(feature: AiFeature, status: AiFeatureStatus | null | undefined): string | null {
  if (aiVisibility(status) !== 'unavailable' || !status) return null;
  switch (status.reason) {
    case 'quota':
      return TEXTS[feature].quota(PERIOD_TEXT[status.period], formatResetDate(status.resets_at));
    case 'budget':
      return TEXTS[feature].budget;
    case 'email_unverified':
      return TEXTS.emailUnverified;
    default:
      return TEXTS.generic;
  }
}

/**
 * Message pour un refus 429 `AI_QUOTA` survenu pendant l'action (compteur en cache en retard d'un appel) :
 * même formulation que l'écran « indisponible ». Null pour les autres erreurs.
 */
export function aiQuotaErrorMessage(e: unknown, feature: AiFeature, status: AiFeatureStatus | null | undefined): string | null {
  if (!isApiError(e) || e.code !== 'AI_QUOTA' || e.status !== 429) return null;
  if (status && Number.isFinite(status.limit)) {
    return TEXTS[feature].quota(PERIOD_TEXT[status.period], formatResetDate(status.resets_at));
  }
  return TEXTS.generic;
}

/** Ligne discrète pour les non-donateurs. */
export const SUPPORTER_HINT = 'Les personnes qui soutiennent l’app ont plus d’analyses.';
