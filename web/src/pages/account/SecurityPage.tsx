import { useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Trans, useTranslation } from 'react-i18next';
import type { AuditEntry, AuthUser, PasskeyInfo, SessionInfo } from '@shared/types';
import i18n from '../../i18n';
import { errorMessage } from '../../api/client';
import { useMe } from '../../api/hooks';
import {
  useAccountAudit,
  useChangePassword,
  useDeleteAccount,
  useDeletePasskey,
  useExportAccount,
  usePasskeys,
  useRegenerateRecoveryCodes,
  useRenamePasskey,
  useRevokeOtherSessions,
  useRevokeSession,
  useSessions,
  useTotpDisable,
} from '../../api/account';
import {
  BottomSheet,
  Button,
  Card,
  ConfirmSheet,
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
  PageSpinner,
  Spinner,
  useToast,
  useWideLayout,
} from '../../components';
import { PasswordField } from '../../components/account/PasswordField';
import { RecoveryCodesPanel } from '../../components/account/RecoveryCodesPanel';
import { PasskeySetupFlow, TotpSetupFlow } from '../../components/account/TwoFactorFlows';
import { assessPassword, downloadFile } from '../../lib/accountRules';
import { AUDIT_WARNING, auditDetails, auditLabel, AUTH_METHOD_LABELS, isAdminRole } from '../../lib/audit';
import { cn } from '../../lib/cn';
import { formatAgo, formatDateTime, formatDay } from '../../lib/datetime';
import { formatNumber, todayISO } from '../../lib/format';
import { passkeysSupported } from '../../lib/passkey';
import { useComfort } from '../../lib/preferences';
import { describeUserAgent } from '../../lib/userAgent';

/** Nombre de méthodes de double authentification (passkeys + TOTP). */
export const twoFactorCount = (u: Pick<AuthUser, 'passkey_count' | 'totp_enabled'>): number =>
  u.passkey_count + (u.totp_enabled ? 1 : 0);

/**
 * Retirer la dernière méthode 2FA est interdit aux administrateurs (2FA obligatoire) et aux comptes sans mot de
 * passe (la passkey est alors leur seul moyen de connexion). Pour les autres, la 2FA est facultative.
 */
export const mustKeepLastMethod = (u: Pick<AuthUser, 'role' | 'has_password' | 'passkey_count' | 'totp_enabled'>): boolean =>
  twoFactorCount(u) <= 1 && (isAdminRole(u.role) || !u.has_password);

/** Message affiché quand on tente de retirer la dernière méthode (langue courante). */
export const lastMethodMessage = (): string => i18n.t('auth:security.lastMethod');
/** @deprecated Texte français figé : préférer `lastMethodMessage()`. */
export const LAST_METHOD_MESSAGE =
  'Impossible : c’est votre dernière méthode de double authentification. Ajoutez d’abord une autre passkey ou l’application d’authentification.'; // i18n-ignore

const nf = (n: number) => formatNumber(n, 0);

/**
 * `/profil/securite` : passkeys, application d'authentification, mot de passe, codes de secours, appareils,
 * journal, export et suppression. Chaque méthode est expliquée en une phrase. En mode « grand confort », les
 * réglages avancés (application d'authentification, appareils, journal) sont regroupés sous un volet.
 */
