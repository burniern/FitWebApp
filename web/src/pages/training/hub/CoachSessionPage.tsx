import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Trans, useTranslation } from 'react-i18next';
import type {
  CoachFocus,
  CoachSessionRequest,
  CoachSessionResponse,
  CoachSuggestion,
  ExerciseSummary,
  WorkoutSet,
  WorkoutTemplateInput,
} from '@shared/types';
import { errorMessage } from '../../../api/client';
import { fetchSuggestions, useGymLocations, useProposeSession } from '../../../api/coach';
import { usePrograms, useSaveTemplate } from '../../../api/training';
import { useStartWorkout } from '../../../api/workouts';
import { BottomSheet, Button, Card, Input, PageHeader, Switch, useToast, useWideLayout } from '../../../components';
import { ExercisePicker, ExerciseThumb } from '../../../components/training';
import { IconPlus, IconTrash } from '../../../components/icons';
import { cn } from '../../../lib/cn';
import {
  badgeFor,
  defaultLocation,
  FOCUS_ORDER,
  focusLabel,
  kgText,
  muscleLabel,
  muscleOptions,
  plateText,
  reasonText,
  targetText,
  whyText,
} from '../../../lib/coach';
import i18n from '../../../i18n';
import { useComfort } from '../../../lib/preferences';
import { formatDuration } from '../../../lib/format';
import { useOnlineStatus } from '../../../lib/useOnlineStatus';
import { newId, type PlanEntry } from '../../../lib/workoutLogic';
import { BADGE_TONES, StagnationSheet } from '../session/CoachPanel';
import { ChipGroup, STICKY_BOTTOM } from './ui';

export const MIN_MINUTES = 20;
export const MAX_MINUTES = 120;
const PRESETS = [30, 45, 60, 90] as const;

/** Exercice de l'aperçu (modifiable : remplacer, retirer, ajouter). */
export interface PreviewItem {
  key: string;
  exercise: ExerciseSummary;
  sets: WorkoutSet[];
  suggestion: CoachSuggestion;
  rest_s: number;
  warmup: Array<{ weight_kg: number; reps: number }>;
  why: string;
}

export const clampMinutes = (m: number): number => Math.min(MAX_MINUTES, Math.max(MIN_MINUTES, Math.round(m)));

/** Séries de travail (cibles du coach) d'un exercice ajouté ou remplacé dans l'aperçu. */
export function setsFromSuggestion(exerciseId: string, sg: CoachSuggestion, restS: number): WorkoutSet[] {
  return Array.from({ length: Math.max(1, sg.target.work_sets) }, (_, i) => {
    const reps = sg.reps[i] ?? sg.target.rep_min;
    return {
      id: newId(),
      exercise_id: exerciseId,
      exercise_order: 0,
      set_index: i,
      reps,
      weight_kg: sg.weight_kg,
      rest_s: restS,
      done: false,
      is_warmup: false,
      completed_at: null,
      equipment_id: sg.equipment_id,
      target_reps: reps,
      target_weight_kg: sg.weight_kg,
    };
  });
}

export function itemsFromResponse(r: CoachSessionResponse): PreviewItem[] {
  return r.exercises.map((e, order) => ({
    key: `${order}-${e.exercise.id}`,
    exercise: e.exercise,
    sets: r.workout.sets.filter((s) => s.exercise_order === order),
    suggestion: e.suggestion,
    rest_s: e.rest_s,
    warmup: e.warmup,
    why: whyText(e.why_keys, e.why_params),
  }));
}

/** Séries de la séance à démarrer (ordre de l'aperçu). */
export function workoutSetsFromItems(items: ReadonlyArray<PreviewItem>): WorkoutSet[] {
  return items.flatMap((it, order) => it.sets.map((s, i) => ({ ...s, exercise_order: order, set_index: i })));
}

const rangeText = (s: CoachSuggestion) => `${s.target.rep_min}–${s.target.rep_max}`;

