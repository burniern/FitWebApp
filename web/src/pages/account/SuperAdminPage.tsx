import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import type {
  AdminUser,
  AiFeature,
  AiTier,
  InviteCodeInfo,
  PlatformSettings,
  PlatformStats,
  UserRole,
  UserStatus,
} from '@shared/types';
import { errorMessage } from '../../api/client';
import { useMe } from '../../api/hooks';
import {
  useCreateInviteCode,
  useDeleteInviteCode,
  useInviteCodes,
  usePlatformHealth,
  usePlatformSettings,
  usePlatformStats,
  useSavePlatformSettings,
  useSendResetEmail,
  useSetSupporter,
  useSuperUsers,
  type SuperUserFilter,
} from '../../api/superadmin';
import { BottomSheet, Button, Card, ConfirmSheet, EmptyState, Input, NumberField, PageHeader, Spinner, Switch, useToast } from '../../components';
import { CopyButton } from '../../components/account/CopyButton';
import { IconPlus, IconTrash } from '../../components/icons';
import { ROLE_LABELS } from '../../lib/audit';
import { cn } from '../../lib/cn';
import { formatAgo, formatDay, formatDateTime } from '../../lib/datetime';
import { formatShortDate } from '../../lib/format';
import { DONATION_KIND_LABELS, isSupporter } from '../../lib/support';
import {
  budgetUsage,
  FEATURE_LABELS,
  healthBadge,
  healthEntries,
  INVITE_CODE_STATUS_LABELS,
  inviteCodeStatus,
  nfCHF,
  nfInt,
  nfOne,
  PERIOD_LABELS,
  signupsTotal,
  SUPPORTER_MONTHS,
  TIER_LABELS,
  validateSettings,
} from '../../lib/superadmin';
import { usePublicConfig } from '../../api/public';
import { AdminError, AuditTab, Badge, STATUS_LABELS, twoFactorSummary, UserActions } from './AdminPage';

type Tab = 'dashboard' | 'settings' | 'users' | 'invites' | 'audit';
const TABS: ReadonlyArray<{ value: Tab; label: string }> = [
  { value: 'dashboard', label: 'Tableau de bord' },
  { value: 'settings', label: 'Réglages' },
  { value: 'users', label: 'Utilisateurs' },
  { value: 'invites', label: 'Codes d’invitation' },
  { value: 'audit', label: 'Journal d’audit' },
];
const SELECT =
  'min-h-touch w-full min-w-0 rounded-xl border border-border bg-surface2 px-3 text-base text-text focus:border-accent focus:outline-none';