export function SecurityPage() {
  const { t } = useTranslation(['auth', 'common']);
  const me = useMe();
  const comfort = useComfort();
  const [codes, setCodes] = useState<string[] | null>(null);
  const user = me.data?.user;
  useWideLayout();

  if (me.isPending) return <PageSpinner />;
  if (me.isError || !user) {
    return (
      <>
        <PageHeader title={t('common:nav.security')} back />
        <ErrorState error={me.error} onRetry={() => void me.refetch()} />
      </>
    );
  }

  const advanced = (
    <>
      <TotpCard user={user} onCodes={setCodes} />
      <SessionsCard />
      <AuditCard />
    </>
  );

  return (
    <>
      <PageHeader title={t('common:nav.security')} back />
      <div className="grid grid-cols-1 gap-4 pb-4 lg:grid-cols-2 lg:items-start" data-testid="security-page">
        <div className="flex flex-col gap-4">
          <TwoFactorIntro user={user} />
          <PasskeysCard user={user} onCodes={setCodes} />
          <PasswordCard user={user} />
          <RecoveryCard user={user} onCodes={setCodes} />
          {!comfort && <DataCard user={user} />}
        </div>
        <div className="flex flex-col gap-4">
          {comfort ? (
            <details className="group rounded-2xl border border-divider bg-surface" data-testid="security-advanced">
              <summary className="flex min-h-touch-lg cursor-pointer list-none items-center justify-between gap-3 px-4 py-2 text-lg font-semibold [&::-webkit-details-marker]:hidden">
                <span>{t('security.advanced')}</span>
                <span aria-hidden="true" className="text-muted transition-transform group-open:rotate-180">
                  ▾
                </span>
              </summary>
              <div className="flex flex-col gap-4 border-t border-divider p-3">{advanced}</div>
            </details>
          ) : (
            advanced
          )}
          {comfort && <DataCard user={user} />}
        </div>
      </div>
      <BottomSheet open={codes !== null} onClose={() => setCodes(null)} title={t('security.newCodes')}>
        {codes && (
          <RecoveryCodesPanel codes={codes} username={user.username} onContinue={() => setCodes(null)} continueLabel={t('security.done')} />
        )}
      </BottomSheet>
    </>
  );
}

/** 2FA facultative pour les utilisateurs (recommandée), obligatoire pour admin et super admin. */
function TwoFactorIntro({ user }: { user: AuthUser }) {
  const { t } = useTranslation('auth');
  if (isAdminRole(user.role)) {
    return (
      <p className="rounded-2xl border border-divider bg-surface p-4 text-sm" data-testid="security-2fa-required">
        <span className="block font-semibold">{t('twoFa.adminTitle')}</span>
        <span className="text-muted">{t('twoFa.adminText')}</span>
      </p>
    );
  }
  if (twoFactorCount(user) > 0 || !user.has_password) return null;
  return (
    <div className="rounded-2xl border border-accent/40 bg-accent/10 p-4" data-testid="security-2fa-recommend">
      <p className="font-semibold">{t('twoFa.recommendTitle')}</p>
      <p className="mt-1 text-sm">{t('explain.twoFa')}</p>
      <p className="mt-1 text-sm">{t('twoFa.recommendText')}</p>
    </div>
  );
}

function Status({ on, children }: { on: boolean; children: ReactNode }) {
  return (
    <span
      className={cn(
        'shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold',
        on ? 'bg-accent/15 text-accent' : 'bg-surface2 text-muted',
      )}
    >
      {children}
    </span>
  );
}

function InlineError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="rounded-xl bg-danger/15 p-3 text-sm text-danger">
      {message}
    </p>
  );
}

/** Explication en une phrase, sous le titre d'une carte. */
function Explain({ children }: { children: ReactNode }) {
  return <p className="text-sm text-muted">{children}</p>;
}

// ───────────── Passkeys ─────────────

