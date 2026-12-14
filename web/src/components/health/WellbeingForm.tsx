import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { WellbeingDay, WellbeingDayInput } from '@shared/types';
import { errorMessage } from '../../api/client';
import { useSaveWellbeingDay, useWellbeing } from '../../api/health';
import { addDaysISO, formatDate, todayISO } from '../../lib/format';
import { inBounds, sleepFromInputs } from '../../lib/health';
import { Button } from '../Button';
import { Card } from '../Card';
import { NumberField } from '../NumberField';
import { SegmentedControl } from '../SegmentedControl';
import { useToast } from '../Toast';
import { ScaleButtons } from './ScaleButtons';

interface Draft {
  sleepH: number | null;
  sleepM: number | null;
  sleep_quality: number | null;
  steps: number | null;
  energy: number | null;
  mood: number | null;
  resting_hr: number | null;
}

const toDraft = (d: WellbeingDay | undefined): Draft => ({
  sleepH: d?.sleep_min != null ? Math.floor(d.sleep_min / 60) : null,
  sleepM: d?.sleep_min != null ? d.sleep_min % 60 : null,
  sleep_quality: d?.sleep_quality ?? null,
  steps: d?.steps ?? null,
  energy: d?.energy ?? null,
  mood: d?.mood ?? null,
  resting_hr: d?.resting_hr ?? null,
});

/**
 * Saisie rapide du bien-être (aujourd'hui ou hier) : sommeil, qualité, pas, énergie, humeur et, si activée,
 * fréquence cardiaque au repos. Un seul enregistrement par jour : la saisie remplace les valeurs du jour.
 */
export function WellbeingForm({ vitals }: { vitals: boolean }) {
  const { t } = useTranslation('health');
  const toast = useToast();
  const today = todayISO();
  const [which, setWhich] = useState<'today' | 'yesterday'>('today');
  const date = which === 'today' ? today : addDaysISO(today, -1);
  const days = useWellbeing(addDaysISO(today, -1), today);
  const existing = days.data?.find((d) => d.date === date);
  const [draft, setDraft] = useState<Draft>(() => toDraft(existing));
  const save = useSaveWellbeingDay();
  const [error, setError] = useState<string | null>(null);
  const existingKey = JSON.stringify(existing ?? null);
  // Valeurs du serveur (ou changement de jour) → brouillon resynchronisé.
  useEffect(() => setDraft(toDraft((JSON.parse(existingKey) as WellbeingDay | null) ?? undefined)), [existingKey, date]);

  const patch = (p: Partial<Draft>) => setDraft((d) => ({ ...d, ...p }));

  const submit = () => {
    const sleep = sleepFromInputs(draft.sleepH, draft.sleepM);
    if (Number.isNaN(sleep) || (draft.sleepM !== null && (draft.sleepM < 0 || draft.sleepM > 59))) return setError(t('form.sleepInvalid'));
    if (!inBounds('steps', draft.steps)) return setError(t('form.stepsInvalid'));
    if (vitals && !inBounds('resting_hr', draft.resting_hr)) return setError(t('form.hrInvalid'));
    setError(null);
    const input: WellbeingDayInput = {
      date,
      sleep_min: sleep,
      sleep_quality: draft.sleep_quality,
      steps: draft.steps === null ? null : Math.round(draft.steps),
      energy: draft.energy,
      mood: draft.mood,
      ...(vitals ? { resting_hr: draft.resting_hr === null ? null : Math.round(draft.resting_hr) } : {}),
    };
    save.mutate(input, {
      onSuccess: () => toast.show(t('form.saved', { date: formatDate(date) }), { variant: 'success' }),
      onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
    });
  };

  return (
    <Card title={t('form.title')} data-testid="wellbeing-form">
      <div className="flex flex-col gap-5">
        <SegmentedControl
          kind="radio"
          ariaLabel={t('form.dayLabel')}
          options={[
            { value: 'today', label: t('form.today') },
            { value: 'yesterday', label: t('form.yesterday') },
          ]}
          value={which}
          onChange={setWhich}
          testIdPrefix="wellbeing-day"
        />

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-semibold">{t('fields.sleep_min')}</legend>
          <div className="grid grid-cols-2 gap-3">
            <NumberField
              label={t('form.hours')}
              value={draft.sleepH}
              onChange={(sleepH) => patch({ sleepH })}
              integer
              unit={t('units.h')}
              data-testid="wellbeing-sleep-h"
            />
            <NumberField
              label={t('form.minutes')}
              value={draft.sleepM}
              onChange={(sleepM) => patch({ sleepM })}
              integer
              unit={t('units.min')}
              data-testid="wellbeing-sleep-m"
            />
          </div>
        </fieldset>

        <ScaleButtons field="sleep_quality" value={draft.sleep_quality} onChange={(sleep_quality) => patch({ sleep_quality })} />
        <ScaleButtons field="energy" value={draft.energy} onChange={(energy) => patch({ energy })} />
        <ScaleButtons field="mood" value={draft.mood} onChange={(mood) => patch({ mood })} />

        <NumberField
          label={t('fields.steps')}
          value={draft.steps}
          onChange={(steps) => patch({ steps })}
          integer
          decimals={0}
          unit={t('units.stepsUnit')}
          data-testid="wellbeing-steps"
        />

        {vitals && (
          <NumberField
            label={t('fields.resting_hr')}
            value={draft.resting_hr}
            onChange={(resting_hr) => patch({ resting_hr })}
            integer
            decimals={0}
            unit={t('units.bpmUnit')}
            data-testid="wellbeing-hr"
          />
        )}

        {error && (
          <p role="alert" className="text-sm font-medium text-danger">
            {error}
          </p>
        )}
        <Button size="lg" block loading={save.isPending} onClick={submit} data-testid="wellbeing-save">
          {t('form.save')}
        </Button>
      </div>
    </Card>
  );
}
