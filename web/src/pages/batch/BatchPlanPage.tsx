import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { Aisle, BatchPlan, BatchRecipe } from '@shared/types';
import { useBatchPlan, useDeletePlan, useKitchen, useReplaceRecipe, useToggleShopping } from '../../api/batch';
import { errorMessage } from '../../api/client';
import {
  Button,
  Card,
  ConfirmSheet,
  EmptyState,
  ErrorState,
  PageHeader,
  PageSpinner,
  SegmentedControl,
  Switch,
  useToast,
  useWideLayout,
} from '../../components';
import { RecipeView } from '../../components/batch/RecipeView';
import { IconCheck, IconShare, IconTrash } from '../../components/icons';
import { cn } from '../../lib/cn';
import {
  batchWarningText,
  formatFoodMass,
  formatPeriod,
  formatQuantity,
  formatServingsEquivalent,
  groupShopping,
  isTerminalStatus,
  mealLabelOf,
  normalizeAisleOrder,
  PLAN_STATUS_LABELS,
  PROGRESS_STEPS,
  shoppingShareText,
  servingsEquivalent,
  SLOT_STATUS_LABELS,
  slotsByDay,
  stepState,
} from '../../lib/batch';
import { getWatchedPlan, setWatchedPlan } from '../../lib/batchWatch';
import { formatDate, formatGrams, formatKcal, formatNumber } from '../../lib/format';
import i18n from '../../i18n';
import { useBreakpoint } from '../../lib/useBreakpoint';
import { useOnlineStatus } from '../../lib/useOnlineStatus';

type Tab = 'plan' | 'recipes' | 'shopping' | 'session';
const TAB_KEYS: readonly Tab[] = ['plan', 'recipes', 'shopping', 'session'];
const isTab = (v: string | null): v is Tab => TAB_KEYS.includes(v as Tab);

/** `/nutrition/batch/:id` : suivi de génération puis plan (Plan · Recettes · Courses · Session). */
export function BatchPlanPage() {
  const { t } = useTranslation('batch');
  const params = useParams();
  const id = Number(params.id);
  const valid = Number.isInteger(id) && id > 0;
  const plan = useBatchPlan(valid ? id : null);
  const navigate = useNavigate();
  const toast = useToast();
  const del = useDeletePlan();
  const [confirmDelete, setConfirmDelete] = useState(false);

  const status = plan.data?.status;
  // L'utilisateur suit la fin de la génération sur cet écran : plus besoin de le prévenir ailleurs.
  useEffect(() => {
    if (status && isTerminalStatus(status) && getWatchedPlan() === id) setWatchedPlan(null);
  }, [status, id]);

  const title = plan.data ? formatPeriod(plan.data.request.start_date, plan.data.request.days) : t('plan.fallback');
  // PC : plan et liste des courses côte à côte (mise en page large).
  useWideLayout(plan.data?.status === 'done');

  return (
    <>
      <PageHeader
        title={t('home.title')}
        subtitle={plan.data ? <span className="first-letter:uppercase">{title}</span> : undefined}
        back
        action={
          plan.data && isTerminalStatus(plan.data.status) ? (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              aria-label={t('plan.delete')}
              className="-me-2 flex min-h-touch min-w-touch items-center justify-center rounded-full text-muted hover:bg-surface2 active:bg-surface2"
            >
              <IconTrash size={22} />
            </button>
          ) : undefined
        }
      />
      {!valid ? (
        <EmptyState title={t('plan.notFound')} />
      ) : plan.isPending ? (
        <PageSpinner />
      ) : plan.isError ? (
        <ErrorState error={plan.error} onRetry={() => void plan.refetch()} />
      ) : plan.data.status === 'failed' ? (
        <FailedView plan={plan.data} />
      ) : plan.data.status !== 'done' ? (
        <ProgressView plan={plan.data} />
      ) : (
        <PlanTabs plan={plan.data} />
      )}
      <ConfirmSheet
        open={confirmDelete}
        title={t('plan.deleteTitle')}
        message={t('plan.deleteText')}
        loading={del.isPending}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() =>
          del.mutate(id, {
            onSuccess: () => {
              setConfirmDelete(false);
              toast.show(t('plan.deleted'), { variant: 'success' });
              navigate('/nutrition/batch', { replace: true });
            },
            onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
          })
        }
      />
    </>
  );
}

