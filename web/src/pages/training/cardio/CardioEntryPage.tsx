import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import type { CardioActivity, CardioSession, CardioSessionInput } from '@shared/types';
import { DISTANCE_ACTIVITIES, ELEVATION_ACTIVITIES, MAX_CARDIO_DURATION_S } from '@shared/cardio';
import { invalidateCardio, useCardioSession } from '../../../api/cardio';
import { Button, Card, ConfirmSheet, ErrorState, Input, NumberField, PageHeader, UnitInput, useToast, useWideLayout } from '../../../components';
import { IconTrash } from '../../../components/icons';
import { userTimeZone } from '../../../lib/datetime';
import {
  CARDIO_ORDER,
  activityLabel,
  cardioStore,
  formatCardioRate,
  getStopwatch,
  localCardioSession,
  rateLabel,
  splitDuration,
  stopwatch,
  stopwatchElapsed,
  useCardioStore,
  zonedParts,
  zonedToIso,
} from '../../../lib/cardio';
import { formatKcal, formatList } from '../../../lib/format';
import { ChipGroup, LoadingBlock, STICKY_BOTTOM, TextArea } from '../hub/ui';

export const CARDIO_PATH = '/entrainement/cardio';

interface Draft {
  activity: CardioActivity;
  date: string;
  time: string;
  h: number | null;
  min: number | null;
  s: number | null;
  distance_m: number | null;
  elevation_m: number | null;
  avg_hr: number | null;
  rpe: number | null;
  notes: string;
}

function draftOf(session: Pick<CardioSession, 'activity' | 'started_at' | 'duration_s' | 'distance_m' | 'elevation_m' | 'avg_hr' | 'rpe' | 'notes'>): Draft {
  const { date, time } = zonedParts(session.started_at, userTimeZone());
  const d = splitDuration(session.duration_s);
  return {
    activity: session.activity,
    date,
    time,
    h: d.h || null,
    min: d.min || (d.h ? 0 : null),
    s: d.s || null,
    distance_m: session.distance_m,
    elevation_m: session.elevation_m,
    avg_hr: session.avg_hr,
    rpe: session.rpe,
    notes: session.notes ?? '',
  };
}

function emptyDraft(): Draft {
  // Saisie après coup : par défaut, une activité qui se termine maintenant (heure de début ajustable).
  const { date, time } = zonedParts(new Date(), userTimeZone());
  return { activity: 'run', date, time, h: null, min: null, s: null, distance_m: null, elevation_m: null, avg_hr: null, rpe: null, notes: '' };
}

const durationOf = (d: Draft): number => (d.h ?? 0) * 3600 + (d.min ?? 0) * 60 + (d.s ?? 0);

const RPE = Array.from({ length: 10 }, (_, i) => String(i + 1)) as ReadonlyArray<string>;

/**
 * `/entrainement/cardio/nouveau` (saisie rapide : activité, durée, distance ; « Plus d'options » : date, heure,
 * dénivelé, fréquence cardiaque, effort, remarques) et `/entrainement/cardio/:id` (modification, suppression).
 * Enregistrement via la file hors ligne : fonctionne sans réseau, synchronisé ensuite.
 */
export function CardioEntryPage() {
  const { id: routeId } = useParams<{ id: string }>();
  const editing = routeId !== undefined;
  const pending = useCardioStore().pending.find((p) => p.id === routeId) ?? null;
  const remote = useCardioSession(editing && !pending ? routeId : null);
  const existing = pending ?? remote.data ?? null;
  const { t } = useTranslation(['training', 'common']);
  useWideLayout();

  if (editing && !existing) {
    return (
      <>
        <PageHeader title={t('cardio.editTitle')} back />
        {remote.isError ? <ErrorState error={remote.error} onRetry={() => void remote.refetch()} /> : <LoadingBlock />}
      </>
    );
  }
  return <CardioForm key={existing?.id ?? 'new'} existing={existing} />;
}

