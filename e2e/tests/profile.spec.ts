import { expect, test } from '@playwright/test';
import { birthDateForAge, daysAgoISO, digitsOnly, login, PASSWORD } from './helpers';

/**
 * Phase 2 : onboarding, objectifs, pesées, mensurations, objectifs manuels.
 * Les tests s'enchaînent sur la même base (workers: 1) : l'ordre compte.
 */
test.describe.configure({ mode: 'serial' });

test.describe('Profil et suivi corporel', () => {
  test('onboarding complet via l’assistant : 2210 kcal pour le profil de référence', async ({ page }) => {
    await page.goto('/connexion');
    await page.getByTestId('login-password').fill(PASSWORD);
    await page.getByTestId('login-submit').click();
    const nav = page.getByRole('navigation', { name: 'Navigation principale' });
    await expect(page.getByTestId('onb-next').or(nav)).toBeVisible();
    // Premier lancement (base vierge) → assistant ; sinon on y retourne explicitement.
    if (!/\/bienvenue$/.test(page.url())) await page.goto('/bienvenue');

    // Étape 1 : validation en français puis saisie.
    await expect(page.getByText('Étape 1 sur 4')).toBeVisible();
    await page.getByTestId('onb-next').click();
    await expect(page.getByText('Choisissez votre sexe (utilisé pour le calcul du métabolisme).')).toBeVisible();
    await expect(page.getByText('Indiquez votre date de naissance.')).toBeVisible();
    await page.getByTestId('onb-sex-male').click();
    await page.getByTestId('onb-birthdate').fill(birthDateForAge(30));
    await page.getByTestId('onb-next').click();

    // Étape 2 : gabarit (clavier numérique / décimal).
    await expect(page.getByText('Étape 2 sur 4')).toBeVisible();
    await expect(page.getByTestId('onb-height')).toHaveAttribute('inputmode', 'numeric');
    await expect(page.getByTestId('onb-weight')).toHaveAttribute('inputmode', 'decimal');
    await page.getByTestId('onb-height').fill('180');
    await page.getByTestId('onb-weight').fill('80');
    await page.getByTestId('onb-next').click();

    // Étape 3 : activité.
    await expect(page.getByText('Étape 3 sur 4')).toBeVisible();
    await page.getByTestId('onb-activity-moderate').click();
    await page.getByTestId('onb-next').click();

    // Étape 4 : objectif + rythme.
    await expect(page.getByText('Étape 4 sur 4')).toBeVisible();
    await page.getByTestId('onb-goal-lose').click();
    await page.getByTestId('onb-rate-0.5').click();
    await page.getByTestId('onb-next').click();

    // Récapitulatif : 2210 kcal (format fr-CH : « 2 210 » avec espace fine), BMR 1780, TDEE 2759.
    await expect(page.getByText('Récapitulatif')).toBeVisible();
    const kcal = page.getByTestId('onb-summary-kcal');
    await expect(kcal).toBeVisible();
    expect(digitsOnly(await kcal.textContent())).toBe('2210');
    await expect(page.getByText('Métabolisme de base')).toBeVisible();
    await expect(page.getByText(/30 ans/)).toBeVisible();

    await page.getByTestId('onb-finish').click();
    await expect(page).toHaveURL(/\/$/);
    await expect(nav).toBeVisible();
    expect(digitsOnly(await page.getByTestId('targets-kcal').textContent())).toBe('2210');
    // Le poids saisi est devenu la pesée du jour.
    await expect(page.getByTestId('today-weight')).toHaveText('80');

    const me = await page.request.get('/api/auth/me');
    expect(await me.json()).toEqual({ authenticated: true, onboarded: true });
  });

  test('pesées : saisie décimale « 79,4 », remplacement du jour, variation sur 7 jours', async ({ page }) => {
    await login(page);

    // Pesée du jour depuis Aujourd'hui (remplace celle de l'onboarding).
    await page.getByTestId('today-weight-add').click();
    const sheet = page.getByRole('dialog', { name: 'Ajouter une pesée' });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByText(/Remplacera la pesée du/)).toBeVisible();
    await sheet.getByTestId('weight-input').fill('79,4');
    await sheet.getByTestId('weight-save').click();
    await expect(sheet).toBeHidden();
    await expect(page.getByTestId('today-weight')).toHaveText('79,4');

    // Pesée d'il y a 7 jours depuis Progrès.
    await page.getByTestId('nav-progress').click();
    await expect(page.getByTestId('weight-latest')).toHaveText('79,4');
    await page.getByTestId('weight-add').click();
    await expect(sheet).toBeVisible();
    await sheet.getByTestId('weight-input').fill('80,6');
    await sheet.getByTestId('weight-date').fill(daysAgoISO(7));
    await sheet.getByTestId('weight-note').fill('avant les vacances');
    await sheet.getByTestId('weight-save').click();
    await expect(sheet).toBeHidden();

    // Le dernier poids reste celui du jour ; variation 7 jours = 79,4 − 80,6.
    await expect(page.getByTestId('weight-latest')).toHaveText('79,4');
    await expect(page.getByTestId('weight-delta-7')).toHaveText('−1,2 kg');
    const list = page.getByTestId('weight-list');
    await expect(list.getByRole('listitem')).toHaveCount(2);
    await expect(list.getByRole('listitem').first()).toContainText("Aujourd'hui");
    await expect(list.getByRole('listitem').first()).toContainText('79,4');
    await expect(list.getByText('avant les vacances')).toBeVisible();
    await expect(page.getByRole('img', { name: 'Graphique de l’évolution du poids' })).toBeVisible();

    // Contrat : tableau nu trié par date croissante.
    const weights = (await (await page.request.get('/api/weights')).json()) as Array<{ date: string; weight_kg: number }>;
    expect(weights.map((w) => w.weight_kg)).toEqual([80.6, 79.4]);
  });

  test('mensurations : saisie et affichage', async ({ page }) => {
    await login(page);
    await page.goto('/progres');
    await page.getByTestId('progress-tab-mensurations').click();
    await expect(page.getByText('Aucune mensuration')).toBeVisible();

    await page.getByTestId('measure-add').click();
    const sheet = page.getByRole('dialog', { name: 'Mensurations' });
    // Enregistrer sans valeur → message en français.
    await sheet.getByTestId('measure-save').click();
    await expect(sheet.getByText('Saisissez au moins une mesure.')).toBeVisible();
    await expect(sheet.getByTestId('measure-waist_cm')).toHaveAttribute('inputmode', 'decimal');
    await sheet.getByTestId('measure-waist_cm').fill('88,5');
    await sheet.getByTestId('measure-body_fat_pct').fill('18');
    await sheet.getByTestId('measure-save').click();
    await expect(sheet).toBeHidden();

    await expect(page.getByTestId('measure-latest')).toHaveText('88,5');
    const list = page.getByTestId('measure-list');
    await expect(list).toContainText('Tour de taille 88,5 cm');
    await expect(list).toContainText('Masse grasse 18 %');

    await page.reload();
    await expect(page).toHaveURL(/onglet=mensurations/);
    await expect(page.getByTestId('measure-list')).toContainText('Tour de taille 88,5 cm');
  });

  test('objectifs manuels : enregistrement et persistance après rechargement', async ({ page }) => {
    await login(page);
    await page.getByTestId('nav-profile').click();
    await page.getByTestId('profile-edit').click();
    await expect(page).toHaveURL(/\/profil\/objectifs$/);
    await expect(page.getByTestId('profile-targets-kcal')).toBeVisible();

    await page.getByTestId('targets-mode-manual').click();
    // Pré-rempli avec les valeurs calculées.
    await expect(page.getByTestId('manual-kcal')).not.toHaveValue('');
    await page.getByTestId('manual-kcal').fill('2000');
    await page.getByTestId('manual-protein_g').fill('150');
    await page.getByTestId('manual-carbs_g').fill('200');
    await page.getByTestId('manual-fat_g').fill('70');
    await expect(page.getByTestId('manual-pct-protein_g')).toHaveText(/30\s%/);
    await page.getByTestId('profile-save').click();

    await expect(page).toHaveURL(/\/profil$/);
    await expect(page.getByText('Objectifs manuels')).toBeVisible();

    await page.goto('/profil/objectifs');
    await page.reload();
    await expect(page.getByTestId('targets-mode-manual')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('manual-kcal')).toHaveValue('2000');
    await expect(page.getByTestId('manual-protein_g')).toHaveValue('150');
    await expect(page.getByTestId('manual-carbs_g')).toHaveValue('200');
    await expect(page.getByTestId('manual-fat_g')).toHaveValue('70');

    await page.getByTestId('nav-today').click();
    expect(digitsOnly(await page.getByTestId('targets-kcal').textContent())).toBe('2000');

    // Enregistrer le profil sans changer le poids ne crée pas de pesée en double.
    const weights = (await (await page.request.get('/api/weights')).json()) as unknown[];
    expect(weights).toHaveLength(2);
  });
});
