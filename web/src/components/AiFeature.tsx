import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { AiFeature, AiFeatureStatus } from '@shared/types';
import { useMe } from '../api/hooks';
import { aiRemainingText, aiStatusOf, aiUnavailableMessage, aiVisibility, type AiVisibility } from '../lib/ai';
import { cn } from '../lib/cn';
import { IconSparkle } from './icons';
import { useTranslation } from 'react-i18next';

export interface AiFeatureState {
  status: AiFeatureStatus | null;
  visibility: AiVisibility;
  /** Vrai uniquement si la capacité est connue ET disponible (jamais pendant le chargement). */
  available: boolean;
  /** Message positif quand la fonction est visible mais indisponible. */
  message: string | null;
  /** « 2 analyses restantes cette semaine » (affiché avant l'action). */
  remaining: string | null;
  /** Palier gratuit : afficher la ligne « soutenir l'app ». */
  showSupporterHint: boolean;
}

/** Capacité IA de l'utilisateur pour une fonction (`me.ai_features`) : remplace `health.aiEnabled`. */
export function useAiFeature(feature: AiFeature): AiFeatureState {
  const me = useMe();
  const status = aiStatusOf(me.data, feature);
  const visibility = aiVisibility(status);
  return {
    status,
    visibility,
    available: visibility === 'available',
    message: aiUnavailableMessage(feature, status),
    remaining: aiRemainingText(feature, status),
    showSupporterHint: status !== null && status.tier === 'free' && visibility !== 'hidden',
  };
}

/** Alternative sans IA proposée à la place de l'assistant. */
export interface AiAlternative {
  kind: string;
  label: string;
  icon?: ReactNode;
  /** Lien interne, ou action (changement d'onglet). */
  to?: string;
  onSelect?: () => void;
}

/** Ligne discrète « Les personnes qui soutiennent l'app ont plus d'analyses. En savoir plus ». */
export function SupporterHint({ className }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <p className={cn('text-center text-sm text-muted', className)} data-testid="ai-supporter-hint">
      {t('ai.supporterHint')}{' '}
      <Link to="/soutenir" className="inline-flex min-h-touch items-center font-semibold text-accent underline-offset-2">
        {t('actions.learnMore')}
      </Link>
    </p>
  );
}

/** Quota restant, affiché avant l'action. */
export function AiRemainingNote({ state, className }: { state: AiFeatureState; className?: string }) {
  if (!state.remaining) return null;
  return (
    <div className={cn('flex flex-col items-center', className)}>
      <p className="text-center text-sm text-muted" data-testid="ai-remaining">
        <IconSparkle size={16} className="me-1 inline-block align-[-2px] text-accent" />
        {state.remaining}
      </p>
      {state.showSupporterHint && <SupporterHint />}
    </div>
  );
}

const ALT_CLASS =
  'inline-flex min-h-touch-lg w-full items-center justify-center gap-2 rounded-xl border border-border bg-surface2 px-4 text-base font-semibold text-text active:bg-border';

/** Assistant indisponible : message positif + accès direct aux alternatives (aucun bouton mort). */
export function AiUnavailablePanel({
  state,
  alternatives,
  intro,
}: {
  state: AiFeatureState;
  alternatives: AiAlternative[];
  intro?: string;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-divider bg-surface p-4" data-testid="ai-unavailable" role="status">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-surface2 text-accent">
          <IconSparkle size={20} />
        </span>
        <div className="min-w-0">
          <p className="font-semibold">{state.message}</p>
          <p className="mt-0.5 text-sm text-muted">{intro ?? t('ai.othersWork')}</p>
        </div>
      </div>
      <div className="flex flex-col gap-2">
        {alternatives.map((a) =>
          a.to ? (
            <Link key={a.kind} to={a.to} className={ALT_CLASS} data-testid={`ai-alternative-${a.kind}`}>
              {a.icon}
              {a.label}
            </Link>
          ) : (
            <button key={a.kind} type="button" onClick={a.onSelect} className={ALT_CLASS} data-testid={`ai-alternative-${a.kind}`}>
              {a.icon}
              {a.label}
            </button>
          ),
        )}
      </div>
      {state.status?.reason === 'email_unverified' ? (
        <Link to="/inscription/e-mail" className="inline-flex min-h-touch items-center justify-center text-sm font-semibold text-accent">
          {t('ai.resendVerification')}
        </Link>
      ) : (
        state.showSupporterHint && state.status?.reason === 'quota' && <SupporterHint />
      )}
    </div>
  );
}
