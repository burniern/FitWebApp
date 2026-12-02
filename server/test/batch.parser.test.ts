/** Analyse déterministe des ingrédients (FR/CH) et correspondance avec la base suisse, sans IA. */
import { beforeAll, describe, expect, it } from 'vitest';
import { openDb, type Db } from '../src/db/index';
import { migrate } from '../src/db/migrate';
import { aisleFor, matchFoodName, matchIngredient } from '../src/services/ingredientMatcher';
import { cleanName, parseIngredient } from '../src/services/ingredientParser';
import { seedSwissFoods } from '../src/services/seedFoods';

type Case = [line: string, quantity: number | null, unit: 'g' | 'ml' | 'pièce' | null, grams: number | null, estimated: boolean, name: string];

/** [ligne publiée, quantité, unité, grammes, estimé, nom nettoyé] */
const CASES: Case[] = [
  ['250 g de lentilles vertes', 250, 'g', 250, false, 'lentilles vertes'],
  ['1 kg de veau à blanquette', 1000, 'g', 1000, false, 'veau à blanquette'],
  ['1,5 kg de pommes de terre', 1500, 'g', 1500, false, 'pommes de terre'],
  ['0.5 kg de carottes', 500, 'g', 500, false, 'carottes'],
  ['500 mg de safran', 0.5, 'g', 0.5, false, 'safran'],
  ['200 gr de farine', 200, 'g', 200, false, 'farine'],
  ['100 grammes de beurre', 100, 'g', 100, false, 'beurre'],
  ['4 dl de bouillon', 400, 'ml', 400, false, 'bouillon'],
  ['5 dl de lait', 500, 'ml', 500, false, 'lait'],
  ['20 cl de crème liquide', 200, 'ml', 200, false, 'crème liquide'],
  ['1 l d’eau', 1000, 'ml', 1000, false, 'eau'],
  ['1/2 l de lait', 500, 'ml', 500, false, 'lait'],
  ['250 ml de bouillon de poulet', 250, 'ml', 250, false, 'bouillon de poulet'],
  ['2 c. à soupe d’huile d’olive', 30, 'ml', 27.6, true, "huile d'olive"],
  ['1 c. à café de cumin', 5, 'ml', 2.5, true, 'cumin'],
  ['1 càs de miel', 15, 'ml', 21, true, 'miel'],
  ['2 cs de sauce soja', 30, 'ml', 30, true, 'sauce soja'],
  ['1 cc de sel', 5, 'ml', 6, true, 'sel'],
  // Essai réel (Marmiton) : pluriel « cuillères » et adjectif de taille.
  ['2 cuillères à café de curry en poudre', 10, 'ml', 5, true, 'curry'],
  ['2 cuillères à soupe de farine', 30, 'ml', 16.5, true, 'farine'],
  ['4 grosses cuillères à soupe de miel', 60, 'ml', 84, true, 'miel'],
  ['1 petite cuillère à café de sel', 5, 'ml', 6, true, 'sel'],
  ['0.5 c.c. de sel', 2.5, 'ml', 3, true, 'sel'],
  ['1 c.à.s. de farine', 15, 'ml', 8.3, true, 'farine'],
  ['3 cuillères à soupe de sucre', 45, 'ml', 38.3, true, 'sucre'],
  ['1 cuillère à café de levure chimique', 5, 'ml', 2.5, true, 'levure chimique'],
  ['1 c. à thé de vanille', 5, 'ml', 5, true, 'vanille'],
  ['2 c. à table de beurre', 30, 'ml', 28.5, true, 'beurre'],
  ['½ cc de cumin moulu ou entier', 2.5, 'ml', 1.3, true, 'cumin'],
  ['1½ dl de lait', 150, 'ml', 150, false, 'lait'],
  ['¾ tasse de flocons d’avoine', 187.5, 'ml', 75, true, "flocons d'avoine"],
  ['1 verre de vin blanc', 200, 'ml', 200, true, 'vin blanc'],
  ['1 pincée de sel', 0.5, 'g', 0.5, true, 'sel'],
  ['2 pincées de muscade', 1, 'g', 1, true, 'muscade'],
  ['3 oignons', 3, 'pièce', 330, true, 'oignons'],
  ['1 oignon (gros)', 1, 'pièce', 110, true, 'oignon'],
  ['1 oignon (150 g)', 1, 'pièce', 150, false, 'oignon'],
  ['2 gousses d’ail, hachées', 2, 'pièce', 10, true, 'ail'],
  ['1 gousse d’ail hachée', 1, 'pièce', 5, true, 'ail'],
  ['2 gousse(s) Ail', 2, 'pièce', 10, true, 'ail'],
  ['4 Saucisse(s)', 4, 'pièce', 400, true, 'saucisse'],
  ['8 Pomme(s) de terre', 8, 'pièce', 1200, true, 'pomme de terre'],
  ['2 tranche(s) Lard', 2, 'pièce', 40, true, 'lard'],
  ['2 tranches de jambon', 2, 'pièce', 80, true, 'jambon'],
  ['1 brique de crème fraîche', 1, 'pièce', 200, true, 'crème fraîche'],
  ['1 boîte de pois chiches', 1, 'pièce', 400, true, 'pois chiches'],
  ['1 sachet de levure chimique', 1, 'pièce', 11, true, 'levure chimique'],
  ['1 Bouillon cube(s)', 1, 'pièce', 10, true, 'bouillon cube'],
  ['2 feuilles Laurier', 2, 'pièce', 0.4, true, 'laurier'],
  ['1 botte de radis', 1, 'pièce', 250, true, 'radis'],
  ['3 œufs', 3, 'pièce', 165, true, 'œufs'],
  ['2 oeufs battus', 2, 'pièce', 110, true, 'oeufs'],
  ['un oignon', 1, 'pièce', 110, true, 'oignon'],
  ['deux carottes', 2, 'pièce', 200, true, 'carottes'],
  ['1 - 2 cs de gingembre haché', 22.5, 'ml', 22.5, true, 'gingembre'],
  ['2 à 3 courgettes', 2.5, 'pièce', 625, true, 'courgettes'],
  ['2 x 400 g de tomates concassées', 800, 'g', 800, false, 'tomates'],
  ['50 g (1/2 tasse) de pacanes, hachées', 50, 'g', 50, false, 'pacanes'],
  ['450 g (1 lb) de rigatonis', 450, 'g', 450, false, 'rigatonis'],
  ['125 ml (1/2 tasse) de crème 15 % à cuisson ou 35 %', 125, 'ml', 125, false, 'crème à cuisson'],
  ['500 g d’émincé de bœuf (minute)', 500, 'g', 500, false, 'émincé de bœuf'],
  ['400 g de carottes coupées en dés', 400, 'g', 400, false, 'carottes'],
  ['180 g de yogourt, selon les goûts', 180, 'g', 180, false, 'yogourt'],
  ['3 petits oignons ou oignons nouveaux, tiges coupées', 3, 'pièce', 75, true, 'petits oignons'],
  ['environ 300 g de riz', 300, 'g', 300, false, 'riz'],
  ['Farine : 200 g', 200, 'g', 200, false, 'farine'],
  ['huile pour la cuisson', null, null, 10, true, 'huile'],
  ['beurre pour faire revenir', null, null, 10, true, 'beurre'],
  ['un peu de poivre', null, null, null, false, 'poivre'],
  ['Sel', null, null, null, false, 'sel'],
  ['sel, poivre', null, null, null, false, 'sel'],
  ['jus de citron vert ou jaune', null, null, null, false, 'jus de citron vert'],
  ['quelques brins de persil', 3, 'pièce', 6, true, 'persil'],
  ['1 noix de beurre', 1, 'pièce', 15, true, 'beurre'],
  ['1 filet d’huile d’olive', 5, 'ml', 4.6, true, "huile d'olive"],
];

