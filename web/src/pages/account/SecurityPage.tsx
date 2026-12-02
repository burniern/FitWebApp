import { useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import type { AuditEntry, AuthUser, PasskeyInfo, SessionInfo } from '@shared/types';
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
} from '../../components';
import { PasswordField } from '../../components/account/PasswordField';
import { RecoveryCodesPanel } from '../../components/account/RecoveryCodesPanel';
import { PasskeySetupFlow, TotpSetupFlow } from '../../components/account/TwoFactorFlows';
import { assessPassword, downloadFile } from '../../lib/accountRules';
import { AUDIT_WARNING, auditDetails, auditLabel, AUTH_METHOD_LABELS, isAdminRole } from '../../lib/audit';
import { cn } from '../../lib/cn';
import { formatAgo, formatDateTime, formatDay } from '../../lib/datetime';
import { todayISO } from '../../lib/format';
import { passkeysSupported } from '../../lib/passkey';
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

export const LAST_METHOD_MESSAGE =
  'Impossible : c’est votre dernière méthode de double authentification. Ajoutez d’abord une autre passkey ou l’application d’authentification.';

const nf = new Intl.NumberFormat('fr-CH');

/** `/profil/securite` */
export function SecurityPage() {
  const me = useMe();
  const [codes, setCodes] = useState<string[] | null>(null);
  const user = me.data?.user;

  if (me.isPending) return <PageSpinner />;
  if (me.isError || !user) {
    return (
      <>
        <PageHeader title="Sécurité" back />
        <ErrorState error={me.error} onRetry={() => void me.refetch()} />
      </>
    );
  }

  return (
    <>
      <PageHeader title="Sécurité" back />
      <div className="flex flex-col gap-4">
        <TwoFactorIntro user={user} />
        <PasskeysCard user={user} onCodes={setCodes} />
        <TotpCard user={user} onCodes={setCodes} />
        <PasswordCard user={user} />
        <RecoveryCard user={user} onCodes={setCodes} />
        <SessionsCard />
        <AuditCard />
        <DataCard user={user} />
      </div>
      <BottomSheet open={codes !== null} onClose={() => setCodes(null)} title="Nouveaux codes de secours">
        {codes && <RecoveryCodesPanel codes={codes} username={user.username} onContinue={() => setCodes(null)} continueLabel="Terminé" />}
      </BottomSheet>
    </>
  );
}

const TWO_FA_TEXTS = {
  recommendTitle: 'Renforcer la sécurité (recommandé)',
  recommendText:
    'Ajoutez une passkey (Face ID) ou un code à 6 chiffres : même si quelqu’un découvre votre mot de passe, il ne pourra pas entrer.',
  recommendPasskey: 'Ajouter une passkey ci-dessous',
  adminTitle: 'Double authentification obligatoire',
  adminText:
    'Votre compte a des droits d’administration : la double authentification (passkey ou code à 6 chiffres) est obligatoire et vous ne pouvez pas retirer votre dernière méthode.',
} as const;

/** 2FA facultative pour les utilisateurs (recommandée), obligatoire pour admin et super admin. */
function TwoFactorIntro({ user }: { user: AuthUser }) {
  if (isAdminRole(user.role)) {
    return (
      <p className="rounded-2xl border border-border/60 bg-surface p-4 text-sm" data-testid="security-2fa-required">
        <span className="block font-semibold">{TWO_FA_TEXTS.adminTitle}</span>
        <span className="text-muted">{TWO_FA_TEXTS.adminText}</span>
      </p>
    );
  }
  if (twoFactorCount(user) > 0 || !user.has_password) return null;
  return (
    <div className="rounded-2xl border border-accent/40 bg-accent/10 p-4" data-testid="security-2fa-recommend">
      <p className="font-semibold">{TWO_FA_TEXTS.recommendTitle}</p>
      <p className="mt-1 text-sm">{TWO_FA_TEXTS.recommendText}</p>
    </div>
  );
}

