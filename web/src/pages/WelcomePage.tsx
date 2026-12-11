import { usePreferences } from '../lib/preferences';
import { EssentialDisplayFields } from '../components/profile/DisplayPreferences';
import { useSavePreferences } from '../api/preferences';
import { useTranslation } from 'react-i18next';
import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import type { MeResponse } from '@shared/types';
import { errorMessage } from '../api/client';
import { queryKeys, useProfilePreview, useSaveProfile } from '../api/hooks';
import { Button, Card, ErrorState, Spinner, TargetsSummary, useToast } from '../components';
import { IconBack } from '../components/icons';
import { ActivityField, BodyFields, GoalField, SexBirthFields } from '../components/profile/ProfileFields';
import { PreviewExplain } from '../components/profile/PreviewExplain';
import i18n from '../i18n';
import { formatQuantity } from '../lib/format';
import {
  draftToInput,
  EMPTY_DRAFT,
  GOAL_OPTIONS,
  hasErrors,
  labelOf,
  validateActivity,
  validateBody,
  validateGoal,
  validateSexBirth,
  type DraftErrors,
  type ProfileDraft,
} from '../lib/profile';

type StepKey = 'about' | 'body' | 'activity' | 'goal';
const STEPS: ReadonlyArray<{ key: StepKey; validate: (d: ProfileDraft) => DraftErrors }> = [
  { key: 'about', validate: (d) => validateSexBirth(d) },
  { key: 'body', validate: validateBody },
  { key: 'activity', validate: validateActivity },
  { key: 'goal', validate: validateGoal },
];
const SUMMARY_STEP = STEPS.length;

