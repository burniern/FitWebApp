import { useTranslation } from 'react-i18next';
import type { DayTotals, NutritionTargets } from '@shared/types';
import { formatQuantityValue } from '../../lib/format';
import { displayUnit } from '../../lib/units';
import { kcalRemaining } from './logic';
import { Card } from '../Card';
import { MacroBar } from '../MacroBar';
import { ProgressRing } from '../ProgressRing';

interface CaloriesCardProps {
  totals: DayTotals;
  targets: NutritionTargets;
  /**
   * Phase 18 : énergie d'activité estimée ajoutée à l'objectif affiché, seulement si l'utilisateur l'a choisi
   * (préférence `activity_to_target`, désactivée par défaut). L'objectif enregistré n'est jamais modifié.
   */
  activityKcal?: number;
}

/** Anneau « kcal restantes » + barres macros et fibres (énergie en kcal ou kJ selon les préférences). */
export function CaloriesCard({ totals, targets: base, activityKcal = 0 }: CaloriesCardProps) {
  const { t } = useTranslation(['today', 'common']);
  const bonus = Math.max(0, Math.round(activityKcal));
  const targets = bonus > 0 ? { ...base, kcal: base.kcal + bonus } : base;
  const remaining = kcalRemaining(totals.kcal, targets.kcal);
  const over = remaining < 0;
  const unit = displayUnit('energy');
  const energy = (kcal: number) => formatQuantityValue('energy', kcal, 0);
  return (
    <Card>
      <div className="flex flex-col items-center">
        <ProgressRing
          value={totals.kcal}
          max={targets.kcal}
          size={216}
          strokeWidth={16}
          ariaLabel={
            over
              ? t('calories.ariaOver', { value: energy(-remaining), unit })
              : t('calories.ariaRemaining', { value: energy(remaining), unit, target: energy(targets.kcal) })
          }
        >
          <span
            className={`text-[min(3rem,22cqi)] font-bold leading-none tabular-nums ${over ? 'text-danger' : 'text-text'}`}
            data-testid="dash-kcal-remaining"
          >
            {over ? `+${energy(-remaining)}` : energy(remaining)}
          </span>
          <span className={`mt-1 text-sm ${over ? 'font-semibold text-danger' : 'text-muted'}`}>
            {over ? t('calories.over', { unit }) : t('calories.remaining', { unit })}
          </span>
          <span className="mt-0.5 text-xs tabular-nums text-muted">{t('calories.ofTarget', { target: energy(targets.kcal) })}</span>
        </ProgressRing>
        {bonus > 0 && (
          <p className="mt-2 text-center text-sm tabular-nums text-muted" data-testid="dash-activity-bonus">
            {t('calories.activityBonus', { value: energy(bonus), unit })}
          </p>
        )}
        <dl className="mt-4 grid w-full grid-cols-[repeat(auto-fit,minmax(min(9rem,100%),1fr))] gap-2 text-center">
          <div className="rounded-xl bg-surface2 px-3 py-2">
            <dt className="text-xs text-muted">{t('calories.consumed')}</dt>
            <dd className="text-lg font-semibold tabular-nums">
              <span data-testid="dash-kcal-consumed">{energy(totals.kcal)}</span>&nbsp;{unit}
            </dd>
          </div>
          <div className="rounded-xl bg-surface2 px-3 py-2">
            <dt className="text-xs text-muted">{t('calories.target')}</dt>
            <dd className="text-lg font-semibold tabular-nums">
              <span data-testid="targets-kcal">{energy(targets.kcal)}</span>&nbsp;{unit}
            </dd>
          </div>
        </dl>
      </div>
      <div className="mt-5 flex flex-col gap-3">
        <div data-testid="dash-macro-protein">
          <MacroBar label={t('common:macros.protein')} value={totals.protein_g} target={targets.protein_g} tone="protein" />
        </div>
        <div data-testid="dash-macro-carbs">
          <MacroBar label={t('common:macros.carbs')} value={totals.carbs_g} target={targets.carbs_g} tone="carbs" />
        </div>
        <div data-testid="dash-macro-fat">
          <MacroBar label={t('common:macros.fat')} value={totals.fat_g} target={targets.fat_g} tone="fat" />
        </div>
        <div data-testid="dash-macro-fiber">
          <MacroBar label={t('common:macros.fiber')} value={totals.fiber_g ?? 0} target={targets.fiber_g} tone="fiber" />
        </div>
      </div>
    </Card>
  );
}
