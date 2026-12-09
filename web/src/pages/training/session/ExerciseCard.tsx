import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CoachSuggestion, ExerciseGroupKind, GymEquipment, LastPerformance, WorkoutSet } from '@shared/types';
import type { WarmupStep } from '@shared/warmup';
import type { LoadSource } from '@shared/coach';
import { BottomSheet, Button } from '../../../components';
import { ExerciseThumb } from '../../../components/training';
import { IconInfo, IconPlus, IconTrash } from '../../../components/icons';
import { formatDuration, getFormatLocale } from '../../../lib/format';
import { cn } from '../../../lib/cn';
import { weightText } from '../../../lib/weight';
import { formatLastPerformance, parseTargetReps, pickLastSet, type ExerciseBlock, type PlanEntry } from '../../../lib/workoutLogic';
import type { ExerciseInfo } from '../../../lib/workoutStore';
import { formatRest } from '../hub/labels';
import { CoachPanel } from './CoachPanel';
import { SetRow } from './SetRow';

export interface ExerciseCardProps {
  block: ExerciseBlock;
  info?: ExerciseInfo;
  last: LastPerformance | null | undefined;
  plan?: PlanEntry;
  /** Phase 11 : suggestion du coach, équipements du lieu, équipement retenu et charges disponibles. */
  suggestion?: CoachSuggestion;
  equipment: GymEquipment[];
  equipmentId: number | null;
  src: LoadSource;
  onChangeEquipment: (equipmentId: number | null) => void;
  /** Mode grand confort (séance simplifiée). */
  comfort?: boolean;
  isFirst: boolean;
  isLast: boolean;
  onShowInfo: () => void;
  onChangeSet: (setId: string, patch: Partial<WorkoutSet>) => void;
  onToggleDone: (setId: string) => void;
  onToggleWarmup: (setId: string) => void;
  onRemoveSet: (setId: string) => void;
  onAddSet: () => void;
  onMove: (dir: -1 | 1) => void;
  onRemove: () => void;
  /** Phase 20 : place dans un superset / circuit (absent : exercice seul). */
  group?: CardGroup;
  /** Phase 20 : un exercice suit (« Grouper avec l'exercice suivant » possible). */
  canLinkNext?: boolean;
  onLinkNext?: () => void;
  onUnlink?: () => void;
  onGroupSettings?: () => void;
  /** Phase 20 : échauffement calculé proposé (vide : pas de proposition). */
  warmup?: WarmupStep[];
  /** Exercice à la barre (libellé « Barre à vide », méthode affichée). */
  barbell?: boolean;
  onAddWarmup?: () => void;
}

/** Superset / circuit d'une carte : « A1 · Superset », tour en cours, enchaînement ou repos après le tour. */
export interface CardGroup {
  label: string;
  kind: ExerciseGroupKind;
  round: number | null;
  rounds: number;
  /** Exercice suivant du groupe (enchaîner sans repos), null pour le dernier membre. */
  chainTo: string | null;
  /** Repos du groupe (s) après le dernier exercice du tour. */
  rest_s: number;
}

function MoreIcon() {
  return (
    <svg width={24} height={24} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="5" cy="12" r="2" />
      <circle cx="12" cy="12" r="2" />
      <circle cx="19" cy="12" r="2" />
    </svg>
  );
}