/** Assistant de configuration du profil (4 étapes + récapitulatif). */
export function WelcomePage() {
  const { t } = useTranslation(['profile', 'common']);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [step, setStep] = useState(0);
  const [draft, setDraft] = useState<ProfileDraft>(EMPTY_DRAFT);
  const [showErrors, setShowErrors] = useState(false);
  const save = useSaveProfile();

  const input = step === SUMMARY_STEP ? draftToInput(draft) : null;
  const preview = useProfilePreview(input);

  const current = STEPS[step];
  const errors: DraftErrors = current && showErrors ? current.validate(draft) : {};

  const onChange = (patch: Partial<ProfileDraft>) => setDraft((d) => ({ ...d, ...patch }));

  const next = () => {
    if (!current) return;
    if (hasErrors(current.validate(draft))) {
      setShowErrors(true);
      return;
    }
    setShowErrors(false);
    setStep((s) => s + 1);
    window.scrollTo?.(0, 0);
  };
  const back = () => {
    setShowErrors(false);
    setStep((s) => Math.max(0, s - 1));
  };

  const finish = () => {
    if (!input) return;
    save.mutate(
      { ...input, targets_mode: 'auto' },
      {
        onSuccess: () => {
          // Évite un aller-retour vers /bienvenue avant le rafraîchissement de la session.
          qc.setQueryData<MeResponse | null>(queryKeys.me, (m) => (m ? { ...m, onboarded: true } : m));
          toast.show(t('welcome.saved'), { variant: 'success' });
          // Phase 22 : visite guidée courte (si jamais vue), passable à tout moment.
          navigate('/', { replace: true, state: { tour: true } });
        },
        onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
      },
    );
  };

  let body: ReactNode;
  const fieldProps = { draft, errors, onChange };
  switch (step) {
    case 0:
      body = (
        <div className="flex flex-col gap-6">
          <OnboardingDisplay />
          <SexBirthFields {...fieldProps} />
        </div>
      );
      break;
    case 1:
      body = <BodyFields {...fieldProps} />;
      break;
    case 2:
      body = <ActivityField {...fieldProps} />;
      break;
    case 3:
      body = <GoalField {...fieldProps} />;
      break;
    default:
      body = <Summary preview={preview} draft={draft} />;
  }

  const progress = ((step + 1) / (STEPS.length + 1)) * 100;
  const title = current ? t(`welcome.steps.${current.key}.title`) : t('welcome.summaryTitle');
  const subtitle = current ? t(`welcome.steps.${current.key}.subtitle`) : t('welcome.summarySubtitle');

  return (
    <main className="mx-auto flex min-h-[100dvh] max-w-lg flex-col px-4">
      <header className="pt-4">
        <div className="mb-2 flex items-center justify-between text-sm text-muted">
          <span>{current ? t('welcome.step', { n: step + 1, total: STEPS.length }) : t('welcome.summary')}</span>
          <span className="font-semibold text-accent">{t('welcome.badge')}</span>
        </div>
        <div
          className="h-1.5 overflow-hidden rounded-full bg-surface2"
          role="progressbar"
          aria-label={t('welcome.progress')}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress)}
        >
          <div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${progress}%` }} />
        </div>
        <h1 className="mt-6 text-3xl font-bold tracking-tight">{title}</h1>
        <p className="mt-1 text-muted">{subtitle}</p>
      </header>

      <div className="flex-1 py-6">{body}</div>

      <footer className="sticky bottom-0 -mx-4 flex gap-3 border-t border-divider bg-bg/95 px-4 pt-3 backdrop-blur" style={{ paddingBottom: 'calc(var(--safe-bottom) + 12px)' }}>
        {step > 0 && (
          <Button variant="secondary" size="lg" onClick={back} icon={<IconBack size={20} />} data-testid="onb-back">
            {t('common:actions.back')}
          </Button>
        )}
        {step < SUMMARY_STEP ? (
          <Button size="lg" block onClick={next} data-testid="onb-next">
            {t('common:actions.next')}
          </Button>
        ) : (
          <Button
            size="lg"
            block
            onClick={finish}
            loading={save.isPending}
            disabled={!preview.data || !input}
            data-testid="onb-finish"
          >
            {t('welcome.finish')}
          </Button>
        )}
      </footer>
    </main>
  );
}

/** Étape 1 : langue, thème et confort, appliqués et enregistrés tout de suite. */
function OnboardingDisplay() {
  const { t } = useTranslation('profile');
  const prefs = usePreferences();
  const save = useSavePreferences();
  return (
    <section className="rounded-2xl border border-divider bg-surface p-4" data-testid="onb-display">
      <h2 className="text-base font-semibold">{t('onboardingDisplay.title')}</h2>
      <p className="mb-4 text-sm text-muted">{t('onboardingDisplay.hint')}</p>
      <EssentialDisplayFields prefs={prefs} onChange={(patch) => save.mutate(patch)} />
    </section>
  );
}

function Summary({ preview, draft }: { preview: ReturnType<typeof useProfilePreview>; draft: ProfileDraft }) {
  const { t } = useTranslation('profile');
  if (preview.isPending) {
    return (
      <div className="flex justify-center py-16 text-accent">
        <Spinner size={36} label={t('welcome.computing')} />
      </div>
    );
  }
  if (preview.isError || !preview.data) {
    return <ErrorState title={t('goals.previewError')} error={preview.error} onRetry={() => void preview.refetch()} />;
  }
  const p = preview.data;
  return (
    <div className="flex flex-col gap-4">
      <Card title={t('welcome.daily')}>
        <TargetsSummary targets={p.targets} kcalTestId="onb-summary-kcal" />
      </Card>
      <p className="text-sm text-muted">
        {labelOf(GOAL_OPTIONS, draft.goal ?? 'maintain')}
        {draft.goal && draft.goal !== 'maintain' ? ` — ${i18n.t('profile:options.perWeek', { value: formatQuantity('weight', draft.weekly_rate_kg, 2) })}` : ''}
        {' · '}
        {t('page.years', { count: p.age })}
      </p>
      <PreviewExplain preview={p} />
    </div>
  );
}
