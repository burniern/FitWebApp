import { useState } from 'react';
import { cn } from '../../lib/cn';

interface ExerciseThumbProps {
  /** URL de l'image (en général `images[0]`), absente → pictogramme. */
  src?: string | null;
  /** Nom de l'exercice (texte alternatif). */
  name: string;
  /** Côté en px (défaut 48). */
  size?: number;
  className?: string;
}

/** Pictogramme haltère (repli quand l'image manque ou ne se charge pas, ex. hors ligne). */
function DumbbellGlyph({ size }: { size: number }) {
  const s = Math.round(size * 0.5);
  return (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true" focusable="false">
      <path d="M6.5 6.5v11M17.5 6.5v11M3.5 9v6M20.5 9v6M6.5 12h11" />
    </svg>
  );
}

/** Vignette d'exercice : image si disponible, sinon pictogramme. */
export function ExerciseThumb({ src, name, size = 48, className }: ExerciseThumbProps) {
  const [failed, setFailed] = useState(false);
  const showImg = !!src && !failed;
  return (
    <div
      className={cn('flex shrink-0 items-center justify-center overflow-hidden rounded-xl bg-surface2 text-muted', className)}
      style={{ width: size, height: size }}
      data-testid="exercise-thumb"
    >
      {showImg ? (
        <img
          src={src}
          alt={name}
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover"
          onError={() => setFailed(true)}
        />
      ) : (
        <DumbbellGlyph size={size} />
      )}
    </div>
  );
}
