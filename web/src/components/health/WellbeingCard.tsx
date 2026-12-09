import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { errorMessage } from '../../api/client';
import { useSaveWellbeingDay, useWellbeing } from '../../api/health';
import { formatSleep, formatSteps } from '../../lib/health';
import { Card } from '../Card';
import { useToast } from '../Toast';
import { ScaleButtons } from './ScaleButtons';

/**
 * Carte compacte « Bien-être » d'Aujourd'hui (désactivée par défaut, Préférences) : énergie et humeur en un
 * appui, sommeil et pas du jour, lien vers la saisie complète (Progrès › Bien-être).
 */
export function WellbeingCard({ date }: { date: string }) {
  const { t } = useTranslation('health');
  const toast = useToast();
  const days = useWellbeing(date, date);
  const save = useSaveWellbeingDay();
  const day = days.data?.find((d) => d.date === date);

  const set = (field: 'energy' | 'mood', value: number | null) =>
    save.mutate(
      { date, [field]: value },
      { onError: (e) => toast.show(errorMessage(e), { variant: 'error' }) },
    );

  return (
    <Card title={t('card.title')} data-testid="today-wellbeing">
      <div className="flex flex-col gap-4">
        <ScaleButtons field="energy" value={day?.energy ?? null} onChange={(v) => set('energy', v)} compact />
        <ScaleButtons field="mood" value={day?.mood ?? null} onChange={(v) => set('mood', v)} compact />
        <dl className="grid grid-cols-2 gap-2">
          <div className="rounded-xl bg-surface2 px-3 py-2">
            <dt className="text-xs text-muted">{t('fields.sleep_min')}</dt>
            <dd className="text-lg font-semibold tabular-nums">{formatSleep(day?.sleep_min)}</dd>
          </div>
          <div className="rounded-xl bg-surface2 px-3 py-2">
            <dt className="text-xs text-muted">{t('fields.steps')}</dt>
            <dd className="text-lg font-semibold tabular-nums">{formatSteps(day?.steps)}</dd>
          </div>
        </dl>
        <Link
          to="/progres?onglet=bien-etre"
          className="inline-flex min-h-touch items-center justify-center rounded-xl border border-border bg-surface2 px-5 font-semibold text-text active:bg-border"
          data-testid="today-wellbeing-more"
        >
          {t('card.more')}
        </Link>
      </div>
    </Card>
  );
}
