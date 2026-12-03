import { Link } from 'react-router-dom';
import { useTemplates } from '../../../api/training';
import { Button, EmptyState, ErrorState, PageHeader } from '../../../components';
import { IconPlus, IconTraining } from '../../../components/icons';
import { useHubStart } from './start';
import { LinkButton, LoadingBlock, STICKY_BOTTOM } from './ui';

/** `/entrainement/modeles` : modèles de séance (créer, modifier, démarrer). */
export function TemplatesPage() {
  const templates = useTemplates();
  const { start, pendingKey } = useHubStart();

  return (
    <>
      <PageHeader title="Mes modèles" back />
      <div className="flex flex-col gap-4 pb-4">
        {templates.isPending ? (
          <LoadingBlock />
        ) : templates.isError ? (
          <ErrorState error={templates.error} onRetry={() => void templates.refetch()} />
        ) : templates.data.length === 0 ? (
          <EmptyState
            icon={<IconTraining />}
            title="Aucun modèle"
            description="Enregistrez vos séances habituelles pour les démarrer en un geste."
          />
        ) : (
          <ul className="flex flex-col gap-3">
            {templates.data.map((t) => (
              <li key={t.id} className="flex items-center gap-2 rounded-2xl border border-divider bg-surface p-2 ps-0">
                <Link
                  to={`/entrainement/modeles/${t.id}`}
                  data-testid="template-item"
                  className="flex min-h-touch-lg min-w-0 flex-1 flex-col justify-center rounded-xl px-4 active:bg-surface2"
                >
                  <span className="truncate font-medium">{t.name}</span>
                  <span className="text-sm text-muted">
                    {t.exercises.length} exercice{t.exercises.length > 1 ? 's' : ''} ·{' '}
                    {t.exercises.reduce((s, e) => s + e.sets, 0)} séries
                  </span>
                </Link>
                <Button
                  loading={pendingKey === `template-${t.id}`}
                  disabled={pendingKey !== null}
                  onClick={() => start({ kind: 'template', template: t })}
                  data-testid="template-start"
                  aria-label={`Démarrer ${t.name}`}
                >
                  Démarrer
                </Button>
              </li>
            ))}
          </ul>
        )}
        <LinkButton
          to="/entrainement/modeles/nouveau"
          variant="primary"
          data-testid="template-new"
          className="sticky z-10 min-h-touch-lg text-lg shadow-lg shadow-black/40"
          style={STICKY_BOTTOM}
        >
          <IconPlus size={22} />
          Nouveau modèle
        </LinkButton>
      </div>
    </>
  );
}
