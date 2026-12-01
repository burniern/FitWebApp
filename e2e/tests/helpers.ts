import { expect, type APIRequestContext, type Page } from '@playwright/test';
import type { ProfileInput } from '../../shared/types';

export const PASSWORD = 'e2e-secret';

/** Profil de référence : homme, 30 ans, 180 cm, 80 kg, modérément actif, perte 0,5 kg/sem → 2210 kcal. */
export const REFERENCE_PROFILE: Omit<ProfileInput, 'birth_date'> = {
  sex: 'male',
  height_cm: 180,
  weight_kg: 80,
  activity_level: 'moderate',
  goal: 'lose',
  weekly_rate_kg: 0.5,
  targets_mode: 'auto',
};

/** Date 'YYYY-MM-DD' en heure locale (Europe/Zurich dans les E2E). */
export function localISO(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Date du jour décalée de `days` jours (heure locale). */
export function daysAgoISO(days: number, now = new Date()): string {
  const d = new Date(now);
  d.setDate(d.getDate() - days);
  return localISO(d);
}

/** Date de naissance donnant exactement `age` ans aujourd'hui (anniversaire passé depuis ~2 mois). */
export function birthDateForAge(age: number, now = new Date()): string {
  const d = new Date(now);
  d.setMonth(d.getMonth() - 2);
  d.setFullYear(d.getFullYear() - age);
  return localISO(d);
}

/** Supprime les séparateurs de milliers (espace fine, espace insécable, apostrophe) : « 2 210 » → « 2210 ». */
export const digitsOnly = (s: string | null): string => (s ?? '').replace(/[\s  '’]/g, '');

/** Onboarding via l'API (rapide, pour les tests qui n'en vérifient pas l'écran). */
export async function completeOnboardingApi(request: APIRequestContext): Promise<void> {
  const res = await request.put('/api/profile', { data: { ...REFERENCE_PROFILE, birth_date: birthDateForAge(30) } });
  expect(res.status()).toBe(200);
}

/** Onboarding complet via l'assistant (page /bienvenue). Termine sur l'accueil. */
export async function completeOnboarding(page: Page): Promise<void> {
  if (!/\/bienvenue$/.test(page.url())) await page.goto('/bienvenue');
  await page.getByTestId('onb-sex-male').click();
  await page.getByTestId('onb-birthdate').fill(birthDateForAge(30));
  await page.getByTestId('onb-next').click();
  await page.getByTestId('onb-height').fill('180');
  await page.getByTestId('onb-weight').fill('80');
  await page.getByTestId('onb-next').click();
  await page.getByTestId('onb-activity-moderate').click();
  await page.getByTestId('onb-next').click();
  await page.getByTestId('onb-goal-lose').click();
  await page.getByTestId('onb-rate-0.5').click();
  await page.getByTestId('onb-next').click();
  await expect(page.getByTestId('onb-summary-kcal')).toBeVisible();
  await page.getByTestId('onb-finish').click();
  await expect(page).toHaveURL(/\/$/);
}

/**
 * Connexion via le formulaire. Si le profil n'est pas encore configuré (redirection vers /bienvenue),
 * l'onboarding est fait via l'API puis on revient à l'accueil.
 */
export async function login(page: Page): Promise<void> {
  await page.goto('/connexion');
  await page.getByTestId('login-password').fill(PASSWORD);
  await page.getByTestId('login-submit').click();
  const nav = page.getByRole('navigation', { name: 'Navigation principale' });
  const welcome = page.getByTestId('onb-next');
  await expect(welcome.or(nav)).toBeVisible();
  if (await welcome.isVisible()) {
    await expect(page).toHaveURL(/\/bienvenue$/);
    await completeOnboardingApi(page.request);
    await page.goto('/');
  }
  await expect(nav).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
}
