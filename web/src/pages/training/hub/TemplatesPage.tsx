import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useTemplates } from '../../../api/training';
import { Button, EmptyState, ErrorState, PageHeader, useWideLayout } from '../../../components';
import { IconPlus, IconTraining } from '../../../components/icons';
import { useHubStart } from './start';
import { LinkButton, LoadingBlock, STICKY_BOTTOM } from './ui';

/** `/entrainement/modeles` : modèles de séance (créer, modifier, démarrer) ; grille sur tablette et PC. */
export function TemplatesPage() {
  const { t } = useTranslation(['training', 'common']);
  const templates = useTemplates();
  const { start, pendingKey } = useHubStart();
  useWideLayout();

  return (
    <>
      <PageHeader title={t('templates.title')} back />
      <div className="flex flex-col gap-4 pb-4">
        {templates.isPending ? (
          <LoadingBlock />
        ) : templates.isError ? (
          <ErrorState error={templates.error} onRetry={() => void templates.refetch()} />
        ) : templates.data.length === 0 ? (
          <EmptyState icon={<IconTraining />} title={t('templates.emptyTitle')} description={t('templates.emptyText')} />
        ) : (
          <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {templates.data.map((tpl) => (
              <li key={tpl.id} className="flex min-w-0 flex-wrap items-center gap-2 rounded-2xl border border-divider bg-surface p-2 ps-0">
                <Link
                  to={`/entrainement/modeles/${tpl.id}`}
                  data-testid="template-item"
                  className="flex min-h-touch-lg min-w-0 flex-1 flex-col justify-center rounded-xl px-4 active:bg-surface2"
                >
                  <span className="break-words font-medium">{tpl.name}</span>
                  <span className="text-sm text-muted">
                    {t('templates.meta', {
                      exercises: t('hub.exerciseCount', { count: tpl.exercises.length }),
                      sets: t('templates.setCount', { count: tpl.exercises.reduce((s, e) => s + e.sets, 0) }),
                    })}
                  </span>
                </Link>
                <Button
                  loading={pendingKey === `template-${tpl.id}`}
                  disabled={pendingKey !== null}
                  onClick={() => start({ kind: 'template', template: tpl })}
                  data-testid="template-start"
                  aria-label={t('hub.startNamed', { name: tpl.name })}
                >
                  {t('templates.start')}
                </Button>
              </li>
            ))}
          </ul>
        )}
        <LinkButton
          to="/entrainement/modeles/nouveau"
          variant="primary"
          data-testid="template-new"
          className="sticky z-10 min-h-touch-lg text-lg shadow-lg shadow-black/40 lg:mx-auto lg:w-full lg:max-w-md"
          style={STICKY_BOTTOM}
        >
          <IconPlus size={22} />
          {t('templates.new')}
        </LinkButton>
      </div>
    </>
  );
}
