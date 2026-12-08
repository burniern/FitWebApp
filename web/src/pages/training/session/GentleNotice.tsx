import { useTranslation } from 'react-i18next';
import { IconInfo } from '../../../components/icons';

/**
 * Rappel de prudence des programmes et exercices doux (phase 18) : « en cas de doute, demandez l'avis de votre
 * médecin ». Information générale, jamais un conseil médical. `detailed` : consignes de sécurité complètes.
 */
export function GentleNotice({ detailed }: { detailed?: boolean }) {
  const { t } = useTranslation(['training', 'common']);
  return (
    <aside role="note" className="flex gap-3 rounded-2xl border border-carbs/50 bg-carbs/10 p-4" data-testid="gentle-notice">
      <IconInfo size={24} className="mt-0.5 shrink-0 text-carbs" />
      <div className="min-w-0">
        <p className="font-semibold">{t('gentle.doctor')}</p>
        <p className="mt-1 text-sm">{t('gentle.stop')}</p>
        {detailed && (
          <ul className="mt-2 flex list-disc flex-col gap-1 ps-5 text-sm">
            <li>{t('gentle.chair')}</li>
            <li>{t('gentle.pace')}</li>
            <li>{t('gentle.progress')}</li>
          </ul>
        )}
      </div>
    </aside>
  );
}