function ProgressView({ plan }: { plan: BatchPlan }) {
  const { t } = useTranslation('batch');
  const pct = Math.max(0, Math.min(100, Math.round(plan.progress)));
  return (
    <div className="mx-auto flex w-full max-w-content flex-col gap-4" data-testid="batch-progress">
      <Card>
        <p className="text-sm text-muted">{PLAN_STATUS_LABELS[plan.status]}</p>
        <p className="text-4xl font-bold tabular-nums text-accent">{formatNumber(pct, 0)}\u00a0%</p>
        <div
          className="mt-3 h-3 overflow-hidden rounded-full bg-surface2"
          role="progressbar"
          aria-label={t('plan.progressAria')}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
        >
          <div className="h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${pct}%` }} />
        </div>
        {plan.message && (
          <p className="mt-3" aria-live="polite" data-testid="batch-progress-message">
            {plan.message}
          </p>
        )}
        <ol className="mt-4 flex flex-col gap-2">
          {PROGRESS_STEPS.map((s) => {
            const st = stepState(s.status, plan.status);
            return (
              <li key={s.status} className={cn('flex items-center gap-3', st === 'todo' && 'text-muted')}>
                <span
                  aria-hidden="true"
                  className={cn(
                    'flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2',
                    st === 'done' && 'border-accent-fill bg-accent-fill text-on-accent',
                    st === 'current' && 'animate-pulse border-accent',
                    st === 'todo' && 'border-border',
                  )}
                >
                  {st === 'done' && <IconCheck size={16} />}
                </span>
                <span className={cn(st === 'current' && 'font-semibold')}>
                  {s.label}
                  <span className="sr-only">{st === 'done' ? t('plan.stepDone') : st === 'current' ? t('plan.stepCurrent') : ''}</span>
                </span>
              </li>
            );
          })}
        </ol>
      </Card>
      <p className="px-1 text-sm text-muted">{t('plan.progressHint')}</p>
      <Link
        to="/nutrition/batch"
        className="inline-flex min-h-touch items-center justify-center rounded-xl border border-border bg-surface2 px-5 font-semibold hover:bg-border active:bg-border"
      >
        {t('plan.backToPlans')}
      </Link>
    </div>
  );
}

function FailedView({ plan }: { plan: BatchPlan }) {
  const { t } = useTranslation('batch');
  return (
    <div className="mx-auto flex w-full max-w-content flex-col gap-4" data-testid="batch-failed">
      <EmptyState
        title={t('plan.failed')}
        description={plan.message ?? t('plan.failedText')}
        action={
          <Link
            to="/nutrition/batch/nouveau"
            className="inline-flex min-h-touch w-full items-center justify-center rounded-xl bg-accent-fill px-5 font-semibold text-on-accent"
          >
            {t('home.new')}
          </Link>
        }
      />
      <Warnings plan={plan} />
      <Sources plan={plan} />
    </div>
  );
}

function PlanTabs({ plan }: { plan: BatchPlan }) {
  const { t } = useTranslation('batch');
  const [params, setParams] = useSearchParams();
  // PC (≥ 1024 px) : « Plan » et « Courses » sont réunis en deux colonnes côte à côte.
  const sideBySide = useBreakpoint() === 'desktop';
  const raw = params.get('onglet');
  const requested: Tab = isTab(raw) ? raw : 'plan';
  const tab: Tab = sideBySide && requested === 'shopping' ? 'plan' : requested;
  const setTab = (next: Tab) => setParams(next === 'plan' ? {} : { onglet: next }, { replace: true });
  const options = TAB_KEYS.filter((k) => !(sideBySide && k === 'shopping')).map((value) => ({
    value,
    label: sideBySide && value === 'plan' ? t('plan.tabs.planShopping') : t(`plan.tabs.${value}`),
  }));

  return (
    <div className="flex flex-col gap-4 pb-4">
      <div
        className="sticky z-10 -mx-4 bg-bg/90 px-4 py-1 backdrop-blur lg:mx-auto lg:w-full lg:max-w-xl"
        style={{ top: 'calc(var(--safe-top) + 72px)' }}
      >
        <SegmentedControl options={options} value={tab} onChange={setTab} ariaLabel={t('plan.sections')} testIdPrefix="batch-tab" size="sm" />
      </div>
      {tab === 'plan' &&
        (sideBySide ? (
          <div className="grid grid-cols-2 items-start gap-6" data-testid="batch-plan-shopping">
            <div className="flex min-w-0 flex-col gap-4">
              <PlanTab plan={plan} />
            </div>
            <div className="sticky flex min-w-0 flex-col gap-4" style={{ top: 'calc(var(--safe-top) + 136px)' }}>
              <h2 className="text-lg font-semibold">{t('plan.shoppingTitle')}</h2>
              <ShoppingTab plan={plan} />
            </div>
          </div>
        ) : (
          <PlanTab plan={plan} />
        ))}
      {tab === 'recipes' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:items-start">
          <RecipesTab plan={plan} />
        </div>
      )}
      {tab === 'shopping' && <ShoppingTab plan={plan} />}
      {tab === 'session' && (
        <div className="mx-auto flex w-full max-w-content flex-col gap-4">
          <SessionTab plan={plan} />
        </div>
      )}
    </div>
  );
}

