import { useTranslation } from 'react-i18next';
import { IconInfo } from '../icons';

/**
 * Repères publics, neutres et sourcés (docs/DONNEES.md §Sources) : jamais d'interprétation des mesures de
 * l'utilisateur, jamais de diagnostic. Toujours accompagnés de « parlez-en à votre médecin ».
 */
export function ReferenceNote({ vitals }: { vitals: boolean }) {
  const { t } = useTranslation('health');
  return (
    <aside className="flex items-start gap-3 rounded-2xl border border-divider bg-surface p-4 text-sm" data-testid="health-reference">
      <IconInfo className="mt-0.5 shrink-0 text-accent" />
      <div className="flex min-w-0 flex-col gap-1.5">
        <p className="font-semibold">{t('reference.title')}</p>
        <p>{t('reference.sleep')}</p>
        <p>{t('reference.steps')}</p>
        {vitals && <p>{t('reference.bp')}</p>}
        {vitals && <p>{t('reference.hr')}</p>}
        <p className="font-medium">{t('reference.doctor')}</p>
      </div>
    </aside>
  );
}
