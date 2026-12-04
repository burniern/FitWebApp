import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import i18n from '../../i18n';
import type { ISODate, Meal, MealKey } from '@shared/types';
import { useBatchLibrary, useBatchSlots, useLogSlot, useSkipSlot, type PlannedSlot } from '../../api/batch';
import { errorMessage } from '../../api/client';
import { formatGrams, formatKcal } from '../../lib/format';
import { formatFoodMass, mealLabelOf } from '../../lib/batch';
import { useMealLabel } from '../../lib/meals';
import { toMealLabel } from '../../lib/nutrition';
import { useToast } from '../Toast';
import { Card } from '../Card';
import { ResponsiveDialog } from '../ResponsiveDialog';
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
    /** `meal` : autre repas que celui prévu (prises supplémentaires des préférences comprises). */
    log: (s: PlannedSlot, title: string, meal: MealKey = s.meal) =>
      log.mutate(
        { ...s, logMeal: meal },
        {
          onSuccess: () => toast.show(t('planned.added', { title, meal: toMealLabel(meal) }), { variant: 'success' }),
          onError,
        },
      ),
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
  const [choosing, setChoosing] = useState(false);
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
            {formatFoodMass(slot.portion_g)} · {formatKcal(slot.nutrition.kcal)} · {t('planned.proteinShort', { value: formatGrams(slot.nutrition.protein_g, 0) })}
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
      <button
        type="button"
        data-testid="planned-other-meal"
        disabled={busy}
        onClick={() => setChoosing(true)}
        aria-label={t('planned.otherMealAria', { title })}
        className="mt-1 inline-flex min-h-touch w-full items-center justify-center rounded-xl px-3 text-sm font-semibold text-accent active:bg-accent/10 disabled:opacity-60"
      >
        {t('planned.otherMeal')}
      </button>
      <ResponsiveDialog open={choosing} onClose={() => setChoosing(false)} title={t('planned.chooseMealTitle')}>
        <MealChoice
          current={slot.meal}
          onPick={(meal) => {
            setChoosing(false);
            actions.log(slot, title, meal);
          }}
        />
      </ResponsiveDialog>
    </li>
  );
}

/** Liste des repas du journal (activés, prises supplémentaires comprises) pour noter le plat ailleurs. */
function MealChoice({ current, onPick }: { current: MealKey; onPick: (meal: MealKey) => void }) {
  const { t } = useTranslation('batch');
  const mealName = useMealLabel();
  return (
    <div className="flex flex-col gap-2 px-4 pb-4">
      <p className="text-sm text-muted">{t('planned.chooseMealText')}</p>
      <ul className="flex flex-col gap-2">
        {mealName.journal([current]).map((m) => (
          <li key={m.key}>
            <button
              type="button"
              data-testid={`planned-meal-${m.key}`}
              onClick={() => onPick(m.key)}
              className="flex min-h-touch-lg w-full items-center justify-between gap-2 break-words rounded-xl border border-border bg-surface2 px-4 text-start font-semibold active:bg-border/40"
            >
              <span className="min-w-0">{m.label}</span>
              {m.key === current && <span className="shrink-0 text-sm font-normal text-muted">{t('planned.plannedMeal')}</span>}
            </button>
          </li>
        ))}
      </ul>
    </div>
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
