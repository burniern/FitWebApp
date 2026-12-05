import { expect, type Page } from '@playwright/test';
import { loadAccount } from '../helpers';
import { freshReauth, SUPER_KEY, USER_KEY, type Combo } from './quality';

/**
 * Écrans clés de la phase 16. `core` : combinaison complète (toutes largeurs × langues × thèmes × confort) ;
 * sinon sous-ensemble (`extendedCombo`) pour garder la matrice rapide.
 */
export interface Screen {
  id: string;
  /** Compte connecté (null : écran public). */
  account: typeof USER_KEY | typeof SUPER_KEY | null;
  core: boolean;
  /** Combinaisons concernées en plus du filtre core/étendu (ex. mode salle : 820 et 1180 px). */
  only?: (c: Combo) => boolean;
  /** Ouvre l'écran et l'amène dans l'état à vérifier (attente « prête » faite ensuite par l'appelant). */
  open: (page: Page) => Promise<void>;
}

/** Écrans « étendus » : en français partout, dans les autres langues à 390 px (clair et confort). */
export const extendedCombo = (c: Combo): boolean => c.locale === 'fr' || (c.width === 390 && (c.theme === 'light' || c.comfort));

const gymWidths = (c: Combo) => c.width === 820 || c.width === 1180;

async function openGymMode(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('fitwebapp.gymMode', 'on'));
  await page.goto('/entrainement/seance');
  await expect(page.getByTestId('gym-mode')).toBeVisible({ timeout: 15_000 });
}

export const SCREENS: Screen[] = [
  { id: 'aujourdhui', account: USER_KEY, core: true, open: async (p) => void (await p.goto('/')) },
  {
    id: 'journal',
    account: USER_KEY,
    core: true,
    open: async (p) => {
      await p.goto('/journal');
      await expect(p.getByTestId('journal-meals')).toBeVisible();
    },
  },
  {
    id: 'ajout-aliment',
    account: USER_KEY,
    core: true,
    open: async (p) => {
      await p.goto('/journal/ajouter?repas=lunch');
      await p.getByTestId('food-search-input').fill('pomme');
      await expect(p.getByTestId('food-result').first()).toBeVisible({ timeout: 15_000 });
    },
  },
  {
    id: 'seance',
    account: USER_KEY,
    core: true,
    only: (c) => !gymWidths(c),
    open: async (p) => {
      await p.addInitScript(() => localStorage.setItem('fitwebapp.gymMode', 'off'));
      await p.goto('/entrainement/seance');
      await expect(p.getByTestId('session-exercise').first()).toBeVisible({ timeout: 15_000 });
    },
  },
  { id: 'mode-salle', account: USER_KEY, core: true, only: gymWidths, open: openGymMode },
  {
    id: 'preferences',
    account: USER_KEY,
    core: true,
    open: async (p) => {
      await p.goto('/profil/preferences');
      await expect(p.getByTestId('preferences-page')).toBeVisible();
    },
  },
  {
    id: 'connexion',
    account: null,
    core: true,
    open: async (p) => {
      await p.goto('/connexion');
      await expect(p.getByTestId('login-use-password').or(p.getByTestId('login-username'))).toBeVisible();
    },
  },
  {
    id: 'progres',
    account: USER_KEY,
    core: false,
    open: async (p) => void (await p.goto('/progres')),
  },
  { id: 'profil', account: USER_KEY, core: false, open: async (p) => void (await p.goto('/profil')) },
  {
    id: 'soutenir',
    account: USER_KEY,
    core: false,
    open: async (p) => {
      await p.goto('/soutenir');
      await expect(p.getByTestId('support-page')).toBeVisible();
    },
  },
  { id: 'inscription', account: null, core: false, open: async (p) => void (await p.goto('/inscription')) },
  { id: 'batch', account: USER_KEY, core: false, open: async (p) => void (await p.goto('/nutrition/batch')) },
  {
    id: 'batch-bibliotheque',
    account: USER_KEY,
    core: false,
    open: async (p) => void (await p.goto('/nutrition/batch/bibliotheque')),
  },
  {
    id: 'superadmin',
    account: SUPER_KEY,
    core: false,
    open: async (p) => {
      freshReauth(loadAccount(SUPER_KEY)!.username);
      await p.goto('/superadmin');
      await expect(p.getByTestId('sa-dashboard')).toBeVisible({ timeout: 15_000 });
    },
  },
];

export const screensFor = (c: Combo): Screen[] =>
  SCREENS.filter((s) => (s.core || extendedCombo(c)) && (s.only ? s.only(c) : true));
