import { useState, type FormEvent, type ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { AdminUser, AuditEvent, CreateInvitationRequest, InvitationInfo, UserRole } from '@shared/types';
import i18n, { lazyTexts } from '../../i18n';
import { errorMessage, isApiError } from '../../api/client';
import { useMe } from '../../api/hooks';
import {
  INVITATION_STATUS_LABELS,
  invitationStatus,
  useAdminAudit,
  useAdminUsers,
  useCreateInvitation,
  useDeleteAdminUser,
  useInvitations,
  useResetAdminUser,
  useRevokeInvitation,
  useUpdateAdminUser,
  type AdminAuditFilter,
} from '../../api/admin';
import { useReauth } from '../../components/account/ReauthProvider';
import {
  BottomSheet,
  Button,
  Card,
  ConfirmSheet,
  EmptyState,
  ErrorState,
  Input,
  NumberField,
  PageHeader,
  SegmentedControl,
  Spinner,
  useToast,
  useWideLayout,
} from '../../components';
import { CopyButton } from '../../components/account/CopyButton';
import { QrCode } from '../../components/account/QrCode';
import { AUDIT_EVENTS, auditLabel, isAdminRole, ROLE_LABELS } from '../../lib/audit';
import { cn } from '../../lib/cn';
import { formatAgo, formatDateTime } from '../../lib/datetime';
import { formatNumber, getFormatLocale } from '../../lib/format';
import { displayNameError } from '../../lib/accountRules';
import { useBreakpoint } from '../../lib/useBreakpoint';
import { AuditList } from './SecurityPage';

type Tab = 'users' | 'invitations' | 'audit';
const DURATION_HOURS = [1, 24, 72, 168] as const;
export const SELECT =
  'min-h-touch w-full min-w-0 rounded-xl border border-border bg-surface2 px-3 text-base text-text focus:border-accent focus:outline-none';
const nf = (n: number) => formatNumber(n, 0);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** « 1 heure », « 24 heures », « 3 jours » dans la langue de l'utilisateur. */
export function durationLabel(hours: number): string {
  const days = hours >= 48 && hours % 24 === 0;
  return new Intl.NumberFormat(getFormatLocale(), { style: 'unit', unit: days ? 'day' : 'hour', unitDisplay: 'long' }).format(
    days ? hours / 24 : hours,
  );
}

/** `/admin` — gestion des comptes, invitations et journal global (contrôles réels côté serveur). */
export function AdminPage() {
  const { t } = useTranslation(['admin', 'common']);
  const me = useMe();
  const [tab, setTab] = useState<Tab>('users');
  useWideLayout();
  // Un non-administrateur ne voit rien de cette page (le serveur répond de toute façon 404 sur /api/admin/*).
  if (!isAdminRole(me.data?.user.role)) return <Navigate to="/" replace />;
  const tabs: ReadonlyArray<{ value: Tab; label: string }> = [
    { value: 'users', label: t('page.tabs.users') },
    { value: 'invitations', label: t('page.tabs.invitations') },
    { value: 'audit', label: t('page.tabs.audit') },
  ];
  return (
    <>
      <PageHeader title={t('common:nav.admin')} back />
      <SegmentedControl
        options={tabs}
        value={tab}
        onChange={setTab}
        ariaLabel={t('page.sections')}
        testIdPrefix="admin-tab"
        className="mb-4 lg:max-w-xl"
      />
      <div className="pb-4">
        {tab === 'users' && <UsersTab />}
        {tab === 'invitations' && <InvitationsTab />}
        {tab === 'audit' && <AuditTab />}
      </div>
    </>
  );
}

/** Erreur de chargement admin : propose de confirmer l'identité si la réauthentification a été annulée. */
export function AdminError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { t } = useTranslation('admin');
  const { requestReauth } = useReauth();
  if (isApiError(error) && error.code === 'REAUTH_REQUIRED') {
    return (
      <EmptyState
        title={t('page.reauthTitle')}
        description={t('page.reauthText')}
        action={
          <Button block onClick={() => void requestReauth().then((ok) => ok && onRetry())}>
            {t('page.reauthButton')}
          </Button>
        }
      />
    );
  }
  return <ErrorState error={error} onRetry={onRetry} />;
}

