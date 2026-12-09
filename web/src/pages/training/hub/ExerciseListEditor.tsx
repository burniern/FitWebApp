import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ExerciseGroup, ExerciseSummary, TemplateExercise } from '@shared/types';
import { groupLabel } from '@shared/groups';
import { useExerciseMap } from '../../../api/training';
import { Button, Input, NumberField } from '../../../components';
import { IconChevronRight, IconPlus, IconTrash } from '../../../components/icons';
import { ExercisePicker, ExerciseThumb, GroupSettingsSheet } from '../../../components/training';
import { cn } from '../../../lib/cn';
import { useComfort } from '../../../lib/preferences';
import { linkTemplateNext, memberLabel, tidyTemplate, unlinkTemplate, updateTemplateGroup } from '../../../lib/templateGroups';
import { formatGroup, newTemplateExercise } from './labels';

interface ExerciseListEditorProps {
  value: TemplateExercise[];
  /** Phase 20 : supersets / circuits de la liste. */
  groups?: ExerciseGroup[];
  onChange: (next: TemplateExercise[], groups: ExerciseGroup[]) => void;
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

function LinkIcon() {
  return (
    <svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.5 1.5" />
      <path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.5-1.5" />
    </svg>
  );
}

/**
 * Liste d'exercices éditable (séries, reps, repos, notes, ordre) avec ajout via le sélecteur d'exercice et, depuis la
 * phase 20, regroupement en supersets / circuits (exercices consécutifs, tours et repos du groupe).
 */
export function ExerciseListEditor({ value, groups = [], onChange, addTestId, label }: ExerciseListEditorProps) {
  const { t } = useTranslation(['training', 'common']);
  const comfort = useComfort();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [picked, setPicked] = useState<Map<string, ExerciseSummary>>(() => new Map());
  const [editGroup, setEditGroup] = useState<string | null>(null);
  const fetched = useExerciseMap(value.map((e) => e.exercise_id));

  const info = (id: string): { name: string; image: string | null } => {
    const ex = fetched.get(id) ?? picked.get(id);
    return { name: ex?.name ?? t('exercise'), image: ex?.images[0] ?? null };
  };
  const emit = (r: { exercises: TemplateExercise[]; groups: ExerciseGroup[] }) => onChange(r.exercises, r.groups);
  const commit = (exercises: TemplateExercise[]) => emit(tidyTemplate(exercises, groups));
  const update = (i: number, patch: Partial<TemplateExercise>) => commit(value.map((e, j) => (j === i ? { ...e, ...patch } : e)));
  const groupOf = (key: string | undefined) => (key ? groups.find((g) => g.key === key) : undefined);
  const editing = groupOf(editGroup ?? undefined) ?? null;

  return (
    <div className="flex flex-col gap-3">
      {value.length === 0 && <p className="py-2 text-sm text-muted">{t('editor.noExercise')}</p>}
      <ol className="flex flex-col gap-3">
        {value.map((e, i) => {
          const { name, image } = info(e.exercise_id);
          const member = memberLabel(value, i);
          const group = groupOf(member?.key);
          const linkedToNext = !!e.group && value[i + 1]?.group === e.group;
          return (
            <li
              key={`${e.exercise_id}-${i}`}
              className={cn(
                'rounded-2xl border bg-surface2/40 p-3',
                group ? 'border-accent/60 border-s-4' : 'border-divider',
                group && !member?.last && '-mb-2 rounded-b-none',
                group && !member?.first && 'rounded-t-none',
              )}
              data-testid="editor-exercise"
            >
              {group && member?.first && (
                <div className="mb-2 flex items-center gap-2" data-testid="editor-group">
                  <span className="min-w-0 flex-1 text-sm font-semibold tabular-nums text-accent">{formatGroup(group)}</span>
                  <Button
                    variant="ghost"
                    size="md"
                    onClick={() => setEditGroup(group.key)}
                    aria-label={t('group.settingsAria', { key: group.key })}
                    data-testid="editor-group-settings"
                  >
                    {t('group.settings')}
                  </Button>
                </div>
              )}
              <div className="flex items-center gap-2">
                {member && (
                  <span className="shrink-0 rounded-lg bg-accent/15 px-2 py-1 text-sm font-bold tabular-nums text-accent" data-testid="editor-group-label">
                    {groupLabel(member.key, member.index)}
                  </span>
                )}
                <ExerciseThumb src={image} name={name} size={44} />
                <span className="min-w-0 flex-1 break-words font-medium leading-tight">{name}</span>
                <button
                  type="button"
                  className={ICON_BTN}
                  aria-label={t('editor.moveUp', { name })}
                  disabled={i === 0}
                  onClick={() => commit(move(value, i, i - 1))}
                >
                  <IconChevronRight size={20} className="-rotate-90" />
                </button>
                <button
                  type="button"
                  className={ICON_BTN}
                  aria-label={t('editor.moveDown', { name })}
                  disabled={i === value.length - 1}
                  onClick={() => commit(move(value, i, i + 1))}
                >
                  <IconChevronRight size={20} className="rotate-90" />
                </button>
                <button
                  type="button"
                  className={`${ICON_BTN} text-danger`}
                  aria-label={t('editor.remove', { name })}
                  onClick={() => commit(value.filter((_, j) => j !== i))}
                >
                  <IconTrash size={20} />
                </button>
              </div>
              <div className={cn('mt-3 grid gap-2', comfort ? 'grid-cols-1' : group ? 'grid-cols-2' : 'grid-cols-3')}>
                <NumberField
                  label={group ? t('group.rounds') : t('editor.sets')}
                  integer
                  value={group ? group.rounds : e.sets}
                  disabled={!!group}
                  onChange={(v) => update(i, { sets: v ?? 0 })}
                  data-testid="editor-sets"
                />
                <Input
                  label={t('editor.reps')}
                  value={e.reps}
                  placeholder="8-12"
                  maxLength={20}
                  onChange={(ev) => update(i, { reps: ev.target.value })}
                  data-testid="editor-reps"
                />
                {!group && (
                  <NumberField
                    label={t('editor.rest')}
                    integer
                    unit={t('editor.secondsUnit')}
                    value={e.rest_s}
                    onChange={(v) => update(i, { rest_s: v ?? 0 })}
                    data-testid="editor-rest"
                  />
                )}
              </div>
              <Input
                className="mt-2"
                label={t('editor.notes')}
                value={e.notes ?? ''}
                maxLength={300}
                placeholder={t('editor.notesPlaceholder')}
                onChange={(ev) => update(i, { notes: ev.target.value })}
              />
              <div className="mt-2 flex flex-wrap gap-2">
                {i < value.length - 1 && !linkedToNext && (
                  <Button
                    variant="ghost"
                    size="md"
                    icon={<LinkIcon />}
                    className="text-accent"
                    onClick={() => emit(linkTemplateNext(value, groups, i))}
                    aria-label={t('group.linkNextAria', { name })}
                    data-testid="editor-link-next"
                  >
                    {t('group.linkNext')}
                  </Button>
                )}
                {group && (
                  <Button
                    variant="ghost"
                    size="md"
                    onClick={() => emit(unlinkTemplate(value, groups, i))}
                    aria-label={t('group.unlinkAria', { name })}
                    data-testid="editor-unlink"
                  >
                    {t('group.unlink')}
                  </Button>
                )}
              </div>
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
        aria-label={label ? t('editor.addTo', { name: label }) : undefined}
      >
        {t('session.addExercise')}
      </Button>
      <ExercisePicker
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onSelect={(ex) => {
          setPicked((m) => new Map(m).set(ex.id, ex));
          commit([...value, newTemplateExercise(ex.id)]);
          setPickerOpen(false);
        }}
      />
      <GroupSettingsSheet
        group={editing}
        showRounds
        onClose={() => setEditGroup(null)}
        onApply={(patch) => {
          if (editing) emit(updateTemplateGroup(value, groups, editing.key, patch));
          setEditGroup(null);
        }}
      />
    </div>
  );
}
