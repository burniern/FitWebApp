import { Link } from 'react-router-dom';
import type { Program } from '@shared/types';
import { useAiFeature } from '../../../components/AiFeature';
import { usePrograms } from '../../../api/training';
import { EmptyState, ErrorState, PageHeader } from '../../../components';
import { IconChevronRight, IconPlus, IconSparkle, IconTraining } from '../../../components/icons';
import { GOAL_LABELS, LEVEL_LABELS, SOURCE_LABELS } from './labels';
import { Badge, LinkButton, LoadingBlock } from './ui';

const GROUPS: ReadonlyArray<{ source: Program['source']; title: string }> = [
  { source: 'builtin', title: 'Programmes tout faits' },
  { source: 'ai', title: 'Générés par l’IA' },
  { source: 'custom', title: 'Mes programmes' },
];

function ProgramRow({ p }: { p: Program }) {
  return (
    <Link
      to={`/entrainement/programmes/${p.id}`}
      data-testid="program-item"
      className="flex min-h-[64px] items-center gap-3 px-4 py-3 active:bg-surface2"
    >
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="truncate font-medium">{p.name}</span>
          {p.active && <Badge tone="accent">Actif</Badge>}
        </span>
        <span className="block text-sm text-muted">
          {p.days_per_week} séance{p.days_per_week > 1 ? 's' : ''}/sem. · {LEVEL_LABELS[p.level]} · {GOAL_LABELS[p.goal]}
        </span>
      </span>
      <Badge>{SOURCE_LABELS[p.source]}</Badge>
      <IconChevronRight size={20} className="shrink-0 text-muted" />
    </Link>
  );
}

/** `/entrainement/programmes` : programmes tout faits, IA et personnels. */
export function ProgramsPage() {
  const programs = usePrograms();
  const ai = useAiFeature('program');

  return (
    <>
      <PageHeader title="Programmes" back />
      <div className="flex flex-col gap-4 pb-4">
        {ai.visibility === 'available' && (
          <div className="flex flex-col gap-1">
            <LinkButton to="/entrainement/programmes/generer" variant="primary" data-testid="program-generate" className="min-h-[56px] text-lg">
              <IconSparkle size={22} />
              Générer avec l’IA
            </LinkButton>
            {ai.remaining && (
              <p className="text-center text-sm text-muted" data-testid="ai-remaining">
                {ai.remaining}
              </p>
            )}
          </div>
        )}
        {ai.visibility === 'unavailable' && (
          <div className="flex flex-col gap-2 rounded-2xl border border-border/60 bg-surface p-3" data-testid="ai-unavailable">
            <button
              type="button"
              disabled
              data-testid="program-generate"
              className="inline-flex min-h-[56px] items-center justify-center gap-2 rounded-xl bg-surface2 px-5 text-lg font-semibold text-muted"
            >
              <IconSparkle size={22} />
              Générer avec l’IA
            </button>
            <p className="text-center text-sm">{ai.message}</p>
            <p className="text-center text-sm text-muted">Choisissez un programme tout fait ci-dessous ou créez le vôtre.</p>
          </div>
        )}
        {programs.isPending ? (
          <LoadingBlock />
        ) : programs.isError ? (
          <ErrorState error={programs.error} onRetry={() => void programs.refetch()} />
        ) : programs.data.length === 0 ? (
          <EmptyState icon={<IconTraining />} title="Aucun programme" description="Créez votre propre programme." />
        ) : (
          GROUPS.map(({ source, title }) => {
            const list = programs.data.filter((p) => p.source === source);
            if (list.length === 0) return null;
            return (
              <section key={source}>
                <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">{title}</h2>
                <ul className="divide-y divide-border/60 overflow-hidden rounded-2xl border border-border/60 bg-surface">
                  {list.map((p) => (
                    <li key={p.id}>
                      <ProgramRow p={p} />
                    </li>
                  ))}
                </ul>
              </section>
            );
          })
        )}
        <LinkButton to="/entrainement/programmes/nouveau" data-testid="program-new">
          <IconPlus size={20} />
          Créer un programme
        </LinkButton>
      </div>
    </>
  );
}
