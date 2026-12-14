import { useId, useRef, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '../../lib/cn';
import { SCALE_VALUES, scaleLabel, type ScaleField } from '../../lib/health';
import { segmentKeyTarget } from '../SegmentedControl';

interface ScaleButtonsProps {
  field: ScaleField;
  value: number | null;
  onChange: (value: number | null) => void;
  /** Version réduite (carte « Aujourd'hui »). */
  compact?: boolean;
}

/**
 * Échelle de 1 à 5 en gros boutons (groupe radio, cibles ≥ 56 px). Un second appui sur la valeur choisie
 * l'efface. Chiffre et libellé visibles : jamais la couleur seule.
 */
export function ScaleButtons({ field, value, onChange, compact }: ScaleButtonsProps) {
  const { t } = useTranslation('health');
  const id = useId();
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const active = value === null ? 0 : SCALE_VALUES.indexOf(value as 1);

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const next = segmentKeyTarget(e.key, index, SCALE_VALUES.length);
    if (next === null) return;
    e.preventDefault();
    refs.current[next]?.focus();
    onChange(SCALE_VALUES[next]!);
  };

  return (
    <fieldset className="flex flex-col gap-2">
      <legend id={`${id}-label`} className="mb-2 text-sm font-semibold text-text">
        {t(`fields.${field}`)}
      </legend>
      <div role="radiogroup" aria-labelledby={`${id}-label`} className="grid grid-cols-5 gap-1.5">
        {SCALE_VALUES.map((v, i) => {
          const selected = value === v;
          return (
            <button
              key={v}
              ref={(el) => {
                refs.current[i] = el;
              }}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={t('scaleAria', { value: v, label: scaleLabel(field, v) })}
              tabIndex={i === active ? 0 : -1}
              onKeyDown={(e) => onKeyDown(e, i)}
              onClick={() => onChange(selected ? null : v)}
              data-testid={`scale-${field}-${v}`}
              className={cn(
                'flex flex-col items-center justify-center rounded-xl border-2 px-1 font-semibold transition-colors',
                compact ? 'min-h-touch' : 'min-h-[64px]',
                selected ? 'border-accent bg-accent-fill text-on-accent' : 'border-border bg-surface2 text-text active:bg-border',
              )}
            >
              <span className={cn('tabular-nums leading-none', compact ? 'text-xl' : 'text-2xl')}>{v}</span>
              {!compact && <span className="mt-1 hidden text-[11px] font-medium leading-tight sm:block">{scaleLabel(field, v)}</span>}
            </button>
          );
        })}
      </div>
      <p className="flex justify-between text-xs text-muted" aria-hidden="true">
        <span>{scaleLabel(field, 1)}</span>
        <span>{scaleLabel(field, 5)}</span>
      </p>
    </fieldset>
  );
}
