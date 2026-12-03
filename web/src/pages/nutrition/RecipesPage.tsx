import { Link } from 'react-router-dom';
import { useRecipes } from '../../api/recipes';
import { EmptyState, ErrorState, PageHeader, Spinner } from '../../components';
import { IconChevronRight, IconJournal, IconPlus } from '../../components/icons';
import { formatNumber } from '../../lib/format';

/** `/profil/recettes` : liste des recettes. */
export function RecipesPage() {
  const recipes = useRecipes();
  return (
    <>
      <PageHeader title="Mes recettes" back />
      <div className="flex flex-col gap-4">
        {recipes.isPending ? (
          <div className="flex justify-center py-16 text-accent">
            <Spinner size={32} />
          </div>
        ) : recipes.isError ? (
          <ErrorState error={recipes.error} onRetry={() => void recipes.refetch()} />
        ) : recipes.data.length === 0 ? (
          <EmptyState
            icon={<IconJournal />}
            title="Aucune recette"
            description="Composez vos plats maison une fois, puis ajoutez-les au journal en une portion."
          />
        ) : (
          <ul className="divide-y divide-divider overflow-hidden rounded-2xl border border-divider bg-surface">
            {recipes.data.map((r) => (
              <li key={r.id}>
                <Link
                  to={`/profil/recettes/${r.id}`}
                  data-testid="recipe-item"
                  className="flex min-h-[64px] items-center gap-3 px-4 py-3 active:bg-surface2"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{r.name}</span>
                    <span className="block text-sm tabular-nums text-muted">
                      {formatNumber(r.servings, 1)} portion{r.servings > 1 ? 's' : ''} · {r.items.length} ingrédient
                      {r.items.length > 1 ? 's' : ''}
                    </span>
                  </span>
                  <span className="text-end tabular-nums">
                    <span className="block font-semibold">{formatNumber(r.per_serving.kcal, 0)} kcal</span>
                    <span className="block text-xs text-muted">par portion</span>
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
          className="sticky z-10 inline-flex min-h-touch-lg w-full items-center justify-center gap-2 rounded-xl bg-accent-fill px-6 text-lg font-semibold text-on-accent shadow-lg shadow-black/40 active:bg-accent-fill/80"
          style={{ bottom: 'calc(var(--nav-height) + var(--safe-bottom) + 12px)' }}
        >
          <IconPlus size={22} />
          Nouvelle recette
        </Link>
      </div>
    </>
  );
}
