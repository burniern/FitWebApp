/**
 * Capacité IA par utilisateur (phase 10, docs/LANCEMENT_PUBLIC.md) : l'IA est un bonus, jamais un passage obligé.
 * Fonctions pures : visibilité d'une fonction IA, quota restant, message positif si indisponible.
 * Textes : espace de noms i18n `common:ai.*` (langue courante), nombres et dates selon la locale de l'utilisateur.
 */
import type { AiFeature, AiFeatureStatus, MeResponse } from '@shared/types';
import { isApiError } from '../api/client';
import i18n from '../i18n';
import { formatDate, formatNumber } from './format';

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

const periodText = (p: AiFeatureStatus['period']): string => i18n.t(`common:ai.period.${p}`);

/** Date de renouvellement : « lundi 7 décembre ». */
export function formatResetDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return formatDate(d);
}

const remainingText = (feature: AiFeature, n: number, period: string): string =>
  i18n.t(`common:ai.${feature}.remaining`, { count: n, n: formatNumber(n, 0), period });
const quotaText = (feature: AiFeature, period: string, date: string): string =>
  date ? i18n.t(`common:ai.${feature}.quota`, { period, date }) : i18n.t(`common:ai.${feature}.quotaNoDate`, { period });
const genericText = (): string => i18n.t('common:ai.generic');

/** « 2 analyses restantes cette semaine » (null si la fonction n'est pas utilisable). */
export function aiRemainingText(feature: AiFeature, status: AiFeatureStatus | null | undefined): string | null {
  if (!status || !status.available || !Number.isFinite(status.limit)) return null;
  return remainingText(feature, aiLeft(status), periodText(status.period));
}

/** Message positif expliquant pourquoi l'assistant n'est pas disponible (null si disponible ou masqué). */
export function aiUnavailableMessage(feature: AiFeature, status: AiFeatureStatus | null | undefined): string | null {
  if (aiVisibility(status) !== 'unavailable' || !status) return null;
  switch (status.reason) {
    case 'quota':
      return quotaText(feature, periodText(status.period), formatResetDate(status.resets_at));
    case 'budget':
      return i18n.t(`common:ai.${feature}.budget`);
    case 'email_unverified':
      return i18n.t('common:ai.emailUnverified');
    default:
      return genericText();
  }
}

/**
 * Message pour un refus 429 `AI_QUOTA` survenu pendant l'action (compteur en cache en retard d'un appel) :
 * même formulation que l'écran « indisponible ». Null pour les autres erreurs.
 */
export function aiQuotaErrorMessage(e: unknown, feature: AiFeature, status: AiFeatureStatus | null | undefined): string | null {
  if (!isApiError(e) || e.code !== 'AI_QUOTA' || e.status !== 429) return null;
  if (status && Number.isFinite(status.limit)) {
    return quotaText(feature, periodText(status.period), formatResetDate(status.resets_at));
  }
  return genericText();
}

/** Ligne discrète pour les non-donateurs (langue courante). */
export function supporterHint(): string {
  return i18n.t('common:ai.supporterHint');
}
