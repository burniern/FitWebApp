import { useTranslation } from 'react-i18next';
import type { ProfilePreview } from '@shared/types';
import { formatQuantityValue } from '../../lib/format';
import { displayUnit } from '../../lib/units';

/** Explication simple du BMR, du TDEE et avertissements éventuels. */
export function PreviewExplain({ preview }: { preview: Pick<ProfilePreview, 'bmr' | 'tdee' | 'warnings' | 'age'> }) {
  const { t } = useTranslation('profile');
  return (
    <div className="flex flex-col gap-3">
      <dl className="grid grid-cols-2 gap-2">
        <div className="rounded-xl bg-surface2 px-3 py-3">
          <dt className="text-xs font-semibold uppercase tracking-wide text-muted">{t('preview.bmr')}</dt>
          <dd className="text-2xl font-bold tabular-nums">
            {formatQuantityValue('energy', preview.bmr, 0)}&nbsp;<span className="text-sm font-normal text-muted">{displayUnit('energy')}</span>
          </dd>
          <dd className="mt-1 text-xs text-muted">{t('preview.bmrHelp')}</dd>
        </div>
        <div className="rounded-xl bg-surface2 px-3 py-3">
          <dt className="text-xs font-semibold uppercase tracking-wide text-muted">{t('preview.tdee')}</dt>
          <dd className="text-2xl font-bold tabular-nums">
            {formatQuantityValue('energy', preview.tdee, 0)}&nbsp;<span className="text-sm font-normal text-muted">{displayUnit('energy')}</span>
          </dd>
          <dd className="mt-1 text-xs text-muted">{t('preview.tdeeHelp')}</dd>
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
