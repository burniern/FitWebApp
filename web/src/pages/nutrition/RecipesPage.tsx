import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useRecipes } from '../../api/recipes';
import { EmptyState, ErrorState, PageHeader, Spinner, useWideLayout } from '../../components';
import { IconChevronRight, IconJournal, IconPlus } from '../../components/icons';
import { formatKcal, formatNumber } from '../../lib/format';

/** `/profil/recettes` : liste des recettes (deux colonnes sur PC). */
export function RecipesPage() {
  const { t } = useTranslation('journal');
  const recipes = useRecipes();
  useWideLayout();
  return (
    <>
      <PageHeader title={t('recipes.title')} back />
      <div className="flex flex-col gap-4">
        {recipes.isPending ? (
          <div className="flex justify-center py-16 text-accent">
            <Spinner size={32} />
          </div>
        ) : recipes.isError ? (
          <ErrorState error={recipes.error} onRetry={() => void recipes.refetch()} />
        ) : recipes.data.length === 0 ? (
          <EmptyState icon={<IconJournal />} title={t('recipes.emptyTitle')} description={t('recipes.emptyText')} />
        ) : (
          <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {recipes.data.map((r) => (
              <li key={r.id}>
                <Link
                  to={`/profil/recettes/${r.id}`}
                  data-testid="recipe-item"
                  className="flex min-h-[64px] items-center gap-3 rounded-2xl border border-divider bg-surface px-4 py-3 hover:bg-surface2 active:bg-surface2"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block break-words font-medium">{r.name}</span>
                    <span className="block text-sm tabular-nums text-muted">
                      {t('recipes.servings', { count: r.servings, servings: formatNumber(r.servings, 1) })} ·{' '}
                      {t('recipes.ingredientsCount', { count: r.items.length })}
                    </span>
                  </span>
                  <span className="shrink-0 text-end tabular-nums">
                    <span className="block font-semibold">{formatKcal(r.per_serving.kcal)}</span>
                    <span className="block text-xs text-muted">{t('recipes.perServing')}</span>
                  </span>
                  <IconChevronRight size={20} className="shrink-0 text-muted" />
                </Link>
              </li>
            ))}
          </ul>
        )}
        <Link
          to="/profil/recettes/nouvelle"
          data-testid="recipe-new"
          className="sticky z-10 inline-flex min-h-touch-lg w-full items-center justify-center gap-2 rounded-xl bg-accent-fill px-6 text-lg font-semibold text-on-accent shadow-lg shadow-black/40 hover:bg-accent-fill/90 active:bg-accent-fill/80 lg:mx-auto lg:max-w-md"
          style={{ bottom: 'calc(var(--nav-height) + var(--safe-bottom) + 12px)' }}
        >
          <IconPlus size={22} />
          {t('recipes.new')}
        </Link>
      </div>
    </>
  );
}