function CardioForm({ existing }: { existing: CardioSession | null }) {
  const { t } = useTranslation(['training', 'common']);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [params] = useSearchParams();
  const fromStopwatch = !existing && params.get('chrono') === '1';
  const [draft, setDraft] = useState<Draft>(() => {
    if (existing) return draftOf(existing);
    const sw = fromStopwatch ? getStopwatch() : null;
    if (sw) {
      return { ...emptyDraft(), ...draftOf({ activity: sw.activity, started_at: sw.started_at, duration_s: Math.max(1, stopwatchElapsed(sw)), distance_m: null, elevation_m: null, avg_hr: null, rpe: null, notes: null }) };
    }
    return emptyDraft();
  });
  const [more, setMore] = useState(() => Boolean(existing && (existing.elevation_m || existing.avg_hr || existing.rpe || existing.notes)));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const id = useMemo(() => existing?.id ?? crypto.randomUUID(), [existing]);

  // Le chronomètre arrêté ne doit plus tourner pendant la saisie.
  useEffect(() => {
    if (fromStopwatch) stopwatch.pause();
  }, [fromStopwatch]);

  const set = (patch: Partial<Draft>) => {
    setError(null);
    setDraft((d) => ({ ...d, ...patch }));
  };
  const duration = durationOf(draft);
  const rate = duration > 0 ? formatCardioRate(draft.activity, draft.distance_m, duration) : null;
  const showDistance = DISTANCE_ACTIVITIES.has(draft.activity);
  const showElevation = ELEVATION_ACTIVITIES.has(draft.activity);

  const save = async () => {
    if (duration <= 0) {
      setError(t('cardio.durationRequired'));
      return;
    }
    if (duration > MAX_CARDIO_DURATION_S) {
      setError(t('cardio.durationTooLong'));
      return;
    }
    const started = zonedToIso(draft.date, draft.time, userTimeZone());
    if (!started) {
      setError(t('cardio.dateInvalid'));
      return;
    }
    const input: CardioSessionInput = {
      activity: draft.activity,
      started_at: started,
      duration_s: Math.round(duration),
      distance_m: showDistance && draft.distance_m && draft.distance_m > 0 ? Math.round(draft.distance_m * 10) / 10 : null,
      elevation_m: showElevation && draft.elevation_m !== null ? Math.round(draft.elevation_m) : null,
      avg_hr: draft.avg_hr,
      rpe: draft.rpe,
      notes: draft.notes.trim() || null,
    };
    setSaving(true);
    try {
      const result = await cardioStore.save(id, input, localCardioSession(id, input, new Date().toISOString()));
      if (cardioStore.getSnapshot().lastError && !result.queued && !result.saved) {
        setError(cardioStore.getSnapshot().lastError);
        return;
      }
      if (fromStopwatch) stopwatch.clear();
      invalidateCardio(qc);
      const records = result.saved?.new_records ?? [];
      if (result.queued) toast.show(t('cardio.savedOffline'));
      else if (records.length) toast.show(t('cardio.newRecord', { list: formatList(records.map((r) => t(`cardio.recordKind.${r as 'distance'}`))) }), { variant: 'success' });
      else toast.show(t('cardio.saved'), { variant: 'success' });
      navigate(CARDIO_PATH, { replace: true });
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!existing) return;
    setSaving(true);
    try {
      await cardioStore.remove(existing.id);
      invalidateCardio(qc);
      toast.show(t('cardio.deleted'));
      navigate(CARDIO_PATH, { replace: true });
    } finally {
      setSaving(false);
      setConfirmDelete(false);
    }
  };

  return (
    <>
      <PageHeader title={existing ? t('cardio.editTitle') : t('cardio.newTitle')} back />
      <form
        className="mx-auto flex w-full max-w-2xl flex-col gap-4 pb-28"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        noValidate
      >
        <Card>
          <div className="flex flex-col gap-4">
            <ChipGroup
              label={t('cardio.fields.activity')}
              options={CARDIO_ORDER.map((a) => ({ value: a, label: activityLabel(a) }))}
              value={draft.activity}
              onToggle={(activity) => set({ activity })}
              testIdPrefix="cardio-activity"
            />
            <fieldset className="flex flex-col gap-1.5">
              <legend className="mb-1.5 text-sm font-medium text-muted">{t('cardio.fields.duration')}</legend>
              <div className="grid grid-cols-3 gap-2">
                <NumberField integer value={draft.h} onChange={(h) => set({ h })} unit="h" aria-label={t('cardio.fields.hours')} data-testid="cardio-duration-h" />
                <NumberField integer value={draft.min} onChange={(min) => set({ min })} unit="min" aria-label={t('cardio.fields.minutes')} data-testid="cardio-duration-min" />
                <NumberField integer value={draft.s} onChange={(s) => set({ s })} unit="s" aria-label={t('cardio.fields.seconds')} data-testid="cardio-duration-s" />
              </div>
            </fieldset>
            {showDistance && (
              <UnitInput
                quantity="distance"
                value={draft.distance_m}
                onChange={(distance_m) => set({ distance_m })}
                label={t('cardio.fields.distance')}
                hint={t('cardio.optional')}
                data-testid="cardio-distance"
              />
            )}
            {rate && (
              <p className="rounded-xl bg-surface2 px-4 py-3 text-base" data-testid="cardio-rate">
                <span className="text-muted">{t('cardio.labelValue', { label: rateLabel(draft.activity), value: '' }).trimEnd()}</span>{' '}
                <span className="font-semibold tabular-nums">{rate}</span>
              </p>
            )}
          </div>
        </Card>

        <Button
          type="button"
          variant="ghost"
          block
          aria-expanded={more}
          aria-controls="cardio-more"
          onClick={() => setMore((m) => !m)}
          data-testid="cardio-more-toggle"
        >
          {more ? t('cardio.lessOptions') : t('cardio.moreOptions')}
        </Button>

        {more && (
          <Card id="cardio-more">
            <div className="flex flex-col gap-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Input type="date" label={t('cardio.fields.date')} value={draft.date} onChange={(e) => set({ date: e.target.value })} data-testid="cardio-date" />
                <Input type="time" label={t('cardio.fields.time')} value={draft.time} onChange={(e) => set({ time: e.target.value })} data-testid="cardio-time" />
              </div>
              {showElevation && (
                <UnitInput
                  quantity="elevation"
                  value={draft.elevation_m}
                  onChange={(elevation_m) => set({ elevation_m })}
                  label={t('cardio.fields.elevation')}
                  data-testid="cardio-elevation"
                />
              )}
              <NumberField
                integer
                value={draft.avg_hr}
                onChange={(avg_hr) => set({ avg_hr })}
                label={t('cardio.fields.avgHr')}
                unit="bpm"
                data-testid="cardio-hr"
              />
              <div>
                <ChipGroup
                  label={t('cardio.fields.rpe')}
                  options={RPE.map((v) => ({ value: v, label: v }))}
                  value={draft.rpe === null ? null : String(draft.rpe)}
                  onToggle={(v) => set({ rpe: draft.rpe === Number(v) ? null : Number(v) })}
                  testIdPrefix="cardio-rpe"
                />
                <p className="mt-1 text-sm text-muted">{t('cardio.rpeHint')}</p>
              </div>
              <TextArea label={t('cardio.fields.notes')} value={draft.notes} maxLength={1000} onChange={(e) => set({ notes: e.target.value })} data-testid="cardio-notes" />
            </div>
          </Card>
        )}

        {existing && <EnergyCard session={existing} />}

        {error && (
          <p role="alert" className="rounded-xl bg-danger/10 px-4 py-3 text-danger" data-testid="cardio-error">
            {error}
          </p>
        )}

        {existing && (
          <Button type="button" variant="danger" block icon={<IconTrash size={20} />} onClick={() => setConfirmDelete(true)} data-testid="cardio-delete">
            {t('cardio.delete')}
          </Button>
        )}

        <div className="sticky z-10" style={STICKY_BOTTOM}>
          <Button type="submit" size="lg" block loading={saving} data-testid="cardio-save">
            {t('cardio.save')}
          </Button>
        </div>
      </form>
      <ConfirmSheet
        open={confirmDelete}
        title={t('cardio.deleteConfirm')}
        message={t('cardio.deleteMessage')}
        confirmLabel={t('cardio.delete')}
        loading={saving}
        onConfirm={() => void remove()}
        onClose={() => setConfirmDelete(false)}
      />
    </>
  );
}

/** Énergie estimée (jamais ajoutée d'office à l'objectif du jour). */
export function EnergyCard({ session }: { session: CardioSession }) {
  const { t } = useTranslation(['training', 'common']);
  return (
    <Card title={t('cardio.energy')} data-testid="cardio-energy">
      {session.energy_kcal !== null ? (
        <p className="text-2xl font-bold tabular-nums">{t('cardio.energyValue', { energy: formatKcal(session.energy_kcal) })}</p>
      ) : (
        <p className="text-muted">{t('cardio.energyNoWeight')}</p>
      )}
      <p className="mt-1 text-sm text-muted">{t('cardio.energyHint')}</p>
    </Card>
  );
}
