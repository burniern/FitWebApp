import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { Program } from '@shared/types';
import { useAiFeature } from '../../../components/AiFeature';
import { usePrograms } from '../../../api/training';
import { EmptyState, ErrorState, PageHeader, useWideLayout } from '../../../components';
import { IconChevronRight, IconPlus, IconSparkle, IconTraining } from '../../../components/icons';
import { goalLabel, levelLabel, sourceLabel } from './labels';
import { Badge, LinkButton, LoadingBlock } from './ui';

const GROUPS: ReadonlyArray<Program['source']> = ['builtin', 'ai', 'custom'];

function ProgramRow({ p }: { p: Program }) {
  const { t } = useTranslation(['training', 'common']);
  return (
    <Link
      to={`/entrainement/programmes/${p.id}`}
      data-testid="program-item"
      className="flex h-full min-h-[72px] items-center gap-3 rounded-2xl border border-divider bg-surface px-4 py-3 active:bg-surface2"
    >
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-2">
          <span className="break-words font-medium">{p.name}</span>
          {p.active && <Badge tone="accent">{t('programs.active')}</Badge>}
        </span>
        <span className="block text-sm text-muted">
          {t('programs.meta', { perWeek: t('programs.perWeek', { count: p.days_per_week }), level: levelLabel(p.level), goal: goalLabel(p.goal) })}
        </span>
      </span>
      <Badge>{sourceLabel(p.source)}</Badge>
      <IconChevronRight size={20} className="shrink-0 text-muted" />
    </Link>
  );
}

/** `/entrainement/programmes` : programmes tout faits, IA et personnels (grille sur tablette et PC). */
export function ProgramsPage() {
  const { t } = useTranslation(['training', 'common']);
  const programs = usePrograms();
  const ai = useAiFeature('program');
  useWideLayout();

  return (
    <>
      <PageHeader title={t('programs.title')} back />
      <div className="flex flex-col gap-4 pb-4">
        {ai.visibility === 'available' && (
          <div className="flex flex-col gap-1 lg:max-w-md">
            <LinkButton to="/entrainement/programmes/generer" variant="primary" data-testid="program-generate" className="min-h-touch-lg text-lg">
              <IconSparkle size={22} />
              {t('programs.generate')}
            </LinkButton>
            {ai.remaining && (
              <p className="text-center text-sm text-muted" data-testid="ai-remaining">
                {ai.remaining}
              </p>
            )}
          </div>
        )}
        {ai.visibility === 'unavailable' && (
          <div className="flex flex-col gap-2 rounded-2xl border border-divider bg-surface p-3" data-testid="ai-unavailable">
            <button
              type="button"
              disabled
              data-testid="program-generate"
              className="inline-flex min-h-touch-lg items-center justify-center gap-2 rounded-xl bg-surface2 px-5 text-lg font-semibold text-muted"
            >
              <IconSparkle size={22} />
              {t('programs.generate')}
            </button>
            <p className="text-center text-sm">{ai.message}</p>
            <p className="text-center text-sm text-muted">{t('programs.noAiAlternative')}</p>
          </div>
        )}
        {programs.isPending ? (
          <LoadingBlock />
        ) : programs.isError ? (
          <ErrorState error={programs.error} onRetry={() => void programs.refetch()} />
        ) : programs.data.length === 0 ? (
          <EmptyState icon={<IconTraining />} title={t('programs.emptyTitle')} description={t('programs.emptyText')} />
        ) : (
          GROUPS.map((source) => {
            const list = programs.data.filter((p) => p.source === source);
            if (list.length === 0) return null;
            return (
              <section key={source}>
                <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">{t(`programs.groups.${source}`)}</h2>
                <ul className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
                  {list.map((p) => (
                    <li key={p.id} className="min-w-0">
                      <ProgramRow p={p} />
                    </li>
                  ))}
                </ul>
              </section>
            );
          })
        )}
        <LinkButton to="/entrainement/programmes/nouveau" data-testid="program-new" className="lg:max-w-md">
          <IconPlus size={20} />
          {t('programs.create')}
        </LinkButton>
      </div>
    </>
  );
}
