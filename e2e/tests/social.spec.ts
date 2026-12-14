import { randomUUID } from 'node:crypto';
import { expect, test, type Browser, type Page } from '@playwright/test';
import type { FriendsOverview, SocialGroup } from '../../shared/types';
import { apiLogin, completeOnboarding, completeOnboardingApi, createAccountViaApi, CSRF_HEADERS, newIphoneContext, skipTour } from './helpers';

/**
 * Phase 22 « Social et accessibilité » (iPhone) : demande d'ami acceptée puis visibilité limitée, blocage,
 * groupe + défi, partage coach accordé puis révoqué, saisie vocale (texte analysé sans IA), liste de courses
 * imprimable, visite guidée, barre basse avec le texte à 200 %.
 */

const pseudo = (p: string) => `${p}${randomUUID().replace(/-/g, '').slice(0, 8)}`;

/** Compte neuf connecté dans son propre contexte « iPhone », profil rempli, pseudo choisi (facultatif). */
async function person(browser: Browser, name?: string): Promise<{ page: Page; pseudo: string | null; close: () => Promise<void> }> {
  const account = await createAccountViaApi({ prefix: 'soc' });
  const context = await newIphoneContext(browser);
  const page = await context.newPage();
  await apiLogin(page.request, account);
  await completeOnboardingApi(page.request);
  let chosen: string | null = null;
  if (name) {
    chosen = pseudo(name);
    const r = await page.request.put('/api/social/profile', { headers: CSRF_HEADERS, data: { pseudo: chosen } });
    expect(r.status(), await r.text()).toBe(200);
  }
  return { page, pseudo: chosen, close: () => context.close() };
}

async function publicIdOf(page: Page, who: string): Promise<string> {
  const r = await page.request.post('/api/social/search', { headers: CSRF_HEADERS, data: { pseudo: who } });
  const body = (await r.json()) as { result: { public_id: string } | null };
  expect(body.result, `pseudo ${who} trouvable`).not.toBeNull();
  return body.result!.public_id;
}

/** Amitié établie par l'API (demande puis acceptation). */
async function befriend(a: Page, b: Page, bPseudo: string): Promise<void> {
  const sent = await a.request.post('/api/social/requests', { headers: CSRF_HEADERS, data: { public_id: await publicIdOf(a, bPseudo) } });
  expect(sent.status()).toBe(201);
  const overview = (await (await b.request.get('/api/social/friends')).json()) as FriendsOverview;
  const accepted = await b.request.post(`/api/social/requests/${overview.incoming[0]!.id}/accept`, { headers: CSRF_HEADERS });
  expect(accepted.status()).toBe(200);
}

test('demande d’ami acceptée, visibilité limitée aux séances, puis blocage', async ({ browser }) => {
  const alice = await person(browser);
  const bob = await person(browser, 'Bob');
  try {
    const a = alice.page;
    // Pseudo choisi dans l'interface.
    await a.goto('/profil/amis');
    const mine = pseudo('Ali');
    await a.getByTestId('pseudo-input').fill(mine);
    await a.getByTestId('pseudo-save').click();
    await expect(a.getByTestId('friend-search-input')).toBeVisible();

    // Recherche par préfixe : rien (aucune énumération) ; pseudo exact : une personne.
    await a.getByTestId('friend-search-input').fill(bob.pseudo!.slice(0, 5));
    await a.getByTestId('friend-search-submit').click();
    await expect(a.getByTestId('friend-search-none')).toBeVisible();
    await a.getByTestId('friend-search-input').fill(bob.pseudo!.toLowerCase());
    await a.getByTestId('friend-search-submit').click();
    await expect(a.getByTestId('friend-search-result')).toContainText(bob.pseudo!);
    await a.getByTestId('friend-request-send').click();
    await expect(a.getByTestId('friend-search-result')).toContainText('Demande envoyée');

    // Bob accepte dans l'interface.
    const b = bob.page;
    await b.goto('/profil/amis');
    await b.getByTestId(`incoming-${mine}`).getByTestId('request-accept').click();
    await expect(b.getByTestId(`friend-${mine}`)).toBeVisible();

    // Bob : une séance de cardio terminée (avec note privée) et une pesée.
    const started = new Date(Date.now() - 3 * 3600_000).toISOString();
    const cardio = await b.request.put(`/api/cardio/${randomUUID()}`, {
      headers: CSRF_HEADERS,
      data: { activity: 'run', started_at: started, duration_s: 1800, distance_m: 5000, notes: 'NOTE-PRIVEE' },
    });
    expect(cardio.status(), await cardio.text()).toBe(200);

    // Alice voit la séance (activité, date, durée) mais jamais le poids, la distance ni la note.
    await a.goto('/profil/amis');
    await a.getByTestId(`friend-${bob.pseudo}`).click();
    const activities = a.getByTestId('person-activities');
    await expect(activities).toContainText('Course à pied');
    await expect(activities).toContainText('30 min');
    await expect(a.locator('main')).not.toContainText('NOTE-PRIVEE');
    await expect(a.locator('main')).not.toContainText('5 km');
    await expect(a.locator('main')).not.toContainText('kg');

    // Alice bloque Bob : plus d'amitié, Bob ne la trouve plus et ne voit plus rien d'elle.
    await a.getByTestId('person-block').click();
    await a.getByTestId('confirm-delete').click();
    await expect(a).toHaveURL(/\/profil\/amis$/);
    await expect(a.getByTestId('friend-blocked')).toContainText(bob.pseudo!);
    await b.goto('/profil/amis');
    await b.getByTestId('friend-search-input').fill(mine);
    await b.getByTestId('friend-search-submit').click();
    await expect(b.getByTestId('friend-search-none')).toBeVisible();
    await expect(b.getByTestId('friend-list')).toContainText('Pas encore d’ami');
    const aliceId = (await (await a.request.get('/api/social/friends')).json()) as FriendsOverview;
    expect(aliceId.friends).toEqual([]);
  } finally {
    await alice.close();
    await bob.close();
  }
});

