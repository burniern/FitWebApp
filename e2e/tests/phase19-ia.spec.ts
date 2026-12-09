import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { devices, expect, test, type Browser, type BrowserContextOptions, type Page } from '@playwright/test';
import { apiLogin, baseUrl, completeOnboardingApi, createAccountViaApi, CSRF_HEADERS, localISO } from './helpers';

/**
 * Phase 19 — mémoire des corrections photo, avec une IA SIMULÉE (projet « ia » : faux service Anthropic local,
 * scripts/fake-anthropic.mjs ; aucun appel au service réel). L'utilisateur corrige un aliment proposé ; à la photo
 * suivante, le serveur applique la correction (sans nouvel appel à l'IA), badge « corrigé d'après vos habitudes »
 * annulable ; la mémoire est visible et supprimable dans le profil.
 */
const DIR = process.env.P19_SCREENS_DIR ?? null;
const IPHONE: BrowserContextOptions = { ...devices['iPhone 14'], deviceScaleFactor: 2 };
const PC: BrowserContextOptions = { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 };

/** PNG valide (8 × 8, uni) construit à la volée : décodable par le navigateur pour la compression. */
function tinyPng(): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const w = 8;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(w, 4);
  ihdr[8] = 8; // profondeur
  ihdr[9] = 2; // RVB
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, 0xc8)]);
  const raw = Buffer.concat(Array.from({ length: w }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

async function snap(page: Page, name: string): Promise<void> {
  if (!DIR) return;
  mkdirSync(DIR, { recursive: true });
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(500);
  for (const b of await page.getByTestId('toast-dismiss').all()) await b.click().catch(() => undefined);
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(DIR, `${name}.png`) });
}

async function openAs(browser: Browser, cookie: string, device: BrowserContextOptions): Promise<Page> {
  const ctx = await browser.newContext({ ...device, baseURL: baseUrl(), colorScheme: 'light', locale: 'fr-CH', timezoneId: 'Europe/Zurich' });
  await ctx.addCookies([{ name: 'fw_session', value: cookie, url: baseUrl(), httpOnly: true, sameSite: 'Lax' }]);
  return ctx.newPage();
}

async function analyze(page: Page): Promise<void> {
  await page.goto(`/journal/ajouter?date=${localISO(new Date())}&repas=dinner`);
  await page.getByTestId('add-tab-photo').click();
  await page.getByTestId('photo-input').setInputFiles({ name: 'repas.png', mimeType: 'image/png', buffer: tinyPng() });
  await expect(page.getByTestId('photo-item')).toHaveCount(2, { timeout: 15_000 });
}

test('photo : une correction mémorisée est appliquée à la photo suivante (IA simulée)', async ({ browser }) => {
  test.setTimeout(120_000);
  const probe = await browser.newContext({ baseURL: baseUrl() });
  expect(((await (await probe.request.get('/api/health')).json()) as { aiEnabled: boolean }).aiEnabled).toBe(true);
  await probe.close();

  const account = await createAccountViaApi({ prefix: 'photo' });
  const setup = await browser.newContext({ baseURL: baseUrl() });
  await apiLogin(setup.request, account);
  await completeOnboardingApi(setup.request);
  await setup.request.put('/api/account/preferences', { headers: CSRF_HEADERS, data: { theme: 'light', comfort: false, locale: 'fr', region: 'CH' } });
  const cookie = (await setup.cookies(baseUrl())).find((c) => c.name === 'fw_session')!.value;
  await setup.close();

  const page = await openAs(browser, cookie, IPHONE);

  // 1. Première photo : proposition brute de l'IA, corrigée par l'utilisateur (libellé et quantité).
  await analyze(page);
  const first = page.getByTestId('photo-item').first();
  await expect(first.getByTestId('photo-item-name')).toHaveValue('Riz blanc cuit');
  await expect(page.getByTestId('photo-item-memory')).toHaveCount(0);
  await first.getByTestId('photo-item-name').fill('Riz complet cuit');
  await first.getByTestId('photo-item-qty').fill('150');
  await page.getByTestId('photo-submit').click();
  await expect(page).toHaveURL(/\/journal/);
  await expect.poll(async () => ((await (await page.request.get('/api/photo-memory')).json()) as unknown[]).length).toBe(1);

  // 2. Photo suivante : la correction est appliquée côté serveur, badge annulable.
  await analyze(page);
  const again = page.getByTestId('photo-item').first();
  await expect(again.getByTestId('photo-item-name')).toHaveValue('Riz complet cuit');
  await expect(again.getByTestId('photo-item-qty')).toHaveValue('150');
  await expect(again.getByTestId('photo-item-memory')).toContainText('Corrigé d’après vos habitudes');
  await expect(page.getByTestId('photo-item').nth(1).getByTestId('photo-item-memory')).toHaveCount(0);
  await again.getByTestId('photo-item-memory').evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top - 260));
  await snap(page, '14-photo-memoire-iphone');
  if (DIR) {
    // Quota gratuit (3 analyses / semaine) : la vue PC réutilise cette analyse, fenêtre élargie à 1440 px.
    const mobile = page.viewportSize()!;
    await page.setViewportSize({ width: 1440, height: 900 });
    await snap(page, '15-photo-memoire-pc');
    await page.setViewportSize(mobile);
  }
  await again.getByTestId('photo-item-memory-undo').click();
  await expect(again.getByTestId('photo-item-name')).toHaveValue('Riz blanc cuit');
  await expect(again.getByTestId('photo-item-qty')).toHaveValue('180');

  if (DIR) {
    const pc = await openAs(browser, cookie, PC);
    await pc.goto('/profil/memoire-photo');
    await expect(pc.getByTestId('photo-memory-list')).toContainText('Riz complet cuit');
    await snap(pc, '16-memoire-profil-pc');
    await pc.context().close();
  }

  // 3. Profil › Corrections photo : consultation et suppression.
  await page.goto('/profil');
  await page.getByTestId('profile-photo-memory').click();
  await expect(page.getByTestId('photo-memory-list')).toContainText('Riz blanc cuit → Riz complet cuit');
  await snap(page, '17-memoire-profil-iphone');
  await page.getByTestId('photo-memory-delete').first().click();
  await expect(page.getByText('Aucune correction retenue')).toBeVisible();
  await page.context().close();
});
