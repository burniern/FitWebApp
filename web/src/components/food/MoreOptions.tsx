import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '../../lib/cn';
import { useComfort } from '../../lib/preferences';
import { IconChevronRightSmall } from './icons';

interface MoreOptionsProps {
  children: ReactNode;
  /** Préfixe des `data-testid` (bouton : `<testId>-toggle`). */
  testId?: string;
  className?: string;
  /** Force le repli même hors du mode « grand confort ». */
  always?: boolean;
}

/**
 * Mode « grand confort » : les options secondaires passent derrière un bouton « Plus d'options » (replié par
 * défaut). Hors confort, le contenu est affiché tel quel. Composant local aux écrans Nutrition / Aujourd'hui /
 * Progrès (phase 13).
 */
export function MoreOptions({ children, testId = 'more-options', className, always }: MoreOptionsProps) {
  const { t } = useTranslation('journal');
  const comfort = useComfort();
  const [open, setOpen] = useState(false);
  const id = useId();
  if (!comfort && !always) return <>{children}</>;
  return (
    <div className={cn('flex flex-col gap-4', className)}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
        data-testid={`${testId}-toggle`}
        className="flex min-h-touch-lg w-full items-center justify-center gap-2 rounded-xl border border-border bg-surface px-4 text-lg font-semibold text-text hover:bg-surface2 active:bg-surface2"
      >
        {open ? t('more.hide') : t('more.show')}
        <IconChevronRightSmall className={cn('transition-transform', open ? '-rotate-90' : 'rotate-90')} />
      </button>
      {open && (
        <div id={id} className="flex flex-col gap-4">
          {children}
        </div>
      )}
    </div>
  );
}