/** Carte d'un exercice de la séance : en-tête, « dernière fois », séries. */
export function ExerciseCard(p: ExerciseCardProps) {
  const { t } = useTranslation(['training', 'common']);
  const { block, info, last, plan, comfort } = p;
  const [menu, setMenu] = useState(false);
  const [warmupOpen, setWarmupOpen] = useState(false);
  const warmup = p.warmup ?? [];
  const firstWork = block.sets.find((s) => !s.is_warmup)?.weight_kg ?? null;
  const name = info?.name ?? t('exercise');
  const lastLabel = formatLastPerformance(last);
  const target = parseTargetReps(plan?.reps);
  const durationRange = p.suggestion?.duration_range;
  const range =
    plan?.reps ??
    (durationRange ? `${durationRange.min_s}-${durationRange.max_s} s` : p.suggestion ? `${p.suggestion.target.rep_min}-${p.suggestion.target.rep_max}` : null);
  let working = 0;
  const done = block.sets.filter((s) => s.done && !s.is_warmup).length;
  const total = block.sets.filter((s) => !s.is_warmup).length;
  const meta = [
    t('session.setsDone', { done, count: total }),
    range ? t('session.goal', { range }) : null,
    plan?.rest_s ? t('session.rest', { rest: formatDuration(plan.rest_s) }) : null,
  ].filter(Boolean);

  return (
    <section
      data-testid="session-exercise"
      data-group={p.group?.label}
      className={cn('rounded-2xl bg-surface p-1.5 pt-2', p.group && 'border-s-4 border-accent/70')}
      aria-label={name}
    >
      {p.group && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1.5 pb-1" data-testid="group-badge">
          <span className="rounded-lg bg-accent/15 px-2 py-0.5 text-sm font-bold tabular-nums text-accent">
            {t('group.badge', { label: p.group.label, kind: t(`group.kinds.${p.group.kind}`) })}
          </span>
          {p.group.round !== null && (
            <span className="text-sm font-medium tabular-nums text-muted">{t('group.round', { n: p.group.round, count: p.group.rounds })}</span>
          )}
        </div>
      )}
      <div className="flex items-center gap-2 px-1.5">
        <button
          type="button"
          onClick={p.onShowInfo}
          className="flex min-h-touch-lg min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 text-start"
        >
          <ExerciseThumb src={info?.images[0]} name={name} size={52} />
          <span className="min-w-[min(7rem,100%)] flex-1">
            <span className="block break-words text-lg font-semibold leading-tight">{name}</span>
            <span className="block text-sm tabular-nums text-muted">{meta.join(' · ')}</span>
            <span className="sr-only">{t('session.instructionsAndImages')}</span>
          </span>
        </button>
        <button
          type="button"
          onClick={() => setMenu(true)}
          aria-label={t('session.exerciseMenu', { name })}
          data-testid="exercise-menu"
          className="flex min-h-touch min-w-touch shrink-0 items-center justify-center rounded-full text-muted active:bg-surface2"
        >
          <MoreIcon />
        </button>
      </div>
      <p className="px-1.5 pb-2 pt-1 text-sm text-muted" data-testid="exercise-last">
        {lastLabel ? (
          <>
            {t('session.lastTime')} <span className="tabular-nums text-text">{lastLabel}</span>
          </>
        ) : (
          t('session.firstTime')
        )}
      </p>
      {plan?.notes && <p className="px-1.5 pb-2 text-sm italic text-muted">{plan.notes}</p>}
      {p.group && (
        <p className="px-1.5 pb-2 text-sm font-medium text-accent" data-testid={p.group.chainTo ? 'group-next' : 'group-rest'}>
          {p.group.chainTo
            ? t('group.next', { name: p.group.chainTo })
            : t('group.restAfter', { rest: formatRest(p.group.rest_s) })}
        </p>
      )}
      {warmup.length > 0 && p.onAddWarmup && (
        <div className="px-1.5 pb-2">
          <Button
            variant="secondary"
            size="md"
            onClick={() => setWarmupOpen(true)}
            aria-label={t('warmup.buttonAria', { name })}
            data-testid="warmup-open"
          >
            {t('warmup.button')}
          </Button>
        </div>
      )}
      <CoachPanel
        exerciseName={name}
        suggestion={p.suggestion}
        block={block.sets}
        equipment={p.equipment}
        equipmentId={p.equipmentId}
        src={p.src}
        onChangeEquipment={p.onChangeEquipment}
        comfort={comfort}
        gentle={info?.measure === 'time' || info?.loadable === false}
      />
      <ol className="flex flex-col gap-1.5">
        {block.sets.map((s) => {
          const idx = s.is_warmup ? -1 : working++;
          return (
            <SetRow
              key={s.id}
              set={s}
              label={s.is_warmup ? t('set.warmupShort') : String(idx + 1)}
              previous={s.is_warmup ? null : pickLastSet(last, idx)}
              targetReps={s.target_reps ?? target}
              measure={info?.measure}
              loadable={info?.loadable}
              src={p.src}
              comfort={comfort}
              onChange={(patch) => p.onChangeSet(s.id, patch)}
              onToggleDone={() => p.onToggleDone(s.id)}
              onToggleWarmup={() => p.onToggleWarmup(s.id)}
              onRemove={() => p.onRemoveSet(s.id)}
            />
          );
        })}
      </ol>
      <Button variant="ghost" block className="mt-1 text-accent" icon={<IconPlus size={20} />} onClick={p.onAddSet} data-testid="set-add">
        {t('session.addSet')}
      </Button>

      <BottomSheet open={menu} onClose={() => setMenu(false)} title={name}>
        <div className="flex flex-col gap-2 pb-2">
          <Button
            variant="secondary"
            block
            icon={<IconInfo size={20} />}
            onClick={() => {
              setMenu(false);
              p.onShowInfo();
            }}
          >
            {t('session.instructionsAndImages')}
          </Button>
          {p.canLinkNext && p.onLinkNext && (
            <Button
              variant="secondary"
              block
              onClick={() => {
                setMenu(false);
                p.onLinkNext?.();
              }}
              data-testid="exercise-link-next"
            >
              {t('group.linkNext')}
            </Button>
          )}
          {p.group && p.onGroupSettings && (
            <Button
              variant="secondary"
              block
              onClick={() => {
                setMenu(false);
                p.onGroupSettings?.();
              }}
              data-testid="exercise-group-settings"
            >
              {t('group.settings')}
            </Button>
          )}
          {p.group && p.onUnlink && (
            <Button
              variant="secondary"
              block
              onClick={() => {
                setMenu(false);
                p.onUnlink?.();
              }}
              data-testid="exercise-unlink"
            >
              {t('group.unlink')}
            </Button>
          )}
          <div className="grid grid-cols-2 gap-2">
            <Button
              variant="secondary"
              disabled={p.isFirst}
              onClick={() => {
                p.onMove(-1);
                setMenu(false);
              }}
              data-testid="exercise-move-up"
            >
              {t('session.moveUp')}
            </Button>
            <Button
              variant="secondary"
              disabled={p.isLast}
              onClick={() => {
                p.onMove(1);
                setMenu(false);
              }}
              data-testid="exercise-move-down"
            >
              {t('session.moveDown')}
            </Button>
          </div>
          <Button
            variant="danger"
            block
            icon={<IconTrash size={20} />}
            onClick={() => {
              setMenu(false);
              p.onRemove();
            }}
            data-testid="exercise-remove"
          >
            {t('session.removeExercise')}
          </Button>
        </div>
      </BottomSheet>

      <BottomSheet
        open={warmupOpen}
        onClose={() => setWarmupOpen(false)}
        title={t('warmup.title', { name })}
        footer={
          <div className="pb-3">
            <Button
              block
              onClick={() => {
                setWarmupOpen(false);
                p.onAddWarmup?.();
              }}
              data-testid="warmup-add"
            >
              {t('warmup.add')}
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-3">
          {firstWork !== null && <p className="text-muted">{t('warmup.intro', { weight: weightText(firstWork) })}</p>}
          <ol className="flex flex-col gap-2">
            {warmup.map((w, i) => (
              <li key={i} className="flex items-center gap-3 rounded-xl bg-surface2 px-4 py-3" data-testid="warmup-step">
                <span className="min-w-0 flex-1 text-sm text-muted">
                  {w.pct === null ? t('warmup.bar') : t('warmup.pct', { pct: new Intl.NumberFormat(getFormatLocale(), { style: 'percent' }).format(w.pct) })}
                </span>
                <span className="text-xl font-bold tabular-nums">
                  {weightText(w.weight_kg)} × {w.reps}
                </span>
              </li>
            ))}
          </ol>
          <p className="text-sm text-muted">{p.barbell ? t('warmup.methodBar') : t('warmup.methodOther')}</p>
        </div>
      </BottomSheet>
    </section>
  );
}
