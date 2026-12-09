import { useTranslation } from 'react-i18next';
import type { ProgramDay, ProgramInput } from '@shared/types';
import i18n from '../../../i18n';
import { Button, Card, Input, NumberField } from '../../../components';
import { IconPlus, IconTrash } from '../../../components/icons';
import { ExerciseListEditor } from './ExerciseListEditor';
import { cleanExercises, goalLabel, GOALS, levelLabel, LEVELS, validateExercises } from './labels';
import { ChipGroup, TextArea } from './ui';

export type ProgramForm = ProgramInput;

/** Message d'erreur (langue courante) si le programme est invalide, sinon null. */
export function validateProgram(p: ProgramForm): string | null {
  if (!p.name.trim()) return i18n.t('training:editor.errors.programName');
  if (!Number.isInteger(p.days_per_week) || p.days_per_week < 1 || p.days_per_week > 7) return i18n.t('training:editor.errors.perWeek');
  if (p.days.length === 0) return i18n.t('training:editor.errors.noDay');
  if (p.days.length > 7) return i18n.t('training:editor.errors.maxDays');
  for (const d of p.days) {
    if (!d.name.trim()) return i18n.t('training:editor.errors.dayName');
    const err = validateExercises(d.exercises, d.groups ?? []);
    if (err) return i18n.t('training:editor.errors.inDay', { day: d.name.trim(), error: err });
  }
  return null;
}

/** Programme prêt à envoyer (textes rognés). */
export function cleanProgram<T extends ProgramForm>(p: T): T {
  return {
    ...p,
    name: p.name.trim(),
    description: p.description?.trim() ?? '',
    days: p.days.map((d) => ({
      name: d.name.trim(),
      exercises: cleanExercises(d.exercises),
      ...(d.groups?.length ? { groups: d.groups } : {}),
    })),
  };
}

interface ProgramEditorProps<T extends ProgramForm> {
  value: T;
  onChange: (next: T) => void;
}

/** Éditeur complet d'un programme : informations générales, jours (ajout, renommage, suppression) et exercices. */
export function ProgramEditor<T extends ProgramForm>({ value, onChange }: ProgramEditorProps<T>) {
  const { t } = useTranslation(['training', 'common']);
  const set = (patch: Partial<ProgramForm>) => onChange({ ...value, ...patch });
  const setDay = (i: number, patch: Partial<ProgramDay>) =>
    set({ days: value.days.map((d, j) => (j === i ? { ...d, ...patch } : d)) });

  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-col gap-3">
        <Input
          label={t('editor.programName')}
          value={value.name}
          maxLength={100}
          onChange={(e) => set({ name: e.target.value })}
          data-testid="program-name"
        />
        <TextArea
          label={t('editor.description')}
          value={value.description ?? ''}
          maxLength={2000}
          onChange={(e) => set({ description: e.target.value })}
        />
        <NumberField
          label={t('editor.perWeek')}
          integer
          value={value.days_per_week}
          onChange={(v) => set({ days_per_week: v ?? 0 })}
        />
        <ChipGroup
          label={t('editor.level')}
          options={LEVELS.map((l) => ({ value: l, label: levelLabel(l) }))}
          value={value.level}
          onToggle={(level) => set({ level })}
        />
        <ChipGroup
          label={t('editor.goal')}
          options={GOALS.map((g) => ({ value: g, label: goalLabel(g) }))}
          value={value.goal}
          onToggle={(goal) => set({ goal })}
        />
      </Card>

      {value.days.map((day, i) => (
        <Card key={i} className="flex flex-col gap-3" data-testid="program-day-editor">
          <div className="flex items-end gap-2">
            <Input
              className="flex-1"
              label={t('editor.day', { n: i + 1 })}
              value={day.name}
              maxLength={100}
              onChange={(e) => setDay(i, { name: e.target.value })}
              data-testid="program-day-name"
            />
            <button
              type="button"
              aria-label={t('editor.removeDay', { name: day.name || t('editor.day', { n: i + 1 }) })}
              onClick={() => set({ days: value.days.filter((_, j) => j !== i) })}
              className="flex min-h-touch min-w-touch shrink-0 items-center justify-center rounded-xl text-danger active:bg-surface2"
            >
              <IconTrash size={20} />
            </button>
          </div>
          <ExerciseListEditor
            value={day.exercises}
            groups={day.groups ?? []}
            onChange={(exercises, groups) => setDay(i, { exercises, groups })}
            addTestId="program-day-add-exercise"
            label={day.name || t('editor.day', { n: i + 1 })}
          />
        </Card>
      ))}

      <Button
        variant="secondary"
        block
        icon={<IconPlus size={20} />}
        disabled={value.days.length >= 7}
        onClick={() => set({ days: [...value.days, { name: t('editor.dayLetter', { letter: String.fromCharCode(65 + value.days.length) }), exercises: [] }] })}
        data-testid="program-add-day"
      >
        {t('editor.addDay')}

      </Button>
    </div>
  );
}
