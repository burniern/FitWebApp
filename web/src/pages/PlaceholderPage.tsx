import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { EmptyState, PageHeader } from '../components';

interface PlaceholderPageProps {
  title: string;
  subtitle?: ReactNode;
  description: string;
  icon?: ReactNode;
  children?: ReactNode;
}

/** Squelette d'écran : titre + « Bientôt disponible ». */
export function PlaceholderPage({ title, subtitle, description, icon, children }: PlaceholderPageProps) {
  const { t } = useTranslation();
  return (
    <>
      <PageHeader title={title} subtitle={subtitle} />
      <EmptyState icon={icon} title={t('soon')} description={description} />
      {children}
    </>
  );
}
