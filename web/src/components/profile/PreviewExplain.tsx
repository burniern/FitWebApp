import type { ProfilePreview } from '@shared/types';
import { formatNumber } from '../../lib/format';

/** Explication simple du BMR, du TDEE et avertissements éventuels. */
export function PreviewExplain({ preview }: { preview: Pick<ProfilePreview, 'bmr' | 'tdee' | 'warnings' | 'age'> }) {
  return (
    <div className="flex flex-col gap-3">
      <dl className="grid grid-cols-2 gap-2">
        <div className="rounded-xl bg-surface2 px-3 py-3">
          <dt className="text-xs font-semibold uppercase tracking-wide text-muted">Métabolisme de base</dt>
          <dd className="text-2xl font-bold tabular-nums">
            {formatNumber(preview.bmr, 0)}&nbsp;<span className="text-sm font-normal text-muted">kcal</span>
          </dd>
          <dd className="mt-1 text-xs text-muted">Ce que votre corps brûle au repos complet (BMR).</dd>
        </div>
        <div className="rounded-xl bg-surface2 px-3 py-3">
          <dt className="text-xs font-semibold uppercase tracking-wide text-muted">Dépense totale</dt>
          <dd className="text-2xl font-bold tabular-nums">
            {formatNumber(preview.tdee, 0)}&nbsp;<span className="text-sm font-normal text-muted">kcal</span>
          </dd>
          <dd className="mt-1 text-xs text-muted">Avec votre activité quotidienne (TDEE) : de quoi garder votre poids.</dd>
        </div>
      </dl>
      {preview.warnings.length > 0 && (
        <ul className="flex flex-col gap-2" data-testid="profile-warnings">
          {preview.warnings.map((w) => (
            <li key={w} role="note" className="rounded-xl border border-carbs/50 bg-carbs/10 px-3 py-2 text-sm text-carbs">
              {w}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