function Stepper({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const { t } = useTranslation(['coach', 'common']);
  const btn = 'flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border border-border bg-surface2 text-2xl font-bold active:bg-border disabled:opacity-40';
  return (
    <div className="flex items-center gap-3">
      <button type="button" className={btn} aria-label={t('session.minus5')} disabled={value <= MIN_MINUTES} onClick={() => onChange(clampMinutes(value - 5))} data-testid="coach-minutes-minus">
        −
      </button>
      <output className="flex-1 text-center text-4xl font-bold tabular-nums" aria-live="polite" data-testid="coach-minutes-value">
        {t('session.minutes', { n: value })}
      </output>
      <button type="button" className={btn} aria-label={t('session.plus5')} disabled={value >= MAX_MINUTES} onClick={() => onChange(clampMinutes(value + 5))} data-testid="coach-minutes-plus">
        +
      </button>
    </div>
  );
}

/** `/entrainement/coach` : « Le coach me propose une séance » (gratuit, sans IA). */
export function CoachSessionPage() {
  const { t } = useTranslation(['coach', 'common']);
  const appComfort = useComfort();
  const online = useOnlineStatus();
  useWideLayout();
  const locations = useGymLocations();
  const programs = usePrograms();
  const activeProgram = programs.data?.find((p) => p.active) ?? null;
  const propose = useProposeSession();
  const { start, starting } = useStartWorkout();
  const toast = useToast();

  const [minutes, setMinutes] = useState(45);
  const [locationId, setLocationId] = useState<number | null>(null);
  const [focus, setFocus] = useState<CoachFocus | 'auto'>('auto');
  const [avoid, setAvoid] = useState<string[]>([]);
  const [useProgram, setUseProgram] = useState(true);
  // Mode grand confort de l'application : séance douce proposée par défaut.
  const [comfort, setComfort] = useState(appComfort);
  const [stagnationOf, setStagnationOf] = useState<string | null>(null);
  const [response, setResponse] = useState<CoachSessionResponse | null>(null);
  const [items, setItems] = useState<PreviewItem[]>([]);
  const [explain, setExplain] = useState<string | null>(null);
  const [picker, setPicker] = useState<{ mode: 'add' } | { mode: 'replace'; key: string } | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (locationId === null && locations.data) setLocationId(defaultLocation(locations.data)?.id ?? null);
  }, [locations.data, locationId]);

  const request = (seed?: number): CoachSessionRequest => ({
    minutes: clampMinutes(minutes),
    location_id: locationId,
    avoid_muscles: avoid,
    focus: focus === 'auto' ? null : focus,
    comfort,
    use_program: activeProgram ? useProgram : false,
    ...(seed !== undefined ? { seed } : {}),
  });

  const generate = (seed?: number) => {
    propose.mutate(request(seed), {
      onSuccess: (r) => {
        setResponse(r);
        setItems(itemsFromResponse(r));
        setExplain(null);
        window.scrollTo(0, 0);
      },
    });
  };

  const onPicked = async (ex: ExerciseSummary) => {
    const target = picker;
    if (!target || !response) return;
    setBusy(true);
    try {
      const replaced = target.mode === 'replace' ? items.find((i) => i.key === target.key) : undefined;
      const { suggestions } = await fetchSuggestions({
        exercises: [{ id: ex.id, catalog_equipment: ex.equipment, work_sets: replaced?.suggestion.target.work_sets ?? null }],
        location_id: response.location_id,
        gear: locations.data ?? null,
      });
      const sg = suggestions[0];
      if (!sg) return;
      const rest = replaced?.rest_s ?? 90;
      const item: PreviewItem = {
        key: `${newId()}-${ex.id}`,
        exercise: ex,
        sets: setsFromSuggestion(ex.id, sg, rest),
        suggestion: sg,
        rest_s: rest,
        warmup: [],
        why: replaced ? i18n.t('coach:why.replacedByYou', { name: replaced.exercise.name }) : i18n.t('coach:why.addedByYou'),
      };
      setItems((list) => (replaced ? list.map((i) => (i.key === replaced.key ? item : i)) : [...list, item]));
    } finally {
      setBusy(false);
    }
  };

  const onStart = () => {
    if (!response || items.length === 0) return;
    const coach: Record<string, CoachSuggestion> = {};
    const plan: Record<string, PlanEntry> = {};
    for (const it of items) {
      coach[it.exercise.id] ??= it.suggestion;
      plan[it.exercise.id] ??= { reps: `${it.suggestion.target.rep_min}-${it.suggestion.target.rep_max}`, rest_s: it.rest_s };
    }
    start({
      name: response.workout.name,
      workout: { ...response.workout, sets: workoutSetsFromItems(items) },
      exercises: items.map((i) => i.exercise),
      coach,
      plan,
    }).catch((e: unknown) => toast.show(errorMessage(e), { variant: 'error' }));
  };

  if (response) {
    return (
      <>
        <PageHeader
          title={t('session.proposedTitle')}
          subtitle={response.program ? `${response.program.program_name} — ${response.program.day_name}` : response.workout.name}
          back
        />
        <div className="flex flex-col gap-3 pb-6">
          <Card>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-muted">{t('session.estimated')}</p>
              <p className="text-3xl font-bold tabular-nums" data-testid="coach-estimated">
                {t('session.approxMinutes', { n: response.estimated_minutes })}
              </p>
            </div>
            <p className="mt-1 text-sm text-muted">
              {t('session.summary', {
                exercises: t('session.exerciseCount', { count: items.length }),
                source: response.source === 'program' ? t('session.sourceProgram') : t('session.sourceGoal'),
              })}
            </p>
            {response.recovering_muscles.length > 0 && (
              <p className="mt-2 text-sm" data-testid="coach-recovering">
                <span className="font-semibold">{t('session.recovering')} </span>
                {t('session.recoveringList', { list: response.recovering_muscles.map(muscleLabel).join(', ').toLocaleLowerCase() })}
              </p>
            )}
            {response.default_steps && (
              <p className="mt-2 text-sm text-carbs">
                {t('session.defaultSteps')}{' '}
                <Link to="/profil/materiel" className="font-semibold text-accent underline">
                  {t('session.configureGear')}
                </Link>
              </p>
            )}
          </Card>

          {items.length === 0 ? (
            <Card>
              <p className="text-muted">{t('session.noExercise')}</p>
            </Card>
          ) : (
            <ol className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              {items.map((it) => {
                const badge = badgeFor(it.suggestion);
                const open = explain === it.key;
                return (
                  <li key={it.key} data-testid="coach-exercise" className="rounded-2xl border border-divider bg-surface p-3">
                    <div className="flex items-start gap-3">
                      <ExerciseThumb src={it.exercise.images[0]} name={it.exercise.name} size={52} />
                      <div className="min-w-0 flex-1">
                        <p className="break-words font-semibold leading-tight">{it.exercise.name}</p>
                        <p className="text-sm tabular-nums text-muted">
                          {t('session.prescription', { sets: it.suggestion.target.work_sets, range: rangeText(it.suggestion), rest: formatDuration(it.rest_s) })}
                        </p>
                      </div>
                    </div>
                    <p className="mt-2 text-xl font-bold tabular-nums" data-testid="coach-target">
                      {targetText(it.suggestion)}
                    </p>
                    {it.suggestion.plate_loading && <p className="text-sm tabular-nums text-muted">{plateText(it.suggestion.plate_loading)}</p>}
                    {it.warmup.length > 0 && (
                      <p className="text-sm tabular-nums text-muted" data-testid="coach-warmup">
                        {t('session.warmup', { list: it.warmup.map((w) => `${kgText(w.weight_kg)} × ${w.reps}`).join(', ') })}
                      </p>
                    )}
                    {it.why && <p className="mt-1 text-sm">{it.why}</p>}
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        data-testid="coach-badge"
                        aria-expanded={open}
                        onClick={() => setExplain(open ? null : it.key)}
                        className={cn('min-h-touch rounded-xl border px-3 font-semibold tabular-nums', BADGE_TONES[badge.tone])}
                        aria-label={t(open ? 'panel.badgeHide' : 'panel.badgeShow', { label: badge.label })}
                      >
                        {badge.label}
                      </button>
                      {it.suggestion.stagnation && (
                        <button
                          type="button"
                          data-testid="stagnation-badge"
                          onClick={() => setStagnationOf(it.exercise.name)}
                          aria-label={t('stagnation.seeTips')}
                          className="min-h-touch rounded-xl border border-danger/50 bg-danger/10 px-3 font-semibold text-danger"
                        >
                          {t('stagnation.title')}
                        </button>
                      )}
                      <span className="flex-1" />
                      <Button variant="secondary" onClick={() => setPicker({ mode: 'replace', key: it.key })} data-testid="coach-replace" aria-label={t('session.replaceNamed', { name: it.exercise.name })}>
                        {t('session.replace')}
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => setItems((l) => l.filter((x) => x.key !== it.key))}
                        aria-label={t('session.removeNamed', { name: it.exercise.name })}
                        data-testid="coach-remove"
                      >
                        <IconTrash size={20} />
                      </Button>
                    </div>
                    {open && (
                      <p className="mt-2 rounded-xl bg-surface2 p-3 text-sm leading-relaxed" data-testid="coach-explain">
                        {reasonText(it.suggestion)}
                      </p>
                    )}
                  </li>
                );
              })}
            </ol>
          )}

          <Button variant="secondary" block icon={<IconPlus size={20} />} loading={busy} onClick={() => setPicker({ mode: 'add' })} data-testid="coach-add">
            {t('session.addExercise')}
          </Button>
          <div className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-2">
            <Button variant="secondary" onClick={() => setSaveOpen(true)} disabled={items.length === 0} data-testid="coach-save-template">
              {t('session.saveTemplate')}
            </Button>
            <Button variant="secondary" loading={propose.isPending} onClick={() => generate((response.seed + 1) % 4_294_967_295)} data-testid="coach-regenerate">
              {t('session.another')}
            </Button>
          </div>
          <Button variant="ghost" block onClick={() => setResponse(null)}>
            {t('session.changeSettings')}
          </Button>
          <div className="sticky z-20 lg:mx-auto lg:w-full lg:max-w-md" style={STICKY_BOTTOM}>
            <Button size="lg" block loading={starting} disabled={items.length === 0} onClick={onStart} data-testid="coach-start" className="shadow-lg shadow-black/40">
              {t('session.start')}
            </Button>
          </div>
        </div>
        <ExercisePicker
          open={picker !== null}
          onClose={() => setPicker(null)}
          onSelect={(ex) => void onPicked(ex)}
          title={picker?.mode === 'replace' ? t('session.replaceTitle') : t('session.addExercise')}
        />
        <StagnationSheet open={stagnationOf !== null} onClose={() => setStagnationOf(null)} exerciseName={stagnationOf ?? ''} />
        <SaveAsTemplateSheet open={saveOpen} onClose={() => setSaveOpen(false)} name={response.workout.name} items={items} />
      </>
    );
  }

  return (
    <>
      <PageHeader title={t('session.title')} subtitle={t('session.subtitle')} back />
      <div className="grid grid-cols-1 gap-4 pb-6 lg:grid-cols-2 lg:items-start">
        {!online && (
          <Card className="lg:col-span-2">
            <p role="status" className="text-sm">
              <Trans t={t} i18nKey="session.offline" components={{ link: <Link to="/entrainement" className="font-semibold text-accent underline" /> }} />
            </p>
          </Card>
        )}
        <div className="flex min-w-0 flex-col gap-4">
        <Card title={t('session.time')}>
          <div className="mb-3 grid grid-cols-4 gap-2" role="radiogroup" aria-label={t('session.quickDuration')}>
            {PRESETS.map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={minutes === m}
                data-testid={`coach-minutes-${m}`}
                onClick={() => setMinutes(m)}
                className={cn(
                  'min-h-touch-lg rounded-xl border text-lg font-semibold tabular-nums',
                  minutes === m ? 'border-accent bg-accent/15 text-accent' : 'border-border bg-surface2',
                )}
              >
                {m}
              </button>
            ))}
          </div>
          <Stepper value={minutes} onChange={setMinutes} />
        </Card>

        {(locations.data?.length ?? 0) > 1 ? (
          <Card>
            <ChipGroup
              label={t('session.location')}
              options={(locations.data ?? []).map((l) => ({ value: String(l.id), label: l.name }))}
              value={locationId !== null ? String(locationId) : null}
              onToggle={(v) => setLocationId(Number(v))}
              testIdPrefix="coach-location"
            />
          </Card>
        ) : locations.data?.[0] ? (
          <p className="px-1 text-sm text-muted">
            <Trans
              t={t}
              i18nKey="session.singleLocation"
              values={{ name: locations.data[0].name }}
              components={{ b: <span className="font-semibold text-text" />, link: <Link to="/profil/materiel" className="text-accent underline" /> }}
            />
          </p>
        ) : null}
        </div>

        <div className="flex min-w-0 flex-col gap-4">
        <Card>
          <ChipGroup
            label={t('session.focus')}
            options={FOCUS_ORDER.map((f) => ({ value: f, label: focusLabel(f) }))}
            value={focus}
            onToggle={setFocus}
            testIdPrefix="coach-focus"
          />
          {activeProgram && (
            <div className="mt-4 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="font-medium">{t('session.followProgram')}</p>
                <p className="text-sm text-muted">
                  {focus !== 'auto' ? t('session.programIgnored') : t('session.programNext', { name: activeProgram.name })}
                </p>
              </div>
              <Switch checked={useProgram && focus === 'auto'} disabled={focus !== 'auto'} onChange={setUseProgram} label={t('session.followProgram')} data-testid="coach-use-program" />
            </div>
          )}
        </Card>

        <Card title={t('session.avoid')}>
          {avoid.length > 0 && (
            <ul className="mb-3 flex flex-wrap gap-2">
              {avoid.map((m) => (
                <li key={m}>
                  <button
                    type="button"
                    onClick={() => setAvoid((l) => l.filter((x) => x !== m))}
                    aria-label={t('session.avoidRemove', { name: muscleLabel(m) })}
                    data-testid="coach-avoid-chip"
                    className="flex min-h-touch items-center gap-2 rounded-xl border border-danger/50 bg-danger/10 px-3 font-medium"
                  >
                    {muscleLabel(m)} <span aria-hidden="true">×</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <select
            data-testid="coach-avoid-input"
            aria-label={t('session.avoidAdd')}
            value=""
            onChange={(e) => {
              const v = e.target.value;
              if (v) setAvoid((l) => (l.includes(v) ? l : [...l, v]));
            }}
            className="min-h-touch w-full rounded-xl border border-border bg-surface2 px-3 text-base text-text focus:border-accent focus:outline-none"
          >
            <option value="">{t('session.avoidPlaceholder')}</option>
            {muscleOptions()
              .filter((m) => !avoid.includes(m.key))
              .map((m) => (
              <option key={m.key} value={m.key}>
                {m.label}
              </option>
            ))}
          </select>
        </Card>

        <Card>
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="font-medium">{t('session.gentle')}</p>
              <p className="text-sm text-muted">{t('session.gentleText')}</p>
            </div>
            <Switch checked={comfort} onChange={setComfort} label={t('session.gentle')} data-testid="coach-comfort" />
          </div>
        </Card>
        </div>

        {propose.isError && (
          <p role="alert" className="rounded-xl border border-danger/40 bg-danger/10 p-3 text-sm lg:col-span-2" data-testid="coach-error">
            {errorMessage(propose.error)}
          </p>
        )}
        <div className="sticky z-20 lg:col-span-2 lg:mx-auto lg:w-full lg:max-w-md" style={STICKY_BOTTOM}>
          <Button size="lg" block loading={propose.isPending} onClick={() => generate()} data-testid="coach-generate" className="shadow-lg shadow-black/40">
            {t('session.propose')}
          </Button>
        </div>
      </div>
    </>
  );
}

function SaveAsTemplateSheet({ open, onClose, name: initial, items }: { open: boolean; onClose: () => void; name: string; items: PreviewItem[] }) {
  const { t } = useTranslation(['training', 'common']);
  const [name, setName] = useState(initial);
  const save = useSaveTemplate();
  const toast = useToast();
  const submit = () => {
    const input: WorkoutTemplateInput = {
      name: name.trim().slice(0, 100),
      exercises: items.map((it) => ({
        exercise_id: it.exercise.id,
        sets: Math.max(1, it.sets.filter((s) => !s.is_warmup).length),
        reps: `${it.suggestion.target.rep_min}-${it.suggestion.target.rep_max}`,
        rest_s: it.rest_s,
      })),
    };
    save.mutate(
      { input },
      {
        onSuccess: () => {
          toast.show(t('saveTemplate.saved'), { variant: 'success' });
          onClose();
        },
      },
    );
  };
  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={t('saveTemplate.title')}
      footer={
        <div className="pb-3">
          <Button block loading={save.isPending} disabled={!name.trim()} onClick={submit} data-testid="template-save">
            {t('common:actions.save')}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <Input label={t('saveTemplate.name')} value={name}
 maxLength={100} onChange={(e) => setName(e.target.value)} />
        {save.isError && (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(save.error)}
          </p>
        )}
      </div>
    </BottomSheet>
  );
}
