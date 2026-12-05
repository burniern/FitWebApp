import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { formatNumber } from '../lib/format';

interface ProgressRingProps {
  value: number;
  max: number;
  size?: number;
  strokeWidth?: number;
  color?: string;
  trackColor?: string;
  /** Couleurs CSS libres (par défaut : jetons accent / séparateur / danger du thème). */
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
  color,
  trackColor,
  children,
  centerValue,
  label,
  ariaLabel,
}: ProgressRingProps) {
  const { t } = useTranslation();
  const r = (size - strokeWidth) / 2;
  const c = 2 * Math.PI * r;
  const ratio = max > 0 ? Math.max(0, value / max) : 0;
  const over = ratio > 1;
  const dash = c * Math.min(1, ratio);
  return (
    <div
      className="relative inline-flex aspect-square max-w-full items-center justify-center [container-type:inline-size]"
      // En rem (17 px = 1 rem par défaut) : l'anneau grandit avec la taille de texte du système (zoom 200 %)
      // pour contenir son gros chiffre, sans dépasser la largeur disponible.
      style={{ width: `min(${(size / 17).toFixed(3)}rem, 100%)` }}
      role="img"
      aria-label={ariaLabel ?? t('progress.valueOfMax', { value: formatNumber(value, 0), max: formatNumber(max, 0) })}
    >
      <svg width="100%" height="100%" viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={trackColor} className={trackColor ? undefined : 'stroke-divider'} strokeWidth={strokeWidth} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={over ? undefined : color}
          className={over ? 'stroke-danger' : color ? undefined : 'stroke-accent'}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={`${dash} ${c}`}
          style={{ transition: 'stroke-dasharray 400ms ease' }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        {children ?? (
          <>
            <span className="text-[min(3rem,22cqi)] font-bold leading-none tabular-nums">
              {formatNumber(centerValue ?? value, 0)}
            </span>
            {label && <span className="mt-1 text-sm text-muted">{label}</span>}
          </>
        )}
      </div>
    </div>
  );
}
