import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { DiaryEntry, MealKey } from '@shared/types';
import { useCreateMealFavorite } from '../../api/diary';
import { useCopyDiary } from '../../api/nutritionPlus';
import { COPY_MAX_FUTURE_DAYS } from '@shared/nutritionPlus';
import { errorMessage } from '../../api/client';
import { BottomSheet, Button, Input, useToast } from '../../components';
import { addDaysISO, formatRelativeDay, todayISO } from '../../lib/format';
import { mealLabel } from '../../lib/nutrition';
import { MealPicker } from './EntrySheet';

interface MealMenuSheetProps {
  /** Repas concerné (null = fermé). */
  meal: MealKey | null;
  date: string;
  entries: DiaryEntry[];
  onClose: () => void;
}

type Mode = 'menu' | 'favorite' | 'copy';

/** Dernière date cible d'une copie (J+7 dans le fuseau de l'utilisateur ; le serveur le vérifie aussi). */
export const maxCopyDate = (): string => addDaysISO(todayISO(), COPY_MAX_FUTURE_DAYS);

/** Menu d'un repas : enregistrer en repas favori, copier vers une autre date / un autre repas (copie serveur idempotente). */
export function MealMenuSheet({ meal, date, entries, onClose }: MealMenuSheetProps) {
  return (
    <BottomSheet open={meal !== null} onClose={onClose} title={meal ? mealLabel(meal) : ''}>
      {meal && <MealMenu key={`${meal}-${date}`} meal={meal} date={date} entries={entries} onClose={onClose} />}
    </BottomSheet>
  );
}

function MealMenu({ meal, date, entries, onClose }: { meal: MealKey; date: string; entries: DiaryEntry[]; onClose: () => void }) {
  const { t } = useTranslation('journal');
  const toast = useToast();
  const [mode, setMode] = useState<Mode>('menu');
  const [name, setName] = useState(() => t('menu.defaultName', { meal: mealLabel(meal), day: formatRelativeDay(date).toLowerCase() }));
  const [targetDate, setTargetDate] = useState(addDaysISO(date, 1));
  const [targetMeal, setTargetMeal] = useState<MealKey>(meal);
  const createFav = useCreateMealFavorite();
  const copy = useCopyDiary();

  if (entries.length === 0) {
    return <p className="pb-4 text-muted">{t('menu.empty')}</p>;
  }

  const saveFavorite = () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    createFav.mutate(
      {
        name: trimmed,
        meal,
        items: entries.map((e) => ({ food_id: e.food_id, name: e.name, quantity_g: e.quantity_g, per100: e.per100 })),
      },
      {
        onSuccess: () => {
          toast.show(t('menu.favoriteSaved', { name: trimmed }), { variant: 'success' });
          onClose();
        },
      },
    );
  };

  const doCopy = () => {
    copy.mutate(
      { from_date: date, from_meal: meal, to_date: targetDate, to_meal: targetMeal },
      {
        onSuccess: ({ created }) => {
          toast.show(
            t(created.length === 0 ? 'menu.alreadyCopied' : 'menu.copied', {
              count: created.length,
              meal: mealLabel(targetMeal),
              day: formatRelativeDay(targetDate).toLowerCase(),
            }),
            { variant: 'success' },
          );
          onClose();
        },
      },
    );
  };

  if (mode === 'favorite') {
    return (
      <div className="flex flex-col gap-4 pb-3">
        <Input label={t('menu.favoriteName')} value={name} onChange={(e) => setName(e.target.value)} maxLength={200} autoFocus />
        <p className="text-sm text-muted">{t('menu.favoriteItems', { count: entries.length })}</p>
        {createFav.isError && (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(createFav.error)}
          </p>
        )}
        <Button size="lg" block onClick={saveFavorite} loading={createFav.isPending} disabled={!name.trim()} data-testid="meal-favorite-submit">
          {t('menu.saveFavorite')}
        </Button>
      </div>
    );
  }

  if (mode === 'copy') {
    return (
      <div className="flex flex-col gap-4 pb-3">
        <Input
          label={t('menu.date')}
          type="date"
          value={targetDate}
          max={maxCopyDate()}
          onChange={(e) => e.target.value && setTargetDate(e.target.value)}
          hint={formatRelativeDay(targetDate)}
          data-testid="meal-copy-date"
        />
        <MealPicker value={targetMeal} onChange={setTargetMeal} label={t('menu.targetMeal')} />
        {copy.isError && (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(copy.error)}
          </p>
        )}
        <Button size="lg" block onClick={doCopy} loading={copy.isPending} data-testid="meal-copy-submit">
          {t('menu.copySubmit', { count: entries.length })}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2 pb-3">
      <Button variant="secondary" size="lg" block onClick={() => setMode('favorite')} data-testid="meal-save-favorite">
        {t('menu.toFavorite')}
      </Button>
      <Button variant="secondary" size="lg" block onClick={() => setMode('copy')} data-testid="meal-copy">
        {t('menu.copy')}
      </Button>
    </div>
  );
}

/** « Copier la journée vers… » : chaque aliment garde son repas ; l'eau n'est pas copiée. */
export function DayCopySheet({ open, date, count, onClose }: { open: boolean; date: string; count: number; onClose: () => void }) {
  const { t } = useTranslation('journal');
  return (
    <BottomSheet open={open} onClose={onClose} title={t('dayCopy.title')}>
      {open && <DayCopyForm key={date} date={date} count={count} onClose={onClose} />}
    </BottomSheet>
  );
}

function DayCopyForm({ date, count, onClose }: { date: string; count: number; onClose: () => void }) {
  const { t } = useTranslation('journal');
  const toast = useToast();
  const copy = useCopyDiary();
  const [targetDate, setTargetDate] = useState(addDaysISO(date, 1));
  if (count === 0) return <p className="pb-4 text-muted">{t('dayCopy.empty')}</p>;
  const doCopy = () =>
    copy.mutate(
      { from_date: date, to_date: targetDate },
      {
        onSuccess: ({ created }) => {
          toast.show(
            created.length === 0
              ? t('dayCopy.already')
              : t('dayCopy.copied', { count: created.length, day: formatRelativeDay(targetDate).toLowerCase() }),
            { variant: 'success' },
          );
          onClose();
        },
      },
    );
  return (
    <div className="flex flex-col gap-4 pb-3">
      <p className="text-sm text-muted">{t('dayCopy.hint')}</p>
      <Input
        label={t('menu.date')}
        type="date"
        value={targetDate}
        max={maxCopyDate()}
        onChange={(e) => e.target.value && setTargetDate(e.target.value)}
        hint={formatRelativeDay(targetDate)}
        data-testid="day-copy-date"
      />
      {copy.isError && (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(copy.error)}
        </p>
      )}
      <Button size="lg" block onClick={doCopy} loading={copy.isPending} data-testid="day-copy-submit">
        {t('dayCopy.submit', { count })}
      </Button>
    </div>
  );
}
