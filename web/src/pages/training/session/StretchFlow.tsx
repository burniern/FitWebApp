import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { stretchBlock, stretchBlockSeconds, type StretchStep } from '@shared/stretches';
import { useExerciseMap } from '../../../api/training';
import { Button } from '../../../components';
import { ExerciseThumb } from '../../../components/training';
import { formatHold } from '../../../lib/workoutLogic';
import { HoldTimer } from './SetRow';

type Phase = { kind: 'offer' } | { kind: 'step'; index: number; side: 1 | 2; held: boolean } | { kind: 'done' } | { kind: 'skipped' };

/**
 * Bloc d'étirements après la séance (phase 20, facultatif) : étirements choisis selon les muscles travaillés,
 * minuteur par étirement (et par côté), « Passer » à tout moment. Aucune donnée enregistrée : simple guidage.
 */
export function StretchFlow({ worked }: { worked: Readonly<Record<string, number>> }) {
  const { t } = useTranslation(['training', 'common']);
  const block: StretchStep[] = stretchBlock(worked);
  const map = useExerciseMap(block.map((s) => s.exercise_id));
  const [phase, setPhase] = useState<Phase>({ kind: 'offer' });

  if (block.length === 0 || phase.kind === 'skipped') return null;
  const minutes = Math.max(1, Math.round(stretchBlockSeconds(block) / 60));

  if (phase.kind === 'offer') {
    return (
      <section className="mt-4 flex flex-col gap-3 rounded-2xl bg-surface p-4" data-testid="stretch-offer">
        <h2 className="font-semibold">{t('stretch.title')}</h2>
        <p className="text-sm text-muted">{t('stretch.intro', { count: block.length, minutes })}</p>
        <div className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-2">
          <Button variant="secondary" onClick={() => setPhase({ kind: 'skipped' })} data-testid="stretch-skip-all">
            {t('stretch.skipAll')}
          </Button>
          <Button onClick={() => setPhase({ kind: 'step', index: 0, side: 1, held: false })} data-testid="stretch-start">
            {t('stretch.start')}
          </Button>
        </div>
      </section>
    );
  }

  if (phase.kind === 'done') {
    return (
      <section className="mt-4 rounded-2xl bg-accent/10 p-4 text-center font-semibold text-accent" data-testid="stretch-done" role="status">
        {t('stretch.done')}
      </section>
    );
  }

  const step = block[phase.index]!;
  const ex = map.get(step.exercise_id);
  const name = ex?.name ?? t('exercise');
  const lastStep = phase.index === block.length - 1;
  const needOtherSide = step.sides === 2 && phase.side === 1;
  const advance = () => {
    if (needOtherSide) setPhase({ kind: 'step', index: phase.index, side: 2, held: false });
    else if (lastStep) setPhase({ kind: 'done' });
    else setPhase({ kind: 'step', index: phase.index + 1, side: 1, held: false });
  };
  const nextLabel = needOtherSide ? t('stretch.otherSide') : lastStep ? t('stretch.finish') : t('stretch.next');

  return (
    <section className="mt-4 flex flex-col gap-3 rounded-2xl bg-surface p-4" data-testid="stretch-step" aria-live="polite">
      <p className="text-sm font-medium tabular-nums text-muted" data-testid="stretch-position">
        {t('stretch.step', { n: phase.index + 1, count: block.length })}
        {step.sides === 2 ? ` · ${t('stretch.side', { n: phase.side })}` : ''}
      </p>
      <div className="flex items-center gap-3">
        <ExerciseThumb src={ex?.images[0]} name={name} size={56} />
        <div className="min-w-0 flex-1">
          <h2 className="break-words text-xl font-bold leading-tight" data-testid="stretch-name">
            {name}
          </h2>
          <p className="text-sm tabular-nums text-muted">
            {step.sides === 2 ? t('stretch.holdSides', { time: formatHold(step.hold_s) }) : t('stretch.hold', { time: formatHold(step.hold_s) })}
          </p>
        </div>
      </div>
      {ex?.instructions?.[0] && <p className="text-sm">{ex.instructions[0]}</p>}
      <HoldTimer
        key={`${phase.index}-${phase.side}`}
        seconds={step.hold_s}
        comfort
        onStop={(_held, finished) => {
          if (finished) setPhase({ ...phase, held: true });
        }}
      />
      <p className="text-sm text-muted">{t('stretch.safety')}</p>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" onClick={() => setPhase({ kind: 'skipped' })} data-testid="stretch-close">
          {t('stretch.close')}
        </Button>
        <Button variant={phase.held ? 'primary' : 'secondary'} onClick={advance} data-testid="stretch-next">
          {phase.held ? nextLabel : t('stretch.skip')}
        </Button>
      </div>
    </section>
  );
}
