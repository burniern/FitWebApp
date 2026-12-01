import type { ReactNode } from 'react';
import { formatNumber } from '../lib/format';

interface ProgressRingProps {
  value: number;
  max: number;
  size?: number;
  strokeWidth?: number;
  color?: string;
  trackColor?: string;
  /** Contenu central personnalisé ; sinon `centerValue` (gros chiffre) + `label`. */
  children?: ReactNode;
  centerValue?: number;
  label?: ReactNode;
  ariaLabel?: string;
}

/** Anneau de progression SVG avec gros chiffre central (`tabular-nums`). Dépassement → couleur danger. */
export function ProgressRing({
  value,
  max,
  size = 200,
  strokeWidth = 14,
  color = '#C6FF3D',
  trackColor = '#2A303B',
  children,
  centerValue,
  label,
  ariaLabel,
}: ProgressRingProps) {
  const r = (size - strokeWidth) / 2;
  const c = 2 * Math.PI * r;
  const ratio = max > 0 ? Math.max(0, value / max) : 0;
  const over = ratio > 1;
  const dash = c * Math.min(1, ratio);
  return (
    <div
      className="relative inline-flex items-center justify-center"
      style={{ width: size, height: size }}
      role="img"
      aria-label={ariaLabel ?? `${formatNumber(value, 0)} sur ${formatNumber(max, 0)}`}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={trackColor} strokeWidth={strokeWidth} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={over ? '#FF5A5F' : color}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={`${dash} ${c}`}
          style={{ transition: 'stroke-dasharray 400ms ease' }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        {children ?? (
          <>
            <span className="text-5xl font-bold leading-none tabular-nums">
              {formatNumber(centerValue ?? value, 0)}
            </span>
            {label && <span className="mt-1 text-sm text-muted">{label}</span>}
          </>
        )}
      </div>
    </div>
  );
}
