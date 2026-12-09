import { useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { Reminder, ReminderInput, ReminderKind, ReviewSettings } from '@shared/types';
import { useReviewSettings, useSaveReviewSettings } from '../api/nutritionPlus';
import { api, errorMessage } from '../api/client';
import { notifKeys, useDeleteReminder, usePushStatus, useReminders, useSaveReminder, useToggleReminder } from '../api/reminders';
import {
  BottomSheet,
  Button,
  Card,
  ConfirmSheet,
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
  SegmentedControl,
  Spinner,
  Switch,
  useToast,
  useWideLayout,
} from '../components';
import { IconBell, IconChevronRight, IconPlus } from '../components/icons';
import { cn } from '../lib/cn';
import { subscribe, unsubscribe, type PushStatus } from '../lib/push';
import {
  ALL_DAYS,
  DAY_INITIALS,
  DAY_LONG,
  formatDays,
  formatTime,
  groupReminders,
  REMINDER_KIND_OPTIONS,
  REMINDER_LABEL_PLACEHOLDERS,
  toggleDay,
  toReminderInput,
  validateReminder,
} from '../lib/reminders';

const STATUS_KEY = {
  subscribed: 'subscribed',
  'not-subscribed': 'notSubscribed',
  default: 'notSubscribed',
  denied: 'denied',
  'ios-not-installed': 'iosNotInstalled',
  unsupported: 'unsupported',
} as const satisfies Record<PushStatus, string>;

const STRONG = { strong: <span className="font-semibold text-text" /> };

export function NotificationsPage() {
  const { t } = useTranslation('profile');
  const status = usePushStatus();
  useWideLayout();
  return (
    <>
      <PageHeader title={t('notif.title')} back />
      {/* PC / tablette : état de l'appareil à gauche, rappels à droite. */}
      <div className="grid grid-cols-1 gap-4 pb-4 lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] lg:items-start">
        <div className="flex flex-col gap-4">
          <PushStatusCard status={status.data} loading={status.isPending} />
          <WeeklyReviewPushCard subscribed={status.data === 'subscribed'} />
          <Card>
            <p className="text-sm text-muted">
              <Trans t={t} i18nKey="notif.restTimer" components={STRONG} />
            </p>
          </Card>
        </div>
        <RemindersSection subscribed={status.data === 'subscribed'} statusKnown={status.isSuccess} />
      </div>
    </>
  );
}

// ───────────── Bilan hebdomadaire (phase 19) ─────────────

/** Notification du bilan de la semaine, le lundi matin (désactivée par défaut). */
function WeeklyReviewPushCard({ subscribed }: { subscribed: boolean }) {
  const { t } = useTranslation('profile');
  const settings = useReviewSettings();
  const save = useSaveReviewSettings();
  const toast = useToast();
  const s = settings.data;
  const update = (patch: Partial<ReviewSettings>) => {
    if (!s) return;
    save.mutate({ ...s, ...patch }, { onError: (e) => toast.show(errorMessage(e), { variant: 'error' }) });
  };
  return (
    <Card title={t('notif.review.title')} data-testid="review-push-card">
      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 text-sm text-muted">{t('notif.review.text')}</p>
        <Switch
          checked={s?.push_enabled ?? false}
          disabled={!s || save.isPending}
          onChange={(push_enabled) => update({ push_enabled })}
          label={t('notif.review.toggle')}
          data-testid="review-push-toggle"
        />
      </div>
      {s?.push_enabled && (
        <Input
          className="mt-3"
          type="time"
          label={t('notif.review.time')}
          value={s.push_time}
          onChange={(e) => /^\d{2}:\d{2}$/.test(e.target.value) && update({ push_time: e.target.value })}
          data-testid="review-push-time"
        />
      )}
      {s?.push_enabled && !subscribed && <p className="mt-2 text-sm text-muted">{t('notif.review.needsPush')}</p>}
    </Card>
  );
}

// ───────────── État des notifications ─────────────

function PushStatusCard({ status, loading }: { status: PushStatus | undefined; loading: boolean }) {
  const { t } = useTranslation('profile');
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState<'enable' | 'disable' | null>(null);

  const setStatus = (s: PushStatus) => qc.setQueryData(notifKeys.pushStatus, s);

  // Pas de `useMutation` ici : la demande de permission doit partir dans le gestionnaire du clic (iOS).
  const enable = () => {
    setBusy('enable');
    subscribe()
      .then((s) => {
        setStatus(s);
        toast.show(t('notif.enabled'), { variant: 'success' });
      })
      .catch((e: unknown) => {
        toast.show(errorMessage(e), { variant: 'error' });
        void qc.invalidateQueries({ queryKey: notifKeys.pushStatus });
      })
      .finally(() => setBusy(null));
  };

  const disable = () => {
    setBusy('disable');
    unsubscribe()
      .then((s) => {
        setStatus(s);
        toast.show(t('notif.disabled'));
      })
      .catch((e: unknown) => toast.show(errorMessage(e), { variant: 'error' }))
      .finally(() => setBusy(null));
  };

  const test = useMutation({
    mutationFn: () => api<{ sent: number; failed: number }>('POST', '/api/push/test'),
    onSuccess: (r) => {
      if (r.sent > 0) toast.show(t('notif.testSent'), { variant: 'success' });
      else toast.show(t('notif.testFailed'), { variant: 'error' });
    },
    onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
  });

  return (
    <Card title={t('notif.thisDevice')}>
      {loading || !status ? (
        <div className="flex justify-center py-4 text-accent">
          <Spinner />
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <p className="flex items-center gap-2 font-semibold" data-testid="notif-status" data-status={status}>
            <span
              aria-hidden="true"
              className={cn(
                'h-2.5 w-2.5 shrink-0 rounded-full',
                status === 'subscribed' ? 'bg-accent' : status === 'denied' ? 'bg-danger' : 'bg-muted',
              )}
            />
            {t(`notif.statusText.${STATUS_KEY[status]}`)}
          </p>

          {status === 'ios-not-installed' && (
            <div className="flex flex-col gap-2 text-sm text-muted">
              <p>{t('notif.installIntro')}</p>
              <ol className="list-decimal space-y-1 ps-5">
                <li>
                  <Trans t={t} i18nKey="notif.install1" components={STRONG} />
                </li>
                <li>
                  <Trans t={t} i18nKey="notif.install2" components={STRONG} />
                </li>
                <li>{t('notif.install3')}</li>
              </ol>
              <p>{t('notif.iosVersion')}</p>
            </div>
          )}

          {status === 'denied' && (
            <p className="text-sm text-muted">
              <Trans t={t} i18nKey="notif.deniedText" components={STRONG} />
            </p>
          )}

          {status === 'unsupported' && (
            <p className="text-sm text-muted">
              {t('notif.unsupportedText')}
            </p>
          )}

          {(status === 'default' || status === 'not-subscribed') && (
            <>
              <p className="text-sm text-muted">
                {t('notif.enableText')}
              </p>
              <Button block size="lg" loading={busy === 'enable'} onClick={enable} data-testid="notif-enable">
                {t('notif.enable')}
              </Button>
            </>
          )}

          {status === 'subscribed' && (
            <div className="flex flex-col gap-3">
              <Button block loading={test.isPending} onClick={() => test.mutate()} data-testid="notif-test">
                {t('notif.test')}
              </Button>
              <Button variant="secondary" block loading={busy === 'disable'} onClick={disable} data-testid="notif-disable">
                {t('notif.disable')}
              </Button>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

// ───────────── Rappels ─────────────

const NEW_REMINDER: ReminderInput = { kind: 'meal', label: '', time: '12:00', days: [...ALL_DAYS], enabled: true };

type Editing = { id?: number; input: ReminderInput } | null;

function RemindersSection({ subscribed, statusKnown }: { subscribed: boolean; statusKnown: boolean }) {
  const { t } = useTranslation('profile');
  const toast = useToast();
  const reminders = useReminders();
  const toggle = useToggleReminder();
  const [editing, setEditing] = useState<Editing>(null);
  const [editorKey, setEditorKey] = useState(0);

  const open = (e: NonNullable<Editing>) => {
    setEditing(e);
    setEditorKey((k) => k + 1);
  };

  const onToggle = (r: Reminder, enabled: boolean) =>
    toggle.mutate(
      { reminder: r, enabled },
      { onError: (e) => toast.show(errorMessage(e), { variant: 'error' }) },
    );

  return (
    <section aria-labelledby="reminders-title" className="flex flex-col gap-3">
      <h2 id="reminders-title" className="px-1 text-lg font-semibold">
        {t('notif.reminders')}
      </h2>

      {statusKnown && !subscribed && (
        <p className="rounded-xl border border-carbs/40 bg-carbs/10 p-3 text-sm text-carbs" data-testid="reminders-warning">
          {t('notif.warning')}
        </p>
      )}

      {reminders.isPending ? (
        <div className="flex justify-center py-6 text-accent">
          <Spinner />
        </div>
      ) : reminders.isError ? (
        <ErrorState error={reminders.error} onRetry={() => void reminders.refetch()} />
      ) : reminders.data.length === 0 ? (
        <Card>
          <EmptyState
            className="py-6"
            icon={<IconBell />}
            title={t('notif.empty')}
            description={t('notif.emptyText')}
          />
        </Card>
      ) : (
        groupReminders(reminders.data).map((g) => (
          <div key={g.kind} className="flex flex-col gap-1.5">
            <h3 className="px-1 text-xs font-semibold uppercase tracking-wide text-muted">{g.label}</h3>
            <ul className="divide-y divide-divider overflow-hidden rounded-2xl border border-divider bg-surface">
              {g.items.map((r) => (
                <li key={r.id} data-testid="reminder-item" className="flex items-center gap-1 pe-2">
                  <button
                    type="button"
                    onClick={() => open({ id: r.id, input: toReminderInput(r) })}
                    aria-label={t('notif.edit', { label: r.label, time: formatTime(r.time) })}
                    className="flex min-h-[64px] min-w-0 flex-1 items-center gap-3 px-4 text-start active:bg-surface2"
                  >
                    <span
                      className={cn(
                        'w-[5.5rem] shrink-0 whitespace-nowrap text-xl font-bold tabular-nums',
                        r.enabled ? 'text-text' : 'text-muted',
                      )}
                    >
                      {formatTime(r.time)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className={cn('block break-words font-medium', !r.enabled && 'text-muted')}>{r.label}</span>
                      <span className="block break-words text-sm text-muted">{formatDays(r.days)}</span>
                    </span>
                    <IconChevronRight size={18} className="shrink-0 text-muted" />
                  </button>
                  <Switch
                    checked={r.enabled}
                    onChange={(v) => onToggle(r, v)}
                    label={t('notif.toggle', { label: r.label, time: formatTime(r.time) })}
                    data-testid="reminder-toggle"
                  />
                </li>
              ))}
            </ul>
          </div>
        ))
      )}

      <Button
        variant="secondary"
        block
        size="lg"
        icon={<IconPlus size={22} />}
        onClick={() => open({ input: { ...NEW_REMINDER, days: [...ALL_DAYS] } })}
        data-testid="reminder-add"
      >
        {t('notif.add')}
      </Button>

      <ReminderEditor key={editorKey} editing={editing} onClose={() => setEditing(null)} />
    </section>
  );
}

function ReminderEditor({ editing, onClose }: { editing: Editing; onClose: () => void }) {
  const { t } = useTranslation(['profile', 'common']);
  const toast = useToast();
  const save = useSaveReminder();
  const remove = useDeleteReminder();
  const [draft, setDraft] = useState<ReminderInput>(() => editing?.input ?? NEW_REMINDER);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const id = editing?.id;

  const update = (patch: Partial<ReminderInput>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setError(null);
  };

  const submit = () => {
    const input: ReminderInput = { ...draft, label: draft.label.trim() };
    const invalid = validateReminder(input);
    if (invalid) {
      setError(invalid);
      return;
    }
    save.mutate(
      { id, input },
      {
        onSuccess: () => {
          toast.show(id === undefined ? t('notif.added') : t('notif.saved'), { variant: 'success' });
          onClose();
        },
        onError: (e) => setError(errorMessage(e)),
      },
    );
  };

  const doDelete = () => {
    if (id === undefined) return;
    remove.mutate(id, {
      onSuccess: () => {
        toast.show(t('notif.deleted'));
        setConfirmDelete(false);
        onClose();
      },
      onError: (e) => {
        setConfirmDelete(false);
        toast.show(errorMessage(e), { variant: 'error' });
      },
    });
  };

  return (
    <>
      <BottomSheet
        open={editing !== null && !confirmDelete}
        onClose={onClose}
        title={id === undefined ? t('notif.new') : t('notif.editTitle')}
        footer={
          <div className="flex gap-3 pb-3">
            {id !== undefined && (
              <Button variant="danger" onClick={() => setConfirmDelete(true)} data-testid="reminder-delete">
                {t('common:actions.delete')}
              </Button>
            )}
            <Button block loading={save.isPending} onClick={submit} data-testid="reminder-save">
              {t('common:actions.save')}
            </Button>
          </div>
        }
      >
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-muted">{t('notif.type')}</span>
            <SegmentedControl<ReminderKind>
              kind="radio"
              size="sm"
              ariaLabel={t('notif.typeAria')}
              options={REMINDER_KIND_OPTIONS}
              value={draft.kind}
              onChange={(kind) => update({ kind })}
              testIdPrefix="reminder-kind"
            />
          </div>
          <Input
            label={t('notif.label')}
            value={draft.label}
            maxLength={60}
            placeholder={REMINDER_LABEL_PLACEHOLDERS[draft.kind]}
            onChange={(e) => update({ label: e.target.value })}
            data-testid="reminder-label"
          />
          <Input
            label={t('notif.time')}
            type="time"
            value={draft.time}
            onChange={(e) => update({ time: e.target.value })}
            data-testid="reminder-time"
            className="[&_input]:tabular-nums"
          />
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1.5 text-sm font-medium text-muted">{t('notif.days', { days: formatDays(draft.days) })}</legend>
            <div className="flex justify-between gap-1">
              {ALL_DAYS.map((d) => {
                const on = draft.days.includes(d);
                return (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={on}
                    aria-label={DAY_LONG[d - 1]}
                    onClick={() => update({ days: toggleDay(draft.days, d) })}
                    data-testid={`reminder-day-${d}`}
                    className={cn(
                      'flex min-h-touch min-w-touch items-center justify-center rounded-full text-base font-semibold transition-colors',
                      on ? 'bg-accent-fill text-on-accent' : 'border border-border bg-surface2 text-muted',
                    )}
                  >
                    {DAY_INITIALS[d - 1]}
                  </button>
                );
              })}
            </div>
          </fieldset>
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
        </form>
      </BottomSheet>
      <ConfirmSheet
        open={confirmDelete}
        title={t('notif.deleteTitle')}
        message={draft.label ? t('notif.deleteText', { label: draft.label }) : undefined}
        onConfirm={doDelete}
        onClose={() => setConfirmDelete(false)}
        loading={remove.isPending}
      />
    </>
  );
}