// ───────────── Plan ─────────────

function PlanTab({ plan }: { plan: BatchPlan }) {
  const { t } = useTranslation('batch');
  const recipes = useMemo(() => new Map(plan.recipes.map((r) => [r.id, r])), [plan.recipes]);
  const days = slotsByDay(plan.slots);
  const targetMeals = Object.entries(plan.targets_per_meal) as Array<[keyof BatchPlan['targets_per_meal'], { kcal: number; protein_g: number }]>;

  return (
    <>
      <Warnings plan={plan} />
      {targetMeals.length > 0 && (
        <Card title={t('plan.targetPerMeal')}>
          <ul className="flex flex-col gap-1 text-sm tabular-nums">
            {targetMeals.map(([meal, target]) => (
              <li key={meal} className="flex flex-wrap justify-between gap-x-2">
                <span>{mealLabelOf(meal)}</span>
                <span>
                  {formatKcal(target.kcal)} ·{' '}
                  <span className="text-protein">{t('plan.proteinShort', { value: formatGrams(target.protein_g, 0) })}</span>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {days.length === 0 ? (
        <EmptyState title={t('plan.noMeal')} />
      ) : (
        days.map((d) => (
          <section key={d.date} aria-label={formatDate(d.date)} className="rounded-2xl border border-divider bg-surface">
            <h2 className="px-4 pb-1 pt-3 text-base font-semibold first-letter:uppercase">{formatDate(d.date)}</h2>
            <ul className="divide-y divide-divider">
              {d.slots.map((s) => {
                const r = recipes.get(s.batch_recipe_id);
                const equiv = r ? formatServingsEquivalent(servingsEquivalent(r, s.portion_g)) : null;
                return (
                  <li key={s.id} data-testid="batch-plan-item" className="flex items-center gap-3 px-4 py-3">
                    <span className="min-w-0 flex-1">
                      <span className="block text-xs font-semibold uppercase tracking-wide text-muted">{mealLabelOf(s.meal)}</span>
                      <span className="block break-words font-medium">{r?.title ?? t('plan.recipe')}</span>
                      <span className="block text-sm tabular-nums text-muted">
                        {formatFoodMass(s.portion_g)} · <span className="text-text">{formatKcal(s.nutrition.kcal)}</span> ·{' '}
                        <span className="text-protein">{t('plan.proteinShort', { value: formatGrams(s.nutrition.protein_g, 0) })}</span>
                      </span>
                      {equiv && (
                        <span className="block text-xs text-muted" data-testid="batch-plan-item-servings">
                          {equiv}
                        </span>
                      )}
                    </span>
                    <span
                      data-testid="batch-plan-item-status"
                      className={cn(
                        'shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold',
                        s.status === 'planned' && 'bg-accent/15 text-accent',
                        s.status === 'logged' && 'bg-protein/15 text-protein',
                        s.status === 'skipped' && 'bg-surface2 text-muted',
                      )}
                    >
                      {SLOT_STATUS_LABELS[s.status]}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}
      <Sources plan={plan} />
    </>
  );
}

function Warnings({ plan }: { plan: BatchPlan }) {
  const { t } = useTranslation('batch');
  // Codes traduits (phase 14) ; repli sur les textes français si le serveur ne les fournit pas.
  const items = plan.warning_codes?.length ? plan.warning_codes.map(batchWarningText) : plan.warnings;
  if (items.length === 0) return null;
  return (
    <div role="note" className="rounded-2xl border border-carbs/40 bg-carbs/10 p-4" data-testid="batch-warnings">
      <p className="mb-1 font-semibold text-carbs">{t('plan.goodToKnow')}</p>
      <ul className="list-disc ps-5 text-sm">
        {items.map((w, i) => (
          <li key={i}>{w}</li>
        ))}
      </ul>
    </div>
  );
}

function Sources({ plan }: { plan: BatchPlan }) {
  const { t } = useTranslation('batch');
  if (plan.sources_used.length === 0) return null;
  return (
    <Card title={t('plan.sources')}>
      <ul className="flex flex-col gap-1 text-sm" data-testid="batch-sources">
        {plan.sources_used.map((s, i) => (
          <li key={i} className="flex flex-wrap items-baseline gap-x-2">
            <span className="font-medium">{s.site}</span>
            <span className={s.ok ? 'text-accent' : 'text-carbs'}>{s.ok ? t('plan.consulted') : t('plan.unavailable')}</span>
            {s.message && <span className="w-full text-muted">{s.message}</span>}
          </li>
        ))}
      </ul>
    </Card>
  );
}

// ───────────── Recettes ─────────────

function RecipesTab({ plan }: { plan: BatchPlan }) {
  const { t } = useTranslation('batch');
  const toast = useToast();
  const replace = useReplaceRecipe(plan.id);
  const [replacing, setReplacing] = useState<BatchRecipe | null>(null);
  const portionOf = (r: BatchRecipe) => plan.slots.find((s) => s.batch_recipe_id === r.id)?.portion_g ?? null;

  if (plan.recipes.length === 0) return <EmptyState title={t('plan.noRecipe')} />;
  return (
    <>
      {plan.recipes.map((r) => (
        <RecipeView
          key={r.id}
          recipe={r}
          portionG={portionOf(r)}
          actions={
            <Button variant="secondary" block onClick={() => setReplacing(r)} data-testid="batch-recipe-replace">
              {t('plan.replace')}
            </Button>
          }
        />
      ))}
      <ConfirmSheet
        open={replacing !== null}
        title={t('plan.replaceTitle')}
        message={replacing ? t('plan.replaceText', { title: replacing.title }) : undefined}
        confirmLabel={t('plan.replaceConfirm')}
        loading={replace.isPending}
        onClose={() => setReplacing(null)}
        onConfirm={() => {
          if (!replacing) return;
          replace.mutate(replacing.id, {
            onSuccess: () => {
              setReplacing(null);
              toast.show(t('plan.replacing'));
            },
            onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
          });
        }}
      />
    </>
  );
}

// ───────────── Courses ─────────────

/** Ordre des rayons : « Ma cuisine » si connu, sinon l'ordre déjà appliqué par le serveur. */
function useAisleOrder(plan: BatchPlan): Aisle[] {
  const kitchen = useKitchen();
  return useMemo(() => {
    if (kitchen.data) return normalizeAisleOrder(kitchen.data.aisle_order);
    const seen: Aisle[] = [];
    for (const i of plan.shopping) if (!seen.includes(i.aisle)) seen.push(i.aisle);
    return normalizeAisleOrder(seen);
  }, [kitchen.data, plan.shopping]);
}

function ShoppingTab({ plan }: { plan: BatchPlan }) {
  const { t } = useTranslation('batch');
  const toast = useToast();
  const online = useOnlineStatus();
  const order = useAisleOrder(plan);
  const toggle = useToggleShopping(plan.id);
  const [hideChecked, setHideChecked] = useState(false);
  const remaining = plan.shopping.filter((i) => !i.checked).length;
  const visible = hideChecked ? plan.shopping.filter((i) => !i.checked) : plan.shopping;
  const groups = groupShopping(visible, order);

  const onShare = async () => {
    const text = shoppingShareText(
      plan.shopping,
      order,
      i18n.t('batch:share.planTitle', { period: formatPeriod(plan.request.start_date, plan.request.days) }),
    );
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: t('share.title'), text });
        return;
      } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') return; // partage annulé
      }
    }
    try {
      await navigator.clipboard.writeText(text);
      toast.show(t('plan.copied'), { variant: 'success' });
    } catch {
      toast.show(t('plan.shareFailed'), { variant: 'error' });
    }
  };

  if (plan.shopping.length === 0) return <EmptyState title={t('plan.shoppingEmpty')} />;

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-1 text-lg font-semibold tabular-nums" data-testid="shopping-remaining" aria-live="polite">
          {remaining === 0 ? t('plan.allChecked') : t('plan.remaining', { count: remaining, n: formatNumber(remaining, 0) })}
          <span className="whitespace-nowrap text-sm font-normal text-muted"> {t('plan.outOf', { n: formatNumber(plan.shopping.length, 0) })}</span>
        </p>
        <Button variant="secondary" icon={<IconShare size={20} />} onClick={() => void onShare()} data-testid="shopping-share">
          {t('plan.share')}
        </Button>
      </div>
      <div className="flex items-center gap-3">
        <span className="flex-1">{t('plan.hideChecked')}</span>
        <Switch checked={hideChecked} onChange={setHideChecked} label={t('plan.hideChecked')} data-testid="shopping-hide-checked" />
      </div>
      {!online && (
        <p role="status" className="rounded-xl bg-carbs/10 p-3 text-sm text-carbs" data-testid="shopping-offline">
          {t('plan.offline')}
        </p>
      )}
      {groups.length === 0 ? (
        <EmptyState title={t('plan.basketFull')} description={t('plan.basketFullText')} />
      ) : (
        groups.map((g) => (
          <section key={g.aisle} aria-labelledby={`aisle-${g.aisle}`} className="rounded-2xl border border-divider bg-surface">
            <h2 id={`aisle-${g.aisle}`} className="px-4 pb-1 pt-3 text-sm font-semibold uppercase tracking-wide text-muted">
              {g.label}
            </h2>
            <ul className="divide-y divide-divider">
              {g.items.map((i) => (
                <li key={i.key} data-testid="shopping-item">
                  <label className="flex min-h-touch-lg cursor-pointer items-center gap-3 px-4 py-2 hover:bg-surface2 active:bg-surface2">
                    <input
                      type="checkbox"
                      className="peer sr-only"
                      checked={i.checked}
                      onChange={(e) =>
                        toggle.mutate(
                          { key: i.key, checked: e.target.checked },
                          { onError: (err) => toast.show(errorMessage(err), { variant: 'error' }) },
                        )
                      }
                      data-testid="shopping-check"
                    />
                    <span
                      aria-hidden="true"
                      className={cn(
                        'flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 peer-focus-visible:ring-2 peer-focus-visible:ring-accent',
                        i.checked ? 'border-accent-fill bg-accent-fill text-on-accent' : 'border-border',
                      )}
                    >
                      {i.checked && <IconCheck size={16} />}
                    </span>
                    <span className={cn('min-w-0 flex-1 break-words', i.checked && 'text-muted line-through')}>{i.label}</span>
                    <span className={cn('shrink-0 tabular-nums', i.checked ? 'text-muted' : 'font-semibold')}>
                      {formatQuantity(i.quantity, i.unit)}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </>
  );
}

// ───────────── Session ─────────────

function SessionTab({ plan }: { plan: BatchPlan }) {
  const { t } = useTranslation('batch');
  const [mode, setMode] = useState<'order' | 'recipe'>('order');
  const titles = new Map(plan.recipes.map((r) => [r.id, r.title]));
  if (plan.session_steps.length === 0) return <EmptyState title={t('plan.noSession')} />;
  return (
    <>
      <SegmentedControl
        kind="radio"
        options={[
          { value: 'order', label: t('plan.order') },
          { value: 'recipe', label: t('plan.byRecipe') },
        ]}
        value={mode}
        onChange={setMode}
        ariaLabel={t('plan.sessionView')}
        testIdPrefix="batch-session-mode"
        size="sm"
      />
      {mode === 'order' ? (
        <Card title={t('plan.order')}>
          <ol className="flex flex-col gap-3" data-testid="batch-session-steps">
            {plan.session_steps.map((s, i) => (
              <li key={i} className="flex gap-3">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent/15 font-bold tabular-nums text-accent">
                  {i + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-xs font-semibold uppercase tracking-wide text-muted">{titles.get(s.recipe_id) ?? t('plan.recipe')}</span>
                  <span className="block whitespace-pre-line">{s.text}</span>
                </span>
              </li>
            ))}
          </ol>
        </Card>
      ) : (
        plan.recipes
          .filter((r) => plan.session_steps.some((s) => s.recipe_id === r.id))
          .map((r) => (
            <Card key={r.id} title={r.title}>
              <ol className="flex list-decimal flex-col gap-2 ps-5 marker:font-semibold marker:text-accent">
                {plan.session_steps
                  .filter((s) => s.recipe_id === r.id)
                  .map((s, i) => (
                    <li key={i} className="whitespace-pre-line">
                      {s.text}
                    </li>
                  ))}
              </ol>
            </Card>
          ))
      )}
      <p className="px-1 text-sm text-muted">{t('plan.sessionHint')}</p>
    </>
  );
}
