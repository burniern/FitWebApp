import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { Fast, FastPreset } from '@shared/types';
import { fastProgress } from '@shared/nutritionPlus';
import { useSavePreferences } from '../../api/preferences';
import { useDeleteFast, useUpdateFast } from '../../api/nutritionPlus';
import { errorMessage } from '../../api/client';
import {
  BottomSheet,
  Button,
  Card,
  ErrorState,
  Input,
  NumberField,
  PageHeader,
  ProgressRing,
  SegmentedControl,
  Spinner,
  Switch,
  useToast,
  useWideLayout,
} from '../../components';
import { MoreOptions } from '../../components/food';
import { IconChevronRight } from '../../components/icons';
import { cn } from '../../lib/cn';
import { formatNumber, formatShortDate, formatTime } from '../../lib/format';
import { DEFAULT_PRESET, FAST_PRESET_LIST, fromLocalInput, presetMinutes, splitMinutes, toLocalInput } from '../../lib/fasting';
import { usePreferences } from '../../lib/preferences';
import { useFastController, useNow } from './useFastController';

/** « 15:32:07 » : chiffres seuls, affichés en `tabular-nums`. */
export function clock(totalMinutes: number): string {
  const s = Math.max(0, Math.floor(totalMinutes * 60));
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(Math.floor(s / 3600))}:${p(Math.floor((s % 3600) / 60))}:${p(s % 60)}`;
}

export function useDuration() {
  const { t } = useTranslation('journal');
  return (minutes: number) => {
    const { hours, minutes: m } = splitMinutes(minutes);
    return t('fasting.duration', { hours: formatNumber(hours, 0), minutes: formatNumber(m, 0) });
  };
}

/** Jeûne intermittent (phase 19) : minuteur, préréglages, historique et série. Masqué par défaut (Préférences). */
export function FastingPage() {
  const { t } = useTranslation('journal');
  const prefs = usePreferences();
  const savePrefs = useSavePreferences();
  useWideLayout();

  return (
    <>
      <PageHeader title={t('fasting.title')} back />
      {!prefs.fasting ? (
        <div className="mx-auto flex max-w-xl flex-col gap-4 pb-4">
          <Card>
            <p className="font-semibold">{t('fasting.disabledTitle')}</p>
            <p className="mt-1 text-muted">{t('fasting.disabledText')}</p>
            <Button className="mt-4" size="lg" block onClick={() => savePrefs.mutate({ fasting: true })} data-testid="fasting-enable">
              {t('fasting.enable')}
            </Button>
          </Card>
          <FastingWarning />
        </div>
      ) : (
        <FastingContent />
      )}
    </>
  );
}

export function FastingWarning() {
  const { t } = useTranslation('journal');
  return (
    <p role="note" className="rounded-xl border border-carbs/30 bg-carbs/10 p-3 text-sm" data-testid="fasting-warning">
      {t('fasting.warning')}
    </p>
  );
}

function FastingContent() {
  const { t } = useTranslation('journal');
  const ctl = useFastController(true);
  const state = ctl.server.data;

  return (
    <div className="grid grid-cols-1 gap-4 pb-4 lg:grid-cols-2 lg:items-start" data-testid="fasting-page">
      <div className="flex flex-col gap-4">
        {ctl.current ? <ActiveFast ctl={ctl} /> : <StartFast onStart={ctl.start} />}
        {ctl.pending && (
          <p role="status" className="text-sm text-muted" data-testid="fasting-pending">
            {t('fasting.pendingSync')}
          </p>
        )}
        <FastingWarning />
      </div>
      <div className="flex flex-col gap-4">
        {ctl.server.isPending ? (
          <div className="flex justify-center py-6 text-accent">
            <Spinner size={28} />
          </div>
        ) : ctl.server.isError && !state ? (
          <ErrorState error={ctl.server.error} onRetry={() => void ctl.server.refetch()} />
        ) : state ? (
          <>
            <Stats streak={state.streak_days} completed={state.completed_count} longest={state.longest_minutes} />
            <MoreOptions testId="fasting-more">
              <History items={state.history} />
            </MoreOptions>
          </>
        ) : null}
      </div>
    </div>
  );
}

function ActiveFast({ ctl }: { ctl: ReturnType<typeof useFastController> }) {
  const { t } = useTranslation('journal');
  const duration = useDuration();
  const toast = useToast();
  const update = useUpdateFast();
  const f = ctl.current!;
  const now = useNow(1000);
  const p = fastProgress(f.started_at, f.target_minutes, now);
  const [editStart, setEditStart] = useState<string | null>(null);

  const saveStart = () => {
    const iso = editStart ? fromLocalInput(editStart) : null;
    if (!iso) return;
    if (f.id === null) {
      ctl.patchLocal({ started_at: iso });
      setEditStart(null);
      return;
    }
    update.mutate(
      { id: f.id, patch: { started_at: iso } },
      {
        onSuccess: (fast) => {
          if (fast) ctl.patchLocal({ started_at: fast.started_at });
          setEditStart(null);
        },
        onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
      },
    );
  };

  const toggleNotify = (notify: boolean) => {
    ctl.patchLocal({ notify });
    if (f.id !== null) update.mutate({ id: f.id, patch: { notify } }, { onError: (e) => toast.show(errorMessage(e), { variant: 'error' }) });
  };

  return (
    <Card data-testid="fasting-active">
      <div className="flex flex-col items-center gap-3 text-center">
        <ProgressRing value={p.elapsedMinutes} max={f.target_minutes} size={220} ariaLabel={t('fasting.progressAria', { elapsed: duration(p.elapsedMinutes), target: duration(f.target_minutes) })}>
          <span className="flex flex-col items-center">
            <span className="text-sm text-muted">{p.reached ? t('fasting.reached') : t('fasting.elapsed')}</span>
            <span className="text-4xl font-bold tabular-nums" data-testid="fasting-elapsed">
              {clock(p.elapsedMinutes)}
            </span>
            <span className="text-sm text-muted">{t('fasting.goal', { preset: f.preset === 'custom' ? t('fasting.customGoal', { hours: formatNumber(f.target_minutes / 60, 1) }) : f.preset })}</span>
          </span>
        </ProgressRing>
        <dl className="grid w-full grid-cols-2 gap-2 text-start">
          <div className="rounded-xl bg-surface2 p-3">
            <dt className="text-sm text-muted">{t('fasting.startedAt')}</dt>
            <dd className="font-semibold tabular-nums" data-testid="fasting-started">
              {formatTime(f.started_at)}
            </dd>
          </div>
          <div className="rounded-xl bg-surface2 p-3">
            <dt className="text-sm text-muted">{t('fasting.endsAt')}</dt>
            <dd className="font-semibold tabular-nums">{formatTime(new Date(p.endsAt))}</dd>
          </div>
        </dl>
        {!p.reached && <p className="text-muted">{t('fasting.remaining', { duration: duration(p.remainingMinutes) })}</p>}
        <Button size="lg" block onClick={ctl.end} data-testid="fasting-end">
          {t('fasting.end')}
        </Button>
      </div>
      <MoreOptions testId="fasting-active-more" className="mt-4">
        <div className="mt-4 flex flex-col gap-3">
          {editStart === null ? (
            <Button variant="secondary" block onClick={() => setEditStart(toLocalInput(f.started_at))} data-testid="fasting-edit-start">
              {t('fasting.editStart')}
            </Button>
          ) : (
            <div className="flex flex-col gap-2">
              <Input
                type="datetime-local"
                label={t('fasting.startedAt')}
                value={editStart}
                max={toLocalInput(new Date().toISOString())}
                onChange={(e) => setEditStart(e.target.value)}
                data-testid="fasting-start-input"
              />
              <Button block onClick={saveStart} loading={update.isPending} data-testid="fasting-start-save">
                {t('fasting.save')}
              </Button>
            </div>
          )}
          <NotifyRow checked={f.notify} onChange={toggleNotify} />
        </div>
      </MoreOptions>
    </Card>
  );
}

function NotifyRow({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  const { t } = useTranslation('journal');
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0 text-start">
        <p className="font-semibold">{t('fasting.notify')}</p>
        <p className="text-sm text-muted">
          {t('fasting.notifyHint')}{' '}
          <Link to="/profil/notifications" className="inline-flex min-h-touch items-center font-semibold text-accent underline">
            {t('fasting.notifySettings')}
          </Link>
        </p>
      </div>
      <Switch checked={checked} onChange={onChange} label={t('fasting.notify')} data-testid="fasting-notify" />
    </div>
  );
}

function StartFast({ onStart }: { onStart: (preset: FastPreset, minutes: number, notify: boolean, startedAt?: string) => void }) {
  const { t } = useTranslation('journal');
  const [preset, setPreset] = useState<FastPreset>(DEFAULT_PRESET);
  const [hours, setHours] = useState<number | null>(20);
  const [notify, setNotify] = useState(false);
  const [earlier, setEarlier] = useState('');
  const minutes = presetMinutes(preset, hours);
  const startedAt = earlier ? fromLocalInput(earlier) : null;

  return (
    <Card title={t('fasting.startTitle')} data-testid="fasting-start-card">
      <div className="flex flex-col gap-4">
        <SegmentedControl
          ariaLabel={t('fasting.presetLabel')}
          options={FAST_PRESET_LIST.map((value) => ({ value, label: value === 'custom' ? t('fasting.custom') : value }))}
          value={preset}
          onChange={setPreset}
          testIdPrefix="fasting-preset"
          kind="radio"
        />
        <p className="text-sm text-muted">{preset === 'custom' ? t('fasting.presetHint.custom') : t('fasting.presetHint.window', { fast: preset.split(':')[0], eat: preset.split(':')[1] })}</p>
        {preset === 'custom' && (
          <NumberField
            label={t('fasting.customHours')}
            value={hours}
            onChange={setHours}
            unit={t('fasting.hoursUnit')}
            decimals={1}
            error={minutes === null ? t('fasting.customError') : undefined}
            data-testid="fasting-custom-hours"
          />
        )}
        <NotifyRow checked={notify} onChange={setNotify} />
        <MoreOptions testId="fasting-start-more">
          <Input
            type="datetime-local"
            label={t('fasting.startedEarlier')}
            hint={t('fasting.startedEarlierHint')}
            value={earlier}
            max={toLocalInput(new Date().toISOString())}
            onChange={(e) => setEarlier(e.target.value)}
            data-testid="fasting-earlier"
          />
        </MoreOptions>
        <Button
          size="lg"
          block
          disabled={minutes === null}
          onClick={() => minutes !== null && onStart(preset, minutes, notify, startedAt ?? undefined)}
          data-testid="fasting-start"
        >
          {t('fasting.start')}
        </Button>
      </div>
    </Card>
  );
}

function Stats({ streak, completed, longest }: { streak: number; completed: number; longest: number }) {
  const { t } = useTranslation('journal');
  const duration = useDuration();
  const items = [
    { label: t('fasting.streak'), value: t('fasting.days', { count: streak, n: formatNumber(streak, 0) }), id: 'streak' },
    { label: t('fasting.completed'), value: formatNumber(completed, 0), id: 'completed' },
    { label: t('fasting.longest'), value: longest > 0 ? duration(longest) : '–', id: 'longest' },
  ];
  return (
    <Card title={t('fasting.statsTitle')}>
      <dl className="grid grid-cols-3 gap-2">
        {items.map((i) => (
          <div key={i.id} className="rounded-xl bg-surface2 p-3">
            <dt className="text-sm text-muted">{i.label}</dt>
            <dd className="text-xl font-bold tabular-nums" data-testid={`fasting-${i.id}`}>
              {i.value}
            </dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

function History({ items }: { items: Fast[] }) {
  const { t } = useTranslation('journal');
  const duration = useDuration();
  const [editing, setEditing] = useState<Fast | null>(null);
  return (
    <Card title={t('fasting.historyTitle')} padded={false} className="pt-4">
      {items.length === 0 ? (
        <p className="px-4 pb-4 text-muted">{t('fasting.historyEmpty')}</p>
      ) : (
        <ul data-testid="fasting-history">
          {items.map((f) => {
            const minutes = (Date.parse(f.ended_at!) - Date.parse(f.started_at)) / 60_000;
            return (
              <li key={f.id} className="border-t border-divider">
                <button
                  type="button"
                  onClick={() => setEditing(f)}
                  aria-label={t('fasting.editAria', { date: formatShortDate(f.started_at) })}
                  className="flex min-h-touch-lg w-full items-center gap-3 px-4 py-2 text-start hover:bg-surface2 active:bg-surface2"
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="font-semibold">{formatShortDate(f.started_at)}</span>
                    <span className="text-sm tabular-nums text-muted">
                      {formatTime(f.started_at)} – {formatTime(f.ended_at!)}
                    </span>
                  </span>
                  <span className="flex flex-col items-end">
                    <span className="tabular-nums">{duration(minutes)}</span>
                    <span className={cn('text-sm font-semibold', f.completed ? 'text-accent' : 'text-muted')}>
                      {f.completed ? t('fasting.goalReached') : t('fasting.goalMissed')}
                    </span>
                  </span>
                  <IconChevronRight className="shrink-0 text-muted" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <EditFastSheet fast={editing} onClose={() => setEditing(null)} />
    </Card>
  );
}

function EditFastSheet({ fast, onClose }: { fast: Fast | null; onClose: () => void }) {
  const { t } = useTranslation('journal');
  return (
    <BottomSheet open={fast !== null} onClose={onClose} title={t('fasting.editTitle')}>
      {fast && <EditFastForm key={fast.id} fast={fast} onClose={onClose} />}
    </BottomSheet>
  );
}

function EditFastForm({ fast, onClose }: { fast: Fast; onClose: () => void }) {
  const { t } = useTranslation('journal');
  const update = useUpdateFast();
  const del = useDeleteFast();
  const [start, setStart] = useState(toLocalInput(fast.started_at));
  const [end, setEnd] = useState(toLocalInput(fast.ended_at!));
  const save = () => {
    const s = fromLocalInput(start);
    const e = fromLocalInput(end);
    if (!s || !e) return;
    update.mutate({ id: fast.id, patch: { started_at: s, ended_at: e } }, { onSuccess: onClose });
  };
  const error = update.error ?? del.error;
  return (
    <div className="flex flex-col gap-4 pb-3">
      <Input type="datetime-local" label={t('fasting.startedAt')} value={start} onChange={(e) => setStart(e.target.value)} data-testid="fast-edit-start" />
      <Input type="datetime-local" label={t('fasting.endedAt')} value={end} onChange={(e) => setEnd(e.target.value)} data-testid="fast-edit-end" />
      {error && (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(error)}
        </p>
      )}
      <Button size="lg" block onClick={save} loading={update.isPending} data-testid="fast-edit-save">
        {t('fasting.save')}
      </Button>
      <Button variant="ghost" block onClick={() => del.mutate(fast.id, { onSuccess: onClose })} loading={del.isPending} data-testid="fast-delete">
        {t('fasting.delete')}
      </Button>
    </div>
  );
}
