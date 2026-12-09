import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { errorMessage } from '../../../api/client';
import {
  useActivateProgram,
  useDeactivateProgram,
  useDeleteProgram,
  useDuplicateProgram,
  useExerciseMap,
  useProgram,
} from '../../../api/training';
import { Button, Card, ConfirmSheet, EmptyState, ErrorState, PageHeader, useToast, useWideLayout } from '../../../components';
import { goalLabel, levelLabel, sourceLabel } from './labels';
import { GentleNotice } from '../session/GentleNotice';
import { PrescriptionList } from './ProgramDayList';
import { Badge, LinkButton, LoadingBlock } from './ui';

/** `/entrainement/programmes/:id` : détail, activation, duplication, modification, suppression. */
export function ProgramDetailPage() {
  const { t } = useTranslation(['training', 'common']);
  const { id: rawId } = useParams();
  useWideLayout();
  const id = Number(rawId);
  const valid = Number.isInteger(id) && id > 0;
  const program = useProgram(valid ? id : null);
  const p = program.data;
  const map = useExerciseMap(p ? p.days.flatMap((d) => d.exercises.map((e) => e.exercise_id)) : []);
  const activate = useActivateProgram();
  const deactivate = useDeactivateProgram();
  const duplicate = useDuplicateProgram();
  const remove = useDeleteProgram();
  const toast = useToast();
  const navigate = useNavigate();
  const [confirmDelete, setConfirmDelete] = useState(false);

  if (!valid) return <EmptyState title={t('programs.notFound')} />;
  if (program.isPending) {
    return (
      <>
        <PageHeader title={t('programs.program')} back />
        <LoadingBlock />
      </>
    );
  }
  if (program.isError || !p) {
    return (
      <>
        <PageHeader title={t('programs.program')} back />
        <ErrorState error={program.error} onRetry={() => void program.refetch()} />
      </>
    );
  }

  const editable = p.source !== 'builtin';
  const onError = (e: unknown) => toast.show(errorMessage(e), { variant: 'error' });

  return (
    <>
      <PageHeader title={p.name} subtitle={sourceLabel(p.source)} back />
      <div className="flex flex-col gap-4 pb-4">
        <Card>
          <div className="mb-2 flex flex-wrap gap-2">
            {p.active && <Badge tone="accent">{t('hub.activeProgram')}</Badge>}
            <Badge>{t('programs.perWeek', { count: p.days_per_week })}</Badge>
            <Badge>{levelLabel(p.level)}</Badge>
            <Badge>{goalLabel(p.goal)}</Badge>
          </div>
          {p.description && <p className="whitespace-pre-line text-sm text-muted">{p.description}</p>}
        </Card>
        {p.gentle && <GentleNotice detailed />}

        {p.active ? (
          <Button
            variant="secondary"
            size="lg"
            block
            loading={deactivate.isPending}
            data-testid="program-deactivate"
            onClick={() =>
              deactivate.mutate(p.id, {
                onSuccess: () => toast.show(t('programs.deactivated')),
                onError,
              })
            }
          >
            {t('programs.deactivate')}
          </Button>
        ) : (
          <Button
            size="lg"
            block
            className="lg:mx-auto lg:max-w-md"
            loading={activate.isPending}
            data-testid="program-activate"
            onClick={() =>
              activate.mutate(p.id, {
                onSuccess: () => toast.show(t('programs.activated'), { variant: 'success' }),
                onError,
              })
            }
          >
            {t('programs.activate')}
          </Button>
        )}

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:items-start">
          {p.days.map((d, i) => (
            <Card
              key={i}
              title={d.name}
              action={p.active && i === p.next_day_index ? <Badge tone="accent">{t('programs.next')}</Badge> : undefined}
              data-testid="program-day"
            >
              <PrescriptionList exercises={d.exercises} groups={d.groups} map={map} />
            </Card>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Button
            variant="secondary"
            loading={duplicate.isPending}
            data-testid="program-duplicate"
            className={editable ? undefined : 'col-span-2'}
            onClick={() =>
              duplicate.mutate(p.id, {
                onSuccess: (copy) => {
                  toast.show(t('programs.duplicated'), { variant: 'success' });
                  navigate(`/entrainement/programmes/${copy.id}`);
                },
                onError,
              })
            }
          >
            {t('programs.duplicate')}
          </Button>
          {editable && (
            <LinkButton to={`/entrainement/programmes/${p.id}/modifier`} data-testid="program-edit">
              {t('programs.edit')}
            </LinkButton>
          )}
        </div>
        {editable && (
          <Button variant="danger" block onClick={() => setConfirmDelete(true)} data-testid="program-delete">
            {t('programs.delete')}
          </Button>
        )}
      </div>
      <ConfirmSheet
        open={confirmDelete}
        title={t('programs.deleteTitle')}
        message={t('programs.deleteText')}
        loading={remove.isPending}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() =>
          remove.mutate(p.id, {
            onSuccess: () => {
              setConfirmDelete(false);
              toast.show(t('programs.deleted'));

              navigate('/entrainement/programmes', { replace: true });
            },
            onError,
          })
        }
      />
    </>
  );
}