describe('analyse des ingrédients', () => {
  it(`couvre au moins 50 cas (${CASES.length})`, () => {
    expect(CASES.length).toBeGreaterThanOrEqual(50);
  });

  for (const [line, quantity, unit, grams, estimated, name] of CASES) {
    it(`« ${line} »`, () => {
      const p = parseIngredient(line);
      expect(p.original).toBe(line);
      expect({ quantity: p.quantity, unit: p.unit, name: p.name }).toEqual({ quantity, unit, name });
      if (grams === null) expect(p.grams).toBeNull();
      else expect(p.grams).toBeCloseTo(grams, 0);
      expect(p.grams_estimated).toBe(estimated);
    });
  }

  it('unités métriques uniquement en sortie (jamais tasse, cuillère, lb, oz)', () => {
    for (const [line] of CASES) expect([null, 'g', 'ml', 'pièce']).toContain(parseIngredient(line).unit);
  });

  it('ustensiles publiés comme ingrédients : ni poids ni correspondance', () => {
    for (const line of ['plat à gratin d’env. 2 l', 'papier sulfurisé', '1 moule à cake de 25 cm']) {
      const p = parseIngredient(line);
      expect(p, line).toMatchObject({ equipment: true, grams: null, quantity: null });
    }
    expect(parseIngredient('2 dl de lait').equipment).toBe(false);
  });

  it('« 1 bouquet garni » : l’article est le bouquet garni (essai réel : « Garni » dans les courses)', () => {
    expect(parseIngredient('1 bouquet garni').name).toBe('bouquet garni');
    expect(parseIngredient('1 bouquet de persil').name).toBe('persil');
  });

  it('nettoyage du nom', () => {
    expect(cleanName('Pomme(s) de terre')).toBe('pomme de terre');
    expect(cleanName('fromage pecorino frais râpé finement')).toBe('fromage pecorino frais');
    expect(cleanName('beurre pour la poêle')).toBe('beurre');
    expect(cleanName('crème 35 % de M.G.')).toBe('crème');
  });
});

