import { useEffect, useState } from 'react';
import type { WeightEntry } from '@shared/types';
import { errorMessage } from '../../api/client';
import { useAddWeight } from '../../api/hooks';
import { formatDate, formatKg, todayISO } from '../../lib/format';
import { BottomSheet } from '../BottomSheet';
import { Button } from '../Button';
import { Input } from '../Input';
import { NumberField } from '../NumberField';
import { useToast } from '../Toast';

interface WeightSheetProps {
  open: boolean;
  onClose: () => void;
  /** Pesées existantes (pour pré-remplir et signaler un remplacement). */
  weights?: ReadonlyArray<WeightEntry>;
}

/** Feuille « Ajouter une pesée » : date (aujourd'hui par défaut), poids, note. */
export function WeightSheet({ open, onClose, weights = [] }: WeightSheetProps) {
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
    if (!date) e.date = 'Choisissez une date.';
    else if (date > todayISO()) e.date = 'La date ne peut pas être dans le futur.';
    if (weight === null) e.weight = 'Indiquez votre poids.';
    else if (weight < 30 || weight > 300) e.weight = 'Le poids doit être compris entre 30 et 300 kg.';
    setErrors(e);
    if (Object.keys(e).length > 0 || weight === null) return;
    add.mutate(
      { date, weight_kg: Math.round(weight * 100) / 100, note: note.trim() || null },
      {
        onSuccess: () => {
          toast.show(`Pesée enregistrée : ${formatKg(weight)}`, { variant: 'success' });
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
      title="Ajouter une pesée"
      footer={
        <div className="pb-3">
          <Button size="lg" block loading={add.isPending} onClick={submit} data-testid="weight-save">
            Enregistrer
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
        <NumberField
          label="Poids"
          unit="kg"
          decimals={2}
          value={weight}
          onChange={setWeight}
          error={errors.weight}
          placeholder="72,5"
          autoFocus
          data-testid="weight-input"
        />
        <Input
          label="Date"
          type="date"
          max={todayISO()}
          value={date}
          onChange={(ev) => setDate(ev.target.value)}
          error={errors.date}
          hint={existing ? `Remplacera la pesée du ${formatDate(date)} (${formatKg(existing.weight_kg)}).` : undefined}
          data-testid="weight-date"
        />
        <Input
          label="Note (facultatif)"
          value={note}
          maxLength={200}
          onChange={(ev) => setNote(ev.target.value)}
          placeholder="Ex. après le sport"
          data-testid="weight-note"
        />
      </form>
    </BottomSheet>
  );
}
