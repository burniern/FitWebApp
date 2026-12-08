import { useTranslation } from 'react-i18next';
import type { CyclingPlan, CyclingSettings, NutritionTargets } from '@shared/types';
import { CYCLING_MAX_GAP_KCAL, CYCLING_MIN_KCAL, MAX_TRAINING_DAYS, MIN_TRAINING_DAYS, cyclingPlan, trainingDaysPerWeek } from '@shared/cycling';
import { formatKcal, formatNumber } from '../../lib/format';
import { SegmentedControl } from '../SegmentedControl';
import { Switch } from '../Switch';
import { UnitInput } from '../UnitInput';

interface CyclingFieldsProps {
  settings: CyclingSettings;
  onChange: (patch: Partial<CyclingSettings>) => void;
  /** Objectifs de base (calculés ou saisis dans le formulaire), null si incomplets. */
  base: NutritionTargets | null;
  /** Jours par semaine du programme suivi, null sans programme. */
  programDays: number | null;
}

const DAY_OPTIONS = Array.from({ length: MAX_TRAINING_DAYS - MIN_TRAINING_DAYS + 1 }, (_, i) => String(MIN_TRAINING_DAYS + i));

/**
 * Profil › Objectifs : objectifs différents les jours d'entraînement et les jours de repos (phase 18). Aperçu en
 * direct (shared/cycling.ts) : objectifs des deux types de jours et moyenne de la semaine, égale à l'objectif.
 */
export function CyclingFields({ settings, onChange, base, programDays }: CyclingFieldsProps) {
  const { t } = useTranslation(['today', 'common']);
  const days = trainingDaysPerWeek(settings, programDays);
  const plan = base ? cyclingPlan(base, settings, days) : null;
  const usesProgram = settings.training_days_source === 'program' && programDays !== null;
  return (
    <div className="flex flex-col gap-4" data-testid="cycling-fields">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold" id="cycling-toggle-label">
            {t('goals.cycling.toggle')}
          </p>
          <p className="text-sm text-muted">{t('goals.cycling.explain')}</p>
        </div>
        <Switch
          checked={settings.enabled}
          onChange={(enabled) => onChange({ enabled })}
          label={t('goals.cycling.toggle')}
          data-testid="cycling-enabled"
        />
      </div>

      {settings.enabled && (
        <>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-semibold">{t('goals.cycling.gap')}</legend>
            <SegmentedControl
              ariaLabel={t('goals.cycling.gap')}
              kind="radio"
              options={(['preset', 'custom'] as const).map((value) => ({ value, label: t(`goals.cycling.gapModes.${value}`) }))}
              value={settings.gap_mode}
              onChange={(gap_mode) => onChange({ gap_mode })}
              testIdPrefix="cycling-gap"
            />
            {settings.gap_mode === 'custom' && (
              <UnitInput
                quantity="energy"
                decimals={0}
                label={t('goals.cycling.gapLabel')}
                value={settings.gap_kcal}
                onChange={(v) => onChange({ gap_kcal: Math.min(CYCLING_MAX_GAP_KCAL, Math.max(0, Math.round(v ?? 0))) })}
                data-testid="cycling-gap-kcal"
              />
            )}
          </fieldset>

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-semibold">{t('goals.cycling.split')}</legend>
            <SegmentedControl
              ariaLabel={t('goals.cycling.split')}
              kind="radio"
              options={(['carbs', 'proportional'] as const).map((value) => ({ value, label: t(`goals.cycling.splits.${value}`) }))}
              value={settings.split}
              onChange={(split) => onChange({ split })}
              testIdPrefix="cycling-split"
            />
            <p className="text-sm text-muted">{t('goals.cycling.splitHint')}</p>
          </fieldset>

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-semibold">{t('goals.cycling.daysTitle')}</legend>
            <SegmentedControl
              ariaLabel={t('goals.cycling.daysTitle')}
              kind="radio"
              options={(['program', 'manual'] as const).map((value) => ({ value, label: t(`goals.cycling.sources.${value}`) }))}
              value={settings.training_days_source}
              onChange={(training_days_source) => onChange({ training_days_source })}
              testIdPrefix="cycling-source"
            />
            {settings.training_days_source === 'program' && (
              <p className="text-sm text-muted" data-testid="cycling-program-days">
                {programDays !== null ? t('goals.cycling.programDays', { count: programDays }) : t('goals.cycling.noProgram')}
              </p>
            )}
            {!usesProgram && (
              <SegmentedControl
                ariaLabel={t('goals.cycling.daysPerWeek')}
                kind="radio"
                options={DAY_OPTIONS.map((value) => ({ value, label: value }))}
                value={String(settings.training_days_per_week)}
                onChange={(v) => onChange({ training_days_per_week: Number(v) })}
                testIdPrefix="cycling-days"
              />
            )}
          </fieldset>

          {plan ? <CyclingPreview plan={plan} /> : <p className="text-sm text-muted">{t('goals.cycling.needTargets')}</p>}
          <p className="text-sm text-muted">{t('goals.cycling.detection')}</p>
        </>
      )}
    </div>
  );
}

function CyclingPreview({ plan }: { plan: CyclingPlan }) {
  const { t } = useTranslation(['today', 'common']);
  const g = t('common:units.g');
  const tile = (kind: 'training' | 'rest') => {
    const x = plan[kind];
    return (
      <div className="rounded-xl bg-surface2 px-3 py-2" data-testid={`cycling-${kind}`}>
        <p className="text-xs text-muted">{t(`goals.cycling.${kind}`)}</p>
        <p className="text-xl font-semibold tabular-nums" data-testid={`cycling-${kind}-kcal`}>
          {formatKcal(x.kcal)}
        </p>
        <p className="text-xs tabular-nums text-muted">
          <span className="text-carbs">
            {t('common:macros.carbs')} {formatNumber(x.carbs_g, 0)}&nbsp;{g}
          </span>{' '}
          ·{' '}
          <span className="text-fat">
            {t('common:macros.fat')} {formatNumber(x.fat_g, 0)}&nbsp;{g}
          </span>
        </p>
      </div>
    );
  };
  return (
    <div className="flex flex-col gap-2" aria-live="polite">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(10rem,100%),1fr))] gap-2">
        {tile('training')}
        {tile('rest')}
      </div>
      <div className="rounded-xl border border-border px-3 py-2">
        <p className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="text-sm text-muted">{t('goals.cycling.average')}</span>
          <span className="text-lg font-semibold tabular-nums" data-testid="cycling-average-kcal">
            {formatKcal(plan.weekly_average_kcal)}
          </span>
        </p>
        <p className="text-xs text-muted">{t('goals.cycling.averageNote', { count: plan.training_days_per_week })}</p>
      </div>
      {plan.limited && (
        <p className="text-sm text-carbs" role="note" data-testid="cycling-limited">
          {t('goals.cycling.limited', { energy: formatKcal(CYCLING_MIN_KCAL) })}
        </p>
      )}
    </div>
  );
}