/** `/superadmin` : plateforme (statistiques agrégées, réglages, comptes, codes, audit). Aucune donnée de santé. */
export function SuperAdminPage() {
  const me = useMe();
  const [tab, setTab] = useState<Tab>('dashboard');
  if (me.data?.user.role !== 'superadmin') return <Navigate to="/" replace />;
  return (
    <>
      <PageHeader title="Super admin" subtitle="Plateforme — aucune donnée de santé" back />
      <div role="tablist" aria-label="Sections du super admin" className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 pb-1">
        {TABS.map((t) => (
          <button
            key={t.value}
            type="button"
            role="tab"
            aria-selected={tab === t.value}
            onClick={() => setTab(t.value)}
            data-testid={`sa-tab-${t.value}`}
            className={cn(
              'min-h-touch shrink-0 whitespace-nowrap rounded-full border px-4 text-sm font-semibold',
              tab === t.value ? 'border-accent bg-accent/15 text-accent' : 'border-border bg-surface2 text-muted active:text-text',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'dashboard' && <DashboardTab />}
      {tab === 'settings' && <SettingsTab />}
      {tab === 'users' && <UsersTab />}
      {tab === 'invites' && <InviteCodesTab />}
      {tab === 'audit' && <AuditTab />}
    </>
  );
}

function Loading() {
  return (
    <div className="flex justify-center py-10 text-accent">
      <Spinner />
    </div>
  );
}

// ───────────── Tableau de bord ─────────────

function Stat({ label, value, testId }: { label: string; value: ReactNode; testId?: string }) {
  return (
    <div className="rounded-2xl border border-divider bg-surface p-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums" data-testid={testId}>
        {value}
      </p>
    </div>
  );
}

function DashboardTab() {
  const stats = usePlatformStats();
  if (stats.isPending) return <Loading />;
  if (stats.isError) return <AdminError error={stats.error} onRetry={() => void stats.refetch()} />;
  const s = stats.data;
  return (
    <div className="flex flex-col gap-4 pb-4" data-testid="sa-dashboard">
      <div className="grid grid-cols-2 gap-3">
        <Stat label="Utilisateurs" value={nfInt.format(s.users_total)} testId="sa-stat-users" />
        <Stat label="Donateurs actifs" value={nfInt.format(s.supporters_active)} testId="sa-stat-supporters" />
        <Stat label="Actifs 7 jours" value={nfInt.format(s.users_active_7d)} />
        <Stat label="Actifs 30 jours" value={nfInt.format(s.users_active_30d)} />
      </div>
      <BudgetGauge stats={s} />
      <ConfigurationCard />
      <SignupsChart stats={s} />
      <div className="grid grid-cols-2 gap-3">
        <Stat label="Analyses photo (mois)" value={nfInt.format(s.ai_calls_month.photo)} />
        <Stat label="Programmes IA (mois)" value={nfInt.format(s.ai_calls_month.program)} />
        <Stat label="Base de données" value={`${nfOne.format(s.db_size_mb)} Mo`} />
        <Stat label="E-mails (mois)" value={nfInt.format(s.emails_sent_month)} />
      </div>
    </div>
  );
}

/** Bloc « Configuration » : services externes actifs ou à configurer. */
function ConfigurationCard() {
  const health = usePlatformHealth();
  return (
    <Card title="Configuration" data-testid="sa-health">
      {health.isPending ? (
        <Loading />
      ) : health.isError ? (
        <AdminError error={health.error} onRetry={() => void health.refetch()} />
      ) : (
        <ul className="flex flex-col divide-y divide-divider">
          {healthEntries(health.data).map((e) => (
            <li key={e.key} className="flex items-start justify-between gap-3 py-2" data-testid={`sa-health-${e.key}`}>
              <span className="min-w-0">
                <span className="block font-medium">{e.label}</span>
                {e.message && <span className="block text-sm text-muted">{e.message}</span>}
              </span>
              <span className="shrink-0 whitespace-nowrap">
                <Badge tone={e.ok ? 'ok' : 'warn'}>{healthBadge(e.key, e.ok)}</Badge>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function BudgetGauge({ stats }: { stats: PlatformStats }) {
  const { ratio, level } = budgetUsage(stats);
  const pct = Math.round(ratio * 100);
  const color = level === 'over' ? 'bg-danger' : level === 'warn' ? 'bg-carbs' : 'bg-accent-fill';
  return (
    <Card title="Coût IA du mois">
      <p className="text-2xl font-bold tabular-nums" data-testid="sa-ai-cost">
        {nfCHF.format(stats.ai_cost_month_chf)}{' '}
        <span className="text-base font-medium text-muted">/ {nfCHF.format(stats.ai_budget_chf)}</span>
      </p>
      <div
        className="mt-2 h-3 w-full overflow-hidden rounded-full bg-surface2"
        role="meter"
        aria-label="Budget IA consommé"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.min(100, pct)}
        aria-valuetext={`${pct} %`}
      >
        <div className={cn('h-full rounded-full', color)} style={{ width: `${Math.min(100, pct)}%` }} />
      </div>
      <p className={cn('mt-1 text-sm', level === 'ok' ? 'text-muted' : level === 'warn' ? 'text-carbs' : 'text-danger')}>
        {level === 'over'
          ? 'Budget atteint : l’IA gratuite est coupée jusqu’au mois prochain.'
          : `${pct} % du budget utilisé.`}
      </p>
    </Card>
  );
}

function SignupsChart({ stats }: { stats: PlatformStats }) {
  const days = stats.signups_by_day;
  const max = Math.max(1, ...days.map((d) => d.count));
  const total = signupsTotal(stats);
  return (
    <Card title="Inscriptions (30 jours)" action={<span className="text-sm tabular-nums text-muted">{nfInt.format(total)}</span>}>
      {days.length === 0 ? (
        <p className="text-sm text-muted">Aucune donnée.</p>
      ) : (
        <>
          <div
            className="flex h-28 items-end gap-[2px]"
            role="img"
            aria-label={`${nfInt.format(total)} inscriptions sur les 30 derniers jours`}
            data-testid="sa-signups-chart"
          >
            {days.map((d) => (
              <div
                key={d.date}
                title={`${formatShortDate(d.date)} : ${d.count}`}
                className="flex-1 rounded-t bg-accent-fill/80"
                style={{ height: `${Math.max(2, (d.count / max) * 100)}%`, opacity: d.count === 0 ? 0.25 : 1 }}
              />
            ))}
          </div>
          <div className="mt-1 flex justify-between text-xs tabular-nums text-muted" aria-hidden="true">
            <span>{formatShortDate(days[0]!.date)}</span>
            <span>{formatShortDate(days[days.length - 1]!.date)}</span>
          </div>
        </>
      )}
    </Card>
  );
}

// ───────────── Réglages ─────────────

function SettingsTab() {
  const settings = usePlatformSettings();
  if (settings.isPending) return <Loading />;
  if (settings.isError) return <AdminError error={settings.error} onRetry={() => void settings.refetch()} />;
  return <SettingsForm initial={settings.data} />;
}

const PERIODS = ['day', 'week', 'month'] as const;

function SettingsForm({ initial }: { initial: PlatformSettings }) {
  const save = useSavePlatformSettings();
  const toast = useToast();
  const [s, setS] = useState<PlatformSettings>(initial);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setS(initial), [initial]);

  const set = (patch: Partial<PlatformSettings>) => setS((cur) => ({ ...cur, ...patch }));
  const setQuota = (tier: AiTier, feature: AiFeature, patch: Partial<PlatformSettings['quotas'][AiTier][AiFeature]>) =>
    setS((cur) => ({
      ...cur,
      quotas: { ...cur.quotas, [tier]: { ...cur.quotas[tier], [feature]: { ...cur.quotas[tier][feature], ...patch } } },
    }));
  const setLink = (i: number, patch: Partial<PlatformSettings['donation_links'][number]>) =>
    setS((cur) => ({ ...cur, donation_links: cur.donation_links.map((l, j) => (j === i ? { ...l, ...patch } : l)) }));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const err = validateSettings(s);
    setError(err);
    if (err) return;
    save.mutate(s, {
      onSuccess: () => toast.show('Réglages enregistrés.', { variant: 'success' }),
      onError: (x) => setError(errorMessage(x)),
    });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4 pb-4" noValidate>
      <Card title="Inscriptions">
        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-muted">Mode d’inscription</span>
          <select
            className={SELECT}
            value={s.signup_mode}
            onChange={(e) => set({ signup_mode: e.target.value as PlatformSettings['signup_mode'] })}
            data-testid="sa-signup-mode"
          >
            <option value="open">Ouvertes à tous</option>
            <option value="invite_only">Sur invitation uniquement</option>
          </select>
        </label>
      </Card>

      <Card title="Intelligence artificielle">
        <div className="flex flex-col gap-3">
          <SwitchRow
            label="IA activée"
            hint="Coupure globale : plus aucun appel IA, les fonctions restent utilisables sans assistant."
            checked={s.ai_enabled}
            onChange={(v) => set({ ai_enabled: v })}
            testId="sa-ai-enabled"
          />
          <SwitchRow
            label="IA gratuite activée"
            hint="Coupe seulement le palier gratuit (les personnes « Soutien » gardent l’assistant)."
            checked={s.ai_free_enabled}
            onChange={(v) => set({ ai_free_enabled: v })}
            testId="sa-ai-free-enabled"
          />
          <NumberField
            label="Budget IA mensuel"
            hint="Au-delà, l’IA gratuite est coupée automatiquement jusqu’au mois suivant."
            unit="CHF"
            decimals={2}
            value={s.ai_monthly_budget_chf}
            onChange={(v) => set({ ai_monthly_budget_chf: v ?? 0 })}
            data-testid="sa-budget"
          />
        </div>
      </Card>

      <Card title="Quotas par palier">
        <div className="flex flex-col gap-4">
          {(Object.keys(TIER_LABELS) as AiTier[]).map((tier) => (
            <fieldset key={tier} className="flex flex-col gap-3">
              <legend className="mb-1 font-semibold">{TIER_LABELS[tier]}</legend>
              {(Object.keys(FEATURE_LABELS) as AiFeature[]).map((feature) => {
                const q = s.quotas[tier]?.[feature] ?? { limit: 0, period: 'week' as const };
                return (
                  <div key={feature} className="grid grid-cols-2 items-end gap-2">
                    <NumberField
                      label={FEATURE_LABELS[feature]}
                      integer
                      value={q.limit}
                      onChange={(v) => setQuota(tier, feature, { limit: v ?? 0 })}
                      data-testid={`sa-quota-${tier}-${feature}`}
                    />
                    <select
                      aria-label={`Période — ${TIER_LABELS[tier]}, ${FEATURE_LABELS[feature]}`}
                      className={SELECT}
                      value={q.period}
                      onChange={(e) => setQuota(tier, feature, { period: e.target.value as (typeof PERIODS)[number] })}
                      data-testid={`sa-quota-${tier}-${feature}-period`}
                    >
                      {PERIODS.map((p) => (
                        <option key={p} value={p}>
                          {PERIOD_LABELS[p]}
                        </option>
                      ))}
                    </select>
                  </div>
                );
              })}
            </fieldset>
          ))}
        </div>
      </Card>

      <Card title="Liens de dons">
        <div className="flex flex-col gap-4">
          {s.donation_links.length === 0 && <p className="text-sm text-muted">Aucun lien : la page « Soutenir » l’indiquera.</p>}
          {s.donation_links.map((l, i) => (
            <div key={i} className="flex flex-col gap-2 rounded-xl bg-surface2 p-3" data-testid="sa-donation-link">
              <div className="flex items-end gap-2">
                <label className="flex flex-1 flex-col gap-1.5">
                  <span className="text-sm font-medium text-muted">Moyen</span>
                  <select
                    className={SELECT}
                    value={l.kind}
                    onChange={(e) => setLink(i, { kind: e.target.value as typeof l.kind })}
                  >
                    {(Object.keys(DONATION_KIND_LABELS) as Array<typeof l.kind>).map((k) => (
                      <option key={k} value={k}>
                        {DONATION_KIND_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </label>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Retirer le lien ${l.label || DONATION_KIND_LABELS[l.kind]}`}
                  onClick={() => set({ donation_links: s.donation_links.filter((_, j) => j !== i) })}
                >
                  <IconTrash size={20} />
                </Button>
              </div>
              <Input label="Libellé du bouton" value={l.label} maxLength={60} onChange={(e) => setLink(i, { label: e.target.value })} />
              <Input
                label="Adresse (https://)"
                type="url"
                inputMode="url"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={l.url}
                onChange={(e) => setLink(i, { url: e.target.value })}
              />
            </div>
          ))}
          <Button
            variant="secondary"
            block
            icon={<IconPlus size={20} />}
            onClick={() => set({ donation_links: [...s.donation_links, { kind: 'twint', label: 'TWINT', url: '' }] })}
          >
            Ajouter un lien
          </Button>
        </div>
      </Card>

      {error && (
        <p role="alert" className="rounded-xl bg-danger/15 p-3 text-sm text-danger" data-testid="sa-settings-error">
          {error}
        </p>
      )}
      <Button type="submit" size="lg" block loading={save.isPending} data-testid="sa-settings-save">
        Enregistrer les réglages
      </Button>
    </form>
  );
}

function SwitchRow({
  label,
  hint,
  checked,
  onChange,
  testId,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  testId: string;
}) {
  return (
    <div className="flex items-center gap-3">
      <span className="flex-1">
        <span className="block font-medium">{label}</span>
        <span className="block text-sm text-muted">{hint}</span>
      </span>
      <Switch checked={checked} onChange={onChange} label={label} data-testid={testId} />
    </div>
  );
}

// ───────────── Utilisateurs ─────────────

const STATUS_FILTERS: ReadonlyArray<{ value: UserStatus | ''; label: string }> = [
  { value: '', label: 'Tous les statuts' },
  { value: 'active', label: 'Actifs' },
  { value: 'pending', label: 'En attente' },
  { value: 'disabled', label: 'Désactivés' },
];
const ROLE_FILTERS: ReadonlyArray<{ value: UserRole | ''; label: string }> = [
  { value: '', label: 'Tous les rôles' },
  { value: 'user', label: ROLE_LABELS.user },
  { value: 'admin', label: ROLE_LABELS.admin },
  { value: 'superadmin', label: ROLE_LABELS.superadmin },
];

function UsersTab() {
  const me = useMe();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<SuperUserFilter>({ q: '', status: '', role: '' });
  const users = useSuperUsers(filter);
  const [selected, setSelected] = useState<number | null>(null);
  const current = users.data?.find((u) => u.id === selected) ?? null;

  return (
    <div className="flex flex-col gap-4 pb-4">
      <form
        role="search"
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setFilter((f) => ({ ...f, q: query }));
        }}
      >
        <div className="flex items-end gap-2">
          <Input
            label="Rechercher (e-mail ou nom)"
            type="search"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="flex-1"
            data-testid="sa-user-search"
          />
          <Button type="submit" variant="secondary">
            Chercher
          </Button>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <select
            aria-label="Filtrer par statut"
            className={SELECT}
            value={filter.status}
            onChange={(e) => setFilter((f) => ({ ...f, status: e.target.value as UserStatus | '' }))}
          >
            {STATUS_FILTERS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <select
            aria-label="Filtrer par rôle"
            className={SELECT}
            value={filter.role}
            onChange={(e) => setFilter((f) => ({ ...f, role: e.target.value as UserRole | '' }))}
          >
            {ROLE_FILTERS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
      </form>

      {users.isPending ? (
        <Loading />
      ) : users.isError ? (
        <AdminError error={users.error} onRetry={() => void users.refetch()} />
      ) : users.data.length === 0 ? (
        <EmptyState title="Aucun compte" description="Aucun compte ne correspond à cette recherche." />
      ) : (
        <ul className="flex flex-col gap-3">
          {users.data.map((u) => (
            <li key={u.id}>
              <button
                type="button"
                onClick={() => setSelected(u.id)}
                data-testid="sa-user-item"
                className="flex w-full flex-col gap-1 rounded-2xl border border-divider bg-surface p-4 text-start active:bg-surface2"
              >
                <span className="flex flex-wrap items-center gap-2">
                  <span className="truncate font-semibold">{u.display_name}</span>
                  <span className="text-sm text-muted">@{u.username}</span>
                  {u.id === me.data?.user.id && <Badge tone="muted">vous</Badge>}
                </span>
                {u.email && (
                  <span className="break-all text-sm text-muted">
                    {u.email}{' '}
                    {!u.email_verified && <span className="whitespace-nowrap break-normal">(non vérifiée)</span>}
                  </span>
                )}
                <span className="flex flex-wrap gap-2">
                  <Badge tone={u.status === 'active' ? 'ok' : u.status === 'disabled' ? 'danger' : 'warn'}>{STATUS_LABELS[u.status]}</Badge>
                  <Badge tone={u.role === 'user' ? 'muted' : 'warn'}>{ROLE_LABELS[u.role]}</Badge>
                  {isSupporter(u) && <Badge tone="ok">Soutien</Badge>}
                </span>
                <span className="text-sm text-muted">
                  Dernière connexion : {u.last_login_at ? formatAgo(u.last_login_at) : 'jamais'}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <BottomSheet open={current !== null} onClose={() => setSelected(null)} title={current?.display_name}>
        {current && (
          <div className="flex flex-col gap-5">
            <SuperUserActions user={current} />
            <UserActions user={current} isSelf={current.id === me.data?.user.id} onDeleted={() => setSelected(null)} variant="superadmin" />
          </div>
        )}
      </BottomSheet>
    </div>
  );
}

/** Actions propres au super admin : statut « Soutien » et lien de réinitialisation envoyé par e-mail. */
function SuperUserActions({ user }: { user: AdminUser }) {
  const toast = useToast();
  const supporter = useSetSupporter();
  const resetEmail = useSendResetEmail();
  const emailsEnabled = usePublicConfig().data?.emails_enabled;
  const [months, setMonths] = useState<number>(3);
  const [error, setError] = useState<string | null>(null);
  const active = isSupporter(user);

  const setSupport = (m: number) =>
    supporter.mutate(
      { id: user.id, months: m },
      {
        onSuccess: () => {
          setError(null);
          toast.show(m === 0 ? 'Statut « Soutien » retiré.' : `Statut « Soutien » attribué pour ${m} mois.`, { variant: 'success' });
        },
        onError: (e) => setError(errorMessage(e)),
      },
    );

  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm text-muted">
        {user.email ?? 'Aucune adresse e-mail'}
        {user.email ? (user.email_verified ? ' · vérifiée' : ' · non vérifiée') : ''}
        <br />
        {twoFactorSummary(user)} · créé le {formatDateTime(user.created_at)}
      </p>
      {error && (
        <p role="alert" className="rounded-xl bg-danger/15 p-3 text-sm text-danger">
          {error}
        </p>
      )}
      <section className="flex flex-col gap-2">
        <h3 className="font-semibold">Statut « Soutien »</h3>
        <p className="text-sm text-muted" data-testid="sa-user-supporter-status">
          {active && user.supporter_until ? `Actif jusqu’au ${formatDay(user.supporter_until)}.` : 'Aucun statut actif.'}
        </p>
        <div className="flex items-end gap-2">
          <label className="flex flex-1 flex-col gap-1.5">
            <span className="text-sm font-medium text-muted">Durée</span>
            <select className={SELECT} value={months} onChange={(e) => setMonths(Number(e.target.value))} data-testid="sa-user-supporter-months">
              {SUPPORTER_MONTHS.map((m) => (
                <option key={m} value={m}>
                  {m} mois
                </option>
              ))}
            </select>
          </label>
          <Button
            variant="secondary"
            loading={supporter.isPending && supporter.variables?.months !== 0}
            onClick={() => setSupport(months)}
            data-testid="sa-user-supporter"
          >
            Attribuer
          </Button>
        </div>
        {active && (
          <Button variant="ghost" block loading={supporter.isPending && supporter.variables?.months === 0} onClick={() => setSupport(0)} data-testid="sa-user-supporter-remove">
            Retirer le statut « Soutien »
          </Button>
        )}
      </section>
      <section className="flex flex-col gap-2">
        <h3 className="font-semibold">Mot de passe oublié</h3>
        {emailsEnabled === false ? (
          // Mode « e-mails désactivés » : le lien est généré et affiché à l'écran (« Réinitialiser » ci-dessous).
          <p className="text-sm text-muted" data-testid="sa-user-reset-email-disabled">
            Les e-mails ne sont pas configurés : utilisez « Réinitialiser » ci-dessous, le lien s’affiche à l’écran pour
            que vous le transmettiez vous-même. Aucun mot de passe n’est visible ni fixé par vous.
          </p>
        ) : (
          <>
            <p className="text-sm text-muted">Envoie un lien de réinitialisation à l’adresse e-mail du compte. Aucun mot de passe n’est visible ni fixé par vous.</p>
            <Button
              variant="secondary"
              block
              disabled={!user.email}
              loading={resetEmail.isPending}
              onClick={() =>
                resetEmail.mutate(user.id, {
                  onSuccess: () => toast.show('Lien de réinitialisation envoyé par e-mail.', { variant: 'success' }),
                  onError: (e) => setError(errorMessage(e)),
                })
              }
              data-testid="sa-user-reset-email"
            >
              Envoyer un lien par e-mail
            </Button>
          </>
        )}
      </section>
    </div>
  );
}

// ───────────── Codes d'invitation ─────────────

const DAYS_OPTIONS = [1, 7, 30, 90] as const;

function InviteCodesTab() {
  const codes = useInviteCodes();
  const create = useCreateInviteCode();
  const del = useDeleteInviteCode();
  const toast = useToast();
  const [uses, setUses] = useState<number | null>(5);
  const [days, setDays] = useState<number>(7);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<InviteCodeInfo | null>(null);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (uses === null || !Number.isInteger(uses) || uses < 1 || uses > 1000) {
      setError('Nombre d’utilisations : entre 1 et 1000.');
      return;
    }
    setError(null);
    create.mutate(
      { uses, expires_in_days: days },
      {
        onSuccess: (r) => setCreated(r.code ?? null),
        onError: (x) => setError(errorMessage(x)),
      },
    );
  };

  return (
    <div className="flex flex-col gap-4 pb-4">
      <Card title="Nouveau code">
        <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
          <div className="grid grid-cols-2 gap-2">
            <NumberField label="Utilisations" integer value={uses} onChange={setUses} data-testid="sa-invite-uses" />
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-medium text-muted">Validité</span>
              <select className={SELECT} value={days} onChange={(e) => setDays(Number(e.target.value))} data-testid="sa-invite-days">
                {DAYS_OPTIONS.map((d) => (
                  <option key={d} value={d}>
                    {d === 1 ? '1 jour' : `${d} jours`}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <Button type="submit" block loading={create.isPending} data-testid="sa-invite-create">
            Créer un code
          </Button>
        </form>
        {created && (
          <div className="mt-3 flex flex-col gap-2 rounded-xl border border-carbs/40 bg-carbs/10 p-3">
            <p className="text-sm">Code affiché une seule fois : notez-le ou copiez-le maintenant.</p>
            <p className="select-all text-center font-mono text-2xl font-bold tracking-widest" data-testid="sa-invite-code">
              {created}
            </p>
            <CopyButton text={created} label="Copier le code" block successMessage="Code copié." />
          </div>
        )}
      </Card>

      {codes.isPending ? (
        <Loading />
      ) : codes.isError ? (
        <AdminError error={codes.error} onRetry={() => void codes.refetch()} />
      ) : codes.data.length === 0 ? (
        <EmptyState title="Aucun code" description="Les codes d’invitation créés apparaîtront ici." />
      ) : (
        <ul className="flex flex-col gap-3">
          {[...codes.data]
            .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
            .map((c) => {
              const st = inviteCodeStatus(c);
              return (
                <li key={c.id} data-testid="sa-invite-item">
                  <Card>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 text-sm">
                        <p className="font-semibold tabular-nums">
                          {nfInt.format(c.uses_left)} / {nfInt.format(c.uses_total)} utilisations restantes
                        </p>
                        <p className="text-muted">Créé {formatAgo(c.created_at)}</p>
                        <p className="text-muted">Expire le {formatDateTime(c.expires_at)}</p>
                      </div>
                      <Badge tone={st === 'active' ? 'ok' : st === 'revoked' ? 'danger' : 'muted'}>{INVITE_CODE_STATUS_LABELS[st]}</Badge>
                    </div>
                    {!c.revoked && (
                      <Button variant="danger" block className="mt-3" onClick={() => setDeleting(c)} data-testid="sa-invite-delete">
                        Supprimer
                      </Button>
                    )}
                  </Card>
                </li>
              );
            })}
        </ul>
      )}
      <ConfirmSheet
        open={deleting !== null}
        title="Supprimer ce code ?"
        message="Il ne pourra plus être utilisé pour s’inscrire."
        loading={del.isPending}
        onClose={() => setDeleting(null)}
        onConfirm={() =>
          deleting &&
          del.mutate(deleting.id, {
            onSuccess: () => {
              setDeleting(null);
              toast.show('Code supprimé.', { variant: 'success' });
            },
            onError: (e) => {
              setDeleting(null);
              toast.show(errorMessage(e), { variant: 'error' });
            },
          })
        }
      />
    </div>
  );
}
