/**
 * Alimente la bibliothèque de batch cooking d'un utilisateur E2E à partir des pages de recettes réelles enregistrées
 * (server/test/fixtures/recipes), SANS accès réseau : lecture JSON-LD / microdonnées puis analyse par les vraies
 * fonctions de service (extractRecipe → upsertLibraryRecipe, base suisse du serveur E2E). Exécuté avec le `tsx` du
 * serveur (le build de production est un paquet unique, ses modules ne sont pas importables).
 *
 * Usage : tsx seed-batch-library.ts <fichier.db> <nom d'utilisateur>
 * Sortie (stdout) : JSON [{ id, title, source_url, source_site, group, total_minutes, appliances, coverage, kcal100 }].
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, get, transaction } from '../../server/src/db/index';
import { upsertLibraryRecipe, getLibraryRow } from '../../server/src/services/batchLibrary';
import { siteOfHost } from '../../server/src/services/netGuard';
import { extractRecipe } from '../../server/src/services/recipeJsonLd';
import { DEFAULT_RECIPE_SITES } from '../../shared/types';

const fixturesDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../server/test/fixtures/recipes');

/** Pages réelles enregistrées (adresse d'origine indiquée dans le commentaire en tête de chaque fixture). */
const PAGES: ReadonlyArray<{ file: string; url: string }> = [
  { file: 'marmiton-recette.html', url: 'https://www.marmiton.org/recettes/recette_curry-de-lentilles-aux-carottes_81831.aspx' },
  { file: 'swissmilk-recette.html', url: 'https://www.swissmilk.ch/fr/recettes-idees/recettes/SM2023_DIVE_115/curry-de-lentilles/' },
  { file: 'cuisineaz-recette.html', url: 'https://www.cuisineaz.com/recettes/potee-au-chou-vert-123018.aspx' },
  { file: 'ricardo-recette.html', url: 'https://www.ricardocuisine.com/recettes/10883-pates-cremeuses-a-la-citrouille' },
  { file: '750g-recette.html', url: 'https://www.750g.com/blanquette-de-veau-r98483.htm' },
];

const [dbPath, username] = process.argv.slice(2);
if (!dbPath || !username) {
  console.error('Usage : tsx seed-batch-library.ts <fichier.db> <nom d’utilisateur>');
  process.exit(2);
}

const db = openDb(dbPath);
try {
  const user = get<{ id: number }>(db, 'SELECT id FROM users WHERE username = ?', username);
  if (!user) throw new Error(`Utilisateur inconnu : ${username}`);
  const now = new Date().toISOString();
  const out = PAGES.map(({ file, url }) => {
    const recipe = extractRecipe(readFileSync(join(fixturesDir, file), 'utf8'), url);
    if (!recipe) throw new Error(`Aucune recette structurée dans ${file}`);
    const site = siteOfHost(new URL(url).hostname, DEFAULT_RECIPE_SITES);
    if (!site) throw new Error(`Site non autorisé : ${url}`);
    const id = transaction(db, () => upsertLibraryRecipe(db, user.id, 'import', null, url, site, recipe, now));
    const row = getLibraryRow(db, user.id, id)!;
    return {
      id,
      title: row.title,
      source_url: row.source_url,
      source_site: row.source_site,
      group: row.meal_group,
      total_minutes: row.total_minutes,
      appliances: JSON.parse(row.appliances) as string[],
      coverage: row.nutrition_coverage,
      kcal100: (JSON.parse(row.per100) as { kcal: number }).kcal,
    };
  });
  process.stdout.write(JSON.stringify(out));
} finally {
  db.close();
}
