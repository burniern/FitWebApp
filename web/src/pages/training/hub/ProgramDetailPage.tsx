import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { errorMessage } from '../../../api/client';
import {
  useActivateProgram,
  useDeactivateProgram,
  useDeleteProgram,
  useDuplicateProgram,
  useExerciseMap,
  useProgram,
} from '../../../api/training';
import { Button, Card, ConfirmSheet, EmptyState, ErrorState, PageHeader, useToast } from '../../../components';
import { GOAL_LABELS, LEVEL_LABELS, SOURCE_LABELS } from './labels';
import { PrescriptionList } from './ProgramDayList';
import { Badge, LinkButton, LoadingBlock } from './ui';

/** `/entrainement/programmes/:id` : détail, activation, duplication, modification, suppression. */
export function ProgramDetailPage() {
  const { id: rawId } = useParams();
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

  if (!valid) return <EmptyState title="Programme introuvable" />;
  if (program.isPending) {
    return (
      <>
        <PageHeader title="Programme" back />
        <LoadingBlock />
      </>
    );
  }
  if (program.isError || !p) {
    return (
      <>
        <PageHeader title="Programme" back />
        <ErrorState error={program.error} onRetry={() => void program.refetch()} />
      </>
    );
  }

  const editable = p.source !== 'builtin';
  const onError = (e: unknown) => toast.show(errorMessage(e), { variant: 'error' });

  return (
    <>
      <PageHeader title={p.name} subtitle={SOURCE_LABELS[p.source]} back />
      <div className="flex flex-col gap-4 pb-4">
        <Card>
          <div className="mb-2 flex flex-wrap gap-2">
            {p.active && <Badge tone="accent">Programme actif</Badge>}
            <Badge>
              {p.days_per_week} séance{p.days_per_week > 1 ? 's' : ''}/sem.
            </Badge>
            <Badge>{LEVEL_LABELS[p.level]}</Badge>
            <Badge>{GOAL_LABELS[p.goal]}</Badge>
          </div>
          {p.description && <p className="whitespace-pre-line text-sm text-muted">{p.description}</p>}
        </Card>

        {p.active ? (
          <Button
            variant="secondary"
            size="lg"
            block
            loading={deactivate.isPending}
            data-testid="program-deactivate"
            onClick={() =>
              deactivate.mutate(p.id, {
                onSuccess: () => toast.show('Programme désactivé.'),
                onError,
              })
            }
          >
            Désactiver
          </Button>
        ) : (
          <Button
            size="lg"
            block
            loading={activate.isPending}
            data-testid="program-activate"
            onClick={() =>
              activate.mutate(p.id, {
                onSuccess: () => toast.show('Programme activé : il apparaît sur l’écran Entraînement.', { variant: 'success' }),
                onError,
              })
            }
          >
            Activer ce programme
          </Button>
        )}

        {p.days.map((d, i) => (
          <Card
            key={i}
            title={d.name}
            action={p.active && i === p.next_day_index ? <Badge tone="accent">Prochain</Badge> : undefined}
            data-testid="program-day"
          >
            <PrescriptionList exercises={d.exercises} map={map} />
          </Card>
        ))}

        <div className="grid grid-cols-2 gap-3">
          <Button
            variant="secondary"
            loading={duplicate.isPending}
            data-testid="program-duplicate"
            className={editable ? undefined : 'col-span-2'}
            onClick={() =>
              duplicate.mutate(p.id, {
                onSuccess: (copy) => {
                  toast.show('Copie créée : vous pouvez la modifier.', { variant: 'success' });
                  navigate(`/entrainement/programmes/${copy.id}`);
                },
                onError,
              })
            }
          >
            Dupliquer
          </Button>
          {editable && (
            <LinkButton to={`/entrainement/programmes/${p.id}/modifier`} data-testid="program-edit">
              Modifier
            </LinkButton>
          )}
        </div>
        {editable && (
          <Button variant="danger" block onClick={() => setConfirmDelete(true)} data-testid="program-delete">
            Supprimer le programme
          </Button>
        )}
      </div>
      <ConfirmSheet
        open={confirmDelete}
        title="Supprimer ce programme ?"
        message="Les séances déjà faites sont conservées dans l’historique."
        loading={remove.isPending}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() =>
          remove.mutate(p.id, {
            onSuccess: () => {
              setConfirmDelete(false);
              toast.show('Programme supprimé.');
              navigate('/entrainement/programmes', { replace: true });
            },
            onError,
          })
        }
      />
    </>
  );
}
