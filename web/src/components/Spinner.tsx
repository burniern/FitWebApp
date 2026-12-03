import { cn } from '../lib/cn';
import { useTranslation } from 'react-i18next';

interface SpinnerProps {
  size?: number;
  className?: string;
  label?: string;
}

export function Spinner({ size = 24, className, label }: SpinnerProps) {
  const { t } = useTranslation();
  return (
    <span role="status" aria-label={label ?? t('loading')} className={cn('inline-flex', className)}>
      <svg width={size} height={size} viewBox="0 0 24 24" className="animate-spin" aria-hidden="true">
        <circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" strokeOpacity="0.2" strokeWidth="3" />
        <path d="M22 12a10 10 0 0 0-10-10" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      </svg>
    </span>
  );
}

/** Spinner centré pleine page. */
export function PageSpinner() {
  return (
    <div className="flex min-h-[60dvh] items-center justify-center text-accent">
      <Spinner size={36} />
    </div>
  );
}
