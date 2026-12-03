import { useTranslation } from 'react-i18next';
import { addDaysISO, formatRelativeDay } from '../../lib/format';
import { IconChevronLeft, IconChevronRightSmall } from '../../components/food';

interface DateNavProps {
  date: string;
  onChange: (date: string) => void;
}

/** Sélecteur de date : flèches jour précédent/suivant, libellé relatif, tap → sélecteur natif. */
export function DateNav({ date, onChange }: DateNavProps) {
  const { t } = useTranslation('journal');
  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        onClick={() => onChange(addDaysISO(date, -1))}
        aria-label={t('date.prev')}
        data-testid="journal-date-prev"
        className="flex min-h-touch min-w-touch shrink-0 items-center justify-center rounded-full active:bg-surface2"
      >
        <IconChevronLeft />
      </button>
      <label className="relative flex min-h-touch min-w-0 flex-1 items-center justify-center rounded-xl px-2 focus-within:ring-2 focus-within:ring-focus hover:bg-surface2 active:bg-surface2">
        <span className="text-center text-lg font-semibold first-letter:uppercase" data-testid="journal-date-label">
          {formatRelativeDay(date)}
        </span>
        <input
          type="date"
          value={date}
          onChange={(e) => {
            if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) onChange(e.target.value);
          }}
          aria-label={t('date.pick', { day: formatRelativeDay(date) })}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        />
      </label>
      <button
        type="button"
        onClick={() => onChange(addDaysISO(date, 1))}
        aria-label={t('date.next')}
        data-testid="journal-date-next"
        className="flex min-h-touch min-w-touch shrink-0 items-center justify-center rounded-full active:bg-surface2"
      >
        <IconChevronRightSmall />
      </button>
    </div>
  );
}
