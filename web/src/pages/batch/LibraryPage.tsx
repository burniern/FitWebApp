import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { BatchRecipe } from '@shared/types';
import { useBatchLibrary, useDeleteLibraryRecipe, useImportRecipe } from '../../api/batch';
import { errorMessage, isApiError } from '../../api/client';
import { Button, Card, ConfirmSheet, EmptyState, ErrorState, PageHeader, PageSpinner, useToast } from '../../components';
import { RecipeImage, RecipeView } from '../../components/batch/RecipeView';
import { IconChevronRight, IconJournal, IconTrash } from '../../components/icons';
import { checkImportUrl, formatMinutes, SITES_LIST_TEXT } from '../../lib/batch';
import { formatKcal } from '../../lib/format';
import { useOnlineStatus } from '../../lib/useOnlineStatus';

export const NO_RECIPE_MESSAGE =
  'Aucune recette structurée n’a été trouvée sur cette page. Essayez le lien direct d’une recette (pas une liste ni une recherche).';

/** Message d'erreur d'import : 422 → pas de recette structurée ; domaine refusé → liste des sites. */
export function importErrorMessage(e: unknown): string {
  if (isApiError(e)) {
    const fromServer = e.code !== 'HTTP';
    if (fromServer && e.status >= 400 && e.status < 500 && /site|domaine|autoris/i.test(e.message)) {
      // Le serveur liste déjà les sites (« Sites acceptés : … ») : pas de seconde liste.
      return /Sites (accept|autoris)és\s*:/.test(e.message) || !/autoris/i.test(e.message)
        ? e.message
        : `${e.message} Sites autorisés : ${SITES_LIST_TEXT}.`;
    }
    if (e.status === 422) return fromServer && e.message ? e.message : NO_RECIPE_MESSAGE;
  }
  return errorMessage(e);
}

/** `/nutrition/batch/bibliotheque` : recettes importées par lien (bibliothèque personnelle). */
export function LibraryPage() {
  const library = useBatchLibrary();
  const importer = useImportRecipe();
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
          toast.show(`« ${r.title} » ajoutée à votre bibliothèque.`, { variant: 'success' });
          navigate(`/nutrition/batch/bibliotheque/${r.id}`);
        },
        onError: (e) => setError(importErrorMessage(e)),
      },
    );
  };

  return (
    <>
      <PageHeader title="Ma bibliothèque" back />
      <div className="flex flex-col gap-4 pb-4">
        <Card title="Importer une recette par lien">
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              onImport();
            }}
          >
            <label htmlFor="library-url" className="sr-only">
              Adresse de la recette
            </label>
            <input
              id="library-url"
              type="url"
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder="https://www.marmiton.org/recettes/…"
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
                Sites acceptés : {SITES_LIST_TEXT}. Vos plans sont composés uniquement à partir des recettes importées.
              </p>
            )}
            <Button type="submit" block loading={importer.isPending} disabled={!online || !url.trim()} data-testid="library-import">
              Importer
            </Button>
            {!online && <p className="text-sm text-carbs">Hors ligne : l’import nécessite une connexion.</p>}
          </form>
        </Card>

        {library.isPending ? (
          <PageSpinner />
        ) : library.isError ? (
          <ErrorState error={library.error} onRetry={() => void library.refetch()} />
        ) : library.data.length === 0 ? (
          <EmptyState
            icon={<IconJournal />}
            title="Bibliothèque vide"
            description="Collez ci-dessus le lien d’une recette trouvée sur l’un des sites acceptés : elle s’ajoute ici et sert à composer vos plans."
          />
        ) : (
          <ul className="divide-y divide-divider overflow-hidden rounded-2xl border border-divider bg-surface">
            {library.data.map((r) => (
              <li key={r.id} className="flex items-center" data-testid="library-item">
                <Link
                  to={`/nutrition/batch/bibliotheque/${r.id}`}
                  className="flex min-h-[72px] min-w-0 flex-1 items-center gap-3 py-2 ps-3 pe-1 active:bg-surface2"
                >
                  <RecipeImage src={r.image_url} title={r.title} className="!aspect-square h-14 !w-14 shrink-0 rounded-xl" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{r.title}</span>
                    <span className="block truncate text-sm text-muted">
                      {r.source_site} · {formatMinutes(r.total_minutes)} · {formatKcal(r.per100.kcal)}/100 g
                    </span>
                  </span>
                  <IconChevronRight size={20} className="shrink-0 text-muted" />
                </Link>
                <button
                  type="button"
                  onClick={() => setDeleting(r)}
                  aria-label={`Supprimer « ${r.title} »`}
                  data-testid="library-delete"
                  className="me-1 flex min-h-touch min-w-touch shrink-0 items-center justify-center rounded-full text-muted active:bg-surface2"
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
        title="Retirer cette recette ?"
        message={deleting ? `« ${deleting.title} » ne sera plus proposée par le générateur.` : undefined}
        loading={del.isPending}
        onClose={() => setDeleting(null)}
        onConfirm={() => {
          if (!deleting) return;
          del.mutate(deleting.id, {
            onSuccess: () => {
              setDeleting(null);
              toast.show('Recette retirée de la bibliothèque.', { variant: 'success' });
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
  const { id } = useParams();
  const library = useBatchLibrary();
  const recipe = library.data?.find((r) => String(r.id) === id);
  return (
    <>
      <PageHeader title="Recette" back />
      {library.isPending ? (
        <PageSpinner />
      ) : library.isError ? (
        <ErrorState error={library.error} onRetry={() => void library.refetch()} />
      ) : !recipe ? (
        <EmptyState title="Recette introuvable" description="Elle a peut-être été retirée de la bibliothèque." />
      ) : (
        <div className="pb-4">
          <RecipeView recipe={recipe} headingLevel={2} />
        </div>
      )}
    </>
  );
}
