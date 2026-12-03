import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { DiaryEntry, MealKey } from '@shared/types';
import { useAddEntries, useCreateMealFavorite } from '../../api/diary';
import { errorMessage } from '../../api/client';
import { BottomSheet, Button, Input, useToast } from '../../components';
import { addDaysISO, formatRelativeDay } from '../../lib/format';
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

/** Menu d'un repas : enregistrer en repas favori, copier vers une autre date / un autre repas. */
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
  const copy = useAddEntries();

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
      entries.map((e) => ({
        date: targetDate,
        meal: targetMeal,
        quantity_g: e.quantity_g,
        food_id: e.food_id,
        name: e.name,
        per100: e.per100,
        origin: e.origin,
      })),
      {
        onSuccess: (created) => {
          toast.show(
            t('menu.copied', {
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
          onChange={(e) => e.target.value && setTargetDate(e.target.value)}
          hint={formatRelativeDay(targetDate)}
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