test('groupe entre amis et défi sans classement', async ({ browser }) => {
  const alice = await person(browser, 'Ali');
  const bob = await person(browser, 'Bob');
  try {
    const a = alice.page;
    const b = bob.page;
    await befriend(a, b, bob.pseudo!);

    await a.goto('/profil/groupes');
    await a.getByTestId('group-name').fill('Course du jeudi');
    await a.getByTestId('group-create').click();
    await expect(a).toHaveURL(/\/profil\/groupes\/\d+$/);
    const groupId = Number(a.url().split('/').pop());
    await a.getByTestId(`group-invite-${bob.pseudo}`).click();
    await expect(a.getByTestId('group-members')).toContainText('Invité');

    await b.goto('/profil/groupes');
    await b.getByTestId('group-invite-accept').click();
    await expect(b.getByTestId('group-Course du jeudi')).toBeVisible();

    // Défi de groupe, classement désactivé.
    await a.goto(`/profil/defis/nouveau?groupe=${groupId}`);
    await a.getByTestId('challenge-title').fill('Bouger en décembre');
    await a.getByTestId('challenge-metric-active_days').check();
    await a.getByTestId('challenge-target').fill('10');
    await a.getByTestId('challenge-leaderboard').click();
    await a.getByTestId('challenge-create').click();
    await expect(a).toHaveURL(/\/profil\/defis\/\d+$/);
    await expect(a.getByTestId('challenge-my-value')).toContainText('0 jour actif');

    await b.goto('/profil/defis');
    await b.getByTestId('challenge-invitations').getByTestId('challenge-join').click();
    await b.getByTestId('challenge-Bouger en décembre').click();
    const participants = b.getByTestId('challenge-participants');
    await expect(participants).toContainText(alice.pseudo!);
    await expect(participants).toContainText(`${bob.pseudo} (moi)`);
    // Sans classement : aucune valeur d'autrui (une seule ligne chiffrée, la mienne).
    await expect(participants.getByText(/jour actif|jours actifs/)).toHaveCount(1);
    await expect(b.getByText('Classement désactivé')).toBeVisible();

    const group = (await (await b.request.get(`/api/social/groups/${groupId}`)).json()) as SocialGroup;
    expect(group.members.map((m) => m.pseudo).sort()).toEqual([alice.pseudo, bob.pseudo].sort());
  } finally {
    await alice.close();
    await bob.close();
  }
});

