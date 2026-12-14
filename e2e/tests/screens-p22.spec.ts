import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { devices, expect, test, type Browser, type BrowserContextOptions, type Page } from '@playwright/test';
import type { FriendsOverview, SharesOverview, SocialGroup } from '../../shared/types';
import { apiLogin, baseUrl, completeOnboardingApi, createAccountViaApi, CSRF_HEADERS } from './helpers';

/**
 * Captures de la phase 22 « Social et accessibilité » sur iPhone 14 et PC 1440 px, thème clair, deviceScaleFactor 2 :
 * amis, profil d'un ami, groupe, défi, partages, vue coach, saisie vocale, liste de courses (écran et impression),
 * visite guidée, régularité, barre basse à 200 %. Exécutée seulement si P22_SCREENS_DIR est défini (hors CI).
 */
const DIR = process.env.P22_SCREENS_DIR ?? null;
test.skip(!DIR, 'Captures uniquement avec P22_SCREENS_DIR.');
test.setTimeout(400_000);

const IPHONE: BrowserContextOptions = { ...devices['iPhone 14'], deviceScaleFactor: 2 };
const PC: BrowserContextOptions = { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 };

async function snap(page: Page, name: string, fullPage = false): Promise<void> {
  await page.waitForLoadState('networkidle');
  await expect(page.getByText('L’application est prête à fonctionner hors ligne.')).toBeHidden({ timeout: 10_000 });
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(DIR!, `${name}.png`), fullPage });
}

interface Member {
  cookie: string;
  pseudo: string;
}

async function member(browser: Browser, prefix: string, pseudo: string): Promise<Member & { request: import('@playwright/test').APIRequestContext; close: () => Promise<void> }> {
  const acc = await createAccountViaApi({ prefix, displayName: pseudo });
  const ctx = await browser.newContext({ baseURL: baseUrl() });
  await apiLogin(ctx.request, acc);
  await completeOnboardingApi(ctx.request);
  const r = await ctx.request.put('/api/social/profile', { headers: CSRF_HEADERS, data: { pseudo } });
  expect(r.status(), await r.text()).toBe(200);
  const cookie = (await ctx.cookies(baseUrl())).find((c) => c.name === 'fw_session')!.value;
  return { cookie, pseudo, request: ctx.request, close: () => ctx.close() };
}

async function open(browser: Browser, device: BrowserContextOptions, cookie: string): Promise<Page> {
  const ctx = await browser.newContext({ ...device, baseURL: baseUrl(), colorScheme: 'light', locale: 'fr-CH', timezoneId: 'Europe/Zurich' });
  await ctx.addCookies([{ name: 'fw_session', value: cookie, url: baseUrl(), httpOnly: true, sameSite: 'Lax' }]);
  const page = await ctx.newPage();
  const res = await page.request.put('/api/account/preferences', {
    headers: CSRF_HEADERS,
    data: { theme: 'light', comfort: false, locale: 'fr', region: 'CH', unit_system: 'metric' },
  });
  expect(res.status()).toBeLessThan(300);
  return page;
}

