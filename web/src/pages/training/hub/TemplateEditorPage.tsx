import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { ExerciseGroup, WorkoutTemplateInput } from '@shared/types';
import { errorMessage } from '../../../api/client';
import i18n from '../../../i18n';
import { useDeleteTemplate, useSaveTemplate, useTemplate } from '../../../api/training';
import { Button, Card, ConfirmSheet, EmptyState, ErrorState, Input, PageHeader, useToast } from '../../../components';
import { ExerciseListEditor } from './ExerciseListEditor';
import { cleanExercises, validateExercises } from './labels';
import { useHubStart } from './start';
import { LoadingBlock, STICKY_BOTTOM, TextArea } from './ui';

interface TemplateForm {
  name: string;
  notes: string;
  exercises: WorkoutTemplateInput['exercises'];
  groups: ExerciseGroup[];
}

export function validateTemplate(f: TemplateForm): string | null {
  if (!f.name.trim()) return i18n.t('training:templates.errors.name');
  return validateExercises(f.exercises, f.groups);
}

/** `/entrainement/modeles/nouveau` et `/entrainement/modeles/:id` : création / modification d'un modèle. */
export function TemplateEditorPage() {
  const { t } = useTranslation(['training', 'common']);
  const { id: rawId } = useParams();
  const id = rawId === undefined ? null : Number(rawId);
  const editing = id !== null && Number.isInteger(id) && id > 0;
  const template = useTemplate(editing ? id : null);
  const save = useSaveTemplate();
  const remove = useDeleteTemplate();
  const { start, pendingKey } = useHubStart();
  const toast = useToast();
  const navigate = useNavigate();
  const [form, setForm] = useState<TemplateForm | null>(editing ? null : { name: '', notes: '', exercises: [], groups: [] });
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (editing && form === null && template.data) {
      const t = template.data;
      setForm({ name: t.name, notes: t.notes ?? '', exercises: t.exercises, groups: t.groups ?? [] });
    }
  }, [editing, form, template.data]);

  const title = editing ? t('templates.editTitle') : t('templates.new');
  if (id !== null && !editing) return <EmptyState title={t('templates.notFound')} />;
  if (editing && template.isError) {
    return (
      <>
        <PageHeader title={title} back />
        <ErrorState error={template.error} onRetry={() => void template.refetch()} />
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

  const change = (patch: Partial<TemplateForm>) => {
    setForm({ ...form, ...patch });
    setDirty(true);
  };

  const submit = () => {
    const err = validateTemplate(form);
    setError(err);
    if (err) return;
    save.mutate(
      {
        id: editing ? id : null,
        input: {
          name: form.name.trim(),
          notes: form.notes.trim() || null,
          exercises: cleanExercises(form.exercises),
          groups: form.groups,
        },
      },
      {
        onSuccess: () => {
          toast.show(t('saveTemplate.saved'), { variant: 'success' });
          navigate('/entrainement/modeles', { replace: true });
        },
        onError: (e) => setError(errorMessage(e)),
      },
    );
  };

  return (
    <>
      <PageHeader title={title} back />
      <div className="flex flex-col gap-4 pb-4">
        <Card className="flex flex-col gap-3">
          <Input
            label={t('templates.name')}
            value={form.name}
            maxLength={100}
            placeholder={t('templates.namePlaceholder')}
            onChange={(e) => change({ name: e.target.value })}
            data-testid="template-name"
          />
          <TextArea
            label={t('templates.notes')}
            value={form.notes}
            maxLength={2000}
            onChange={(e) => change({ notes: e.target.value })}
          />
        </Card>
        <Card title={t('stats.exercises')}>
          <ExerciseListEditor
            value={form.exercises}
            groups={form.groups}
            onChange={(exercises, groups) => change({ exercises, groups })}
            addTestId="template-add-exercise"
          />
        </Card>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        {editing && template.data && !dirty && (
          <Button
            variant="secondary"
            block
            loading={pendingKey !== null}
            onClick={() => template.data && start({ kind: 'template', template: template.data })}
            data-testid="template-start"
          >
            {t('templates.startThis')}
          </Button>
        )}
        {editing && (
          <Button variant="danger" block onClick={() => setConfirmDelete(true)} data-testid="template-delete">
            {t('templates.delete')}
          </Button>
        )}
        <Button
          size="lg"
          block
          loading={save.isPending}
          onClick={submit}
          data-testid="template-save"
          className="sticky z-10 shadow-lg shadow-black/40"
          style={STICKY_BOTTOM}
        >
          {t('common:actions.save')}
        </Button>
      </div>
      <ConfirmSheet
        open={confirmDelete}
        title={t('templates.deleteTitle')}
        loading={remove.isPending}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() =>
          editing &&
          remove.mutate(id, {
            onSuccess: () => {
              setConfirmDelete(false);
              toast.show(t('templates.deleted'));

              navigate('/entrainement/modeles', { replace: true });
            },
            onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
          })
        }
      />
    </>
  );
}
