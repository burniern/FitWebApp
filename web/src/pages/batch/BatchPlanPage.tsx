import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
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
} from '../../components';
import { RecipeView } from '../../components/batch/RecipeView';
import { IconCheck, IconShare, IconTrash } from '../../components/icons';
import { cn } from '../../lib/cn';
import {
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
import { useOnlineStatus } from '../../lib/useOnlineStatus';

type Tab = 'plan' | 'recipes' | 'shopping' | 'session';
const TABS: ReadonlyArray<{ value: Tab; label: string }> = [
  { value: 'plan', label: 'Plan' },
  { value: 'recipes', label: 'Recettes' },
  { value: 'shopping', label: 'Courses' },
  { value: 'session', label: 'Session' },
];
const isTab = (v: string | null): v is Tab => TABS.some((t) => t.value === v);

/** `/nutrition/batch/:id` : suivi de génération puis plan (Plan · Recettes · Courses · Session). */
export function BatchPlanPage() {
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

  const title = plan.data ? formatPeriod(plan.data.request.start_date, plan.data.request.days) : 'Plan';

  return (
    <>
      <PageHeader
        title="Batch cooking"
        subtitle={plan.data ? <span className="first-letter:uppercase">{title}</span> : undefined}
        back
        action={
          plan.data && isTerminalStatus(plan.data.status) ? (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              aria-label="Supprimer ce plan"
              className="-me-2 flex min-h-touch min-w-touch items-center justify-center rounded-full text-muted active:bg-surface2"
            >
              <IconTrash size={22} />
            </button>
          ) : undefined
        }
      />
      {!valid ? (
        <EmptyState title="Plan introuvable" />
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
        title="Supprimer ce plan ?"
        message="Le plan, sa liste des courses et les repas prévus non confirmés seront supprimés. Les entrées déjà ajoutées au journal restent."
        loading={del.isPending}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() =>
          del.mutate(id, {
            onSuccess: () => {
              setConfirmDelete(false);
              toast.show('Plan supprimé.', { variant: 'success' });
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
  const pct = Math.max(0, Math.min(100, Math.round(plan.progress)));
  return (
    <div className="flex flex-col gap-4" data-testid="batch-progress">
      <Card>
        <p className="text-sm text-muted">{PLAN_STATUS_LABELS[plan.status]}</p>
        <p className="text-4xl font-bold tabular-nums text-accent">{formatNumber(pct, 0)} %</p>
        <div
          className="mt-3 h-3 overflow-hidden rounded-full bg-surface2"
          role="progressbar"
          aria-label="Progression de la génération"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
        >
          <div className="h-full rounded-full bg-accent-fill transition-[width] duration-500" style={{ width: `${pct}%` }} />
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
                  <span className="sr-only">{st === 'done' ? ' (terminé)' : st === 'current' ? ' (en cours)' : ''}</span>
                </span>
              </li>
            );
          })}
        </ol>
      </Card>
      <p className="px-1 text-sm text-muted">
        Le plan est composé à partir de votre bibliothèque : comptez quelques instants. Vous pouvez quitter cet écran, vous
        serez prévenu à la fin.
      </p>
      <Link
        to="/nutrition/batch"
        className="inline-flex min-h-touch items-center justify-center rounded-xl border border-border bg-surface2 px-5 font-semibold active:bg-border"
      >
        Retour aux plans
      </Link>
    </div>
  );
}

function FailedView({ plan }: { plan: BatchPlan }) {
  return (
    <div className="flex flex-col gap-4" data-testid="batch-failed">
      <EmptyState
        title="La génération a échoué"
        description={plan.message ?? 'Aucune recette ne correspond à ces critères. Essayez d’élargir vos choix.'}
        action={
          <Link
            to="/nutrition/batch/nouveau"
            className="inline-flex min-h-touch w-full items-center justify-center rounded-xl bg-accent-fill px-5 font-semibold text-on-accent"
          >
            Nouveau plan
          </Link>
        }
      />
      <Warnings plan={plan} />
      <Sources plan={plan} />
    </div>
  );
}

function PlanTabs({ plan }: { plan: BatchPlan }) {
  const [params, setParams] = useSearchParams();
  const raw = params.get('onglet');
  const tab: Tab = isTab(raw) ? raw : 'plan';
  const setTab = (t: Tab) => setParams(t === 'plan' ? {} : { onglet: t }, { replace: true });

  return (
    <div className="flex flex-col gap-4 pb-4">
      <div className="sticky z-10 -mx-4 bg-bg/90 px-4 py-1 backdrop-blur" style={{ top: 'calc(var(--safe-top) + 72px)' }}>
        <SegmentedControl options={TABS} value={tab} onChange={setTab} ariaLabel="Sections du plan" testIdPrefix="batch-tab" size="sm" />
      </div>
      {tab === 'plan' && <PlanTab plan={plan} />}
      {tab === 'recipes' && <RecipesTab plan={plan} />}
      {tab === 'shopping' && <ShoppingTab plan={plan} />}
      {tab === 'session' && <SessionTab plan={plan} />}
    </div>
  );
}

// ───────────── Plan ─────────────

function PlanTab({ plan }: { plan: BatchPlan }) {
  const recipes = useMemo(() => new Map(plan.recipes.map((r) => [r.id, r])), [plan.recipes]);
  const days = slotsByDay(plan.slots);
  const targetMeals = Object.entries(plan.targets_per_meal) as Array<[keyof BatchPlan['targets_per_meal'], { kcal: number; protein_g: number }]>;

  return (
    <>
      <Warnings plan={plan} />
      {targetMeals.length > 0 && (
        <Card title="Objectif par repas">
          <ul className="flex flex-col gap-1 text-sm tabular-nums">
            {targetMeals.map(([meal, t]) => (
              <li key={meal} className="flex justify-between">
                <span>{mealLabelOf(meal)}</span>
                <span>
                  {formatKcal(t.kcal)} · <span className="text-protein">P {formatNumber(t.protein_g, 0)} g</span>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {days.length === 0 ? (
        <EmptyState title="Aucun repas planifié" />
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
                      <span className="block font-medium">{r?.title ?? 'Recette'}</span>
                      <span className="block text-sm tabular-nums text-muted">
                        {formatGrams(s.portion_g, 0)} · <span className="text-text">{formatKcal(s.nutrition.kcal)}</span> ·{' '}
                        <span className="text-protein">P {formatNumber(s.nutrition.protein_g, 0)} g</span>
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
  if (plan.warnings.length === 0) return null;
  return (
    <div role="note" className="rounded-2xl border border-carbs/40 bg-carbs/10 p-4" data-testid="batch-warnings">
      <p className="mb-1 font-semibold text-carbs">À savoir</p>
      <ul className="list-disc ps-5 text-sm">
        {plan.warnings.map((w, i) => (
          <li key={i}>{w}</li>
        ))}
      </ul>
    </div>
  );
}

function Sources({ plan }: { plan: BatchPlan }) {
  if (plan.sources_used.length === 0) return null;
  return (
    <Card title="Sources consultées">
      <ul className="flex flex-col gap-1 text-sm" data-testid="batch-sources">
        {plan.sources_used.map((s, i) => (
          <li key={i} className="flex flex-wrap items-baseline gap-x-2">
            <span className="font-medium">{s.site}</span>
            <span className={s.ok ? 'text-accent' : 'text-carbs'}>{s.ok ? 'consulté' : 'indisponible'}</span>
            {s.message && <span className="w-full text-muted">{s.message}</span>}
          </li>
        ))}
      </ul>
    </Card>
  );
}

// ───────────── Recettes ─────────────

function RecipesTab({ plan }: { plan: BatchPlan }) {
  const toast = useToast();
  const replace = useReplaceRecipe(plan.id);
  const [replacing, setReplacing] = useState<BatchRecipe | null>(null);
  const portionOf = (r: BatchRecipe) => plan.slots.find((s) => s.batch_recipe_id === r.id)?.portion_g ?? null;

  if (plan.recipes.length === 0) return <EmptyState title="Aucune recette dans ce plan" />;
  return (
    <>
      {plan.recipes.map((r) => (
        <RecipeView
          key={r.id}
          recipe={r}
          portionG={portionOf(r)}
          actions={
            <Button variant="secondary" block onClick={() => setReplacing(r)} data-testid="batch-recipe-replace">
              Remplacer cette recette
            </Button>
          }
        />
      ))}
      <ConfirmSheet
        open={replacing !== null}
        title="Remplacer cette recette ?"
        message={replacing ? `« ${replacing.title} » sera remplacée par une autre recette compatible de votre bibliothèque ; les portions et la liste des courses seront recalculées.` : undefined}
        confirmLabel="Remplacer"
        loading={replace.isPending}
        onClose={() => setReplacing(null)}
        onConfirm={() => {
          if (!replacing) return;
          replace.mutate(replacing.id, {
            onSuccess: () => {
              setReplacing(null);
              toast.show('Choix d’une autre recette…');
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
  const toast = useToast();
  const online = useOnlineStatus();
  const order = useAisleOrder(plan);
  const toggle = useToggleShopping(plan.id);
  const [hideChecked, setHideChecked] = useState(false);
  const remaining = plan.shopping.filter((i) => !i.checked).length;
  const visible = hideChecked ? plan.shopping.filter((i) => !i.checked) : plan.shopping;
  const groups = groupShopping(visible, order);

  const onShare = async () => {
    const text = shoppingShareText(plan.shopping, order, `Liste des courses — batch cooking ${formatPeriod(plan.request.start_date, plan.request.days)}`);
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: 'Liste des courses', text });
        return;
      } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') return; // partage annulé
      }
    }
    try {
      await navigator.clipboard.writeText(text);
      toast.show('Liste copiée dans le presse-papiers.', { variant: 'success' });
    } catch {
      toast.show('Impossible de partager ou de copier la liste sur cet appareil.', { variant: 'error' });
    }
  };

  if (plan.shopping.length === 0) return <EmptyState title="Liste des courses vide" />;

  return (
    <>
      <div className="flex items-center gap-3">
        <p className="flex-1 text-lg font-semibold tabular-nums" data-testid="shopping-remaining" aria-live="polite">
          {remaining === 0 ? 'Tout est coché' : `${formatNumber(remaining, 0)} article${remaining > 1 ? 's' : ''} restant${remaining > 1 ? 's' : ''}`}
          <span className="whitespace-nowrap text-sm font-normal text-muted">{' '}sur {formatNumber(plan.shopping.length, 0)}</span>
        </p>
        <Button variant="secondary" icon={<IconShare size={20} />} onClick={() => void onShare()} data-testid="shopping-share">
          Partager
        </Button>
      </div>
      <div className="flex items-center gap-3">
        <span className="flex-1">Masquer les articles cochés</span>
        <Switch checked={hideChecked} onChange={setHideChecked} label="Masquer les articles cochés" data-testid="shopping-hide-checked" />
      </div>
      {!online && (
        <p role="status" className="rounded-xl bg-carbs/10 p-3 text-sm text-carbs" data-testid="shopping-offline">
          Hors ligne : vos coches sont enregistrées sur l’iPhone et seront synchronisées au retour du réseau.
        </p>
      )}
      {groups.length === 0 ? (
        <EmptyState title="Tout est dans le panier" description="Désactivez « Masquer les articles cochés » pour revoir la liste." />
      ) : (
        groups.map((g) => (
          <section key={g.aisle} aria-labelledby={`aisle-${g.aisle}`} className="rounded-2xl border border-divider bg-surface">
            <h2 id={`aisle-${g.aisle}`} className="px-4 pb-1 pt-3 text-sm font-semibold uppercase tracking-wide text-muted">
              {g.label}
            </h2>
            <ul className="divide-y divide-divider">
              {g.items.map((i) => (
                <li key={i.key} data-testid="shopping-item">
                  <label className="flex min-h-touch-lg cursor-pointer items-center gap-3 px-4 py-2 active:bg-surface2">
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
                    <span className={cn('min-w-0 flex-1', i.checked && 'text-muted line-through')}>{i.label}</span>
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
  const [mode, setMode] = useState<'order' | 'recipe'>('order');
  const titles = new Map(plan.recipes.map((r) => [r.id, r.title]));
  if (plan.session_steps.length === 0) return <EmptyState title="Pas d’ordre de préparation" />;
  return (
    <>
      <SegmentedControl
        kind="radio"
        options={[
          { value: 'order', label: 'Ordre conseillé' },
          { value: 'recipe', label: 'Par recette' },
        ]}
        value={mode}
        onChange={setMode}
        ariaLabel="Affichage de la session"
        testIdPrefix="batch-session-mode"
        size="sm"
      />
      {mode === 'order' ? (
        <Card title="Ordre conseillé">
          <ol className="flex flex-col gap-3" data-testid="batch-session-steps">
            {plan.session_steps.map((s, i) => (
              <li key={i} className="flex gap-3">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent/15 font-bold tabular-nums text-accent">
                  {i + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-xs font-semibold uppercase tracking-wide text-muted">{titles.get(s.recipe_id) ?? 'Recette'}</span>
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
      <p className="px-1 text-sm text-muted">Ordre proposé par des règles simples (cuissons longues et four d’abord) ; les recettes ne sont pas modifiées.</p>
    </>
  );
}
