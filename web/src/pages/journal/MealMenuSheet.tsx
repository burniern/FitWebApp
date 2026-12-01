import { useState } from 'react';
import type { DiaryEntry, Meal } from '@shared/types';
import { useAddEntries, useCreateMealFavorite } from '../../api/diary';
import { errorMessage } from '../../api/client';
import { BottomSheet, Button, Input, useToast } from '../../components';
import { addDaysISO, formatRelativeDay } from '../../lib/format';
import { mealLabel } from '../../lib/nutrition';
import { MealPicker } from './EntrySheet';

interface MealMenuSheetProps {
  /** Repas concerné (null = fermé). */
  meal: Meal | null;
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

function MealMenu({ meal, date, entries, onClose }: { meal: Meal; date: string; entries: DiaryEntry[]; onClose: () => void }) {
  const toast = useToast();
  const [mode, setMode] = useState<Mode>('menu');
  const [name, setName] = useState(`${mealLabel(meal)} du ${formatRelativeDay(date).toLowerCase()}`);
  const [targetDate, setTargetDate] = useState(addDaysISO(date, 1));
  const [targetMeal, setTargetMeal] = useState<Meal>(meal);
  const createFav = useCreateMealFavorite();
  const copy = useAddEntries();

  if (entries.length === 0) {
    return <p className="pb-4 text-muted">Ce repas est vide : ajoutez d’abord des aliments.</p>;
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
          toast.show(`Repas favori « ${trimmed} » enregistré.`, { variant: 'success' });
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
            `${created.length} aliment${created.length > 1 ? 's' : ''} copié${created.length > 1 ? 's' : ''} (${mealLabel(targetMeal).toLowerCase()}, ${formatRelativeDay(targetDate).toLowerCase()}).`,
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
        <Input label="Nom du repas favori" value={name} onChange={(e) => setName(e.target.value)} maxLength={200} autoFocus />
        <p className="text-sm text-muted">
          {entries.length} aliment{entries.length > 1 ? 's' : ''} seront enregistrés avec leurs quantités.
        </p>
        {createFav.isError && (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(createFav.error)}
          </p>
        )}
        <Button size="lg" block onClick={saveFavorite} loading={createFav.isPending} disabled={!name.trim()}>
          Enregistrer le favori
        </Button>
      </div>
    );
  }

  if (mode === 'copy') {
    return (
      <div className="flex flex-col gap-4 pb-3">
        <Input
          label="Date"
          type="date"
          value={targetDate}
          onChange={(e) => e.target.value && setTargetDate(e.target.value)}
          hint={formatRelativeDay(targetDate)}
        />
        <MealPicker value={targetMeal} onChange={setTargetMeal} label="Repas de destination" />
        {copy.isError && (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(copy.error)}
          </p>
        )}
        <Button size="lg" block onClick={doCopy} loading={copy.isPending} data-testid="meal-copy-submit">
          Copier {entries.length} aliment{entries.length > 1 ? 's' : ''}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2 pb-3">
      <Button variant="secondary" block onClick={() => setMode('favorite')} data-testid="meal-save-favorite">
        Enregistrer ce repas en favori
      </Button>
      <Button variant="secondary" block onClick={() => setMode('copy')} data-testid="meal-copy">
        Copier vers…
      </Button>
    </div>
  );
}
