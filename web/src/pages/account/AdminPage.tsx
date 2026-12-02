import { useState, type FormEvent } from 'react';
import { Navigate } from 'react-router-dom';
import type { AdminUser, AuditEvent, CreateInvitationRequest, InvitationInfo, UserRole } from '@shared/types';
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
} from '../../components';
import { CopyButton } from '../../components/account/CopyButton';
import { QrCode } from '../../components/account/QrCode';
import { AUDIT_EVENTS, auditLabel, isAdminRole, ROLE_LABELS } from '../../lib/audit';
import { cn } from '../../lib/cn';
import { formatAgo, formatDateTime } from '../../lib/datetime';
import { displayNameError } from '../../lib/accountRules';
import { AuditList } from './SecurityPage';

type Tab = 'users' | 'invitations' | 'audit';
const TABS: ReadonlyArray<{ value: Tab; label: string }> = [
  { value: 'users', label: 'Utilisateurs' },
  { value: 'invitations', label: 'Invitations' },
  { value: 'audit', label: 'Journal' },
];
const ROLE_OPTIONS: ReadonlyArray<{ value: UserRole; label: string }> = [
  { value: 'user', label: 'Utilisateur' },
  { value: 'admin', label: 'Administrateur' },
];
const DURATIONS: ReadonlyArray<{ hours: number; label: string }> = [
  { hours: 1, label: '1 heure' },
  { hours: 24, label: '24 heures' },
  { hours: 72, label: '3 jours' },
  { hours: 168, label: '7 jours' },
];
const SELECT =
  'min-h-[48px] w-full min-w-0 rounded-xl border border-border bg-surface2 px-3 text-base text-text focus:border-accent focus:outline-none';
const nf = new Intl.NumberFormat('fr-CH');
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** `/admin` — gestion des comptes, invitations et journal global (contrôles réels côté serveur). */
export function AdminPage() {
  const me = useMe();
  const [tab, setTab] = useState<Tab>('users');
  // Un non-administrateur ne voit rien de cette page (le serveur répond de toute façon 404 sur /api/admin/*).
  if (!isAdminRole(me.data?.user.role)) return <Navigate to="/" replace />;
  return (
    <>
      <PageHeader title="Administration" back />
      <SegmentedControl options={TABS} value={tab} onChange={setTab} ariaLabel="Sections d’administration" testIdPrefix="admin-tab" className="mb-4" />
      {tab === 'users' && <UsersTab />}
      {tab === 'invitations' && <InvitationsTab />}
      {tab === 'audit' && <AuditTab />}
    </>
  );
}

/** Erreur de chargement admin : propose de confirmer l'identité si la réauthentification a été annulée. */
export function AdminError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { requestReauth } = useReauth();
  if (isApiError(error) && error.code === 'REAUTH_REQUIRED') {
    return (
      <EmptyState
        title="Confirmation requise"
        description="L’administration nécessite de confirmer votre identité (valable 10 minutes)."
        action={
          <Button block onClick={() => void requestReauth().then((ok) => ok && onRetry())}>
            Confirmer mon identité
          </Button>
        }
      />
    );
  }
  return <ErrorState error={error} onRetry={onRetry} />;
}

export function Badge({ tone, children }: { tone: 'ok' | 'warn' | 'muted' | 'danger'; children: React.ReactNode }) {
  const cls = {
    ok: 'bg-accent/15 text-accent',
    warn: 'bg-carbs/15 text-carbs',
    muted: 'bg-surface2 text-muted',
    danger: 'bg-danger/15 text-danger',
  }[tone];
  return <span className={cn('whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold', cls)}>{children}</span>;
}

export const STATUS_LABELS: Record<AdminUser['status'], string> = { active: 'Actif', disabled: 'Désactivé', pending: 'En attente' };

export function twoFactorSummary(u: AdminUser): string {
  const parts: string[] = [];
  if (u.passkey_count) parts.push(`${nf.format(u.passkey_count)} passkey${u.passkey_count > 1 ? 's' : ''}`);
  if (u.totp_enabled) parts.push('code à 6 chiffres');
  return parts.length ? parts.join(' + ') : 'aucune 2FA';
}

