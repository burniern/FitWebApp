import { useEffect, useState } from 'react';
import type { WeightEntry } from '@shared/types';
import { errorMessage } from '../../api/client';
import { useAddWeight } from '../../api/hooks';
import { useTranslation } from 'react-i18next';
import { formatDate, formatKg, todayISO } from '../../lib/format';
import { UnitInput } from '../UnitInput';
import { BottomSheet } from '../BottomSheet';
import { Button } from '../Button';
import { Input } from '../Input';
import { useToast } from '../Toast';

interface WeightSheetProps {
  open: boolean;
  onClose: () => void;
  /** Pesées existantes (pour pré-remplir et signaler un remplacement). */
  weights?: ReadonlyArray<WeightEntry>;
}

/** Feuille « Ajouter une pesée » : date (aujourd'hui par défaut), poids, note. */
export function WeightSheet({ open, onClose, weights = [] }: WeightSheetProps) {
  const { t } = useTranslation(['progress', 'common']);
  const toast = useToast();
  const add = useAddWeight();
  const [date, setDate] = useState(todayISO());
  const [weight, setWeight] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<{ date?: string; weight?: string }>({});

  useEffect(() => {
    if (!open) return;
    setDate(todayISO());
    setWeight(weights[0]?.weight_kg ?? null);
    setNote('');
    setErrors({});
    // Réinitialisation à l'ouverture uniquement.
  }, [open]);

  const existing = weights.find((w) => w.date === date);

  const submit = () => {
    const e: typeof errors = {};
    if (!date) e.date = t('weightSheet.errors.date');
    else if (date > todayISO()) e.date = t('weightSheet.errors.future');
    if (weight === null) e.weight = t('weightSheet.errors.weight');
    else if (weight < 30 || weight > 300) e.weight = t('weightSheet.errors.range', { min: formatKg(30, 0), max: formatKg(300, 0) });
    setErrors(e);
    if (Object.keys(e).length > 0 || weight === null) return;
    add.mutate(
      { date, weight_kg: Math.round(weight * 100) / 100, note: note.trim() || null },
      {
        onSuccess: () => {
          toast.show(t('weightSheet.saved', { weight: formatKg(weight) }), { variant: 'success' });
          onClose();
        },
        onError: (err) => toast.show(errorMessage(err), { variant: 'error' }),
      },
    );
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={t('weightSheet.title')}
      footer={
        <div className="pb-3">
          <Button size="lg" block loading={add.isPending} onClick={submit} data-testid="weight-save">
            {t('common:actions.save')}
          </Button>
        </div>
      }
    >
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(ev) => {
          ev.preventDefault();
          submit();
        }}
      >
        <UnitInput
          quantity="weight"
          label={t('weightSheet.weight')}
          decimals={2}
          value={weight}
          onChange={setWeight}
          error={errors.weight}
          placeholder={t('weightSheet.weightPlaceholder')}
          autoFocus
          data-testid="weight-input"
        />
        <Input
          label={t('weightSheet.date')}
          type="date"
          max={todayISO()}
          value={date}
          onChange={(ev) => setDate(ev.target.value)}
          error={errors.date}
          hint={existing ? t('weightSheet.replaces', { date: formatDate(date), weight: formatKg(existing.weight_kg) }) : undefined}
          data-testid="weight-date"
        />
        <Input
          label={t('weightSheet.note')}
          value={note}
          maxLength={200}
          onChange={(ev) => setNote(ev.target.value)}
          placeholder={t('weightSheet.notePlaceholder')}
          data-testid="weight-note"
        />
      </form>
    </BottomSheet>
  );
}