test('captures phase 22 : social et accessibilité (iPhone et PC)', async ({ browser }) => {
  mkdirSync(DIR!, { recursive: true });
  for (const [label, device] of [['iphone', IPHONE], ['pc', PC]] as const) {
    const sfx = randomUUID().slice(0, 4);
    const julie = await member(browser, `p22a${label}`, `Julie_${sfx}`);
    const marc = await member(browser, `p22b${label}`, `Marc.${sfx}`);
    const coach = await member(browser, `p22c${label}`, `CoachLea${sfx}`);
    // Amitiés : Julie ↔ Marc, Julie ↔ coach ; demande en attente de Marc vers le coach (vue côté coach).
    const idOf = async (req: typeof julie.request, p: string) =>
      ((await (await req.post('/api/social/search', { headers: CSRF_HEADERS, data: { pseudo: p } })).json()) as { result: { public_id: string } }).result.public_id;
    for (const other of [marc, coach]) {
      await other.request.post('/api/social/requests', { headers: CSRF_HEADERS, data: { public_id: await idOf(other.request, julie.pseudo) } });
    }
    const inc = (await (await julie.request.get('/api/social/friends')).json()) as FriendsOverview;
    for (const r of inc.incoming) await julie.request.post(`/api/social/requests/${r.id}/accept`, { headers: CSRF_HEADERS });
    // Activité de Marc (visible par Julie : nom, date, durée).
    const started = new Date(Date.now() - 26 * 3600_000).toISOString();
    await marc.request.put(`/api/cardio/${randomUUID()}`, { headers: CSRF_HEADERS, data: { activity: 'run', started_at: started, duration_s: 2400, distance_m: 6000, notes: null } });
    await julie.request.put(`/api/cardio/${randomUUID()}`, { headers: CSRF_HEADERS, data: { activity: 'walk', started_at: started, duration_s: 3000, distance_m: 4000, notes: null } });
    // Groupe et défi.
    const group = (await (await julie.request.post('/api/social/groups', { headers: CSRF_HEADERS, data: { name: 'Les marcheurs du lac' } })).json()) as SocialGroup;
    await julie.request.post(`/api/social/groups/${group.id}/invites`, { headers: CSRF_HEADERS, data: { public_id: await idOf(julie.request, marc.pseudo) } });
    const gi = (await (await marc.request.get('/api/social/group-invites')).json()) as Array<{ id: number }>;
    await marc.request.post(`/api/social/group-invites/${gi[0]!.id}/accept`, { headers: CSRF_HEADERS });
    const start = new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10);
    const end = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
    const ch = (await (
      await julie.request.post('/api/social/challenges', {
        headers: CSRF_HEADERS,
        data: { title: 'Bouger en décembre', metric: 'active_days', target: 15, start_date: start, end_date: end, leaderboard: true, group_id: group.id },
      })
    ).json()) as { id: number };
    await marc.request.post(`/api/social/challenges/${ch.id}/join`, { headers: CSRF_HEADERS });
    // Partage avec le coach (poids + entraînement), accepté et consulté.
    for (let i = 0; i < 5; i++) {
      const d = new Date(Date.now() - i * 3 * 86_400_000).toISOString().slice(0, 10);
      await julie.request.post('/api/weights', { headers: CSRF_HEADERS, data: { date: d, weight_kg: 68.4 - i * 0.3 } });
    }
    await julie.request.post('/api/shares', {
      headers: CSRF_HEADERS,
      data: { friend: await idOf(julie.request, coach.pseudo), categories: ['weight', 'training'], expires_on: end },
    });
    const received = (await (await coach.request.get('/api/shares')).json()) as SharesOverview;
    await coach.request.post(`/api/shares/${received.received[0]!.id}/accept`, { headers: CSRF_HEADERS });
    await coach.request.get(`/api/shared/${received.received[0]!.id}/weight`);
    // Liste de courses.
    for (const [lbl, q, u] of [['Flocons d’avoine', 500, 'g'], ['Pommes', 6, 'piece'], ['Lait', 1.5, 'l'], ['Yogourt nature', 4, 'piece'], ['Épinards', 300, 'g']] as const) {
      await julie.request.post('/api/shopping/items', { headers: CSRF_HEADERS, data: { label: lbl, quantity: q, unit: u } });
    }

    const page = await open(browser, device, julie.cookie);
    await page.goto('/profil/amis');
    await expect(page.getByTestId(`friend-${marc.pseudo}`)).toBeVisible();
    await snap(page, `${label}-amis`, true);
    await page.getByTestId(`friend-${marc.pseudo}`).click();
    await expect(page.getByTestId('person-activities')).toContainText('Course à pied');
    await snap(page, `${label}-ami-activite`);
    await page.goto(`/profil/groupes/${group.id}`);
    await expect(page.getByTestId('group-members')).toBeVisible();
    await snap(page, `${label}-groupe`, true);
    await page.goto(`/profil/defis/${ch.id}`);
    await expect(page.getByTestId('challenge-participants')).toBeVisible();
    await snap(page, `${label}-defi`);
    await page.goto('/profil/defis/nouveau');
    await expect(page.getByTestId('challenge-title')).toBeVisible();
    await snap(page, `${label}-defi-nouveau`, true);
    await page.goto('/profil/partages');
    await page.getByTestId(`share-given-${coach.pseudo}`).getByTestId('share-views-toggle').click();
    await expect(page.getByTestId('share-views')).toContainText('Poids');
    await snap(page, `${label}-partages`, true);
    await page.goto('/saisie-vocale');
    await snap(page, `${label}-saisie-vocale-avertissement`);
    await page.getByTestId('voice-text').fill('150 grammes de riz au souper');
    await page.getByTestId('voice-analyse').click();
    await expect(page.getByTestId('voice-result-food')).toBeVisible();
    await snap(page, `${label}-saisie-vocale-resultat`, true);
    await page.goto('/profil/courses');
    await expect(page.getByTestId('shopping-item-Pommes')).toBeVisible();
    await snap(page, `${label}-liste-courses`, true);
    await page.emulateMedia({ media: 'print' });
    await snap(page, `${label}-liste-courses-impression`, true);
    await page.emulateMedia({ media: 'screen' });
    await page.goto('/progres?onglet=bilan');
    await expect(page.getByTestId('motivation-card')).toBeVisible();
    await page.getByTestId('motivation-card').scrollIntoViewIfNeeded();
    await snap(page, `${label}-regularite-badges`);
    await page.goto('/profil');
    await page.getByTestId('profile-tour').click();
    await expect(page.getByTestId('guided-tour')).toBeVisible();
    await snap(page, `${label}-visite-guidee`);
    await page.getByTestId('tour-skip').click();
    await page.context().close();

    // Vue coach (lecture seule).
    const cpage = await open(browser, device, coach.cookie);
    await cpage.goto(`/partage/${received.received[0]!.id}`);
    await cpage.getByTestId('shared-tab-weight').click();
    await expect(cpage.getByTestId('shared-weight')).toBeVisible();
    await snap(cpage, `${label}-vue-coach`, true);
    await cpage.context().close();

    if (label === 'iphone') {
      const zpage = await open(browser, device, julie.cookie);
      const cdp = await zpage.context().newCDPSession(zpage);
      await cdp.send('Page.enable');
      await cdp.send('Page.setFontSizes', { fontSizes: { standard: 32, fixed: 26 } });
      await zpage.goto('/profil');
      await expect(zpage.getByTestId('bottom-nav')).toHaveAttribute('data-compact', 'true');
      await snap(zpage, 'iphone-texte-200-barre-basse');
      await zpage.context().close();
    }
    for (const m of [julie, marc, coach]) await m.close();
  }
});