export function Badge({ tone, children }: { tone: 'ok' | 'warn' | 'muted' | 'danger'; children: ReactNode }) {
  const cls = {
    ok: 'bg-accent/15 text-accent',
    warn: 'bg-carbs/15 text-carbs',
    muted: 'bg-surface2 text-muted',
    danger: 'bg-danger/15 text-danger',
  }[tone];
  return <span className={cn('rounded-full px-2 py-0.5 text-xs font-semibold', cls)}>{children}</span>;
}

export const STATUS_LABELS: Record<AdminUser['status'], string> = lazyTexts(() => ({
  active: i18n.t('admin:page.status.active'),
  disabled: i18n.t('admin:page.status.disabled'),
  pending: i18n.t('admin:page.status.pending'),
}));

export function twoFactorSummary(u: AdminUser): string {
  const parts: string[] = [];
  if (u.passkey_count) parts.push(i18n.t('admin:page.passkeys', { count: u.passkey_count, n: nf(u.passkey_count) }));
  if (u.totp_enabled) parts.push(i18n.t('admin:page.totp'));
  return parts.length ? parts.join(' + ') : i18n.t('admin:page.no2fa');
}

/** Lien affiché une seule fois (copier + QR code). */
export function LinkReveal({ url, expiresAt, testId }: { url: string; expiresAt?: string; testId: string }) {
  const { t } = useTranslation('admin');
  return (
    <div className="flex flex-col gap-3">
      <p className="rounded-xl border border-carbs/40 bg-carbs/10 p-3 text-sm">
        {t('page.linkOnce')}
        {expiresAt ? ` ${t('page.linkValidUntil', { date: formatDateTime(expiresAt) })}` : ''}
      </p>
      <p data-testid={testId} className="select-all break-all rounded-xl bg-surface2 p-3 font-mono text-sm">
        {url}
      </p>
      <CopyButton text={url} label={t('page.copyLink')} block successMessage={t('page.linkCopied')} />
      <QrCode value={url} label={t('page.linkQr')} />
    </div>
  );
}

// ───────────── Liste des comptes (cartes sur mobile, tableau sur PC) ─────────────

export function userStatusTone(u: AdminUser): 'ok' | 'danger' | 'warn' {
  return u.status === 'active' ? 'ok' : u.status === 'disabled' ? 'danger' : 'warn';
}

/**
 * Comptes : cartes sur téléphone et tablette ; tableau lisible sur PC (≥ 1024 px), dans une zone à défilement
 * horizontal local et accessible au clavier si les colonnes ne tiennent pas.
 * `extra` ajoute des colonnes / badges propres à la page (ex. « Soutien » côté super admin).
 */
