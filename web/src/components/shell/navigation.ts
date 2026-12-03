/**
 * Définition unique de la navigation, partagée par la barre basse (mobile), le rail (tablette) et la barre
 * latérale (PC). Les libellés sont des clés i18n (`common:nav.*`).
 */
import type { ComponentType } from 'react';
import type { UserRole } from '@shared/types';
import { isAdminRole } from '../../lib/audit';
import { IconJournal, IconPot, IconProfile, IconProgress, IconShield, IconSliders, IconToday, IconTraining } from '../icons';

export type NavLabelKey =
  | 'today'
  | 'journal'
  | 'training'
  | 'progress'
  | 'profile'
  | 'preferences'
  | 'gear'
  | 'recipes'
  | 'batch'
  | 'security'
  | 'admin'
  | 'superadmin';

export interface NavItem {
  to: string;
  label: NavLabelKey;
  testId: string;
  Icon: ComponentType<{ size?: number }>;
  end?: boolean;
}

/** Les 5 sections principales. */
export const SECTIONS: ReadonlyArray<NavItem> = [
  { to: '/', label: 'today', testId: 'nav-today', Icon: IconToday, end: true },
  { to: '/journal', label: 'journal', testId: 'nav-journal', Icon: IconJournal },
  { to: '/entrainement', label: 'training', testId: 'nav-training', Icon: IconTraining },
  { to: '/progres', label: 'progress', testId: 'nav-progress', Icon: IconProgress },
  { to: '/profil', label: 'profile', testId: 'nav-profile', Icon: IconProfile },
];

/** Sous-sections du Profil (barre latérale), selon le rôle. */
export function profileSubsections(role: UserRole | null | undefined): NavItem[] {
  const items: NavItem[] = [
    { to: '/profil/preferences', label: 'preferences', testId: 'nav-sub-preferences', Icon: IconSliders },
    { to: '/profil/materiel', label: 'gear', testId: 'nav-sub-gear', Icon: IconTraining },
    { to: '/profil/recettes', label: 'recipes', testId: 'nav-sub-recipes', Icon: IconJournal },
    { to: '/nutrition/batch', label: 'batch', testId: 'nav-sub-batch', Icon: IconPot },
    { to: '/profil/securite', label: 'security', testId: 'nav-sub-security', Icon: IconShield },
  ];
  if (isAdminRole(role)) items.push({ to: '/admin', label: 'admin', testId: 'nav-sub-admin', Icon: IconShield });
  if (role === 'superadmin') items.push({ to: '/superadmin', label: 'superadmin', testId: 'nav-sub-superadmin', Icon: IconShield });
  return items;
}