function PasskeysCard({ user, onCodes }: { user: AuthUser; onCodes: (c: string[]) => void }) {
  const { t } = useTranslation(['auth', 'common']);
  const toast = useToast();
  const passkeys = usePasskeys();
  const rename = useRenamePasskey();
  const remove = useDeletePasskey();
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState<PasskeyInfo | null>(null);
  const [newName, setNewName] = useState('');
  const [deleting, setDeleting] = useState<PasskeyInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const isLast = mustKeepLastMethod(user);

  return (
    <Card title={t('security.passkeys')} action={<Status on={user.passkey_count > 0}>{nf(user.passkey_count)}</Status>}>
      <div className="flex flex-col gap-3">
        <Explain>{t('explain.passkey')}</Explain>
        <InlineError message={error} />
        {passkeys.isPending ? (
          <div className="flex justify-center py-4 text-accent">
            <Spinner />
          </div>
        ) : passkeys.isError ? (
          <ErrorState error={passkeys.error} onRetry={() => void passkeys.refetch()} />
        ) : passkeys.data.length === 0 ? (
          <p className="text-sm text-muted">{t('security.noPasskey')}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-divider">
            {passkeys.data.map((p) => (
              <li key={p.id} data-testid="passkey-item" className="flex flex-col gap-2 py-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="break-words font-medium">{p.name}</p>
                    <p className="text-sm text-muted">
                      {t('security.addedOn', { date: formatDay(p.created_at) })}
                      {p.last_used_at ? ` · ${t('security.usedAgo', { ago: formatAgo(p.last_used_at) })}` : ''}
                    </p>
                  </div>
                  {p.backed_up && <Status on>{t('security.synced')}</Status>}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    className="flex-1"
                    onClick={() => {
                      setRenaming(p);
                      setNewName(p.name);
                    }}
                    data-testid="passkey-rename"
                  >
                    {t('security.rename')}
                  </Button>
                  <Button
                    variant="danger"
                    className="flex-1"
                    onClick={() => (isLast ? setError(lastMethodMessage()) : setDeleting(p))}
                    aria-disabled={isLast}
                    data-testid="passkey-delete"
                  >
                    {t('common:actions.delete')}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <Button block onClick={() => setAdding(true)} disabled={!passkeysSupported()} data-testid="passkey-add">
          {t('security.addPasskey')}
        </Button>
        {!passkeysSupported() && <p className="text-sm text-muted">{t('login.passkeyUnsupported')}</p>}
      </div>

      <BottomSheet open={adding} onClose={() => setAdding(false)} title={t('security.newPasskey')}>
        {adding && (
          <PasskeySetupFlow
            submitLabel={t('security.createPasskey')}
            onDone={(codes) => {
              setAdding(false);
              toast.show(t('security.passkeyAdded'), { variant: 'success' });
              if (codes) onCodes(codes);
            }}
          />
        )}
      </BottomSheet>

      <BottomSheet
        open={renaming !== null}
        onClose={() => setRenaming(null)}
        title={t('security.renameTitle')}
        footer={
          <div className="pb-3">
            <Button
              block
              loading={rename.isPending}
              disabled={!newName.trim()}
              onClick={() =>
                renaming &&
                rename.mutate(
                  { id: renaming.id, name: newName.trim() },
                  {
                    onSuccess: () => setRenaming(null),
                    onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
                  },
                )
              }
            >
              {t('common:actions.save')}
            </Button>
          </div>
        }
      >
        <Input label={t('security.name')} value={newName} maxLength={40} onChange={(e) => setNewName(e.target.value)} />
      </BottomSheet>

      <ConfirmSheet
        open={deleting !== null}
        title={t('security.deletePasskeyTitle')}
        message={t('security.deletePasskeyText', { name: deleting?.name ?? '' })}
        loading={remove.isPending}
        onClose={() => setDeleting(null)}
        onConfirm={() =>
          deleting &&
          remove.mutate(deleting.id, {
            onSuccess: () => {
              setDeleting(null);
              setError(null);
              toast.show(t('security.passkeyDeleted'), { variant: 'success' });
            },
            onError: (e) => {
              setDeleting(null);
              setError(errorMessage(e));
            },
          })
        }
      />
    </Card>
  );
}

// ───────────── TOTP ─────────────

function TotpCard({ user, onCodes }: { user: AuthUser; onCodes: (c: string[]) => void }) {
  const { t } = useTranslation('auth');
  const toast = useToast();
  const disable = useTotpDisable();
  const [setup, setSetup] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <Card
      title={t('setup.titleTotp')}
      action={<Status on={user.totp_enabled}>{user.totp_enabled ? t('security.on') : t('security.off')}</Status>}
    >
      <div className="flex flex-col gap-3">
        <Explain>{t('explain.totp')}</Explain>
        <InlineError message={error} />
        {user.totp_enabled ? (
          <Button
            variant="danger"
            block
            onClick={() => (mustKeepLastMethod(user) ? setError(lastMethodMessage()) : setConfirm(true))}
            data-testid="totp-disable"
          >
            {t('security.disable')}
          </Button>
        ) : user.has_password ? (
          <Button block variant="secondary" onClick={() => setSetup(true)} data-testid="totp-enable">
            {t('security.enable')}
          </Button>
        ) : (
          <p className="text-sm text-muted">{t('security.totpNeedsPassword')}</p>
        )}
      </div>
      <BottomSheet open={setup} onClose={() => setSetup(false)} title={t('security.enableTotpTitle')}>
        {setup && (
          <TotpSetupFlow
            onDone={(codes) => {
              setSetup(false);
              toast.show(t('security.totpEnabled'), { variant: 'success' });
              if (codes) onCodes(codes);
            }}
          />
        )}
      </BottomSheet>
      <ConfirmSheet
        open={confirm}
        title={t('security.disableTotpTitle')}
        message={t('security.disableTotpText')}
        confirmLabel={t('security.disable')}
        loading={disable.isPending}
        onClose={() => setConfirm(false)}
        onConfirm={() =>
          disable.mutate(undefined, {
            onSuccess: () => {
              setConfirm(false);
              setError(null);
            },
            onError: (e) => {
              setConfirm(false);
              setError(errorMessage(e));
            },
          })
        }
      />
    </Card>
  );
}

// ───────────── Mot de passe ─────────────

function PasswordCard({ user }: { user: AuthUser }) {
  const { t } = useTranslation(['auth', 'common']);
  const toast = useToast();
  const change = useChangePassword();
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setOpen(false);
    setCurrent('');
    setNext('');
    setError(null);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (user.has_password && !current) return setError(t('security.currentRequired'));
    const a = assessPassword(next, user.username);
    if (!a.valid) return setError(a.label);
    setError(null);
    change.mutate(user.has_password ? { current_password: current, new_password: next } : { new_password: next }, {
      onSuccess: () => {
        close();
        toast.show(t('security.passwordSaved'), { variant: 'success', duration: 5000 });
      },
      onError: (x) => setError(errorMessage(x)),
    });
  };

  const title = user.has_password ? t('security.changePassword') : t('security.setPassword');
  return (
    <Card
      title={t('login.password')}
      action={<Status on={user.has_password}>{user.has_password ? t('security.passwordSet') : t('security.passwordNone')}</Status>}
    >
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted">{user.has_password ? t('security.passwordChangeHint') : t('security.passwordOptional')}</p>
        <Button variant="secondary" block onClick={() => setOpen(true)} data-testid="password-change">
          {title}
        </Button>
      </div>
      <BottomSheet open={open} onClose={close} title={title}>
        <form onSubmit={submit} className="flex flex-col gap-4 pb-2" noValidate>
          {/* Nom d'utilisateur caché : permet au trousseau iCloud d'associer le mot de passe au bon compte. */}
          <input type="text" name="username" autoComplete="username" value={user.username} readOnly hidden />
          {user.has_password && (
            <PasswordField
              label={t('security.currentPassword')}
              autoComplete="current-password"
              value={current}
              onChange={setCurrent}
              data-testid="password-current"
            />
          )}
          <PasswordField
            label={t('reset.newPassword')}
            autoComplete="new-password"
            value={next}
            onChange={setNext}
            username={user.username}
            showStrength
            data-testid="password-new"
          />
          <InlineError message={error} />
          <Button type="submit" size="lg" block loading={change.isPending} data-testid="password-submit">
            {t('common:actions.save')}
          </Button>
        </form>
      </BottomSheet>
    </Card>
  );
}

// ───────────── Codes de secours ─────────────

function RecoveryCard({ user, onCodes }: { user: AuthUser; onCodes: (c: string[]) => void }) {
  const { t } = useTranslation('auth');
  const regen = useRegenerateRecoveryCodes();
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const left = user.recovery_codes_left;
  const low = left <= 3;
  return (
    <Card title={t('recoveryCodes.listLabel')}>
      <div className="flex flex-col gap-3">
        <Explain>{t('explain.recovery')}</Explain>
        <p className={cn('text-sm', low ? 'text-carbs' : 'text-muted')} data-testid="recovery-left">
          <Trans
            t={t}
            i18nKey={low ? 'security.codesLeftLow' : 'security.codesLeft'}
            count={left}
            values={{ n: nf(left) }}
            components={{ big: <span className="text-2xl font-bold tabular-nums text-text" /> }}
          />
        </p>
        <InlineError message={error} />
        <Button variant="secondary" block onClick={() => setConfirm(true)} data-testid="recovery-regenerate">
          {t('security.regenerate')}
        </Button>
      </div>
      <ConfirmSheet
        open={confirm}
        title={t('security.regenerateTitle')}
        message={t('security.regenerateText')}
        confirmLabel={t('security.regenerateConfirm')}
        loading={regen.isPending}
        onClose={() => setConfirm(false)}
        onConfirm={() =>
          regen.mutate(undefined, {
            onSuccess: (codes) => {
              setConfirm(false);
              setError(null);
              if (codes.length) onCodes(codes);
            },
            onError: (e) => {
              setConfirm(false);
              setError(errorMessage(e));
            },
          })
        }
      />
    </Card>
  );
}

// ───────────── Sessions ─────────────

function SessionsCard() {
  const { t } = useTranslation('auth');
  const toast = useToast();
  const sessions = useSessions();
  const revoke = useRevokeSession();
  const revokeOthers = useRevokeOtherSessions();
  const [confirmAll, setConfirmAll] = useState(false);

  const sorted = [...(sessions.data ?? [])].sort((a, b) =>
    a.current !== b.current ? (a.current ? -1 : 1) : a.last_seen_at < b.last_seen_at ? 1 : -1,
  );
  const others = sorted.filter((s) => !s.current).length;

  return (
    <Card title={t('security.devices')}>
      {sessions.isPending ? (
        <div className="flex justify-center py-4 text-accent">
          <Spinner />
        </div>
      ) : sessions.isError ? (
        <ErrorState error={sessions.error} onRetry={() => void sessions.refetch()} />
      ) : (
        <div className="flex flex-col gap-3">
          <ul className="flex flex-col divide-y divide-divider">
            {sorted.map((s) => (
              <SessionRow
                key={s.id}
                session={s}
                busy={revoke.isPending && revoke.variables === s.id}
                onRevoke={() =>
                  revoke.mutate(s.id, {
                    onSuccess: () => toast.show(t('security.deviceRevoked'), { variant: 'success' }),
                    onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
                  })
                }
              />
            ))}
          </ul>
          {others > 0 && (
            <Button variant="danger" block onClick={() => setConfirmAll(true)} data-testid="sessions-revoke-others">
              {t('security.revokeOthers')}
            </Button>
          )}
        </div>
      )}
      <ConfirmSheet
        open={confirmAll}
        title={t('security.revokeOthersTitle')}
        message={t('security.revokeOthersText', { count: others, n: nf(others) })}
        confirmLabel={t('security.revokeConfirm')}
        loading={revokeOthers.isPending}
        onClose={() => setConfirmAll(false)}
        onConfirm={() =>
          revokeOthers.mutate(undefined, {
            onSuccess: () => {
              setConfirmAll(false);
              toast.show(t('security.othersRevoked'), { variant: 'success' });
            },
            onError: (e) => {
              setConfirmAll(false);
              toast.show(errorMessage(e), { variant: 'error' });
            },
          })
        }
      />
    </Card>
  );
}

function SessionRow({ session: s, onRevoke, busy }: { session: SessionInfo; onRevoke: () => void; busy: boolean }) {
  const { t } = useTranslation('auth');
  const device = describeUserAgent(s.user_agent);
  return (
    <li data-testid="session-item" className="flex flex-wrap items-center gap-3 py-3">
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2 font-medium">
          <span className="break-words">{device}</span>
          {s.current && <Status on>{t('security.thisDevice')}</Status>}
        </p>
        <p className="text-sm text-muted">
          {s.current ? t('security.activeNow') : t('security.activeAgo', { ago: formatAgo(s.last_seen_at) })}
          {s.ip ? ` · ${s.ip}` : ''}
        </p>
        <p className="text-xs text-muted">
          {AUTH_METHOD_LABELS[s.auth_method] ?? s.auth_method} · {t('security.connectedOn', { date: formatDay(s.created_at) })}
        </p>
      </div>
      {!s.current && (
        <Button
          variant="secondary"
          loading={busy}
          onClick={onRevoke}
          data-testid="session-revoke"
          aria-label={t('security.revokeDevice', { device })}
        >
          {t('security.revoke')}
        </Button>
      )}
    </li>
  );
}

// ───────────── Journal ─────────────

function AuditCard() {
  const { t } = useTranslation('auth');
  const audit = useAccountAudit();
  const [all, setAll] = useState(false);
  const entries = audit.data ?? [];
  const shown = all ? entries : entries.slice(0, 10);
  return (
    <Card title={t('security.journal')}>
      {audit.isPending ? (
        <div className="flex justify-center py-4 text-accent">
          <Spinner />
        </div>
      ) : audit.isError ? (
        <ErrorState error={audit.error} onRetry={() => void audit.refetch()} />
      ) : entries.length === 0 ? (
        <EmptyState title={t('security.noEvent')} className="py-4" />
      ) : (
        <div className="flex flex-col gap-2">
          <AuditList entries={shown} />
          {entries.length > shown.length && (
            <Button variant="ghost" block onClick={() => setAll(true)}>
              {t('security.showAll', { n: nf(entries.length) })}
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}

export function AuditList({ entries, showUser }: { entries: AuditEntry[]; showUser?: boolean }) {
  const { t } = useTranslation('auth');
  return (
    <ul className="flex flex-col divide-y divide-divider">
      {entries.map((e) => {
        const details = auditDetails(e);
        return (
          <li key={e.id} data-testid="audit-item" className="py-2.5">
            <p className={cn('font-medium', AUDIT_WARNING.has(e.event) && 'text-danger')}>{auditLabel(e.event)}</p>
            <p className="break-words text-sm text-muted">
              {formatDateTime(e.at)}
              {showUser && e.username ? ` · ${e.username}` : ''}
              {showUser && e.actor_username && e.actor_id !== e.user_id ? ` · ${t('security.by', { name: e.actor_username })}` : ''}
              {e.ip ? ` · ${e.ip}` : ''}
            </p>
            {details && <p className="break-words text-xs text-muted">{details}</p>}
          </li>
        );
      })}
    </ul>
  );
}

// ───────────── Données ─────────────

function DataCard({ user }: { user: AuthUser }) {
  const { t } = useTranslation(['auth', 'common']);
  const toast = useToast();
  const navigate = useNavigate();
  const exp = useExportAccount();
  const del = useDeleteAccount();
  const [step, setStep] = useState<0 | 1 | 2>(0);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);

  const doExport = () =>
    exp.mutate(undefined, {
      onSuccess: (data) => {
        downloadFile(`fitwebapp-export-${user.username}-${todayISO()}.json`, JSON.stringify(data, null, 2), 'application/json');
        toast.show(t('security.exported'), { variant: 'success' });
      },
      onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
    });

  const close = () => {
    setStep(0);
    setTyped('');
    setError(null);
  };

  return (
    <Card title={t('security.myData')}>
      <div className="flex flex-col gap-3">
        <Explain>{t('security.dataExplain')}</Explain>
        <Button variant="secondary" block loading={exp.isPending} onClick={doExport} data-testid="account-export">
          {t('security.export')}
        </Button>
        <Button variant="danger" block onClick={() => setStep(1)} data-testid="account-delete">
          {t('security.deleteAccount')}
        </Button>
      </div>
      <BottomSheet open={step > 0} onClose={close} title={t('security.deleteAccount')}>
        {step === 1 ? (
          <div className="flex flex-col gap-4 pb-2">
            <p>
              <Trans t={t} i18nKey="security.deleteWarning" components={{ strong: <strong /> }} />
            </p>
            <Button variant="danger" block onClick={() => setStep(2)} data-testid="account-delete-continue">
              {t('security.deleteUnderstand')}
            </Button>
            <Button variant="secondary" block onClick={close}>
              {t('common:actions.cancel')}
            </Button>
          </div>
        ) : (
          <form
            className="flex flex-col gap-4 pb-2"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              if (typed.trim() !== user.username) return;
              del.mutate(undefined, {
                onSuccess: () => navigate('/connexion', { replace: true }),
                onError: (x) => setError(errorMessage(x)),
              });
            }}
          >
            <Input
              label={
                <Trans
                  t={t}
                  i18nKey="security.deleteType"
                  values={{ username: user.username }}
                  components={{ strong: <strong className="text-text" /> }}
                />
              }
              value={typed}
              autoCapitalize="none"
              autoCorrect="off"
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setTyped(e.target.value)}
              data-testid="account-delete-confirm-input"
            />
            <InlineError message={error} />
            <Button
              type="submit"
              variant="danger"
              block
              loading={del.isPending}
              disabled={typed.trim() !== user.username}
              data-testid="account-delete-confirm"
            >
              {t('security.deleteForever')}
            </Button>
          </form>
        )}
      </BottomSheet>
    </Card>
  );
}