test('partage avec un coach accordé, consulté puis révoqué', async ({ browser }) => {
  const alice = await person(browser, 'Ali');
  const coach = await person(browser, 'Coach');
  try {
    const a = alice.page;
    const c = coach.page;
    await befriend(a, c, coach.pseudo!);
    const today = new Date().toISOString().slice(0, 10);
    expect((await a.request.post('/api/weights', { headers: CSRF_HEADERS, data: { date: today, weight_kg: 63.4 } })).status()).toBe(200);

    // Alice partage son poids (lecture seule).
    await a.goto('/profil/partages');
    await a.getByTestId(`share-friend-${coach.pseudo}`).check();
    await a.getByTestId('share-cat-weight').check();
    await a.getByTestId('share-create').click();
    await expect(a.getByTestId(`share-given-${coach.pseudo}`)).toContainText('En attente');

    // Le coach accepte et consulte.
    await c.goto('/profil/partages');
    await c.getByTestId('share-accept').click();
    await c.getByTestId('share-open').click();
    await expect(c.getByTestId('shared-weight')).toContainText('63,4');
    await expect(c.getByText('Lecture seule. Chaque consultation est enregistrée')).toBeVisible();
    // Aucune autre catégorie.
    const shareId = Number(c.url().split('/').pop());
    expect((await c.request.get(`/api/shared/${shareId}/nutrition`)).status()).toBe(404);
    // Le coach ne peut rien écrire.
    expect((await c.request.post(`/api/shared/${shareId}/weight`, { headers: CSRF_HEADERS, data: { weight_kg: 50 } })).status()).toBe(404);

    // Alice voit la consultation, puis révoque.
    await a.reload();
    const given = a.getByTestId(`share-given-${coach.pseudo}`);
    await given.getByTestId('share-views-toggle').click();
    await expect(given.getByTestId('share-views')).toContainText('Poids');
    await given.getByTestId('share-revoke').click();
    await a.getByTestId('confirm-delete').click();
    await expect(given).toContainText('Révoqué');

    // Le coach, pendant sa consultation : la page suivante ne montre plus rien.
    await c.reload();
    await expect(c.getByText('Ce partage n’est plus disponible')).toBeVisible();
    await expect(c.locator('main')).not.toContainText('63,4');
  } finally {
    await alice.close();
    await coach.close();
  }
});

test('saisie vocale : phrase tapée, analysée sans IA, confirmée avant l’ajout', async ({ browser }) => {
  const alice = await person(browser);
  try {
    const a = alice.page;
    await a.goto('/saisie-vocale');
    await expect(a.getByText(/envoyé à Apple \(Safari\) ou à Google \(Chrome\)/)).toBeVisible();
    await a.getByTestId('voice-text').fill('deux cents grammes de riz au souper');
    await a.getByTestId('voice-analyse').click();
    const card = a.getByTestId('voice-result-food');
    await expect(card.getByTestId('voice-food-query')).toHaveText('riz');
    await expect(card.getByTestId('voice-food-quantity')).toHaveText('200 g');
    await expect(card.getByTestId('voice-food-meal')).toHaveText('Souper');
    await card.getByTestId('voice-confirm').click();
    await expect(a).toHaveURL(/\/journal\/ajouter\?.*q=riz/);
    await expect(a.getByTestId('food-search-input')).toHaveValue('riz');

    await a.goto('/saisie-vocale');
    await a.getByTestId('voice-text').fill('3 séries de 12 squats avec 40 kg');
    await a.getByTestId('voice-analyse').click();
    await expect(a.getByTestId('voice-exercise-sets')).toHaveText('3 × 12 répétitions');
  } finally {
    await alice.close();
  }
});

test('liste de courses imprimable en grands caractères', async ({ browser }) => {
  const alice = await person(browser);
  try {
    const a = alice.page;
    await a.goto('/profil/courses');
    for (const [label, qty, unit] of [
      ['Flocons d’avoine', '500', 'g'],
      ['Pommes', '6', 'piece'],
      ['Lait', '1.5', 'l'],
    ] as const) {
      await a.getByTestId('shopping-label').fill(label);
      await a.getByTestId('shopping-quantity').fill(qty);
      await a.getByTestId('shopping-unit').selectOption(unit);
      await a.getByTestId('shopping-add').click();
      await expect(a.getByTestId(`shopping-item-${label}`)).toBeVisible();
    }
    await expect(a.getByTestId('shopping-item-Pommes')).toContainText('6 pièces');
    // Case contrôlée mise à jour de façon optimiste après un micro-délai : on clique puis on attend l'état.
    const pommes = a.getByTestId('shopping-item-Pommes').getByRole('checkbox');
    await pommes.click();
    await expect(pommes).toBeChecked();
    await expect(a.getByTestId('shopping-clear-checked')).toBeVisible();

    await a.emulateMedia({ media: 'print' });
    await expect(a.getByTestId('bottom-nav')).toBeHidden();
    await expect(a.getByTestId('shopping-print')).toBeHidden();
    const size = await a
      .getByTestId('shopping-item-Lait')
      .locator('span.font-medium')
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(size, 'texte imprimé en grands caractères').toBeGreaterThanOrEqual(28);
    await a.emulateMedia({ media: 'screen' });
  } finally {
    await alice.close();
  }
});