export function UsersList({
  users,
  selfId,
  onSelect,
  extraBadges,
  detail,
  showAi = true,
  testId = 'admin-user-item',
}: {
  users: AdminUser[];
  selfId: number | undefined;
  onSelect: (u: AdminUser) => void;
  extraBadges?: (u: AdminUser) => ReactNode;
  /** Ligne d'information supplémentaire sous le nom (ex. e-mail côté super admin). */
  detail?: (u: AdminUser) => ReactNode;
  showAi?: boolean;
  testId?: string;
}) {
  const { t } = useTranslation('admin');
  const bp = useBreakpoint();
  const lastLogin = (u: AdminUser) => (u.last_login_at ? formatAgo(u.last_login_at) : t('page.never'));
  const ai = (u: AdminUser) => `${nf(u.ai_used_today)} / ${u.ai_daily_limit === null ? t('page.default') : nf(u.ai_daily_limit)}`;

  if (bp === 'desktop') {
    return (
      <div
        className="overflow-x-auto rounded-2xl border border-divider bg-surface focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        tabIndex={0}
        role="region"
        aria-label={t('page.usersTable')}
        data-testid="admin-users-table"
      >
        <table className="w-full min-w-[48rem] border-collapse text-start text-sm">
          <thead className="bg-surface2 text-xs uppercase tracking-wide text-muted">
            <tr>
              <th scope="col" className="px-4 py-3 text-start font-semibold">{t('page.cols.user')}</th>
              <th scope="col" className="px-4 py-3 text-start font-semibold">{t('page.cols.status')}</th>
              <th scope="col" className="px-4 py-3 text-start font-semibold">{t('page.cols.role')}</th>
              <th scope="col" className="px-4 py-3 text-start font-semibold">{t('page.cols.twoFa')}</th>
              <th scope="col" className="px-4 py-3 text-start font-semibold">{t('page.cols.lastLogin')}</th>
              {showAi && <th scope="col" className="px-4 py-3 text-end font-semibold">{t('page.cols.ai')}</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-divider">
            {users.map((u) => (
              <tr key={u.id} className="hover:bg-surface2/60">
                <th scope="row" className="px-2 py-1 text-start font-normal">
                  <button
                    type="button"
                    onClick={() => onSelect(u)}
                    data-testid={testId}
                    className="flex min-h-touch w-full flex-col items-start justify-center rounded-xl px-2 text-start hover:bg-surface2"
                  >
                    <span className="font-semibold text-text">
                      {u.display_name}
                      {u.id === selfId && (
                        <span className="ms-2">
                          <Badge tone="muted">{t('page.you')}</Badge>
                        </span>
                      )}
                    </span>
                    <span className="text-muted">@{u.username}</span>
                    {detail?.(u)}
                  </button>
                </th>
                <td className="px-4 py-2">
                  <span className="flex flex-wrap gap-1">
                    <Badge tone={userStatusTone(u)}>{STATUS_LABELS[u.status]}</Badge>
                    {extraBadges?.(u)}
                  </span>
                </td>
                <td className="px-4 py-2">{ROLE_LABELS[u.role]}</td>
                <td className="px-4 py-2">
                  <Badge tone={u.passkey_count || u.totp_enabled ? 'ok' : 'danger'}>{twoFactorSummary(u)}</Badge>
                </td>
                <td className="px-4 py-2 text-muted">{lastLogin(u)}</td>
                {showAi && <td className="px-4 py-2 text-end tabular-nums">{ai(u)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {users.map((u) => (
        <li key={u.id}>
          <button
            type="button"
            onClick={() => onSelect(u)}
            data-testid={testId}
            className="flex h-full w-full flex-col gap-1 rounded-2xl border border-divider bg-surface p-4 text-start hover:bg-surface2 active:bg-surface2"
          >
            <span className="flex flex-wrap items-center gap-2">
              <span className="break-words font-semibold">{u.display_name}</span>
              <span className="break-all text-sm text-muted">@{u.username}</span>
              {u.id === selfId && <Badge tone="muted">{t('page.you')}</Badge>}
            </span>
            {detail?.(u)}
            <span className="flex flex-wrap gap-2">
              <Badge tone={userStatusTone(u)}>{STATUS_LABELS[u.status]}</Badge>
              <Badge tone={u.role === 'user' ? 'muted' : 'warn'}>{ROLE_LABELS[u.role]}</Badge>
              <Badge tone={u.passkey_count || u.totp_enabled ? 'ok' : 'danger'}>{twoFactorSummary(u)}</Badge>
              {extraBadges?.(u)}
            </span>
            <span className="text-sm text-muted">
              {t('page.lastLogin', { ago: lastLogin(u) })}
              {showAi && (
                <>
                  {' · '}
                  {t('page.aiShort')} <span className="tabular-nums">{ai(u)}</span>
                </>
              )}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

// ───────────── Utilisateurs ─────────────

function UsersTab() {
  const { t } = useTranslation('admin');
  const users = useAdminUsers();
  const me = useMe();
  const [selected, setSelected] = useState<number | null>(null);
  if (users.isPending) {
    return (
      <div className="flex justify-center py-10 text-accent">
        <Spinner />
      </div>
    );
  }
  if (users.isError) return <AdminError error={users.error} onRetry={() => void users.refetch()} />;
  if (users.data.length === 0) return <EmptyState title={t('page.noUser')} />;
  const current = users.data.find((u) => u.id === selected) ?? null;
  return (
    <>
      <UsersList users={users.data} selfId={me.data?.user?.id} onSelect={(u) => setSelected(u.id)} />
      <BottomSheet open={current !== null} onClose={() => setSelected(null)} title={current?.display_name}>
        {current && <UserActions user={current} isSelf={current.id === me.data?.user?.id} onDeleted={() => setSelected(null)} />}
      </BottomSheet>
    </>
  );
}

export function UserActions({
  user,
  isSelf,
  onDeleted,
  variant = 'admin',
}: {
  user: AdminUser;
  isSelf: boolean;
  onDeleted: () => void;
  /** `superadmin` : masque les réglages hérités (quota IA quotidien, e-mail Cloudflare Access). */
  variant?: 'admin' | 'superadmin';
}) {
  const { t } = useTranslation(['admin', 'common']);
  const legacy = variant === 'admin';
  const toast = useToast();
  const update = useUpdateAdminUser();
  const reset = useResetAdminUser();
  const del = useDeleteAdminUser();
  const [limit, setLimit] = useState<number | null>(user.ai_daily_limit);
  const [email, setEmail] = useState(user.access_email ?? '');
  const [remove2fa, setRemove2fa] = useState(false);
  const [resetUrl, setResetUrl] = useState<{ url: string; expires_at: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const roleOptions: ReadonlyArray<{ value: UserRole; label: string }> = [
    { value: 'user', label: ROLE_LABELS.user },
    { value: 'admin', label: ROLE_LABELS.admin },
  ];

  const patch = (p: Parameters<typeof update.mutate>[0]['patch'], ok: string) =>
    update.mutate(
      { id: user.id, patch: p },
      {
        onSuccess: () => {
          setError(null);
          toast.show(ok, { variant: 'success' });
        },
        onError: (e) => setError(errorMessage(e)),
      },
    );

  return (
    <div className="flex flex-col gap-5 pb-4">
      <p className="break-words text-sm text-muted">
        @{user.username} · {t('user.createdOn', { date: formatDateTime(user.created_at) })}
        <br />
        {twoFactorSummary(user)} · {t('user.recoveryCodes', { count: user.recovery_codes_left, n: nf(user.recovery_codes_left) })}
      </p>
      {error && (
        <p role="alert" className="rounded-xl bg-danger/15 p-3 text-sm text-danger">
          {error}
        </p>
      )}

      <section className="flex flex-col gap-2">
        <h3 className="font-semibold">{t('user.status', { status: STATUS_LABELS[user.status] })}</h3>
        <Button
          variant={user.status === 'disabled' ? 'secondary' : 'danger'}
          block
          disabled={isSelf}
          loading={update.isPending && update.variables?.patch.status !== undefined}
          onClick={() =>
            patch(
              { status: user.status === 'disabled' ? 'active' : 'disabled' },
              user.status === 'disabled' ? t('user.enabled') : t('user.disabled'),
            )
          }
          data-testid="admin-user-disable"
        >
          {user.status === 'disabled' ? t('user.enable') : t('user.disable')}
        </Button>
        {isSelf && <p className="text-xs text-muted">{t('user.notSelf')}</p>}
      </section>

      {user.role !== 'superadmin' && (
        <section className="flex flex-col gap-2">
          <h3 className="font-semibold">{t('user.role')}</h3>
          <SegmentedControl
            kind="radio"
            options={roleOptions}
            value={user.role}
            onChange={(role) => role !== user.role && patch({ role }, t('user.roleSaved', { role: ROLE_LABELS[role] }))}
            ariaLabel={t('user.role')}
            testIdPrefix="admin-user-role"
          />
        </section>
      )}

      {legacy && (
        <section className="flex flex-col gap-2">
          <h3 className="font-semibold">{t('user.quotaTitle')}</h3>
          <p className="text-sm text-muted">{t('user.quotaUsed', { n: nf(user.ai_used_today) })}</p>
          <div className="flex flex-wrap items-end gap-2">
            <NumberField
              label={t('user.quotaLabel')}
              integer
              value={limit}
              onChange={setLimit}
              className="min-w-[10rem] flex-1"
              data-testid="admin-user-quota"
            />
            <Button
              variant="secondary"
              onClick={() => {
                if (limit !== null && (!Number.isInteger(limit) || limit < 0 || limit > 10_000)) {
                  setError(t('user.quotaInvalid', { max: nf(10_000) }));
                  return;
                }
                patch({ ai_daily_limit: limit }, t('user.quotaSaved'));
              }}
            >
              {t('common:actions.save')}
            </Button>
          </div>
        </section>
      )}

      {legacy && (
        <section className="flex flex-col gap-2">
          <h3 className="font-semibold">{t('user.accessTitle')}</h3>
          <div className="flex flex-wrap items-end gap-2">
            <Input
              label={t('user.accessLabel')}
              type="email"
              inputMode="email"
              autoCapitalize="none"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="min-w-[12rem] flex-1"
            />
            <Button
              variant="secondary"
              onClick={() => {
                const v = email.trim();
                if (v && !EMAIL_RE.test(v)) return setError(i18n.t('auth:signupErrors.emailInvalid'));
                patch({ access_email: v || null }, t('user.accessSaved'));
              }}
            >
              {t('common:actions.save')}
            </Button>
          </div>
        </section>
      )}

      <section className="flex flex-col gap-2">
        <h3 className="font-semibold">{t('user.resetTitle')}</h3>
        {resetUrl ? (
          <LinkReveal url={resetUrl.url} expiresAt={resetUrl.expires_at} testId="admin-reset-url" />
        ) : (
          <>
            <label className="flex min-h-touch items-center gap-3 rounded-xl bg-surface2 p-3">
              <input
                type="checkbox"
                checked={remove2fa}
                onChange={(e) => setRemove2fa(e.target.checked)}
                className="h-6 w-6 shrink-0 accent-accent"
                data-testid="admin-user-reset-remove2fa"
              />
              <span className="text-sm">{t('user.remove2fa')}</span>
            </label>
            <p className="text-xs text-muted" data-testid="admin-user-reset-hint">
              {remove2fa ? t('user.resetHintRemove') : t('user.resetHintKeep')}
            </p>
            <Button
              variant="secondary"
              block
              loading={reset.isPending}
              onClick={() =>
                reset.mutate(
                  { id: user.id, remove_2fa: remove2fa },
                  { onSuccess: (r) => setResetUrl(r), onError: (e) => setError(errorMessage(e)) },
                )
              }
              data-testid="admin-user-reset"
            >
              {t('user.resetCreate')}
            </Button>
          </>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <h3 className="font-semibold text-danger">{t('user.danger')}</h3>
        <Button variant="danger" block disabled={isSelf} onClick={() => setConfirmDelete(true)} data-testid="admin-user-delete">
          {t('user.delete')}
        </Button>
      </section>

      <BottomSheet
        open={confirmDelete}
        onClose={() => {
          setConfirmDelete(false);
          setTyped('');
        }}
        title={t('user.deleteTitle', { username: user.username })}
        footer={
          <div className="pb-3">
            <Button
              variant="danger"
              block
              loading={del.isPending}
              disabled={typed.trim() !== user.username}
              onClick={() =>
                del.mutate(user.id, {
                  onSuccess: () => {
                    setConfirmDelete(false);
                    toast.show(t('user.deleted'), { variant: 'success' });
                    onDeleted();
                  },
                  onError: (e) => {
                    setConfirmDelete(false);
                    setError(errorMessage(e));
                  },
                })
              }
              data-testid="admin-user-delete-confirm"
            >
              {i18n.t('auth:security.deleteForever')}
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-3">
          <p className="text-muted">{t('user.deleteText')}</p>
          <Input
            label={t('user.deleteType')}
            value={typed}
            autoCapitalize="none"
            autoCorrect="off"
            onChange={(e) => setTyped(e.target.value)}
            data-testid="admin-user-delete-input"
          />
        </div>
      </BottomSheet>
    </div>
  );
}

// ───────────── Invitations ─────────────

function InvitationsTab() {
  const { t } = useTranslation('admin');
  const invitations = useInvitations();
  const revoke = useRevokeInvitation();
  const toast = useToast();
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState<InvitationInfo | null>(null);

  return (
    <div className="flex flex-col gap-4">
      <Button size="lg" block onClick={() => setCreating(true)} data-testid="admin-invite-create" className="lg:max-w-sm">
        {t('invite.create')}
      </Button>
      {invitations.isPending ? (
        <div className="flex justify-center py-10 text-accent">
          <Spinner />
        </div>
      ) : invitations.isError ? (
        <AdminError error={invitations.error} onRetry={() => void invitations.refetch()} />
      ) : invitations.data.length === 0 ? (
        <EmptyState title={t('invite.empty')} description={t('invite.emptyText')} />
      ) : (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {[...invitations.data]
            .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
            .map((inv) => {
              const status = invitationStatus(inv);
              return (
                <li key={inv.id} data-testid="admin-invite-item">
                  <Card className="h-full">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="break-words font-semibold">{inv.suggested_name || t('invite.noName')}</p>
                        <p className="text-sm text-muted">
                          {ROLE_LABELS[inv.role]} · {t('invite.createdAgo', { ago: formatAgo(inv.created_at) })}
                        </p>
                        <p className="text-sm text-muted">
                          {status === 'used'
                            ? t('invite.usedOn', { date: formatDateTime(inv.used_at) })
                            : t('invite.expiresOn', { date: formatDateTime(inv.expires_at) })}
                        </p>
                      </div>
                      <Badge tone={status === 'pending' ? 'ok' : status === 'used' ? 'muted' : 'danger'}>
                        {INVITATION_STATUS_LABELS[status]}
                      </Badge>
                    </div>
                    {status === 'pending' && (
                      <Button variant="danger" block className="mt-3" onClick={() => setRevoking(inv)} data-testid="admin-invite-revoke">
                        {t('invite.revoke')}
                      </Button>
                    )}
                  </Card>
                </li>
              );
            })}
        </ul>
      )}
      <BottomSheet open={creating} onClose={() => setCreating(false)} title={t('invite.newTitle')}>
        {creating && <CreateInvitationForm />}
      </BottomSheet>
      <ConfirmSheet
        open={revoking !== null}
        title={t('invite.revokeTitle')}
        message={t('invite.revokeText')}
        confirmLabel={t('invite.revoke')}
        loading={revoke.isPending}
        onClose={() => setRevoking(null)}
        onConfirm={() =>
          revoking &&
          revoke.mutate(revoking.id, {
            onSuccess: () => {
              setRevoking(null);
              toast.show(t('invite.revoked'), { variant: 'success' });
            },
            onError: (e) => {
              setRevoking(null);
              toast.show(errorMessage(e), { variant: 'error' });
            },
          })
        }
      />
    </div>
  );
}

function CreateInvitationForm() {
  const { t } = useTranslation('admin');
  const create = useCreateInvitation();
  const [role, setRole] = useState<UserRole>('user');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [hours, setHours] = useState(24);
  const [error, setError] = useState<string | null>(null);
  const roleOptions: ReadonlyArray<{ value: UserRole; label: string }> = [
    { value: 'user', label: ROLE_LABELS.user },
    { value: 'admin', label: ROLE_LABELS.admin },
  ];

  if (create.data?.url) {
    return (
      <div className="pb-4">
        <LinkReveal url={create.data.url} expiresAt={create.data.expires_at} testId="admin-invite-url" />
      </div>
    );
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim()) {
      const err = displayNameError(name);
      if (err) return setError(t('invite.nameError', { error: err }));
    }
    if (email.trim() && !EMAIL_RE.test(email.trim())) return setError(i18n.t('auth:signupErrors.emailInvalid'));
    setError(null);
    const body: CreateInvitationRequest = {
      role,
      suggested_name: name.trim() || null,
      access_email: email.trim() || null,
      expires_in_hours: hours,
    };
    create.mutate(body, { onError: (x) => setError(errorMessage(x)) });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4 pb-4" noValidate>
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium text-muted">{t('user.role')}</span>
        <SegmentedControl kind="radio" options={roleOptions} value={role} onChange={setRole} ariaLabel={t('user.role')} testIdPrefix="admin-invite-role" />
        {role === 'admin' && <p className="text-sm text-carbs">{t('invite.adminWarning')}</p>}
      </div>
      <Input label={t('invite.name')} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} data-testid="admin-invite-name" />
      <Input
        label={t('invite.accessEmail')}
        type="email"
        inputMode="email"
        autoCapitalize="none"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        hint={t('invite.accessHint')}
        data-testid="admin-invite-email"
      />
      <label className="flex flex-col gap-1.5">
        <span className="text-sm font-medium text-muted">{t('invite.validity')}</span>
        <select className={SELECT} value={hours} onChange={(e) => setHours(Number(e.target.value))} data-testid="admin-invite-duration">
          {DURATION_HOURS.map((h) => (
            <option key={h} value={h}>
              {durationLabel(h)}
            </option>
          ))}
        </select>
      </label>
      {error && (
        <p role="alert" className="rounded-xl bg-danger/15 p-3 text-sm text-danger">
          {error}
        </p>
      )}
      <Button type="submit" size="lg" block loading={create.isPending} data-testid="admin-invite-submit">
        {t('invite.submit')}
      </Button>
    </form>
  );
}

// ───────────── Journal global ─────────────

export function AuditTab() {
  const { t } = useTranslation('admin');
  const users = useAdminUsers();
  const [filter, setFilter] = useState<AdminAuditFilter>({ event: '', user_id: null });
  const audit = useAdminAudit(filter);
  const entries = audit.data?.pages.flat() ?? [];

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
        <select
          aria-label={t('audit.filterEvent')}
          className={SELECT}
          value={filter.event}
          onChange={(e) => setFilter((f) => ({ ...f, event: e.target.value as AuditEvent | '' }))}
          data-testid="admin-audit-event"
        >
          <option value="">{t('audit.allEvents')}</option>
          {AUDIT_EVENTS.map((ev) => (
            <option key={ev} value={ev}>
              {auditLabel(ev)}
            </option>
          ))}
        </select>
        <select
          aria-label={t('audit.filterUser')}
          className={SELECT}
          value={filter.user_id ?? ''}
          onChange={(e) => setFilter((f) => ({ ...f, user_id: e.target.value ? Number(e.target.value) : null }))}
          data-testid="admin-audit-user"
        >
          <option value="">{t('audit.allAccounts')}</option>
          {(users.data ?? []).map((u) => (
            <option key={u.id} value={u.id}>
              {u.username}
            </option>
          ))}
        </select>
      </div>
      {audit.isPending ? (
        <div className="flex justify-center py-10 text-accent">
          <Spinner />
        </div>
      ) : audit.isError ? (
        <AdminError error={audit.error} onRetry={() => void audit.refetch()} />
      ) : entries.length === 0 ? (
        <EmptyState title={i18n.t('auth:security.noEvent')} description={t('audit.noMatch')} />
      ) : (
        <Card padded={false} className="px-4">
          <AuditList entries={entries} showUser />
        </Card>
      )}
      {audit.hasNextPage && (
        <Button variant="secondary" block loading={audit.isFetchingNextPage} onClick={() => void audit.fetchNextPage()}>
          {t('audit.loadMore')}
        </Button>
      )}
    </div>
  );
}
