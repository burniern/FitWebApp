import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../../i18n';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { BatchRecipe } from '@shared/types';
import { useBatchLibrary, useDeleteLibraryRecipe, useImportRecipe } from '../../api/batch';
import { errorMessage, isApiError } from '../../api/client';
import { Button, Card, ConfirmSheet, EmptyState, ErrorState, PageHeader, PageSpinner, useToast, useWideLayout } from '../../components';
import { RecipeImage, RecipeView } from '../../components/batch/RecipeView';
import { IconChevronRight, IconJournal, IconTrash } from '../../components/icons';
import { checkImportUrl, formatMinutes, SITES_LIST_TEXT } from '../../lib/batch';
import { formatKcal } from '../../lib/format';
import { useOnlineStatus } from '../../lib/useOnlineStatus';

/** Message « pas de recette structurée » (langue courante). */
export function noRecipeMessage(): string {
  return i18n.t('batch:import.noRecipe');
}

/** Message d'erreur d'import : 422 → pas de recette structurée ; domaine refusé → liste des sites. */
export function importErrorMessage(e: unknown): string {
  if (isApiError(e)) {
    const fromServer = e.code !== 'HTTP';
    if (fromServer && e.status >= 400 && e.status < 500 && /site|domaine|autoris/i.test(e.message)) {
      // Le serveur liste déjà les sites (« Sites acceptés : … ») : pas de seconde liste.
      return /Sites (accept|autoris)és\s*:/.test(e.message) || !/autoris/i.test(e.message)
        ? e.message
        : i18n.t('batch:import.sitesSuffix', { message: e.message, sites: SITES_LIST_TEXT });
    }
    if (e.status === 422) return fromServer && e.message ? e.message : noRecipeMessage();
  }
  return errorMessage(e);
}

/** `/nutrition/batch/bibliotheque` : recettes importées par lien (bibliothèque personnelle). */
export function LibraryPage() {
  const { t } = useTranslation('batch');
  const library = useBatchLibrary();
  const importer = useImportRecipe();
  useWideLayout();
  const del = useDeleteLibraryRecipe();
  const toast = useToast();
  const online = useOnlineStatus();
  const navigate = useNavigate();
  const [url, setUrl] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<BatchRecipe | null>(null);

  const onImport = () => {
    const err = checkImportUrl(url);
    setError(err);
    if (err) return;
    importer.mutate(
      { url: url.trim() },
      {
        onSuccess: (r) => {
          setUrl('');
          toast.show(t('library.added', { title: r.title }), { variant: 'success' });
          navigate(`/nutrition/batch/bibliotheque/${r.id}`);
        },
        onError: (e) => setError(importErrorMessage(e)),
      },
    );
  };

  return (
    <>
      <PageHeader title={t('library.title')} back />
      <div className="grid grid-cols-1 gap-4 pb-4 lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] lg:items-start">
        <Card title={t('library.import')}>
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              onImport();
            }}
          >
            <label htmlFor="library-url" className="sr-only">
              {t('library.url')}
            </label>
            <input
              id="library-url"
              type="url"
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder="https://www.marmiton.org/recettes/…" // i18n-ignore
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                setError(null);
              }}
              aria-invalid={error ? true : undefined}
              aria-describedby="library-url-help"
              data-testid="library-url"
              className="min-h-touch w-full rounded-xl border border-border bg-surface2 px-4 text-base text-text placeholder:text-muted/70 focus:border-accent focus:outline-none"
            />
            {error ? (
              <p role="alert" className="text-sm text-danger" data-testid="library-error">
                {error}
              </p>
            ) : (
              <p id="library-url-help" className="text-sm text-muted">
                {t('library.help', { sites: SITES_LIST_TEXT })}
              </p>
            )}
            <Button type="submit" block loading={importer.isPending} disabled={!online || !url.trim()} data-testid="library-import">
              {t('library.importButton')}
            </Button>
            {!online && <p className="text-sm text-carbs">{t('library.offline')}</p>}
          </form>
        </Card>

        {library.isPending ? (
          <PageSpinner />
        ) : library.isError ? (
          <ErrorState error={library.error} onRetry={() => void library.refetch()} />
        ) : library.data.length === 0 ? (
          <EmptyState
            icon={<IconJournal />}
            title={t('library.empty')}
            description={t('library.emptyText')}
          />
        ) : (
          <ul className="divide-y divide-divider overflow-hidden rounded-2xl border border-divider bg-surface">
            {library.data.map((r) => (
              <li key={r.id} className="flex items-center" data-testid="library-item">
                <Link
                  to={`/nutrition/batch/bibliotheque/${r.id}`}
                  className="flex min-h-[72px] min-w-0 flex-1 items-center gap-3 py-2 ps-3 pe-1 hover:bg-surface2 active:bg-surface2"
                >
                  <RecipeImage src={r.image_url} title={r.title} className="!aspect-square h-14 !w-14 shrink-0 rounded-xl" />
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 block break-words font-medium">{r.title}</span>
                    <span className="block break-words text-sm text-muted">
                      {r.source_site} · {formatMinutes(r.total_minutes)} · {t('library.per100', { kcal: formatKcal(r.per100.kcal) })}
                    </span>
                  </span>
                  <IconChevronRight size={20} className="shrink-0 text-muted" />
                </Link>
                <button
                  type="button"
                  onClick={() => setDeleting(r)}
                  aria-label={t('library.delete', { title: r.title })}
                  data-testid="library-delete"
                  className="me-1 flex min-h-touch min-w-touch shrink-0 items-center justify-center rounded-full text-muted hover:bg-surface2 active:bg-surface2"
                >
                  <IconTrash size={20} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <ConfirmSheet
        open={deleting !== null}
        title={t('library.removeTitle')}
        message={deleting ? t('library.removeText', { title: deleting.title }) : undefined}
        loading={del.isPending}
        onClose={() => setDeleting(null)}
        onConfirm={() => {
          if (!deleting) return;
          del.mutate(deleting.id, {
            onSuccess: () => {
              setDeleting(null);
              toast.show(t('library.removed'), { variant: 'success' });
            },
            onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
          });
        }}
      />
    </>
  );
}

/** `/nutrition/batch/bibliotheque/:id` : détail d'une recette de la bibliothèque. */
export function LibraryRecipePage() {
  const { t } = useTranslation('batch');
  const { id } = useParams();
  const library = useBatchLibrary();
  const recipe = library.data?.find((r) => String(r.id) === id);
  return (
    <>
      <PageHeader title={t('library.recipe')} back />
      {library.isPending ? (
        <PageSpinner />
      ) : library.isError ? (
        <ErrorState error={library.error} onRetry={() => void library.refetch()} />
      ) : !recipe ? (
        <EmptyState title={t('library.notFound')} description={t('library.notFoundText')} />
      ) : (
        <div className="pb-4">
          <RecipeView recipe={recipe} headingLevel={2} />
        </div>
      )}
    </>
  );
}
