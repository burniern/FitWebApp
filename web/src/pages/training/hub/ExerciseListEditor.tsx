import { useState } from 'react';
import type { ExerciseSummary, TemplateExercise } from '@shared/types';
import { useExerciseMap } from '../../../api/training';
import { Button, Input, NumberField } from '../../../components';
import { IconChevronRight, IconPlus, IconTrash } from '../../../components/icons';
import { ExercisePicker, ExerciseThumb } from '../../../components/training';
import { newTemplateExercise } from './labels';

interface ExerciseListEditorProps {
  value: TemplateExercise[];
  onChange: (next: TemplateExercise[]) => void;
  /** data-testid du bouton « Ajouter un exercice ». */
  addTestId?: string;
  /** Contexte lisible pour les libellés (ex. nom du jour). */
  label?: string;
}

const ICON_BTN =
  'flex min-h-touch min-w-touch shrink-0 items-center justify-center rounded-xl text-muted active:bg-surface2 disabled:opacity-30';

function move<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item as T);
  return next;
}

/** Liste d'exercices éditable (séries, reps, repos, notes, ordre) avec ajout via le sélecteur d'exercice. */
export function ExerciseListEditor({ value, onChange, addTestId, label }: ExerciseListEditorProps) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [picked, setPicked] = useState<Map<string, ExerciseSummary>>(() => new Map());
  const fetched = useExerciseMap(value.map((e) => e.exercise_id));

  const info = (id: string): { name: string; image: string | null } => {
    const ex = fetched.get(id) ?? picked.get(id);
    return { name: ex?.name ?? 'Exercice', image: ex?.images[0] ?? null };
  };
  const update = (i: number, patch: Partial<TemplateExercise>) =>
    onChange(value.map((e, j) => (j === i ? { ...e, ...patch } : e)));

  return (
    <div className="flex flex-col gap-3">
      {value.length === 0 && <p className="py-2 text-sm text-muted">Aucun exercice pour l’instant.</p>}
      <ol className="flex flex-col gap-3">
        {value.map((e, i) => {
          const { name, image } = info(e.exercise_id);
          return (
            <li
              key={`${e.exercise_id}-${i}`}
              className="rounded-2xl border border-divider bg-surface2/40 p-3"
              data-testid="editor-exercise"
            >
              <div className="flex items-center gap-2">
                <ExerciseThumb src={image} name={name} size={44} />
                <span className="min-w-0 flex-1 font-medium leading-tight">{name}</span>
                <button
                  type="button"
                  className={ICON_BTN}
                  aria-label={`Monter ${name}`}
                  disabled={i === 0}
                  onClick={() => onChange(move(value, i, i - 1))}
                >
                  <IconChevronRight size={20} className="-rotate-90" />
                </button>
                <button
                  type="button"
                  className={ICON_BTN}
                  aria-label={`Descendre ${name}`}
                  disabled={i === value.length - 1}
                  onClick={() => onChange(move(value, i, i + 1))}
                >
                  <IconChevronRight size={20} className="rotate-90" />
                </button>
                <button
                  type="button"
                  className={`${ICON_BTN} text-danger`}
                  aria-label={`Retirer ${name}`}
                  onClick={() => onChange(value.filter((_, j) => j !== i))}
                >
                  <IconTrash size={20} />
                </button>
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2">
                <NumberField
                  label="Séries"
                  integer
                  value={e.sets}
                  onChange={(v) => update(i, { sets: v ?? 0 })}
                  data-testid="editor-sets"
                />
                <Input
                  label="Reps"
                  value={e.reps}
                  placeholder="8-12"
                  maxLength={20}
                  onChange={(ev) => update(i, { reps: ev.target.value })}
                  data-testid="editor-reps"
                />
                <NumberField
                  label="Repos"
                  integer
                  unit="s"
                  value={e.rest_s}
                  onChange={(v) => update(i, { rest_s: v ?? 0 })}
                  data-testid="editor-rest"
                />
              </div>
              <Input
                className="mt-2"
                label="Notes"
                value={e.notes ?? ''}
                maxLength={300}
                placeholder="Facultatif (tempo, consigne…)"
                onChange={(ev) => update(i, { notes: ev.target.value })}
              />
            </li>
          );
        })}
      </ol>
      <Button
        variant="secondary"
        block
        icon={<IconPlus size={20} />}
        onClick={() => setPickerOpen(true)}
        data-testid={addTestId}
        aria-label={label ? `Ajouter un exercice à ${label}` : undefined}
      >
        Ajouter un exercice
      </Button>
      <ExercisePicker
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onSelect={(ex) => {
          setPicked((m) => new Map(m).set(ex.id, ex));
          onChange([...value, newTemplateExercise(ex.id)]);
          setPickerOpen(false);
        }}
      />
    </div>
  );
}
