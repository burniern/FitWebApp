import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import i18n from '../../i18n';
import type { ISODate, Meal } from '@shared/types';
import { useBatchLibrary, useBatchSlots, useLogSlot, useSkipSlot, type PlannedSlot } from '../../api/batch';
import { errorMessage } from '../../api/client';
import { formatGrams, formatKcal } from '../../lib/format';
import { mealLabelOf } from '../../lib/batch';
import { toMealLabel } from '../../lib/nutrition';
import { useToast } from '../Toast';
import { Card } from '../Card';
import { IconCheck } from '../icons';

/** Créneaux du plan de batch cooking pour un jour (statut « prévu » uniquement) + titres des recettes. */
export function usePlannedSlots(date: ISODate) {
  const slots = useBatchSlots(date);
  const planned = (slots.data ?? []).filter((s) => s.status === 'planned');
  const needTitles = planned.some((s) => !s.recipe_title);
  const library = useBatchLibrary(needTitles);
  const titleOf = (s: PlannedSlot): string =>
    s.recipe_title || library.data?.find((r) => r.id === s.batch_recipe_id)?.title || i18n.t('batch:planned.fallbackTitle');
  return { planned, titleOf };
}

/** Actions « J'ai mangé ça » / « Ignorer » avec messages. */
function useSlotActions() {
  const { t } = useTranslation('batch');
  const toast = useToast();
  const log = useLogSlot();
  const skip = useSkipSlot();
  const onError = (e: unknown) => toast.show(errorMessage(e), { variant: 'error' });
  return {
    log: (s: PlannedSlot, title: string) =>
      log.mutate(s, {
        onSuccess: () => toast.show(t('planned.added', { title, meal: toMealLabel(s.meal) }), { variant: 'success' }),
        onError,
      }),
    skip: (s: PlannedSlot) => skip.mutate(s, { onError }),
    busyId: (log.isPending ? log.variables?.id : undefined) ?? (skip.isPending ? skip.variables?.id : undefined),
  };
}

function PlannedRow({
  slot,
  title,
  showMeal,
  actions,
}: {
  slot: PlannedSlot;
  title: string;
  showMeal?: boolean;
  actions: ReturnType<typeof useSlotActions>;
}) {
  const { t } = useTranslation('batch');
  const busy = actions.busyId === slot.id;
  return (
    <li
      data-testid="planned-slot"
      className="mx-2 my-2 rounded-xl border border-dashed border-accent/50 bg-accent/5 px-3 py-2"
    >
      <div className="flex items-start gap-2">
        <span className="mt-0.5 shrink-0 rounded-full bg-accent/15 px-2 py-0.5 text-xs font-semibold text-accent">{t('planned.badge')}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{title}</span>
          <span className="block text-sm tabular-nums text-muted">
            {showMeal ? `${mealLabelOf(slot.meal)} · ` : ''}
            {formatGrams(slot.portion_g, 0)} · {formatKcal(slot.nutrition.kcal)} · {t('planned.proteinShort', { value: formatGrams(slot.nutrition.protein_g, 0) })}
          </span>
        </span>
      </div>
      <div className="mt-2 flex gap-2">
        <button
          type="button"
          data-testid="planned-log"
          disabled={busy}
          onClick={() => actions.log(slot, title)}
          aria-label={t('planned.ateAria', { title })}
          className="inline-flex min-h-touch flex-1 items-center justify-center gap-1.5 rounded-xl bg-accent-fill px-3 font-semibold text-on-accent active:bg-accent-fill/80 disabled:opacity-60"
        >
          <IconCheck size={20} /> {t('planned.ate')}
        </button>
        <button
          type="button"
          data-testid="planned-skip"
          disabled={busy}
          onClick={() => actions.skip(slot)}
          aria-label={t('planned.skipAria', { title })}
          className="min-h-touch rounded-xl border border-border px-4 font-semibold text-muted active:bg-surface2 disabled:opacity-60"
        >
          {t('planned.skip')}
        </button>
      </div>
    </li>
  );
}

/** Dans une section de repas du journal. */
export function PlannedMealSlots({ slots, titleOf }: { slots: PlannedSlot[]; titleOf: (s: PlannedSlot) => string }) {
  const { t } = useTranslation('batch');
  const actions = useSlotActions();
  if (slots.length === 0) return null;
  return (
    <ul className="border-t border-divider" aria-label={t('planned.listAria')}>
      {slots.map((s) => (
        <PlannedRow key={s.id} slot={s} title={titleOf(s)} actions={actions} />
      ))}
    </ul>
  );
}

/** Tableau de bord : « Prévu aujourd'hui » (masqué s'il n'y a rien). */
export function PlannedTodayCard({ date }: { date: ISODate }) {
  const { planned, titleOf } = usePlannedSlots(date);
  const { t } = useTranslation('batch');
  const actions = useSlotActions();
  if (planned.length === 0) return null;
  return (
    <Card
      title={t('planned.todayTitle')}
      action={
        <Link to="/nutrition/batch" className="-my-2 inline-flex min-h-touch items-center text-sm font-semibold text-accent">
          {t('planned.batchLink')}
        </Link>
      }
      data-testid="dash-planned"
    >
      <ul aria-label={t('planned.todayListAria')} className="-mx-4 -my-2">
        {planned.map((s) => (
          <PlannedRow key={s.id} slot={s} title={titleOf(s)} showMeal actions={actions} />
        ))}
      </ul>
    </Card>
  );
}

export const plannedForMeal = (slots: PlannedSlot[], meal: Meal) => slots.filter((s) => s.meal === meal);