function Status({ on, children }: { on: boolean; children: ReactNode }) {
  return (
    <span
      className={cn(
        'rounded-full px-2.5 py-0.5 text-xs font-semibold',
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

// ───────────── Passkeys ─────────────

function PasskeysCard({ user, onCodes }: { user: AuthUser; onCodes: (c: string[]) => void }) {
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
    <Card title="Passkeys (Face ID)" action={<Status on={user.passkey_count > 0}>{nf.format(user.passkey_count)}</Status>}>
      <div className="flex flex-col gap-3">
        <InlineError message={error} />
        {passkeys.isPending ? (
          <div className="flex justify-center py-4 text-accent">
            <Spinner />
          </div>
        ) : passkeys.isError ? (
          <ErrorState error={passkeys.error} onRetry={() => void passkeys.refetch()} />
        ) : passkeys.data.length === 0 ? (
          <p className="text-sm text-muted">Aucune passkey. Ajoutez-en une pour vous connecter avec Face ID.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border/60">
            {passkeys.data.map((p) => (
              <li key={p.id} data-testid="passkey-item" className="flex flex-col gap-2 py-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{p.name}</p>
                    <p className="text-sm text-muted">
                      Ajoutée le {formatDay(p.created_at)}
                      {p.last_used_at ? ` · utilisée ${formatAgo(p.last_used_at)}` : ''}
                    </p>
                  </div>
                  {p.backed_up && <Status on>Synchronisée iCloud</Status>}
                </div>
                <div className="flex gap-2">
                  <Button
                    variant="secondary"
                    className="flex-1"
                    onClick={() => {
                      setRenaming(p);
                      setNewName(p.name);
                    }}
                    data-testid="passkey-rename"
                  >
                    Renommer
                  </Button>
                  <Button
                    variant="danger"
                    className="flex-1"
                    onClick={() => (isLast ? setError(LAST_METHOD_MESSAGE) : setDeleting(p))}
                    aria-disabled={isLast}
                    data-testid="passkey-delete"
                  >
                    Supprimer
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <Button block onClick={() => setAdding(true)} disabled={!passkeysSupported()} data-testid="passkey-add">
          Ajouter une passkey
        </Button>
        {!passkeysSupported() && <p className="text-sm text-muted">Ce navigateur ne prend pas en charge les passkeys.</p>}
      </div>

      <BottomSheet open={adding} onClose={() => setAdding(false)} title="Nouvelle passkey">
        {adding && (
          <PasskeySetupFlow
            submitLabel="Créer la passkey"
            onDone={(codes) => {
              setAdding(false);
              toast.show('Passkey ajoutée.', { variant: 'success' });
              if (codes) onCodes(codes);
            }}
          />
        )}
      </BottomSheet>

      <BottomSheet
        open={renaming !== null}
        onClose={() => setRenaming(null)}
        title="Renommer la passkey"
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
              Enregistrer
            </Button>
          </div>
        }
      >
        <Input label="Nom" value={newName} maxLength={40} onChange={(e) => setNewName(e.target.value)} />
      </BottomSheet>

      <ConfirmSheet
        open={deleting !== null}
        title="Supprimer cette passkey ?"
        message={`« ${deleting?.name ?? ''} » ne pourra plus servir à vous connecter. Pensez aussi à la retirer du trousseau iCloud.`}
        loading={remove.isPending}
        onClose={() => setDeleting(null)}
        onConfirm={() =>
          deleting &&
          remove.mutate(deleting.id, {
            onSuccess: () => {
              setDeleting(null);
              setError(null);
              toast.show('Passkey supprimée.', { variant: 'success' });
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
  const toast = useToast();
  const disable = useTotpDisable();
  const [setup, setSetup] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <Card title="Application d’authentification" action={<Status on={user.totp_enabled}>{user.totp_enabled ? 'Activée' : 'Désactivée'}</Status>}>
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted">Code à 6 chiffres demandé après le mot de passe.</p>
        <InlineError message={error} />
        {user.totp_enabled ? (
          <Button
            variant="danger"
            block
            onClick={() => (mustKeepLastMethod(user) ? setError(LAST_METHOD_MESSAGE) : setConfirm(true))}
            data-testid="totp-disable"
          >
            Désactiver
          </Button>
        ) : user.has_password ? (
          <Button block variant="secondary" onClick={() => setSetup(true)} data-testid="totp-enable">
            Activer
          </Button>
        ) : (
          <p className="text-sm text-muted">Définissez d’abord un mot de passe pour utiliser un code à 6 chiffres.</p>
        )}
      </div>
      <BottomSheet open={setup} onClose={() => setSetup(false)} title="Activer l’application d’authentification">
        {setup && (
          <TotpSetupFlow
            onDone={(codes) => {
              setSetup(false);
              toast.show('Application d’authentification activée.', { variant: 'success' });
              if (codes) onCodes(codes);
            }}
          />
        )}
      </BottomSheet>
      <ConfirmSheet
        open={confirm}
        title="Désactiver l’application d’authentification ?"
        message="Vous pourrez toujours vous connecter avec vos passkeys."
        confirmLabel="Désactiver"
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
    if (user.has_password && !current) return setError('Saisissez votre mot de passe actuel.');
    const a = assessPassword(next, user.username);
    if (!a.valid) return setError(a.label);
    setError(null);
    change.mutate(user.has_password ? { current_password: current, new_password: next } : { new_password: next }, {
      onSuccess: () => {
        close();
        toast.show('Mot de passe enregistré. Vos autres appareils ont été déconnectés.', { variant: 'success', duration: 5000 });
      },
      onError: (x) => setError(errorMessage(x)),
    });
  };

  return (
    <Card title="Mot de passe" action={<Status on={user.has_password}>{user.has_password ? 'Défini' : 'Aucun'}</Status>}>
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted">
          {user.has_password
            ? 'Changer de mot de passe déconnecte vos autres appareils.'
            : 'Facultatif : un mot de passe (avec code à 6 chiffres) sert de secours si vous n’avez pas votre iPhone.'}
        </p>
        <Button variant="secondary" block onClick={() => setOpen(true)} data-testid="password-change">
          {user.has_password ? 'Modifier le mot de passe' : 'Définir un mot de passe'}
        </Button>
      </div>
      <BottomSheet open={open} onClose={close} title={user.has_password ? 'Modifier le mot de passe' : 'Définir un mot de passe'}>
        <form onSubmit={submit} className="flex flex-col gap-4 pb-2" noValidate>
          {/* Nom d'utilisateur caché : permet au trousseau iCloud d'associer le mot de passe au bon compte. */}
          <input type="text" name="username" autoComplete="username" value={user.username} readOnly hidden />
          {user.has_password && (
            <PasswordField label="Mot de passe actuel" autoComplete="current-password" value={current} onChange={setCurrent} data-testid="password-current" />
          )}
          <PasswordField
            label="Nouveau mot de passe"
            autoComplete="new-password"
            value={next}
            onChange={setNext}
            username={user.username}
            showStrength
            data-testid="password-new"
          />
          <InlineError message={error} />
          <Button type="submit" size="lg" block loading={change.isPending} data-testid="password-submit">
            Enregistrer
          </Button>
        </form>
      </BottomSheet>
    </Card>
  );
}

// ───────────── Codes de secours ─────────────

function RecoveryCard({ user, onCodes }: { user: AuthUser; onCodes: (c: string[]) => void }) {
  const regen = useRegenerateRecoveryCodes();
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const low = user.recovery_codes_left <= 3;
  return (
    <Card title="Codes de secours">
      <div className="flex flex-col gap-3">
        <p className={cn('text-sm', low ? 'text-carbs' : 'text-muted')} data-testid="recovery-left">
          <span className="text-2xl font-bold tabular-nums text-text">{nf.format(user.recovery_codes_left)}</span> code
          {user.recovery_codes_left > 1 ? 's' : ''} restant{user.recovery_codes_left > 1 ? 's' : ''}
          {low ? ' — pensez à les régénérer.' : '.'}
        </p>
        <InlineError message={error} />
        <Button variant="secondary" block onClick={() => setConfirm(true)} data-testid="recovery-regenerate">
          Régénérer les codes
        </Button>
      </div>
      <ConfirmSheet
        open={confirm}
        title="Régénérer les codes de secours ?"
        message="Les anciens codes ne fonctionneront plus."
        confirmLabel="Régénérer"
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
    <Card title="Appareils connectés">
      {sessions.isPending ? (
        <div className="flex justify-center py-4 text-accent">
          <Spinner />
        </div>
      ) : sessions.isError ? (
        <ErrorState error={sessions.error} onRetry={() => void sessions.refetch()} />
      ) : (
        <div className="flex flex-col gap-3">
          <ul className="flex flex-col divide-y divide-border/60">
            {sorted.map((s) => (
              <SessionRow
                key={s.id}
                session={s}
                busy={revoke.isPending && revoke.variables === s.id}
                onRevoke={() =>
                  revoke.mutate(s.id, {
                    onSuccess: () => toast.show('Appareil déconnecté.', { variant: 'success' }),
                    onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
                  })
                }
              />
            ))}
          </ul>
          {others > 0 && (
            <Button variant="danger" block onClick={() => setConfirmAll(true)} data-testid="sessions-revoke-others">
              Déconnecter tous les autres appareils
            </Button>
          )}
        </div>
      )}
      <ConfirmSheet
        open={confirmAll}
        title="Déconnecter les autres appareils ?"
        message={`${nf.format(others)} appareil${others > 1 ? 's' : ''} devra${others > 1 ? 'ont' : ''} se reconnecter.`}
        confirmLabel="Déconnecter"
        loading={revokeOthers.isPending}
        onClose={() => setConfirmAll(false)}
        onConfirm={() =>
          revokeOthers.mutate(undefined, {
            onSuccess: () => {
              setConfirmAll(false);
              toast.show('Autres appareils déconnectés.', { variant: 'success' });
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
  return (
    <li data-testid="session-item" className="flex items-center gap-3 py-3">
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2 font-medium">
          <span className="truncate">{describeUserAgent(s.user_agent)}</span>
          {s.current && <Status on>Cet appareil</Status>}
        </p>
        <p className="text-sm text-muted">
          {s.current ? 'Actif maintenant' : `Actif ${formatAgo(s.last_seen_at)}`}
          {s.ip ? ` · ${s.ip}` : ''}
        </p>
        <p className="text-xs text-muted">
          {AUTH_METHOD_LABELS[s.auth_method] ?? s.auth_method} · connecté le {formatDay(s.created_at)}
        </p>
      </div>
      {!s.current && (
        <Button variant="secondary" loading={busy} onClick={onRevoke} data-testid="session-revoke" aria-label={`Déconnecter ${describeUserAgent(s.user_agent)}`}>
          Révoquer
        </Button>
      )}
    </li>
  );
}

// ───────────── Journal ─────────────

function AuditCard() {
  const audit = useAccountAudit();
  const [all, setAll] = useState(false);
  const entries = audit.data ?? [];
  const shown = all ? entries : entries.slice(0, 10);
  return (
    <Card title="Journal de sécurité">
      {audit.isPending ? (
        <div className="flex justify-center py-4 text-accent">
          <Spinner />
        </div>
      ) : audit.isError ? (
        <ErrorState error={audit.error} onRetry={() => void audit.refetch()} />
      ) : entries.length === 0 ? (
        <EmptyState title="Aucun événement" className="py-4" />
      ) : (
        <div className="flex flex-col gap-2">
          <AuditList entries={shown} />
          {entries.length > shown.length && (
            <Button variant="ghost" block onClick={() => setAll(true)}>
              Afficher tout ({nf.format(entries.length)})
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}

export function AuditList({ entries, showUser }: { entries: AuditEntry[]; showUser?: boolean }) {
  return (
    <ul className="flex flex-col divide-y divide-border/60">
      {entries.map((e) => {
        const details = auditDetails(e);
        return (
          <li key={e.id} data-testid="audit-item" className="py-2.5">
            <p className={cn('font-medium', AUDIT_WARNING.has(e.event) && 'text-danger')}>{auditLabel(e.event)}</p>
            <p className="text-sm text-muted">
              {formatDateTime(e.at)}
              {showUser && e.username ? ` · ${e.username}` : ''}
              {showUser && e.actor_username && e.actor_id !== e.user_id ? ` · par ${e.actor_username}` : ''}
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
        toast.show('Export téléchargé.', { variant: 'success' });
      },
      onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
    });

  const close = () => {
    setStep(0);
    setTyped('');
    setError(null);
  };

  return (
    <Card title="Mes données">
      <div className="flex flex-col gap-3">
        <Button variant="secondary" block loading={exp.isPending} onClick={doExport} data-testid="account-export">
          Exporter mes données (JSON)
        </Button>
        <Button variant="danger" block onClick={() => setStep(1)} data-testid="account-delete">
          Supprimer mon compte
        </Button>
      </div>
      <BottomSheet open={step > 0} onClose={close} title="Supprimer mon compte">
        {step === 1 ? (
          <div className="flex flex-col gap-4 pb-2">
            <p>
              Toutes vos données (journal, recettes, séances, pesées, réglages) seront <strong>définitivement effacées</strong>.
              Exportez-les d’abord si vous souhaitez les conserver.
            </p>
            <Button variant="danger" block onClick={() => setStep(2)} data-testid="account-delete-continue">
              Je comprends, continuer
            </Button>
            <Button variant="secondary" block onClick={close}>
              Annuler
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
                <>
                  Pour confirmer, saisissez votre nom d’utilisateur <strong className="text-text">{user.username}</strong>
                </>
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
              Supprimer définitivement
            </Button>
          </form>
        )}
      </BottomSheet>
    </Card>
  );
}
