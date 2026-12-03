import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { Reminder, ReminderInput, ReminderKind } from '@shared/types';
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

const STATUS_TEXT: Record<PushStatus, string> = {
  subscribed: 'Activées sur cet appareil',
  'not-subscribed': 'Désactivées sur cet appareil',
  default: 'Désactivées sur cet appareil',
  denied: 'Refusées dans les réglages',
  'ios-not-installed': 'Application non installée',
  unsupported: 'Non prises en charge par ce navigateur',
};

export function NotificationsPage() {
  const status = usePushStatus();
  return (
    <>
      <PageHeader title="Notifications" back />
      <div className="flex flex-col gap-4 pb-4">
        <PushStatusCard status={status.data} loading={status.isPending} />
        <Card>
          <p className="text-sm text-muted">
            <span className="font-semibold text-text">Minuteur de repos.</span> La fin du repos est signalée par une
            notification (l’iPhone ne vibre pas depuis une web app).
          </p>
        </Card>
        <RemindersSection subscribed={status.data === 'subscribed'} statusKnown={status.isSuccess} />
      </div>
    </>
  );
}

// ───────────── État des notifications ─────────────

function PushStatusCard({ status, loading }: { status: PushStatus | undefined; loading: boolean }) {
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
        toast.show('Notifications activées.', { variant: 'success' });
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
        toast.show('Notifications désactivées sur cet appareil.');
      })
      .catch((e: unknown) => toast.show(errorMessage(e), { variant: 'error' }))
      .finally(() => setBusy(null));
  };

  const test = useMutation({
    mutationFn: () => api<{ sent: number; failed: number }>('POST', '/api/push/test'),
    onSuccess: (r) => {
      if (r.sent > 0) toast.show('Notification de test envoyée.', { variant: 'success' });
      else toast.show('La notification n’a pas pu être envoyée. Désactivez puis réactivez les notifications.', { variant: 'error' });
    },
    onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
  });

  return (
    <Card title="Sur cet appareil">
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
                status === 'subscribed' ? 'bg-accent-fill' : status === 'denied' ? 'bg-danger' : 'bg-muted',
              )}
            />
            {STATUS_TEXT[status]}
          </p>

          {status === 'ios-not-installed' && (
            <div className="flex flex-col gap-2 text-sm text-muted">
              <p>Pour recevoir des notifications sur iPhone, installez d’abord l’application :</p>
              <ol className="list-decimal space-y-1 ps-5">
                <li>
                  dans Safari, touchez le bouton <span className="font-semibold text-text">Partager</span> ;
                </li>
                <li>
                  choisissez <span className="font-semibold text-text">Sur l’écran d’accueil</span> ;
                </li>
                <li>ouvrez FitWebApp depuis l’écran d’accueil, puis revenez ici (Profil › Notifications).</li>
              </ol>
              <p>iOS 16.4 ou plus récent est nécessaire.</p>
            </div>
          )}

          {status === 'denied' && (
            <p className="text-sm text-muted">
              Les notifications ont été refusées. Pour les réactiver, ouvrez{' '}
              <span className="font-semibold text-text">Réglages › Notifications › FitWebApp</span> et autorisez les
              notifications, puis revenez ici.
            </p>
          )}

          {status === 'unsupported' && (
            <p className="text-sm text-muted">
              Ce navigateur ne permet pas les notifications Web Push. Elles nécessitent une connexion HTTPS et, sur
              iPhone, l’application installée sur l’écran d’accueil (iOS 16.4 ou plus récent).
            </p>
          )}

          {(status === 'default' || status === 'not-subscribed') && (
            <>
              <p className="text-sm text-muted">
                Activez les notifications pour recevoir la fin du repos pendant vos séances et vos rappels.
              </p>
              <Button block size="lg" loading={busy === 'enable'} onClick={enable} data-testid="notif-enable">
                Activer les notifications
              </Button>
            </>
          )}

          {status === 'subscribed' && (
            <div className="flex flex-col gap-3">
              <Button block loading={test.isPending} onClick={() => test.mutate()} data-testid="notif-test">
                Envoyer une notification de test
              </Button>
              <Button variant="secondary" block loading={busy === 'disable'} onClick={disable} data-testid="notif-disable">
                Désactiver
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
        Rappels
      </h2>

      {statusKnown && !subscribed && (
        <p className="rounded-xl border border-carbs/40 bg-carbs/10 p-3 text-sm text-carbs" data-testid="reminders-warning">
          Les notifications ne sont pas activées sur cet appareil : les rappels ne seront pas reçus. Activez-les
          ci-dessus.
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
            title="Aucun rappel"
            description="Ajoutez des rappels pour vos repas, l’hydratation ou vos séances."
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
                    aria-label={`Modifier le rappel ${r.label} de ${formatTime(r.time)}`}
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
                      <span className={cn('block truncate font-medium', !r.enabled && 'text-muted')}>{r.label}</span>
                      <span className="block truncate text-sm text-muted">{formatDays(r.days)}</span>
                    </span>
                    <IconChevronRight size={18} className="shrink-0 text-muted" />
                  </button>
                  <Switch
                    checked={r.enabled}
                    onChange={(v) => onToggle(r, v)}
                    label={`Rappel ${r.label} de ${formatTime(r.time)}`}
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
        Ajouter un rappel
      </Button>

      <ReminderEditor key={editorKey} editing={editing} onClose={() => setEditing(null)} />
    </section>
  );
}

function ReminderEditor({ editing, onClose }: { editing: Editing; onClose: () => void }) {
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
          toast.show(id === undefined ? 'Rappel ajouté.' : 'Rappel enregistré.', { variant: 'success' });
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
        toast.show('Rappel supprimé.');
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
        title={id === undefined ? 'Nouveau rappel' : 'Modifier le rappel'}
        footer={
          <div className="flex gap-3 pb-3">
            {id !== undefined && (
              <Button variant="danger" onClick={() => setConfirmDelete(true)} data-testid="reminder-delete">
                Supprimer
              </Button>
            )}
            <Button block loading={save.isPending} onClick={submit} data-testid="reminder-save">
              Enregistrer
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
            <span className="text-sm font-medium text-muted">Type</span>
            <SegmentedControl<ReminderKind>
              kind="radio"
              size="sm"
              ariaLabel="Type de rappel"
              options={REMINDER_KIND_OPTIONS}
              value={draft.kind}
              onChange={(kind) => update({ kind })}
              testIdPrefix="reminder-kind"
            />
          </div>
          <Input
            label="Libellé"
            value={draft.label}
            maxLength={60}
            placeholder={REMINDER_LABEL_PLACEHOLDERS[draft.kind]}
            onChange={(e) => update({ label: e.target.value })}
            data-testid="reminder-label"
          />
          <Input
            label="Heure"
            type="time"
            value={draft.time}
            onChange={(e) => update({ time: e.target.value })}
            data-testid="reminder-time"
            className="[&_input]:tabular-nums"
          />
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1.5 text-sm font-medium text-muted">Jours · {formatDays(draft.days)}</legend>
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
        title="Supprimer ce rappel ?"
        message={draft.label ? `« ${draft.label} » ne sera plus envoyé.` : undefined}
        onConfirm={doDelete}
        onClose={() => setConfirmDelete(false)}
        loading={remove.isPending}
      />
    </>
  );
}
