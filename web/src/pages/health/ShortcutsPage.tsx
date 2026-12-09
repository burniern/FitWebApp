import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  SHORTCUT_EXPIRY_DAYS,
  SHORTCUT_SCOPES,
  type ShortcutExpiryDays,
  type ShortcutScope,
  type ShortcutToken,
  type ShortcutTokenCreated,
} from '@shared/types';
import { errorMessage } from '../../api/client';
import { useCreateShortcutToken, useRevokeShortcutToken, useShortcutTokens } from '../../api/health';
import { Button, Card, ConfirmSheet, EmptyState, ErrorState, Input, PageHeader, SegmentedControl, Spinner, Switch, useToast, useWideLayout } from '../../components';
import { IconKey } from '../../components/icons';
import { copyText } from '../../lib/accountRules';
import { formatAgo, formatDateTime, formatDay } from '../../lib/datetime';
import { formatNumber } from '../../lib/format';
import { usePreferences } from '../../lib/preferences';

type Action = 'water' | 'weight' | 'steps' | 'wellbeing';
const ACTIONS: readonly Action[] = ['water', 'weight', 'steps', 'wellbeing'];

/** Corps JSON d'exemple (unités de l'utilisateur pour l'eau et le poids). */
function exampleBody(action: Action, imperial: boolean): string {
  switch (action) {
    case 'water':
      return imperial ? '{ "fl_oz": 8 }' : '{ "ml": 250 }';
    case 'weight':
      return imperial ? '{ "lb": 160.5 }' : '{ "kg": 72.5 }';
    case 'steps':
      return '{ "steps": 8500 }';
    case 'wellbeing':
      return '{ "sleep_min": 450, "energy": 4, "mood": 4 }';
  }
}

/**
 * /profil/raccourcis : jetons d'accès personnels pour les Raccourcis iPhone (docs/SECURITE.md §6). Le jeton
 * n'est affiché qu'une fois ; il n'autorise que l'écriture (eau, poids, pas, bien-être), jamais la lecture.
 */
export function ShortcutsPage() {
  const { t } = useTranslation('health');
  useWideLayout();
  const [created, setCreated] = useState<ShortcutTokenCreated | null>(null);
  return (
    <>
      <PageHeader title={t('shortcuts.title')} subtitle={t('shortcuts.subtitle')} back />
      <div className="grid grid-cols-1 gap-4 pb-4 lg:grid-cols-2 lg:items-start">
        <div className="flex flex-col gap-4">
          {created ? <CreatedToken created={created} onDone={() => setCreated(null)} /> : <CreateTokenCard onCreated={setCreated} />}
          <TokenList />
        </div>
        <Guide />
      </div>
    </>
  );
}

