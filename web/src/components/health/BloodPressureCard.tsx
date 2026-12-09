import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { BloodPressureEntry } from '@shared/types';
import { errorMessage } from '../../api/client';
import { useAddBloodPressure, useDeleteBloodPressure } from '../../api/health';
import { formatDateTime } from '../../lib/datetime';
import { todayISO } from '../../lib/format';
import { inBounds, localInputToIso, nowTime } from '../../lib/health';
import { Button } from '../Button';
import { Card } from '../Card';
import { ConfirmSheet } from '../ConfirmSheet';
import { Input } from '../Input';
import { NumberField } from '../NumberField';
import { useToast } from '../Toast';
import { IconTrash } from '../icons';

/** Saisie de la tension (plusieurs mesures par jour) et dernières mesures. Aucune interprétation des valeurs. */
export function BloodPressureCard({ readings }: { readings: BloodPressureEntry[] }) {
  const { t } = useTranslation(['health', 'common']);
  const toast = useToast();
  const add = useAddBloodPressure();
  const del = useDeleteBloodPressure();
  const [date, setDate] = useState(() => todayISO());
  const [time, setTime] = useState(() => nowTime());
  const [sys, setSys] = useState<number | null>(null);
  const [dia, setDia] = useState<number | null>(null);
  const [pulse, setPulse] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<BloodPressureEntry | null>(null);

  const submit = () => {
    const at = localInputToIso(date, time);
    if (!at || new Date(at).getTime() > Date.now() + 5 * 60_000) return setError(t('bp.dateInvalid'));
    if (sys === null || dia === null || !inBounds('systolic', sys) || !inBounds('diastolic', dia)) return setError(t('bp.valuesInvalid'));
    if (dia >= sys) return setError(t('bp.diastolicBelow'));
    if (!inBounds('pulse', pulse)) return setError(t('form.hrInvalid'));
    setError(null);
    add.mutate(
      { measured_at: at, systolic: Math.round(sys), diastolic: Math.round(dia), pulse: pulse === null ? null : Math.round(pulse) },
      {
        onSuccess: () => {
          toast.show(t('bp.saved'), { variant: 'success' });
          setSys(null);
          setDia(null);
          setPulse(null);
          setTime(nowTime());
        },
        onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
      },
    );
  };

  const recent = [...readings].sort((a, b) => b.measured_at.localeCompare(a.measured_at)).slice(0, 10);

  return (
    <Card title={t('bp.title')} data-testid="bp-card">
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3">
          <Input label={t('bp.date')} type="date" value={date} max={todayISO()} onChange={(e) => setDate(e.target.value)} data-testid="bp-date" />
          <Input label={t('bp.time')} type="time" value={time} onChange={(e) => setTime(e.target.value)} data-testid="bp-time" />
          <NumberField label={t('fields.systolic')} value={sys} onChange={setSys} integer decimals={0} unit={t('units.mmHgUnit')} data-testid="bp-sys" />
          <NumberField label={t('fields.diastolic')} value={dia} onChange={setDia} integer decimals={0} unit={t('units.mmHgUnit')} data-testid="bp-dia" />
          <NumberField
            label={t('fields.pulse')}
            hint={t('bp.optional')}
            value={pulse}
            onChange={setPulse}
            integer
            decimals={0}
            unit={t('units.bpmUnit')}
            data-testid="bp-pulse"
            className="col-span-2"
          />
        </div>
        {error && (
          <p role="alert" className="text-sm font-medium text-danger">
            {error}
          </p>
        )}
        <Button size="lg" block loading={add.isPending} onClick={submit} data-testid="bp-save">
          {t('bp.add')}
        </Button>

        {recent.length > 0 && (
          <div>
            <h3 className="mb-1 text-sm font-semibold text-muted">{t('bp.recent')}</h3>
            <ul className="divide-y divide-divider" data-testid="bp-list">
              {recent.map((r) => (
                <li key={r.id} className="flex min-h-touch-lg items-center gap-3">
                  <span className="min-w-0 flex-1 text-sm text-muted">{formatDateTime(r.measured_at)}</span>
                  <span className="text-lg font-semibold tabular-nums">
                    {r.systolic}/{r.diastolic}
                  </span>
                  {r.pulse !== null && <span className="text-sm tabular-nums text-muted">{t('units.bpm', { value: r.pulse })}</span>}
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t('bp.deleteAria', { when: formatDateTime(r.measured_at) })}
                    onClick={() => setToDelete(r)}
                    className="text-muted"
                  >
                    <IconTrash size={20} />
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      <ConfirmSheet
        open={toDelete !== null}
        title={t('bp.confirmTitle')}
        message={toDelete ? t('bp.confirmText', { value: `${toDelete.systolic}/${toDelete.diastolic}`, when: formatDateTime(toDelete.measured_at) }) : undefined}
        loading={del.isPending}
        onClose={() => setToDelete(null)}
        onConfirm={() => {
          if (!toDelete) return;
          del.mutate(toDelete.id, {
            onSuccess: () => {
              toast.show(t('bp.deleted'));
              setToDelete(null);
            },
            onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
          });
        }}
      />
    </Card>
  );
}
