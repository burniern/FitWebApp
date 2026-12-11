import { useTranslation } from 'react-i18next';
import { useMotivation } from '../../api/social';
import { formatNumber } from '../../lib/format';
import { usePreferences } from '../../lib/preferences';
import { Card } from '../Card';
import { IconCheck } from '../icons';

/**
 * Régularité et badges (phase 22) : formulation positive, jamais de reproche ni de « série perdue ».
 * Masquée si la préférence « badges » est désactivée.
 */
export function MotivationCard() {
  const { t } = useTranslation('social');
  const prefs = usePreferences();
  const m = useMotivation(prefs.badges);
  if (!prefs.badges || !m.data?.enabled) return null;
  const d = m.data;
  const earned = d.badges.filter((b) => b.earned);
  const next = d.badges
    .filter((b) => !b.earned)
    .sort((a, b) => b.value / b.target - a.value / a.target)
    .slice(0, 1);
  return (
    <Card title={t('motivation.title')} data-testid="motivation-card">
      <dl className="grid grid-cols-2 gap-3">
        <div>
          <dt className="text-sm text-muted">{t('motivation.days7')}</dt>
          <dd className="text-2xl font-bold tabular-nums">{d.active_days_7}</dd>
        </div>
        <div>
          <dt className="text-sm text-muted">{t('motivation.weeks')}</dt>
          <dd className="text-2xl font-bold tabular-nums">{d.active_weeks_streak}</dd>
        </div>
      </dl>
      <p className="mt-2 text-sm text-muted">
        {d.active_days_28 > 0 ? t('motivation.encourage', { count: d.active_days_28 }) : t('motivation.start')}
      </p>
      {earned.length > 0 && (
        <>
          <h3 className="mt-4 font-semibold">{t('motivation.badges')}</h3>
          <ul className="mt-2 flex flex-wrap gap-2" data-testid="motivation-badges">
            {earned.map((b) => (
              <li key={b.key} className="flex items-center gap-1.5 rounded-full bg-accent/15 px-3 py-1 text-sm font-medium text-accent">
                <IconCheck size={16} />
                {t(`motivation.badge.${b.key}`)}
              </li>
            ))}
          </ul>
        </>
      )}
      {next.map((b) => (
        <p key={b.key} className="mt-3 text-sm">
          {t('motivation.next', { badge: t(`motivation.badge.${b.key}`), value: formatNumber(b.value, 1), target: formatNumber(b.target, 0) })}
        </p>
      ))}
      <p className="mt-3 text-xs text-muted">{t('motivation.settingHint')}</p>
    </Card>
  );
}