describe('correspondance avec la base suisse (sans IA)', () => {
  let db: Db;
  beforeAll(() => {
    db = openDb(':memory:');
    migrate(db);
    seedSwissFoods(db, '2026-12-01T00:00:00.000Z');
  });

  const EXPECTED: Array<[string, string | null]> = [
    ['blanc de poulet', 'Poulet, poitrine, sans peau, crue'],
    ['blancs de poulet', 'Poulet, poitrine, sans peau, crue'],
    ['crème fraîche', 'Crème acidulée'],
    ['crème à cuisson', 'Demi-crème, UHT'],
    ['lentilles corail', 'Lentille, décortiquée, sèche'],
    ['lentilles vertes', 'Lentille, entière, sèche'],
    ['oignons', 'Oignon, cru'],
    ['carottes', 'Carotte, crue'],
    ["huile d'olive", "Huile d'olive"],
    ['émincé de bœuf', 'Boeuf, émincé, cru'],
    ['veau à blanquette', 'Veau, ragoût, cru'],
    ['rigatonis', 'Pâtes alimentaires sans oeufs, sèches'],
    ['bouillon de poulet', 'Bouillon de poule, preparé'],
    ['jaunes d’oeuf', "Jaune d'oeuf, cru"],
    ['jus de citron vert', 'Jus de citron'],
    ['quinoa', 'Quinoa, cru'],
    // Sans synonyme : recherche plein texte + score (préférence pour le cru).
    ['brocoli', 'Brocoli, cru'],
    ['fenouil', 'Fenouil, cru'],
    ['abricot', 'Abricot, cru'],
    ['épinard', 'Épinard, cru'],
    ['truc introuvable', null],
  ];
  for (const [name, expected] of EXPECTED) {
    it(`« ${name} » → ${expected ?? 'aucun'}`, () => {
      expect(matchFoodName(db, name)?.food_name ?? null).toBe(expected);
    });
  }

  it('synonyme sur le nom complet (« viande hachée », « tomates concassées »)', () => {
    expect(matchIngredient(db, parseIngredient('400 g de viande hachée')).food?.food_name).toBe('Viande hachée (moyenne de veau, boeuf, porc, poulet), crue');
    expect(matchIngredient(db, parseIngredient('1 boîte de tomates concassées')).food?.food_name).toBe('Tomate, pelée, conserve');
    expect(matchIngredient(db, parseIngredient('plat à gratin d’env. 2 l'))).toEqual({ food: null, aisle: 'autres', negligible: true });
  });

  it('assaisonnements négligeables (hors couverture), rayon des épices', () => {
    const m = matchIngredient(db, parseIngredient('1 cs de curry'));
    expect(m).toMatchObject({ food: null, negligible: true, aisle: 'epices_condiments' });
    const sel = matchIngredient(db, parseIngredient('Sel'));
    expect(sel.negligible).toBe(true);
    const l = matchIngredient(db, parseIngredient('200 g de lentilles corail'));
    expect(l.negligible).toBe(false);
    expect(l.aisle).toBe('epicerie');
  });

  it('rayons : catégorie de la base, puis mots-clés', () => {
    expect(aisleFor('carottes', 'Légumes frais')).toBe('fruits_legumes');
    expect(aisleFor('saumon', 'Poissons de mer')).toBe('viandes_poissons');
    expect(aisleFor('creme', 'Crème')).toBe('cremerie_oeufs');
    expect(aisleFor('poivre noir', null)).toBe('epices_condiments');
    expect(aisleFor('objet inconnu', null)).toBe('autres');
  });
});
