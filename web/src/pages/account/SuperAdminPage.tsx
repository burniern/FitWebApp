import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { AdminUser, AiFeature, AiTier, InviteCodeInfo, PlatformSettings, PlatformStats, UserRole, UserStatus } from '@shared/types';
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
import {
  BottomSheet,
  Button,
  Card,
  ConfirmSheet,
  EmptyState,
  Input,
  NumberField,
  PageHeader,
  Spinner,
  Switch,
  useToast,
  useWideLayout,
} from '../../components';
import { segmentKeyTarget } from '../../components/SegmentedControl';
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
import { AdminError, AuditTab, Badge, durationLabel, SELECT, twoFactorSummary, UserActions, UsersList } from './AdminPage';

type Tab = 'dashboard' | 'settings' | 'users' | 'invites' | 'audit';
const TAB_KEYS: readonly Tab[] = ['dashboard', 'settings', 'users', 'invites', 'audit'];

/** `/superadmin` : plateforme (statistiques agrégées, réglages, comptes, codes, audit). Aucune donnée de santé. */
export function SuperAdminPage() {
  const { t } = useTranslation(['admin', 'common']);
  const me = useMe();
  const [tab, setTab] = useState<Tab>('dashboard');
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  useWideLayout();
  if (me.data?.user.role !== 'superadmin') return <Navigate to="/" replace />;
  return (
    <>
      <PageHeader title={t('common:nav.superadmin')} subtitle={t('sa.subtitle')} back />
      {/* Onglets : défilement horizontal local sur téléphone, sur plusieurs lignes au-delà ; flèches au clavier. */}
      <div role="tablist" aria-label={t('sa.sections')} className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
        {TAB_KEYS.map((key, i) => (
          <button
            key={key}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="tab"
            aria-selected={tab === key}
            tabIndex={tab === key ? 0 : -1}
            onClick={() => setTab(key)}
            onKeyDown={(e) => {
              const target = segmentKeyTarget(e.key, i, TAB_KEYS.length);
              if (target === null) return;
              e.preventDefault();
              setTab(TAB_KEYS[target]!);
              refs.current[target]?.focus();
            }}
            data-testid={`sa-tab-${key}`}
            className={cn(
              'min-h-touch shrink-0 whitespace-nowrap rounded-full border px-4 text-sm font-semibold',
              tab === key ? 'border-accent bg-accent/15 text-accent' : 'border-border bg-surface2 text-muted hover:text-text active:text-text',
            )}
          >
            {t(`sa.tabs.${key}`)}
          </button>
        ))}
      </div>
      <div className="pb-4">
        {tab === 'dashboard' && <DashboardTab />}
        {tab === 'settings' && <SettingsTab />}
        {tab === 'users' && <UsersTab />}
        {tab === 'invites' && <InviteCodesTab />}
        {tab === 'audit' && <AuditTab />}
      </div>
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
  const { t } = useTranslation('admin');
  const stats = usePlatformStats();
  if (stats.isPending) return <Loading />;
  if (stats.isError) return <AdminError error={stats.error} onRetry={() => void stats.refetch()} />;
  const s = stats.data;
  return (
    <div className="flex flex-col gap-4" data-testid="sa-dashboard">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={t('sa.stats.users')} value={nfInt.format(s.users_total)} testId="sa-stat-users" />
        <Stat label={t('sa.stats.supporters')} value={nfInt.format(s.supporters_active)} testId="sa-stat-supporters" />
        <Stat label={t('sa.stats.active7')} value={nfInt.format(s.users_active_7d)} />
        <Stat label={t('sa.stats.active30')} value={nfInt.format(s.users_active_30d)} />
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:items-start">
        <div className="flex flex-col gap-4">
          <BudgetGauge stats={s} />
          <SignupsChart stats={s} />
        </div>
        <ConfigurationCard />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={t('sa.stats.photos')} value={nfInt.format(s.ai_calls_month.photo)} />
        <Stat label={t('sa.stats.programs')} value={nfInt.format(s.ai_calls_month.program)} />
        <Stat label={t('sa.stats.db')} value={t('sa.stats.mb', { value: nfOne.format(s.db_size_mb) })} />
        <Stat label={t('sa.stats.emails')} value={nfInt.format(s.emails_sent_month)} />
      </div>
    </div>
  );
}

/** Bloc « Configuration » : services externes actifs ou à configurer. */
function ConfigurationCard() {
  const { t } = useTranslation('admin');
  const health = usePlatformHealth();
  return (
    <Card title={t('sa.configuration')} data-testid="sa-health">
      {health.isPending ? (
        <Loading />
      ) : health.isError ? (
        <AdminError error={health.error} onRetry={() => void health.refetch()} />
      ) : (
        <ul className="flex flex-col divide-y divide-divider">
          {healthEntries(health.data).map((e) => (
            <li key={e.key} className="flex flex-wrap items-start justify-between gap-3 py-2" data-testid={`sa-health-${e.key}`}>
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{e.label}</span>
                {e.message && <span className="block break-words text-sm text-muted">{e.message}</span>}
              </span>
              <span className="shrink-0">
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
  const { t } = useTranslation('admin');
  const { ratio, level } = budgetUsage(stats);
  const pct = Math.round(ratio * 100);
  const pctText = `${nfInt.format(pct)} %`;
  const color = level === 'over' ? 'bg-danger' : level === 'warn' ? 'bg-carbs' : 'bg-accent';
  return (
    <Card title={t('sa.budget.title')}>
      <p className="text-2xl font-bold tabular-nums" data-testid="sa-ai-cost">
        {nfCHF.format(stats.ai_cost_month_chf)}{' '}
        <span className="text-base font-medium text-muted">/ {nfCHF.format(stats.ai_budget_chf)}</span>
      </p>
      <div
        className="mt-2 h-3 w-full overflow-hidden rounded-full bg-surface2"
        role="meter"
        aria-label={t('sa.budget.meter')}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.min(100, pct)}
        aria-valuetext={pctText}
      >
        <div className={cn('h-full rounded-full', color)} style={{ width: `${Math.min(100, pct)}%` }} />
      </div>
      <p className={cn('mt-1 text-sm', level === 'ok' ? 'text-muted' : level === 'warn' ? 'text-carbs' : 'text-danger')}>
        {level === 'over' ? t('sa.budget.over') : t('sa.budget.used', { pct: pctText })}
      </p>
    </Card>
  );
}

function SignupsChart({ stats }: { stats: PlatformStats }) {
  const { t } = useTranslation('admin');
  const days = stats.signups_by_day;
  const max = Math.max(1, ...days.map((d) => d.count));
  const total = signupsTotal(stats);
  return (
    <Card title={t('sa.signups.title')} action={<span className="text-sm tabular-nums text-muted">{nfInt.format(total)}</span>}>
      {days.length === 0 ? (
        <p className="text-sm text-muted">{t('sa.signups.none')}</p>
      ) : (
        <>
          <div
            className="flex h-28 items-end gap-[2px]"
            role="img"
            aria-label={t('sa.signups.aria', { count: total, n: nfInt.format(total) })}
            data-testid="sa-signups-chart"
          >
            {days.map((d) => (
              <div
                key={d.date}
                title={`${formatShortDate(d.date)} : ${nfInt.format(d.count)}`}
                className="flex-1 rounded-t bg-accent/80"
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
  const { t } = useTranslation('admin');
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
      onSuccess: () => toast.show(t('sa.settings.saved'), { variant: 'success' }),
      onError: (x) => setError(errorMessage(x)),
    });
  };

  return (
    <form onSubmit={submit} className="mx-auto flex w-full max-w-3xl flex-col gap-4" noValidate>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:items-start">
        <Card title={t('sa.settings.signups')}>
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-muted">{t('sa.settings.signupMode')}</span>
            <select
              className={SELECT}
              value={s.signup_mode}
              onChange={(e) => set({ signup_mode: e.target.value as PlatformSettings['signup_mode'] })}
              data-testid="sa-signup-mode"
            >
              <option value="open">{t('sa.settings.open')}</option>
              <option value="invite_only">{t('sa.settings.inviteOnly')}</option>
            </select>
          </label>
        </Card>

        <Card title={t('sa.settings.ai')}>
          <div className="flex flex-col gap-3">
            <SwitchRow
              label={t('sa.settings.aiEnabled')}
              hint={t('sa.settings.aiEnabledHint')}
              checked={s.ai_enabled}
              onChange={(v) => set({ ai_enabled: v })}
              testId="sa-ai-enabled"
            />
            <SwitchRow
              label={t('sa.settings.aiFree')}
              hint={t('sa.settings.aiFreeHint')}
              checked={s.ai_free_enabled}
              onChange={(v) => set({ ai_free_enabled: v })}
              testId="sa-ai-free-enabled"
            />
            <NumberField
              label={t('sa.settings.budget')}
              hint={t('sa.settings.budgetHint')}
              unit="CHF"
              decimals={2}
              value={s.ai_monthly_budget_chf}
              onChange={(v) => set({ ai_monthly_budget_chf: v ?? 0 })}
              data-testid="sa-budget"
            />
          </div>
        </Card>
      </div>

      <Card title={t('sa.settings.quotas')}>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {(Object.keys(TIER_LABELS) as AiTier[]).map((tier) => (
            <fieldset key={tier} className="flex flex-col gap-3">
              <legend className="mb-1 font-semibold">{TIER_LABELS[tier]}</legend>
              {(Object.keys(FEATURE_LABELS) as AiFeature[]).map((feature) => {
                const q = s.quotas[tier]?.[feature] ?? { limit: 0, period: 'week' as const };
                return (
                  <div key={feature} className="grid grid-cols-1 items-end gap-2 min-[360px]:grid-cols-2">
                    <NumberField
                      label={FEATURE_LABELS[feature]}
                      integer
                      value={q.limit}
                      onChange={(v) => setQuota(tier, feature, { limit: v ?? 0 })}
                      data-testid={`sa-quota-${tier}-${feature}`}
                    />
                    <select
                      aria-label={t('sa.settings.period', { tier: TIER_LABELS[tier], feature: FEATURE_LABELS[feature] })}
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

      <Card title={t('sa.settings.donations')}>
        <div className="flex flex-col gap-4">
          {s.donation_links.length === 0 && <p className="text-sm text-muted">{t('sa.settings.noLinks')}</p>}
          {s.donation_links.map((l, i) => (
            <div key={i} className="flex flex-col gap-2 rounded-xl bg-surface2 p-3" data-testid="sa-donation-link">
              <div className="flex items-end gap-2">
                <label className="flex flex-1 flex-col gap-1.5">
                  <span className="text-sm font-medium text-muted">{t('sa.settings.kind')}</span>
                  <select className={SELECT} value={l.kind} onChange={(e) => setLink(i, { kind: e.target.value as typeof l.kind })}>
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
                  aria-label={t('sa.settings.removeLink', { label: l.label || DONATION_KIND_LABELS[l.kind] })}
                  onClick={() => set({ donation_links: s.donation_links.filter((_, j) => j !== i) })}
                >
                  <IconTrash size={20} />
                </Button>
              </div>
              <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
                <Input label={t('sa.settings.linkLabel')} value={l.label} maxLength={60} onChange={(e) => setLink(i, { label: e.target.value })} />
                <Input
                  label={t('sa.settings.linkUrl')}
                  type="url"
                  inputMode="url"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={l.url}
                  onChange={(e) => setLink(i, { url: e.target.value })}
                />
              </div>
            </div>
          ))}
          <Button
            variant="secondary"
            block
            icon={<IconPlus size={20} />}
            onClick={() => set({ donation_links: [...s.donation_links, { kind: 'twint', label: DONATION_KIND_LABELS.twint, url: '' }] })}
          >
            {t('sa.settings.addLink')}
          </Button>
        </div>
      </Card>

      {error && (
        <p role="alert" className="rounded-xl bg-danger/15 p-3 text-sm text-danger" data-testid="sa-settings-error">
          {error}
        </p>
      )}
      <Button type="submit" size="lg" block loading={save.isPending} data-testid="sa-settings-save" className="lg:mx-auto lg:max-w-md">
        {t('sa.settings.save')}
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
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{label}</span>
        <span className="block text-sm text-muted">{hint}</span>
      </span>
      <Switch checked={checked} onChange={onChange} label={label} data-testid={testId} />
    </div>
  );
}

// ───────────── Utilisateurs ─────────────

function UsersTab() {
  const { t } = useTranslation('admin');
  const me = useMe();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<SuperUserFilter>({ q: '', status: '', role: '' });
  const users = useSuperUsers(filter);
  const [selected, setSelected] = useState<number | null>(null);
  const current = users.data?.find((u) => u.id === selected) ?? null;
  const statusFilters: ReadonlyArray<{ value: UserStatus | ''; label: string }> = [
    { value: '', label: t('sa.users.allStatuses') },
    { value: 'active', label: t('sa.users.active') },
    { value: 'pending', label: t('sa.users.pending') },
    { value: 'disabled', label: t('sa.users.disabled') },
  ];
  const roleFilters: ReadonlyArray<{ value: UserRole | ''; label: string }> = [
    { value: '', label: t('sa.users.allRoles') },
    { value: 'user', label: ROLE_LABELS.user },
    { value: 'admin', label: ROLE_LABELS.admin },
    { value: 'superadmin', label: ROLE_LABELS.superadmin },
  ];

  return (
    <div className="flex flex-col gap-4">
      <form
        role="search"
        className="grid grid-cols-1 gap-2 lg:grid-cols-[1fr_auto_14rem_14rem] lg:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          setFilter((f) => ({ ...f, q: query }));
        }}
      >
        <div className="flex items-end gap-2 lg:contents">
          <Input
            label={t('sa.users.search')}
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
            {t('sa.users.searchButton')}
          </Button>
        </div>
        <div className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-2 lg:contents">
          <select
            aria-label={t('sa.users.filterStatus')}
            className={SELECT}
            value={filter.status}
            onChange={(e) => setFilter((f) => ({ ...f, status: e.target.value as UserStatus | '' }))}
          >
            {statusFilters.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <select
            aria-label={t('sa.users.filterRole')}
            className={SELECT}
            value={filter.role}
            onChange={(e) => setFilter((f) => ({ ...f, role: e.target.value as UserRole | '' }))}
          >
            {roleFilters.map((o) => (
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
        <EmptyState title={t('sa.users.none')} description={t('sa.users.noneText')} />
      ) : (
        <UsersList
          users={users.data}
          selfId={me.data?.user.id}
          onSelect={(u) => setSelected(u.id)}
          showAi={false}
          testId="sa-user-item"
          detail={(u) =>
            u.email ? (
              <span className="break-all text-sm text-muted">
                {u.email} {!u.email_verified && <span className="whitespace-nowrap break-normal">{t('sa.users.unverified')}</span>}
              </span>
            ) : null
          }
          extraBadges={(u) => (isSupporter(u) ? <Badge tone="ok">{TIER_LABELS.supporter}</Badge> : null)}
        />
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
  const { t } = useTranslation('admin');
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
          toast.show(m === 0 ? t('sa.user.supportRemoved') : t('sa.user.supportGiven', { count: m }), { variant: 'success' });
        },
        onError: (e) => setError(errorMessage(e)),
      },
    );

  return (
    <div className="flex flex-col gap-5">
      <p className="break-words text-sm text-muted">
        {user.email ?? t('sa.user.noEmail')}
        {user.email ? ` · ${user.email_verified ? t('sa.user.verified') : t('sa.user.unverified')}` : ''}
        <br />
        {twoFactorSummary(user)} · {t('user.createdOn', { date: formatDateTime(user.created_at) })}
      </p>
      {error && (
        <p role="alert" className="rounded-xl bg-danger/15 p-3 text-sm text-danger">
          {error}
        </p>
      )}
      <section className="flex flex-col gap-2">
        <h3 className="font-semibold">{t('sa.user.supportTitle')}</h3>
        <p className="text-sm text-muted" data-testid="sa-user-supporter-status">
          {active && user.supporter_until ? t('sa.user.activeUntil', { date: formatDay(user.supporter_until) }) : t('sa.user.noStatus')}
        </p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex min-w-[10rem] flex-1 flex-col gap-1.5">
            <span className="text-sm font-medium text-muted">{t('sa.user.duration')}</span>
            <select className={SELECT} value={months} onChange={(e) => setMonths(Number(e.target.value))} data-testid="sa-user-supporter-months">
              {SUPPORTER_MONTHS.map((m) => (
                <option key={m} value={m}>
                  {t('sa.user.months', { count: m })}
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
            {t('sa.user.give')}
          </Button>
        </div>
        {active && (
          <Button
            variant="ghost"
            block
            loading={supporter.isPending && supporter.variables?.months === 0}
            onClick={() => setSupport(0)}
            data-testid="sa-user-supporter-remove"
          >
            {t('sa.user.remove')}
          </Button>
        )}
      </section>
      <section className="flex flex-col gap-2">
        <h3 className="font-semibold">{t('sa.user.forgotTitle')}</h3>
        {emailsEnabled === false ? (
          // Mode « e-mails désactivés » : le lien est généré et affiché à l'écran (« Réinitialiser » ci-dessous).
          <p className="text-sm text-muted" data-testid="sa-user-reset-email-disabled">
            {t('sa.user.noEmails')}
          </p>
        ) : (
          <>
            <p className="text-sm text-muted">{t('sa.user.sendHint')}</p>
            <Button
              variant="secondary"
              block
              disabled={!user.email}
              loading={resetEmail.isPending}
              onClick={() =>
                resetEmail.mutate(user.id, {
                  onSuccess: () => toast.show(t('sa.user.sent'), { variant: 'success' }),
                  onError: (e) => setError(errorMessage(e)),
                })
              }
              data-testid="sa-user-reset-email"
            >
              {t('sa.user.send')}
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
  const { t } = useTranslation(['admin', 'common']);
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
      setError(t('sa.codes.usesInvalid'));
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
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[22rem_1fr] lg:items-start">
      <Card title={t('sa.codes.new')}>
        <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
          <div className="grid grid-cols-1 gap-2 min-[360px]:grid-cols-2">
            <NumberField label={t('sa.codes.uses')} integer value={uses} onChange={setUses} data-testid="sa-invite-uses" />
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-medium text-muted">{t('sa.codes.validity')}</span>
              <select className={SELECT} value={days} onChange={(e) => setDays(Number(e.target.value))} data-testid="sa-invite-days">
                {DAYS_OPTIONS.map((d) => (
                  <option key={d} value={d}>
                    {durationLabel(d * 24)}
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
            {t('sa.codes.create')}
          </Button>
        </form>
        {created && (
          <div className="mt-3 flex flex-col gap-2 rounded-xl border border-carbs/40 bg-carbs/10 p-3">
            <p className="text-sm">{t('sa.codes.once')}</p>
            <p className="select-all break-all text-center font-mono text-2xl font-bold tracking-widest" data-testid="sa-invite-code">
              {created}
            </p>
            <CopyButton text={created} label={t('sa.codes.copy')} block successMessage={t('sa.codes.copied')} />
          </div>
        )}
      </Card>

      {codes.isPending ? (
        <Loading />
      ) : codes.isError ? (
        <AdminError error={codes.error} onRetry={() => void codes.refetch()} />
      ) : codes.data.length === 0 ? (
        <EmptyState title={t('sa.codes.none')} description={t('sa.codes.noneText')} />
      ) : (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {[...codes.data]
            .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
            .map((c) => {
              const st = inviteCodeStatus(c);
              return (
                <li key={c.id} data-testid="sa-invite-item">
                  <Card className="h-full">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 text-sm">
                        <p className="font-semibold tabular-nums">
                          {t('sa.codes.usesLeft', { left: nfInt.format(c.uses_left), total: nfInt.format(c.uses_total) })}
                        </p>
                        <p className="text-muted">{t('sa.codes.createdAgo', { ago: formatAgo(c.created_at) })}</p>
                        <p className="text-muted">{t('invite.expiresOn', { date: formatDateTime(c.expires_at) })}</p>
                      </div>
                      <Badge tone={st === 'active' ? 'ok' : st === 'revoked' ? 'danger' : 'muted'}>{INVITE_CODE_STATUS_LABELS[st]}</Badge>
                    </div>
                    {!c.revoked && (
                      <Button variant="danger" block className="mt-3" onClick={() => setDeleting(c)} data-testid="sa-invite-delete">
                        {t('common:actions.delete')}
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
        title={t('sa.codes.deleteTitle')}
        message={t('sa.codes.deleteText')}
        loading={del.isPending}
        onClose={() => setDeleting(null)}
        onConfirm={() =>
          deleting &&
          del.mutate(deleting.id, {
            onSuccess: () => {
              setDeleting(null);
              toast.show(t('sa.codes.deleted'), { variant: 'success' });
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
