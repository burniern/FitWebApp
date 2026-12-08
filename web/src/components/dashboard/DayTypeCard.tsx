import { useTranslation } from 'react-i18next';
import type { DayPlan, DayType } from '@shared/types';
import { useSetDayType } from '../../api/cycling';
import { errorMessage } from '../../api/client';
import { cn } from '../../lib/cn';
import { formatKcal } from '../../lib/format';
import { Button } from '../Button';
import { IconTraining } from '../icons';
import { useToast } from '../Toast';

/**
 * Aujourd'hui (phase 18) : badge « Jour d'entraînement » / « Jour de repos » avec l'objectif du jour appliqué, et
 * bouton discret pour changer le type du jour (choix manuel prioritaire sur la détection ; revenir au type détecté
 * efface le choix). Affiché seulement si le réglage « objectifs différents » est activé.
 */
export function DayTypeCard({ plan }: { plan: DayPlan | undefined }) {
  const { t } = useTranslation('today');
  const setDayType = useSetDayType();
  const toast = useToast();
  if (!plan?.cycling || !plan.targets) return null;
  const training = plan.type === 'training';
  const next: DayType = training ? 'rest' : 'training';
  const onSwitch = () =>
    setDayType.mutate(
      { date: plan.date, type: next === plan.detected ? 'auto' : next },
      {
        onSuccess: () => toast.show(t('dayType.changed'), { variant: 'success' }),
        onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
      },
    );
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-2xl border border-divider bg-surface px-4 py-3"
      data-testid="day-type"
      data-day-type={plan.type}
    >
      <div className="flex min-w-0 items-center gap-3">
        <span
          className={cn(
            'inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full',
            training ? 'bg-accent-fill text-on-accent' : 'bg-surface2 text-muted',
          )}
          aria-hidden="true"
        >
          <IconTraining size={20} />
        </span>
        <div className="min-w-0">
          <p className="font-semibold" data-testid="day-type-label">
            {t(`dayType.${plan.type}`)}
          </p>
          <p className="text-sm text-muted" aria-live="polite">
            <span className="tabular-nums" data-testid="day-type-target">
              {t('dayType.target', { energy: formatKcal(plan.targets.kcal) })}
            </span>
            {' · '}
            {t(`dayType.source.${plan.source}`)}
          </p>
        </div>
      </div>
      <Button variant="secondary" loading={setDayType.isPending} onClick={onSwitch} data-testid="day-type-switch">
        {training ? t('dayType.toRest') : t('dayType.toTraining')}
      </Button>
    </div>
  );
}
