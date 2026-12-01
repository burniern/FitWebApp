import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import type { Program } from '@shared/types';
import { errorMessage } from '../../../api/client';
import { useProgram, useSaveProgram } from '../../../api/training';
import { Button, EmptyState, ErrorState, PageHeader, useToast } from '../../../components';
import { cleanProgram, ProgramEditor, validateProgram, type ProgramForm } from './ProgramEditor';
import { LoadingBlock, STICKY_BOTTOM } from './ui';

const EMPTY: ProgramForm = {
  name: '',
  description: '',
  days_per_week: 3,
  level: 'beginner',
  goal: 'general',
  days: [{ name: 'Jour A', exercises: [] }],
};

const toForm = (p: Program): ProgramForm => ({
  name: p.name,
  description: p.description,
  days_per_week: p.days_per_week,
  level: p.level,
  goal: p.goal,
  days: p.days,
});

/** `/entrainement/programmes/nouveau` et `/entrainement/programmes/:id/modifier`. */
export function ProgramEditPage() {
  const { id: rawId } = useParams();
  const id = rawId === undefined ? null : Number(rawId);
  const editing = id !== null && Number.isInteger(id) && id > 0;
  const program = useProgram(editing ? id : null);
  const save = useSaveProgram();
  const toast = useToast();
  const navigate = useNavigate();
  const [form, setForm] = useState<ProgramForm | null>(editing ? null : EMPTY);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (editing && form === null && program.data) setForm(toForm(program.data));
  }, [editing, form, program.data]);

  const title = editing ? 'Modifier le programme' : 'Nouveau programme';

  if (id !== null && !editing) return <EmptyState title="Programme introuvable" />;
  if (editing && program.isError) {
    return (
      <>
        <PageHeader title={title} back />
        <ErrorState error={program.error} onRetry={() => void program.refetch()} />
      </>
    );
  }
  if (editing && program.data?.source === 'builtin') {
    return (
      <>
        <PageHeader title={title} back />
        <EmptyState title="Programme non modifiable" description="Dupliquez ce programme tout fait pour obtenir une copie modifiable." />
      </>
    );
  }
  if (!form) {
    return (
      <>
        <PageHeader title={title} back />
        <LoadingBlock />
      </>
    );
  }

  const submit = () => {
    const err = validateProgram(form);
    setError(err);
    if (err) return;
    save.mutate(
      { id: editing ? id : null, input: cleanProgram(form) },
      {
        onSuccess: (p) => {
          toast.show('Programme enregistré.', { variant: 'success' });
          navigate(`/entrainement/programmes/${p.id}`, { replace: true });
        },
        onError: (e) => setError(errorMessage(e)),
      },
    );
  };

  return (
    <>
      <PageHeader title={title} back />
      <div className="flex flex-col gap-4 pb-4">
        <ProgramEditor value={form} onChange={setForm} />
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <Button size="lg" block loading={save.isPending} onClick={submit} data-testid="program-save" className="sticky z-10 shadow-lg shadow-black/40" style={STICKY_BOTTOM}>
          Enregistrer
        </Button>
      </div>
    </>
  );
}