/** Lien affiché une seule fois (copier + QR code). */
export function LinkReveal({ url, expiresAt, testId }: { url: string; expiresAt?: string; testId: string }) {
  return (
    <div className="flex flex-col gap-3">
      <p className="rounded-xl border border-carbs/40 bg-carbs/10 p-3 text-sm">
        Ce lien ne sera plus affiché. Transmettez-le par un canal sûr (en main propre, messagerie chiffrée).
        {expiresAt ? ` Valable jusqu’au ${formatDateTime(expiresAt)}.` : ''}
      </p>
      <p data-testid={testId} className="select-all break-all rounded-xl bg-surface2 p-3 font-mono text-sm">
        {url}
      </p>
      <CopyButton text={url} label="Copier le lien" block successMessage="Lien copié." />
      <QrCode value={url} label="QR code du lien" />
    </div>
  );
}

// ───────────── Utilisateurs ─────────────

function UsersTab() {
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
  if (users.data.length === 0) return <EmptyState title="Aucun utilisateur" />;
  const current = users.data.find((u) => u.id === selected) ?? null;
  return (
    <>
      <ul className="flex flex-col gap-3">
        {users.data.map((u) => (
          <li key={u.id}>
            <button
              type="button"
              onClick={() => setSelected(u.id)}
              data-testid="admin-user-item"
              className="flex w-full flex-col gap-1 rounded-2xl border border-border/60 bg-surface p-4 text-left active:bg-surface2"
            >
              <span className="flex flex-wrap items-center gap-2">
                <span className="truncate font-semibold">{u.display_name}</span>
                <span className="text-sm text-muted">@{u.username}</span>
                {u.id === me.data?.user?.id && <Badge tone="muted">vous</Badge>}
              </span>
              <span className="flex flex-wrap gap-2">
                <Badge tone={u.status === 'active' ? 'ok' : u.status === 'disabled' ? 'danger' : 'warn'}>{STATUS_LABELS[u.status]}</Badge>
                <Badge tone={u.role === 'admin' ? 'warn' : 'muted'}>{ROLE_LABELS[u.role]}</Badge>
                <Badge tone={u.passkey_count || u.totp_enabled ? 'ok' : 'danger'}>{twoFactorSummary(u)}</Badge>
              </span>
              <span className="text-sm text-muted">
                Dernière connexion : {u.last_login_at ? formatAgo(u.last_login_at) : 'jamais'} · IA :{' '}
                <span className="tabular-nums">
                  {nf.format(u.ai_used_today)} / {u.ai_daily_limit === null ? 'défaut' : nf.format(u.ai_daily_limit)}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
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
      <p className="text-sm text-muted">
        @{user.username} · créé le {formatDateTime(user.created_at)}
        <br />
        {twoFactorSummary(user)} · {nf.format(user.recovery_codes_left)} codes de secours
      </p>
      {error && (
        <p role="alert" className="rounded-xl bg-danger/15 p-3 text-sm text-danger">
          {error}
        </p>
      )}

      <section className="flex flex-col gap-2">
        <h3 className="font-semibold">Statut : {STATUS_LABELS[user.status]}</h3>
        <Button
          variant={user.status === 'disabled' ? 'secondary' : 'danger'}
          block
          disabled={isSelf}
          loading={update.isPending && update.variables?.patch.status !== undefined}
          onClick={() =>
            patch(
              { status: user.status === 'disabled' ? 'active' : 'disabled' },
              user.status === 'disabled' ? 'Compte réactivé.' : 'Compte désactivé, ses sessions sont fermées.',
            )
          }
          data-testid="admin-user-disable"
        >
          {user.status === 'disabled' ? 'Réactiver le compte' : 'Désactiver le compte'}
        </Button>
        {isSelf && <p className="text-xs text-muted">Vous ne pouvez pas désactiver votre propre compte.</p>}
      </section>

      {user.role !== 'superadmin' && (
      <section className="flex flex-col gap-2">
        <h3 className="font-semibold">Rôle</h3>
        <SegmentedControl
          kind="radio"
          options={ROLE_OPTIONS}
          value={user.role}
          onChange={(role) => role !== user.role && patch({ role }, `Rôle : ${ROLE_LABELS[role]}.`)}
          ariaLabel="Rôle"
          testIdPrefix="admin-user-role"
        />
      </section>
      )}

      {legacy && (
      <section className="flex flex-col gap-2">
        <h3 className="font-semibold">Quota IA quotidien</h3>
        <p className="text-sm text-muted">
          Utilisé aujourd’hui : <span className="tabular-nums">{nf.format(user.ai_used_today)}</span>. Vide = valeur par défaut du serveur.
        </p>
        <div className="flex items-end gap-2">
          <NumberField
            label="Appels par jour"
            integer
            value={limit}
            onChange={setLimit}
            className="flex-1"
            data-testid="admin-user-quota"
          />
          <Button
            variant="secondary"
            onClick={() => {
              if (limit !== null && (!Number.isInteger(limit) || limit < 0 || limit > 10_000)) {
                setError('Quota : nombre entier entre 0 et 10 000.');
                return;
              }
              patch({ ai_daily_limit: limit }, 'Quota IA enregistré.');
            }}
          >
            Enregistrer
          </Button>
        </div>
      </section>
      )}

      {legacy && (
      <section className="flex flex-col gap-2">
        <h3 className="font-semibold">E-mail Cloudflare Access</h3>
        <div className="flex items-end gap-2">
          <Input
            label="E-mail (facultatif)"
            type="email"
            inputMode="email"
            autoCapitalize="none"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="flex-1"
          />
          <Button
            variant="secondary"
            onClick={() => {
              const v = email.trim();
              if (v && !EMAIL_RE.test(v)) return setError('Adresse e-mail invalide.');
              patch({ access_email: v || null }, 'E-mail Access enregistré.');
            }}
          >
            Enregistrer
          </Button>
        </div>
      </section>
      )}

      <section className="flex flex-col gap-2">
        <h3 className="font-semibold">Réinitialisation</h3>
        {resetUrl ? (
          <LinkReveal url={resetUrl.url} expiresAt={resetUrl.expires_at} testId="admin-reset-url" />
        ) : (
          <>
            <label className="flex min-h-[48px] items-center gap-3 rounded-xl bg-surface2 p-3">
              <input
                type="checkbox"
                checked={remove2fa}
                onChange={(e) => setRemove2fa(e.target.checked)}
                className="h-6 w-6 shrink-0 accent-[#C6FF3D]"
                data-testid="admin-user-reset-remove2fa"
              />
              <span className="text-sm">Retirer la 2FA et les passkeys (appareil perdu)</span>
            </label>
            <p className="text-xs text-muted" data-testid="admin-user-reset-hint">
              {remove2fa
                ? 'Le lien permet de choisir une nouvelle méthode de connexion puis de configurer une nouvelle 2FA.'
                : 'Le lien permet seulement de choisir un nouveau mot de passe ; la 2FA actuelle reste exigée à la connexion.'}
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
              Créer un lien de réinitialisation
            </Button>
          </>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <h3 className="font-semibold text-danger">Zone dangereuse</h3>
        <Button variant="danger" block disabled={isSelf} onClick={() => setConfirmDelete(true)} data-testid="admin-user-delete">
          Supprimer le compte et ses données
        </Button>
      </section>

      <BottomSheet
        open={confirmDelete}
        onClose={() => {
          setConfirmDelete(false);
          setTyped('');
        }}
        title={`Supprimer « ${user.username} » ?`}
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
                    toast.show('Compte supprimé.', { variant: 'success' });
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
              Supprimer définitivement
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-3">
          <p className="text-muted">Toutes ses données seront définitivement effacées.</p>
          <Input
            label="Saisissez le nom d’utilisateur pour confirmer"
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
  const invitations = useInvitations();
  const revoke = useRevokeInvitation();
  const toast = useToast();
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState<InvitationInfo | null>(null);

  return (
    <div className="flex flex-col gap-4">
      <Button size="lg" block onClick={() => setCreating(true)} data-testid="admin-invite-create">
        Inviter quelqu’un
      </Button>
      {invitations.isPending ? (
        <div className="flex justify-center py-10 text-accent">
          <Spinner />
        </div>
      ) : invitations.isError ? (
        <AdminError error={invitations.error} onRetry={() => void invitations.refetch()} />
      ) : invitations.data.length === 0 ? (
        <EmptyState title="Aucune invitation" description="Les liens d’invitation créés apparaîtront ici." />
      ) : (
        <ul className="flex flex-col gap-3">
          {[...invitations.data]
            .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
            .map((inv) => {
              const status = invitationStatus(inv);
              return (
                <li key={inv.id} data-testid="admin-invite-item">
                  <Card>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate font-semibold">{inv.suggested_name || 'Sans nom suggéré'}</p>
                        <p className="text-sm text-muted">
                          {ROLE_LABELS[inv.role]} · créée {formatAgo(inv.created_at)}
                        </p>
                        <p className="text-sm text-muted">
                          {status === 'used'
                            ? `Utilisée le ${formatDateTime(inv.used_at)}`
                            : `Expire le ${formatDateTime(inv.expires_at)}`}
                        </p>
                      </div>
                      <Badge tone={status === 'pending' ? 'ok' : status === 'used' ? 'muted' : 'danger'}>
                        {INVITATION_STATUS_LABELS[status]}
                      </Badge>
                    </div>
                    {status === 'pending' && (
                      <Button variant="danger" block className="mt-3" onClick={() => setRevoking(inv)} data-testid="admin-invite-revoke">
                        Révoquer
                      </Button>
                    )}
                  </Card>
                </li>
              );
            })}
        </ul>
      )}
      <BottomSheet open={creating} onClose={() => setCreating(false)} title="Nouvelle invitation">
        {creating && <CreateInvitationForm />}
      </BottomSheet>
      <ConfirmSheet
        open={revoking !== null}
        title="Révoquer cette invitation ?"
        message="Le lien ne pourra plus être utilisé."
        confirmLabel="Révoquer"
        loading={revoke.isPending}
        onClose={() => setRevoking(null)}
        onConfirm={() =>
          revoking &&
          revoke.mutate(revoking.id, {
            onSuccess: () => {
              setRevoking(null);
              toast.show('Invitation révoquée.', { variant: 'success' });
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
  const create = useCreateInvitation();
  const [role, setRole] = useState<UserRole>('user');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [hours, setHours] = useState(24);
  const [error, setError] = useState<string | null>(null);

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
      if (err) return setError(`Nom suggéré : ${err}`);
    }
    if (email.trim() && !EMAIL_RE.test(email.trim())) return setError('Adresse e-mail invalide.');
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
        <span className="text-sm font-medium text-muted">Rôle</span>
        <SegmentedControl kind="radio" options={ROLE_OPTIONS} value={role} onChange={setRole} ariaLabel="Rôle" testIdPrefix="admin-invite-role" />
        {role === 'admin' && <p className="text-sm text-carbs">Un administrateur gère tous les comptes.</p>}
      </div>
      <Input label="Nom suggéré (facultatif)" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} data-testid="admin-invite-name" />
      <Input
        label="E-mail Cloudflare Access (facultatif)"
        type="email"
        inputMode="email"
        autoCapitalize="none"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        hint="Si renseigné, ce compte ne sera accepté qu’avec cette identité Access."
        data-testid="admin-invite-email"
      />
      <label className="flex flex-col gap-1.5">
        <span className="text-sm font-medium text-muted">Validité du lien</span>
        <select className={SELECT} value={hours} onChange={(e) => setHours(Number(e.target.value))} data-testid="admin-invite-duration">
          {DURATIONS.map((d) => (
            <option key={d.hours} value={d.hours}>
              {d.label}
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
        Créer le lien d’invitation
      </Button>
    </form>
  );
}

// ───────────── Journal global ─────────────

export function AuditTab() {
  const users = useAdminUsers();
  const [filter, setFilter] = useState<AdminAuditFilter>({ event: '', user_id: null });
  const audit = useAdminAudit(filter);
  const entries = audit.data?.pages.flat() ?? [];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <select
          aria-label="Filtrer par événement"
          className={SELECT}
          value={filter.event}
          onChange={(e) => setFilter((f) => ({ ...f, event: e.target.value as AuditEvent | '' }))}
          data-testid="admin-audit-event"
        >
          <option value="">Tous les événements</option>
          {AUDIT_EVENTS.map((ev) => (
            <option key={ev} value={ev}>
              {auditLabel(ev)}
            </option>
          ))}
        </select>
        <select
          aria-label="Filtrer par utilisateur"
          className={SELECT}
          value={filter.user_id ?? ''}
          onChange={(e) => setFilter((f) => ({ ...f, user_id: e.target.value ? Number(e.target.value) : null }))}
          data-testid="admin-audit-user"
        >
          <option value="">Tous les comptes</option>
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
        <EmptyState title="Aucun événement" description="Aucun événement ne correspond à ces filtres." />
      ) : (
        <Card padded={false} className="px-4">
          <AuditList entries={entries} showUser />
        </Card>
      )}
      {audit.hasNextPage && (
        <Button variant="secondary" block loading={audit.isFetchingNextPage} onClick={() => void audit.fetchNextPage()}>
          Charger plus
        </Button>
      )}
    </div>
  );
}
