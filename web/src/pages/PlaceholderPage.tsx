import type { ReactNode } from 'react';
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
  return (
    <>
      <PageHeader title={title} subtitle={subtitle} />
      <EmptyState icon={icon} title="Bientôt disponible" description={description} />
      {children}
    </>
  );
}