function CreateTokenCard({ onCreated }: { onCreated: (c: ShortcutTokenCreated) => void }) {
  const { t } = useTranslation('health');
  const toast = useToast();
  const create = useCreateShortcutToken();
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<ShortcutScope[]>(['water:write']);
  const [days, setDays] = useState<ShortcutExpiryDays>(90);
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 40 || /[<>]/.test(trimmed)) return setError(t('shortcuts.nameInvalid'));
    if (scopes.length === 0) return setError(t('shortcuts.scopeRequired'));
    setError(null);
    create.mutate(
      { name: trimmed, scopes, expires_days: days },
      {
        onSuccess: (c) => {
          setName('');
          onCreated(c);
        },
        onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
      },
    );
  };

  return (
    <Card title={t('shortcuts.createTitle')} data-testid="token-create">
      <div className="flex flex-col gap-4">
        <Input
          label={t('shortcuts.name')}
          hint={t('shortcuts.nameHint')}
          value={name}
          maxLength={40}
          onChange={(e) => setName(e.target.value)}
          data-testid="token-name"
        />
        <fieldset>
          <legend className="mb-1 text-sm font-medium text-muted">{t('shortcuts.scopes')}</legend>
          <ul className="divide-y divide-divider">
            {SHORTCUT_SCOPES.map((s) => (
              <li key={s} className="flex min-h-touch-lg items-center justify-between gap-3">
                <span className="font-medium">{t(`scopes.${s.split(':')[0] as Action}`)}</span>
                <Switch
                  checked={scopes.includes(s)}
                  onChange={(on) => setScopes((c) => (on ? [...c, s] : c.filter((x) => x !== s)))}
                  label={t(`scopes.${s.split(':')[0] as Action}`)}
                  data-testid={`token-scope-${s.split(':')[0]}`}
                />
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-muted">{t('shortcuts.writeOnly')}</p>
        </fieldset>
        <SegmentedControl
          kind="radio"
          ariaLabel={t('shortcuts.expiry')}
          options={SHORTCUT_EXPIRY_DAYS.map((d) => ({ value: String(d) as `${ShortcutExpiryDays}`, label: t('shortcuts.days', { count: d }) }))}
          value={String(days) as `${ShortcutExpiryDays}`}
          onChange={(v) => setDays(Number(v) as ShortcutExpiryDays)}
          size="sm"
          testIdPrefix="token-expiry"
        />
        {error && (
          <p role="alert" className="text-sm font-medium text-danger">
            {error}
          </p>
        )}
        <Button size="lg" block icon={<IconKey size={22} />} loading={create.isPending} onClick={submit} data-testid="token-create-submit">
          {t('shortcuts.create')}
        </Button>
        <p className="text-xs text-muted">{t('shortcuts.reauth')}</p>
      </div>
    </Card>
  );
}

function CreatedToken({ created, onDone }: { created: ShortcutTokenCreated; onDone: () => void }) {
  const { t } = useTranslation('health');
  const toast = useToast();
  return (
    <Card title={t('shortcuts.createdTitle')} className="border-2 border-accent" data-testid="token-created">
      <div className="flex flex-col gap-3">
        <p className="font-semibold">{t('shortcuts.onceWarning')}</p>
        <code className="block select-all break-all rounded-xl bg-surface2 p-3 font-mono text-base" data-testid="token-value">
          {created.token}
        </code>
        <Button
          variant="secondary"
          block
          onClick={async () => toast.show((await copyText(created.token)) ? t('shortcuts.copied') : t('shortcuts.copyFailed'))}
          data-testid="token-copy"
        >
          {t('shortcuts.copy')}
        </Button>
        <p className="text-sm text-muted">{t('shortcuts.keepSecret')}</p>
        <Button block onClick={onDone} data-testid="token-done">
          {t('shortcuts.done')}
        </Button>
      </div>
    </Card>
  );
}

function TokenList() {
  const { t } = useTranslation('health');
  const toast = useToast();
  const tokens = useShortcutTokens();
  const revoke = useRevokeShortcutToken();
  const [toRevoke, setToRevoke] = useState<ShortcutToken | null>(null);

  return (
    <Card title={t('shortcuts.listTitle')} data-testid="token-list">
      {tokens.isPending ? (
        <div className="flex justify-center py-6 text-accent">
          <Spinner />
        </div>
      ) : tokens.isError ? (
        <ErrorState error={tokens.error} onRetry={() => void tokens.refetch()} />
      ) : tokens.data.length === 0 ? (
        <EmptyState icon={<IconKey />} title={t('shortcuts.emptyTitle')} description={t('shortcuts.emptyText')} />
      ) : (
        <ul className="divide-y divide-divider">
          {tokens.data.map((tk) => (
            <li key={tk.id} className="flex flex-col gap-1 py-3" data-testid={`token-${tk.id}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">{tk.name}</span>
                <span className={tk.status === 'active' ? 'text-sm font-semibold text-accent' : 'text-sm font-semibold text-muted'} data-testid="token-status">
                  {t(`shortcuts.status.${tk.status}`)}
                </span>
              </div>
              <p className="font-mono text-sm text-muted">{`${tk.prefix}…`}</p>
              <p className="text-sm">{tk.scopes.map((s) => t(`scopes.${s.split(':')[0] as Action}`)).join(' · ')}</p>
              <p className="text-sm text-muted">
                {tk.status === 'revoked' && tk.revoked_at
                  ? t('shortcuts.revokedOn', { date: formatDay(tk.revoked_at) })
                  : t('shortcuts.expiresOn', { date: formatDay(tk.expires_at) })}
              </p>
              <p className="text-sm text-muted">
                {tk.last_used_at
                  ? t('shortcuts.lastUsed', { ago: formatAgo(tk.last_used_at), count: tk.use_count, uses: formatNumber(tk.use_count, 0) })
                  : t('shortcuts.neverUsed')}
              </p>
              <p className="text-xs text-muted">{t('shortcuts.createdOn', { date: formatDateTime(tk.created_at) })}</p>
              {tk.status === 'active' && (
                <Button variant="danger" className="mt-1 self-start" onClick={() => setToRevoke(tk)} data-testid={`token-revoke-${tk.id}`}>
                  {t('shortcuts.revoke')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <ConfirmSheet
        open={toRevoke !== null}
        title={t('shortcuts.revokeTitle')}
        message={toRevoke ? t('shortcuts.revokeText', { name: toRevoke.name }) : undefined}
        confirmLabel={t('shortcuts.revoke')}
        loading={revoke.isPending}
        onClose={() => setToRevoke(null)}
        onConfirm={() => {
          if (!toRevoke) return;
          revoke.mutate(toRevoke.id, {
            onSuccess: () => {
              toast.show(t('shortcuts.revoked'));
              setToRevoke(null);
            },
            onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
          });
        }}
      />
    </Card>
  );
}

/** Guide pas à pas (app Raccourcis d'iOS) : adresse, en-tête Authorization, corps JSON. */
function Guide() {
  const { t } = useTranslation('health');
  const prefs = usePreferences();
  const [action, setAction] = useState<Action>('water');
  const url = `${window.location.origin}/api/shortcuts/${action}`;
  const imperial = prefs.unit_system === 'imperial';
  const steps = ['open', 'input', 'url', 'method', 'header', 'body', 'result', 'run'] as const;
  return (
    <Card title={t('guide.title')} data-testid="shortcut-guide">
      <div className="flex flex-col gap-4">
        <p className="text-sm text-muted">{t('guide.intro')}</p>
        <SegmentedControl
          kind="radio"
          ariaLabel={t('guide.action')}
          options={ACTIONS.map((value) => ({ value, label: t(`scopes.${value}`) }))}
          value={action}
          onChange={setAction}
          size="sm"
          testIdPrefix="guide-action"
        />
        <ol className="flex list-decimal flex-col gap-3 ps-6">
          {steps.map((s) => (
            <li key={s}>
              <p>{t(`guide.steps.${s}`, { scope: t(`scopes.${action}`) })}</p>
              {s === 'url' && <Code value={url} testId="guide-url" />}
              {s === 'header' && <Code value={`Authorization: Bearer fwa_…`} />}
              {s === 'body' && <Code value={exampleBody(action, imperial)} testId="guide-body" />}
            </li>
          ))}
        </ol>
        <div className="rounded-xl bg-surface2 p-3 text-sm">
          <p className="font-semibold">{t('guide.fieldsTitle')}</p>
          <p>{t(`guide.fields.${action}`)}</p>
        </div>
        <p className="text-sm text-muted">{t('guide.access')}</p>
        <p className="text-sm text-muted">{t('guide.safety')}</p>
      </div>
    </Card>
  );
}

function Code({ value, testId }: { value: string; testId?: string }) {
  return (
    <code className="mt-1 block select-all break-all rounded-lg bg-surface2 px-3 py-2 font-mono text-sm" data-testid={testId}>
      {value}
    </code>
  );
}
