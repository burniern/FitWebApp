import { formatCm } from '../../lib/format';
import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import type { MeasurementInput } from '@shared/types';
import { errorMessage } from '../../api/client';
import { useAddMeasurement } from '../../api/hooks';
import { MEASUREMENT_FIELDS, measurementLabel, type MeasurementKey } from '../../lib/body';
import { todayISO } from '../../lib/format';
import { BottomSheet } from '../BottomSheet';
import { Button } from '../Button';
import { Input } from '../Input';
import { NumberField } from '../NumberField';
import { UnitInput } from '../UnitInput';
import { useToast } from '../Toast';

type Values = Record<MeasurementKey, number | null>;
const EMPTY: Values = {
  waist_cm: null,
  hips_cm: null,
  chest_cm: null,
  arm_cm: null,
  thigh_cm: null,
  neck_cm: null,
  body_fat_pct: null,
};

/** Feuille de saisie des mensurations (cm) et de la masse grasse (%). */
export function MeasurementSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation(['progress', 'common']);
  const toast = useToast();
  const add = useAddMeasurement();
  const [date, setDate] = useState(todayISO());
  const [values, setValues] = useState<Values>(EMPTY);
  const [errors, setErrors] = useState<Partial<Record<MeasurementKey | 'date' | 'form', string>>>({});

  useEffect(() => {
    if (!open) return;
    setDate(todayISO());
    setValues(EMPTY);
    setErrors({});
  }, [open]);

  const submit = () => {
    const e: typeof errors = {};
    if (!date) e.date = t('measureSheet.errors.date');
    else if (date > todayISO()) e.date = t('measureSheet.errors.future');
    for (const f of MEASUREMENT_FIELDS) {
      const v = values[f.key];
      if (v === null) continue;
      if (f.unit === '%' && (v < 2 || v > 70)) e[f.key] = t('measureSheet.errors.pct');
      if (f.unit === 'cm' && (v < 10 || v > 300)) e[f.key] = t('measureSheet.errors.cm', { min: formatCm(10, 0), max: formatCm(300, 0) });
    }
    if (MEASUREMENT_FIELDS.every((f) => values[f.key] === null)) e.form = t('measureSheet.errors.form');
    setErrors(e);
    if (Object.keys(e).length > 0) return;
    const input: MeasurementInput = { date, ...values };
    add.mutate(input, {
      onSuccess: () => {
        toast.show(t('measureSheet.saved'), { variant: 'success' });
        onClose();
      },
      onError: (err) => toast.show(errorMessage(err), { variant: 'error' }),
    });
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={t('measureSheet.title')}
      footer={
        <div className="pb-3">
          <Button size="lg" block loading={add.isPending} onClick={submit} data-testid="measure-save">
            {t('common:actions.save')}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <Input
          label={t('measureSheet.date')}
          type="date"
          max={todayISO()}
          value={date}
          onChange={(ev) => setDate(ev.target.value)}
          error={errors.date}
          data-testid="measure-date"
        />
        <div className="grid grid-cols-2 gap-3">
          {MEASUREMENT_FIELDS.map((f) =>
            f.unit === 'cm' ? (
              <UnitInput
                key={f.key}
                quantity="length"
                label={measurementLabel(f.key)}
                value={values[f.key]}
                onChange={(v) => setValues((s) => ({ ...s, [f.key]: v }))}
                error={errors[f.key]}
                data-testid={`measure-${f.key}`}
              />
            ) : (
              <NumberField
                key={f.key}
                label={measurementLabel(f.key)}
                unit={f.unit}
                decimals={1}
                value={values[f.key]}
                onChange={(v) => setValues((s) => ({ ...s, [f.key]: v }))}
                error={errors[f.key]}
                data-testid={`measure-${f.key}`}
              />
            ),
          )}
        </div>
        {errors.form && (
          <p role="alert" className="text-sm text-danger">
            {errors.form}
          </p>
        )}
        <p className="text-sm text-muted">{t('measureSheet.tip')}</p>
      </div>
    </BottomSheet>
  );
}