test('visite guidée après l’accueil, passable et relançable depuis le Profil', async ({ browser }) => {
  const account = await createAccountViaApi({ prefix: 'tour' });
  const context = await newIphoneContext(browser);
  const page = await context.newPage();
  try {
    await apiLogin(page.request, account);
    await page.goto('/bienvenue');
    // Onboarding sans le helper (qui passe la visite) : on parcourt la visite ici.
    await page.getByTestId('onb-sex-female').click();
    await page.getByTestId('onb-birthdate').fill('1960-04-12');
    await page.getByTestId('onb-next').click();
    await page.getByTestId('onb-height').fill('165');
    await page.getByTestId('onb-weight').fill('68');
    await page.getByTestId('onb-next').click();
    await page.getByTestId('onb-activity-moderate').click();
    await page.getByTestId('onb-next').click();
    await page.getByTestId('onb-goal-lose').click();
    await page.getByTestId('onb-rate-0.5').click();
    await page.getByTestId('onb-next').click();
    await page.getByTestId('onb-finish').click();
    const tour = page.getByTestId('guided-tour');
    await expect(tour).toContainText('Aujourd’hui');
    await expect(page.getByRole('dialog')).toBeVisible();
    for (const title of ['Journal', 'Entraînement', 'Progrès', 'Profil']) {
      await page.getByTestId('tour-next').click();
      await expect(tour).toContainText(title);
    }
    await page.getByTestId('tour-finish').click();
    await expect(tour).toBeHidden();
    // Mémorisée : pas de nouvelle ouverture au rechargement.
    await page.reload();
    await expect(page.getByTestId('bottom-nav')).toBeVisible();
    await expect(tour).toBeHidden();
    // Relance depuis le Profil, puis « Passer » (Échap fonctionne aussi).
    await page.goto('/profil');
    await page.getByTestId('profile-tour').click();
    await expect(tour).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(tour).toBeHidden();
    await page.goto('/profil');
    await page.getByTestId('profile-tour').click();
    await skipTour(page);
  } finally {
    await context.close();
  }
});

test('barre basse avec le texte du système à 200 % : icônes seules, rien ne déborde', async ({ browser, browserName }) => {
  test.skip(browserName !== 'chromium', 'La taille de police du navigateur se règle par CDP, disponible seulement sous Chromium.');
  const alice = await person(browser);
  try {
    const a = alice.page;
    const cdp = await a.context().newCDPSession(a);
    await cdp.send('Page.enable');
    await cdp.send('Page.setFontSizes', { fontSizes: { standard: 32, fixed: 26 } });
    for (const path of ['/', '/profil', '/profil/amis']) {
      await a.goto(path);
      const nav = a.getByTestId('bottom-nav');
      await expect(nav).toHaveAttribute('data-compact', 'true');
      const viewport = a.viewportSize()!;
      for (const id of ['nav-today', 'nav-journal', 'nav-training', 'nav-progress', 'nav-profile']) {
        const link = a.getByTestId(id);
        const box = (await link.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1);
        expect(box.height, `${id} : cible ≥ 48 px`).toBeGreaterThanOrEqual(48);
        expect(box.width).toBeGreaterThanOrEqual(48);
      }
      await expect(nav.getByRole('link', { name: 'Journal' })).toBeVisible();
      await expect(nav.getByRole('link', { name: 'Entraînement' })).toBeVisible();
      const sw = await a.evaluate(() => document.documentElement.scrollWidth);
      expect(sw, 'aucun défilement horizontal').toBeLessThanOrEqual(viewport.width + 1);
    }
    // Texte normal : libellés visibles sous les icônes.
    await cdp.send('Page.setFontSizes', { fontSizes: { standard: 16, fixed: 13 } });
    await a.goto('/');
    await expect(a.getByTestId('bottom-nav')).not.toHaveAttribute('data-compact', 'true');
  } finally {
    await alice.close();
  }
});

// Le parcours d'accueil par l'interface (helper) passe la visite : vérifié ici pour éviter une régression.
test('le helper d’accueil passe la visite guidée', async ({ browser }) => {
  const account = await createAccountViaApi({ prefix: 'tour2' });
  const context = await newIphoneContext(browser);
  const page = await context.newPage();
  try {
    await apiLogin(page.request, account);
    await completeOnboarding(page);
    await expect(page.getByTestId('bottom-nav')).toBeVisible();
  } finally {
    await context.close();
  }
});
