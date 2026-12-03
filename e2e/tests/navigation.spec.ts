import { expect, test, type Page } from '@playwright/test';
import { login } from './helpers';

/**
 * Phase 12 : coquille responsive (docs/LANCEMENT_PUBLIC.md) — barre basse (iPhone, < 640 px), rail (tablette
 * 820 × 1180) ou barre latérale (bureau 1440 × 900) selon la largeur ; navigation à la souris / au doigt et au
 * clavier (lien d'évitement, `aria-current`). Exécutée par les projets « iphone », « iphone-webkit », « tablette »
 * et « bureau » (voir playwright.config.ts).
 */

type Layout = 'mobile' | 'tablet' | 'desktop';

function expectedLayout(page: Page): Layout {
  const width = page.viewportSize()!.width;
  return width >= 1024 ? 'desktop' : width >= 640 ? 'tablet' : 'mobile';
}

const NAV_ID: Record<Layout, string> = { mobile: 'bottom-nav', tablet: 'nav-rail', desktop: 'nav-sidebar' };

const SECTIONS = [
  { id: 'nav-journal', path: /\/journal$/, heading: 'Journal' },
  { id: 'nav-training', path: /\/entrainement$/, heading: 'Entraînement' },
  { id: 'nav-progress', path: /\/progres$/, heading: 'Progrès' },
  { id: 'nav-profile', path: /\/profil$/, heading: 'Profil' },
  { id: 'nav-today', path: /\/$/, heading: "Aujourd'hui" },
];

test.beforeEach(async ({ page }) => {
  await login(page);
});

test('une seule navigation adaptée à la largeur, sans recouvrir le contenu', async ({ page }) => {
  const layout = expectedLayout(page);
  await expect(page.getByTestId('app-shell')).toHaveAttribute('data-layout', layout);
  for (const [l, id] of Object.entries(NAV_ID)) {
    await expect(page.getByTestId(id)).toHaveCount(l === layout ? 1 : 0);
  }
  const nav = page.getByTestId(NAV_ID[layout]);
  await expect(nav).toBeVisible();
  const navBox = (await nav.boundingBox())!;
  const main = (await page.locator('main#contenu').boundingBox())!;
  const viewport = page.viewportSize()!;
  if (layout === 'mobile') {
    // Barre basse sur toute la largeur, en bas de l'écran.
    expect(navBox.width).toBeCloseTo(viewport.width, 0);
    expect(navBox.y + navBox.height).toBeCloseTo(viewport.height, 0);
  } else {
    // Rail (80 px) ou barre latérale (240 px) à gauche, contenu à droite de la navigation.
    expect(navBox.x).toBe(0);
    expect(navBox.width).toBe(layout === 'tablet' ? 80 : 240);
    expect(navBox.height).toBeCloseTo(viewport.height, 0);
    expect(main.x).toBeGreaterThanOrEqual(navBox.width);
  }
  // Sous-sections du profil : barre latérale seulement.
  await expect(page.getByTestId('nav-sub-preferences')).toHaveCount(layout === 'desktop' ? 1 : 0);
});

test('navigation dans les 5 sections : URL, titre, aria-current', async ({ page }) => {
  for (const s of SECTIONS) {
    await page.getByTestId(s.id).click();
    await expect(page).toHaveURL(s.path);
    await expect(page.getByRole('heading', { level: 1, name: s.heading })).toBeVisible();
    await expect(page.getByTestId(s.id)).toHaveAttribute('aria-current', 'page');
    // Les autres sections ne sont pas marquées comme courantes.
    for (const other of SECTIONS.filter((o) => o.id !== s.id)) {
      await expect(page.getByTestId(other.id)).not.toHaveAttribute('aria-current', 'page');
    }
  }
});

test('clavier : lien d’évitement vers le contenu, puis onglets de navigation atteignables et activables', async ({ page, browserName }) => {
  // Safari ne donne pas le focus aux liens avec Tab par défaut (réglage « Option + Tab ») : Chromium seulement.
  test.skip(browserName === 'webkit', 'Tab ne parcourt pas les liens sous WebKit sans réglage du système');
  // Page fraîchement chargée : le focus part du début du document.
  await page.goto('/progres');
  await expect(page.getByRole('heading', { level: 1, name: 'Progrès' })).toBeVisible();
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Aller au contenu' });
  await expect(skip).toBeFocused();
  await expect(skip).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#contenu$/);
  await expect(page.locator('main#contenu')).toBeFocused();

  // Retour en haut : la navigation suit le lien d'évitement dans l'ordre de tabulation.
  await page.goto('/');
  await expect(page.getByTestId('dash-add-meal')).toBeVisible();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const journal = page.getByTestId('nav-journal');
  let reached = false;
  for (let i = 0; i < 40 && !reached; i++) {
    await page.keyboard.press('Tab');
    reached = await journal.evaluate((el) => el === document.activeElement);
  }
  expect(reached).toBe(true);
  // Focus visible (double anneau via box-shadow, voir styles.css).
  const ring = await journal.evaluate((el) => getComputedStyle(el).boxShadow);
  expect(ring).not.toBe('none');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/journal$/);
  await expect(journal).toHaveAttribute('aria-current', 'page');
});

test('bureau : sous-sections du profil dans la barre latérale', async ({ page }) => {
  test.skip(expectedLayout(page) !== 'desktop', 'barre latérale : bureau seulement');
  await page.getByTestId('nav-sub-preferences').click();
  await expect(page).toHaveURL(/\/profil\/preferences$/);
  await expect(page.getByTestId('preferences-page')).toBeVisible();
  await expect(page.getByTestId('nav-sub-preferences')).toHaveAttribute('aria-current', 'page');
  await page.getByTestId('nav-sub-security').click();
  await expect(page).toHaveURL(/\/profil\/securite$/);
  // Utilisateur ordinaire : pas d'entrée Administration.
  await expect(page.getByTestId('nav-sub-admin')).toHaveCount(0);
});
