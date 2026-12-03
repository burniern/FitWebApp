import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { ExerciseInput } from '@shared/types';
import { errorMessage } from '../../../api/client';
import { useCreateExercise, useExerciseMeta } from '../../../api/training';
import { Button, Card, ErrorState, Input, PageHeader, useToast } from '../../../components';
import { ChipGroup, LoadingBlock, STICKY_BOTTOM, TextArea } from './ui';

const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

/** `/entrainement/exercices/nouveau` : exercice personnalisé. */
export function ExerciseCreatePage() {
  const { t } = useTranslation(['training', 'common']);
  const meta = useExerciseMeta();
  const create = useCreateExercise();
  const toast = useToast();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [primary, setPrimary] = useState<string[]>([]);
  const [secondary, setSecondary] = useState<string[]>([]);
  const [equipment, setEquipment] = useState<string>('');
  const [category, setCategory] = useState('strength');
  const [instructions, setInstructions] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    if (!name.trim()) return setError(t('exerciseCreate.errors.name'));
    if (primary.length === 0) return setError(t('exerciseCreate.errors.primary'));
    setError(null);
    const input: ExerciseInput = {
      name: name.trim(),
      equipment: equipment || null,
      primary_muscles: primary,
      secondary_muscles: secondary.filter((m) => !primary.includes(m)),
      category,
      instructions: instructions
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean),
    };
    create.mutate(input, {
      onSuccess: (ex) => {
        toast.show(t('exerciseCreate.created'), { variant: 'success' });
        navigate(`/entrainement/exercices/${encodeURIComponent(ex.id)}`, { replace: true });
      },
      onError: (e) => setError(errorMessage(e)),
    });
  };

  return (
    <>
      <PageHeader title={t('exerciseCreate.title')} back />
      {meta.isPending ? (
        <LoadingBlock />
      ) : meta.isError ? (
        <ErrorState error={meta.error} onRetry={() => void meta.refetch()} />
      ) : (
        <div className="flex flex-col gap-4 pb-4">
          <Card className="flex flex-col gap-4">
            <Input label={t('exerciseCreate.name')} value={name} maxLength={100} onChange={(e) => setName(e.target.value)} data-testid="exercise-new-name" />
            <ChipGroup
              label={t('exerciseCreate.primary')}
              multiple
              options={meta.data.muscles.map((m) => ({ value: m.key, label: m.label }))}
              value={primary}
              onToggle={(v) => setPrimary((l) => toggle(l, v))}
              testIdPrefix="exercise-new-primary"
            />
            <ChipGroup
              label={t('exerciseCreate.secondary')}
              multiple
              options={meta.data.muscles.filter((m) => !primary.includes(m.key)).map((m) => ({ value: m.key, label: m.label }))}
              value={secondary}
              onToggle={(v) => setSecondary((l) => toggle(l, v))}
            />
            <ChipGroup
              label={t('exerciseCreate.equipment')}
              options={[{ value: '', label: t('exerciseCreate.noEquipment') }, ...meta.data.equipment.map((m) => ({ value: m.key, label: m.label }))]}
              value={equipment}
              onToggle={setEquipment}
            />
            <ChipGroup
              label={t('exerciseCreate.category')}
              options={meta.data.categories.map((m) => ({ value: m.key, label: m.label }))}
              value={category}
              onToggle={setCategory}
            />
            <TextArea
              label={t('exerciseCreate.instructions')}
              rows={5}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
            />
          </Card>
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <Button
            size="lg"
            block
            loading={create.isPending}
            onClick={submit}
            data-testid="exercise-new-save"
            className="sticky z-10 shadow-lg shadow-black/40"
            style={STICKY_BOTTOM}
          >
            {t('exerciseCreate.submit')}

          </Button>
        </div>
      )}
    </>
  );
}
