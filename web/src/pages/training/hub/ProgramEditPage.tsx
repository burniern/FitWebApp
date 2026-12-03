import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { Program } from '@shared/types';
import { errorMessage } from '../../../api/client';
import i18n from '../../../i18n';
import { useProgram, useSaveProgram } from '../../../api/training';
import { Button, EmptyState, ErrorState, PageHeader, useToast } from '../../../components';
import { cleanProgram, ProgramEditor, validateProgram, type ProgramForm } from './ProgramEditor';
import { LoadingBlock, STICKY_BOTTOM } from './ui';

const emptyForm = (): ProgramForm => ({
  name: '',
  description: '',
  days_per_week: 3,
  level: 'beginner',
  goal: 'general',
  days: [{ name: i18n.t('training:editor.dayLetter', { letter: 'A' }), exercises: [] }],
});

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
  const { t } = useTranslation(['training', 'common']);
  const { id: rawId } = useParams();
  const id = rawId === undefined ? null : Number(rawId);
  const editing = id !== null && Number.isInteger(id) && id > 0;
  const program = useProgram(editing ? id : null);
  const save = useSaveProgram();
  const toast = useToast();
  const navigate = useNavigate();
  const [form, setForm] = useState<ProgramForm | null>(() => (editing ? null : emptyForm()));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (editing && form === null && program.data) setForm(toForm(program.data));
  }, [editing, form, program.data]);

  const title = editing ? t('programs.editTitle') : t('programs.newTitle');

  if (id !== null && !editing) return <EmptyState title={t('programs.notFound')} />;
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
        <EmptyState title={t('programs.readOnlyTitle')} description={t('programs.readOnlyText')} />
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
          toast.show(t('programs.saved'), { variant: 'success' });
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
          {t('common:actions.save')}
        </Button>

      </div>
    </>
  );
}
