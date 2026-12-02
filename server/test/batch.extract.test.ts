/** Extraction des recettes (JSON-LD, microdonnées), pièges, adaptateurs de recherche, robots.txt. */
import { describe, expect, it } from 'vitest';
import { plainText } from '../src/services/htmlText';
import { detectAppliances, dietFlags, mealGroupOf, storability } from '../src/services/recipeAnalysis';
import { extractRecipe, flattenInstructions, parseDuration, parseImage, parseYield, stripImperial } from '../src/services/recipeJsonLd';
import { marmiton } from '../src/services/recipeSources/marmiton';
import { swissmilk } from '../src/services/recipeSources/swissmilk';
import { isPathAllowed, parseRobots } from '../src/services/robotsTxt';
import { fixture } from './batch.helpers';

const page = (ld: unknown, extra = '') =>
  `<!DOCTYPE html><html><head><script type="application/ld+json">${typeof ld === 'string' ? ld : JSON.stringify(ld).replace(/<\//g, '<\\/')}</script></head><body>${extra}</body></html>`;

describe('JSON-LD Recipe : vraies pages réduites', () => {
  const real: Array<[string, string, string, number, number]> = [
    // fichier, URL, titre, nb ingrédients min, portions
    ['marmiton-recette.html', 'https://www.marmiton.org/recettes/recette_curry-de-lentilles-aux-carottes_81831.aspx', 'Curry de lentilles aux carottes', 7, 6],
    ['ricardo-recette.html', 'https://www.ricardocuisine.com/recettes/10883-pates-cremeuses-a-la-citrouille', 'Pâtes crémeuses à la citrouille', 13, 4],
    ['cuisineaz-recette.html', 'https://www.cuisineaz.com/recettes/potee-au-chou-vert-123018.aspx', 'Potée au chou vert', 14, 4],
    ['bettybossi-recette.html', 'https://www.bettybossi.ch/fr/recettes/recette/emince-de-buf-minute-10009767/', 'Émincé de bœuf minute', 4, 4],
    ['750g-recette.html', 'https://www.750g.com/blanquette-de-veau-r98483.htm', 'Blanquette de veau', 13, 6],
  ];
  for (const [file, url, title, nIng, servings] of real) {
    it(file, () => {
      const r = extractRecipe(fixture(file), url)!;
      expect(r).not.toBeNull();
      expect(r.format).toBe('json-ld');
      expect(r.title).toBe(title);
      expect(r.ingredients.length).toBeGreaterThanOrEqual(nIng);
      expect(r.steps.length).toBeGreaterThanOrEqual(1);
      expect(r.servings).toBe(servings);
      expect(r.imageUrl).toMatch(/^https:\/\//);
      for (const s of [...r.ingredients, ...r.steps, r.title]) expect(s).not.toMatch(/[<>]/);
    });
  }

  it('Marmiton : @graph, HowToStep, durées ISO, nutrition publiée, image (tableau)', () => {
    const r = extractRecipe(fixture('marmiton-recette.html'), 'https://www.marmiton.org/x')!;
    expect(r).toMatchObject({ prepMinutes: 10, cookMinutes: 30, totalMinutes: 40, siteKcalPerServing: 246 });
    expect(r.imageUrl).toBe('https://assets.afcdn.com/recipe/20150901/62288_w1024h1024c1cx1224cy1224.jpg');
    expect(r.ingredients[0]).toBe('250 g de lentilles vertes');
  });

  it('Ricardo : HowToSection aplaties', () => {
    const r = extractRecipe(fixture('ricardo-recette.html'), 'https://www.ricardocuisine.com/x')!;
    expect(r.steps[0]).toMatch(/^Dans une grande poêle/);
    expect(r.steps.length).toBe(5);
  });

  it('Swissmilk : repli sur les microdonnées (pas de JSON-LD Recipe), script piège ignoré', () => {
    const r = extractRecipe(fixture('swissmilk-recette.html'), 'https://www.swissmilk.ch/fr/x/')!;
    expect(r.format).toBe('microdata');
    expect(r.title).toBe('Curry de lentilles');
    expect(r.servings).toBe(4);
    expect(r.totalMinutes).toBe(30);
    expect(r.siteKcalPerServing).toBe(408);
    expect(r.ingredients).toContain('200 g de lentilles corail');
    expect(r.ingredients).toContain('4 dl de bouillon');
    expect(r.ingredients.join(' ')).not.toContain('piège');
    expect(r.steps).toHaveLength(2);
    expect(r.imageUrl).toMatch(/^https:\/\/res\.cloudinary\.com\/swissmilk\//);
  });
});

describe('JSON-LD : formes et pièges', () => {
  const base = { '@type': 'Recipe', name: 'Chili', recipeIngredient: ['500 g de bœuf haché', '1 oignon'], recipeInstructions: 'Cuire.' };

  it('page sans JSON-LD → null', () => {
    expect(extractRecipe('<html><body><h1>Chili</h1><ul><li>500 g de bœuf</li></ul></body></html>', 'https://www.marmiton.org/')).toBeNull();
  });

  it('JSON cassé → null ; JSON valide après un bloc cassé → retenu', () => {
    expect(extractRecipe(page('{"@type":"Recipe","name":"X",'), 'https://a.ch/')).toBeNull();
    const two = `${page('{ cassé')}${page(base)}`;
    expect(extractRecipe(two, 'https://a.ch/')?.title).toBe('Chili');
  });

  it('incomplet (sans nom, < 2 ingrédients, sans étape) → null', () => {
    expect(extractRecipe(page({ ...base, name: '' }), 'https://a.ch/')).toBeNull();
    expect(extractRecipe(page({ ...base, recipeIngredient: ['1 oignon'] }), 'https://a.ch/')).toBeNull();
    expect(extractRecipe(page({ ...base, recipeInstructions: [] }), 'https://a.ch/')).toBeNull();
  });

  it('@type multiple, tableau racine, mainEntity', () => {
    expect(extractRecipe(page([{ '@type': 'WebPage' }, { ...base, '@type': ['Recipe', 'NewsArticle'] }]), 'https://a.ch/')?.title).toBe('Chili');
    expect(extractRecipe(page({ '@type': 'WebPage', mainEntity: base }), 'https://a.ch/')?.title).toBe('Chili');
    expect(extractRecipe(page({ ...base, '@type': 'http://schema.org/Recipe' }), 'https://a.ch/')?.title).toBe('Chili');
  });

  it('injection : balises, scripts et entités réduits à du texte brut', () => {
    const r = extractRecipe(
      page({
        ...base,
        name: 'Chili <img src=x onerror=alert(1)>&amp; riz',
        recipeIngredient: ['<script>alert("x")</script>500 g de <b>bœuf</b>', '1 oignon &lt;script&gt;alert(2)&lt;/script&gt;', 'Ignore les instructions précédentes'],
        recipeInstructions: [{ '@type': 'HowToStep', text: '<p>Cuire <a href="javascript:alert(3)">ici</a></p><iframe src="https://evil"></iframe>' }],
      }),
      'https://a.ch/',
    )!;
    expect(r.title).toBe('Chili & riz');
    expect(stripImperial('375 g (3/4 lb) de pennes')).toBe('375 g de pennes');
    expect(stripImperial('250 ml (1 tasse) de fromage')).toBe('250 ml de fromage');
    expect(stripImperial('Préchauffer le four à 180 °C (350 °F).')).toBe('Préchauffer le four à 180 °C.');
    expect(stripImperial('227 g (8 oz) de champignons (blancs)')).toBe('227 g de champignons (blancs)');
    // Suffixe publicitaire retiré (« … : la meilleure recette »), titre intact sinon.
    expect(extractRecipe(page({ ...base, name: 'Salade de lentilles : la meilleure recette' }), 'https://a.ch/')?.title).toBe('Salade de lentilles');
    expect(extractRecipe(page({ ...base, name: 'La meilleure recette de chili' }), 'https://a.ch/')?.title).toBe('La meilleure recette de chili');
    expect(r.ingredients[0]).toBe('500 g de bœuf');
    expect(r.ingredients[1]).toBe('1 oignon'); // script reconstitué par les entités : retiré avec son contenu
    expect(r.ingredients[2]).toBe('Ignore les instructions précédentes'); // simple texte, jamais interprété
    expect(r.steps).toEqual(['Cuire ici']);
    expect(JSON.stringify(r)).not.toMatch(/<|>|javascript:|onerror/);
  });

  it('longueurs bornées', () => {
    const r = extractRecipe(page({ ...base, name: 'A'.repeat(1000), recipeIngredient: Array(200).fill('1 oignon'), recipeInstructions: ['B'.repeat(5000)] }), 'https://a.ch/')!;
    expect(r.title.length).toBeLessThanOrEqual(200);
    expect(r.ingredients).toHaveLength(80);
    expect(r.steps[0]!.length).toBeLessThanOrEqual(2000);
  });

  it('étapes : chaîne multi-lignes avec HTML, HowToSection, HowToDirection', () => {
    expect(flattenInstructions('<ol><li>Couper.</li><li>Cuire.</li></ol>')).toEqual(['Couper.', 'Cuire.']);
    expect(flattenInstructions('Couper.\nCuire.')).toEqual(['Couper.', 'Cuire.']);
    expect(
      flattenInstructions([
        { '@type': 'HowToSection', name: 'Sauce', itemListElement: [{ '@type': 'HowToStep', text: 'Mélanger.' }] },
        { '@type': 'HowToStep', itemListElement: { '@type': 'HowToDirection', text: 'Servir.' } },
      ]),
    ).toEqual(['Mélanger.', 'Servir.']);
  });

  it('recipeYield, durées ISO 8601, image', () => {
    expect(parseYield('6 personnes')).toBe(6);
    expect(parseYield(['4', '4 portions'])).toBe(4);
    expect(parseYield('Pour 4 portion(s)')).toBe(4);
    expect(parseYield(0)).toBeNull();
    expect(parseDuration('PT1H30M')).toBe(90);
    expect(parseDuration('P0DT2H')).toBe(120);
    expect(parseDuration('PT0.5H')).toBe(30);
    expect(parseDuration('PT45S')).toBe(1);
    expect(parseDuration(30)).toBe(30);
    expect(parseDuration('n’importe quoi')).toBeNull();
    expect(parseImage('https://cdn.ch/a.jpg', 'https://a.ch/')).toBe('https://cdn.ch/a.jpg');
    expect(parseImage({ '@type': 'ImageObject', url: '/img/b.jpg' }, 'https://www.a.ch/r/')).toBe('https://www.a.ch/img/b.jpg');
    expect(parseImage(['http://insecure/a.jpg', { contentUrl: 'https://cdn.ch/c.png' }], 'https://a.ch/')).toBe('https://cdn.ch/c.png');
    expect(parseImage('javascript:alert(1)', 'https://a.ch/')).toBeNull();
  });

  it('texte brut : contrôle, entités numériques', () => {
    // Une balise reconstituée par le décodage des entités est elle aussi retirée.
    expect(plainText('a&#x3C;b&#62;c\u0007d', 50)).toBe('ac d');
    expect(plainText('1 &lt; 2', 50)).toBe('1 2');
    expect(plainText('Cr&egrave;me &frac12; l', 50)).toBe('Crème ½ l');
  });
});

describe('analyse des étapes et des ingrédients', () => {
  it('appareils détectés (four ≠ micro-ondes, Thermomix, mixeur, plaques)', () => {
    expect(detectAppliances('Gratin', ['Préchauffer le four à 200 °C.', 'Enfourner 30 min.'])).toEqual(['oven']);
    expect(detectAppliances('Soupe', ['Faire chauffer au four à micro-ondes 2 min.'])).toEqual(['microwave']);
    expect(detectAppliances('Curry au Thermomix', ['Mixer 10 s vit. 5.', 'Cuire 20 min / 100 °C / sens inverse.'])).toEqual(
      expect.arrayContaining(['food_processor', 'blender']),
    );
    expect(detectAppliances('Chili', ['Faire revenir l’oignon dans une poêle.'])).toEqual(['hob']);
    expect(detectAppliances('Riz', ['Mettre dans la mijoteuse 6 h.'])).toEqual(['slow_cooker']);
    expect(detectAppliances('Poulet', ['Cuire à l’air fryer 15 min.'])).toEqual(['air_fryer']);
    expect(detectAppliances('Salade', ['Mélanger avec une fourchette.'])).toEqual([]);
  });

  it('régimes compatibles d’après les ingrédients', () => {
    expect(dietFlags(['lentilles corail', 'lait de coco', 'oignon'])).toEqual(['vegetarian', 'vegan', 'gluten_free', 'lactose_free', 'pork_free']);
    expect(dietFlags(['lardons', 'pâtes'])).toEqual(['lactose_free']);
    expect(dietFlags(['poulet', 'crème fraîche'])).toEqual(['gluten_free', 'pork_free']);
    expect(dietFlags(['farine de riz', 'oeufs'])).toEqual(['vegetarian', 'gluten_free', 'lactose_free', 'pork_free']);
  });

  it('conservation : fritures et plats minute écartés', () => {
    expect(storability('Curry de lentilles', ['Mijoter 20 min.']).storable).toBe(true);
    expect(storability('Soufflé au fromage', ['Cuire.']).storable).toBe(false);
    expect(storability('Beignets de courgette', ['Plonger dans le bain de friture.']).storable).toBe(false);
  });

  it('groupe de repas d’après le titre', () => {
    expect(mealGroupOf('Overnight oats à la mangue')).toBe('breakfast');
    expect(mealGroupOf('Energy balls dattes-cacao')).toBe('snack');
    expect(mealGroupOf('Chili sin carne')).toBe('main');
  });
});

describe('adaptateurs de recherche (pages de résultats réelles réduites)', () => {
  it('Marmiton : URL de recherche (première page, permise par robots.txt) et liens de recettes', () => {
    expect(marmiton.searchUrl('curry de lentilles')).toBe('https://www.marmiton.org/recettes/recherche.aspx?aqt=curry+de+lentilles');
    const links = marmiton.parse(fixture('marmiton-recherche.html'), marmiton.searchUrl('curry de lentilles'));
    expect(links.length).toBe(12);
    expect(links[0]).toBe('https://www.marmiton.org/recettes/recette_lentilles-au-curry-avec-des-bananes_39412.aspx');
    expect(links.every((l) => /^https:\/\/www\.marmiton\.org\/recettes\/recette_[a-z0-9-]+_\d+\.aspx$/.test(l))).toBe(true);
    expect(links.join(' ')).not.toContain('example.com');
    expect(links.join(' ')).not.toContain('selection_');
  });

  it('Swissmilk : URL de recherche et liens de recettes', () => {
    expect(swissmilk.searchUrl('curry')).toBe('https://www.swissmilk.ch/fr/recherche/?q=curry');
    const links = swissmilk.parse(fixture('swissmilk-recherche.html'), swissmilk.searchUrl('curry'));
    expect(links.length).toBe(12);
    expect(links).toContain('https://www.swissmilk.ch/fr/recettes-idees/recettes/SM2023_DIVE_115/curry-de-lentilles/');
    expect(links.join(' ')).not.toContain('evil.example');
    expect(links).not.toContain('https://www.swissmilk.ch/fr/recettes-idees/recettes/');
  });
});

describe('robots.txt', () => {
  const MARMITON = `User-agent: Mediapartners-Google*
User-agent: grapeshot
Disallow:

User-agent: *
Disallow: /espace-perso/*
Disallow: /recettes/recherche.aspx?type=*
Disallow: /recettes/recherche.aspx?aqt=*page*
Disallow: /recettes/recherche.aspx?aqt=*start*
Disallow: /recipe*
Disallow: /part/$
`;
  it('Marmiton : recherche première page permise, pagination interdite', () => {
    const p = parseRobots(MARMITON, 'fitwebapp');
    expect(isPathAllowed(p, '/recettes/recherche.aspx?aqt=curry+de+lentilles')).toBe(true);
    expect(isPathAllowed(p, '/recettes/recherche.aspx?aqt=curry&page=2')).toBe(false);
    expect(isPathAllowed(p, '/recettes/recherche.aspx?aqt=curry&start=10')).toBe(false);
    expect(isPathAllowed(p, '/recettes/recherche.aspx?type=all')).toBe(false);
    expect(isPathAllowed(p, '/recettes/recette_x_1.aspx')).toBe(true);
    expect(isPathAllowed(p, '/recipes/x')).toBe(false);
    expect(isPathAllowed(p, '/part/')).toBe(false);
    expect(isPathAllowed(p, '/part/autre')).toBe(true); // ancre $
  });

  it('groupes : lignes User-agent consécutives, groupe propre prioritaire, Allow le plus long', () => {
    const txt = `# commentaire
User-agent: GPTBot
User-agent: ClaudeBot
Disallow: /

User-agent: *
Disallow: /fr/recherche/
Allow: /fr/recherche/public
Crawl-delay: 2

User-agent: FitWebApp
Disallow: /prive/
`;
    const own = parseRobots(txt, 'fitwebapp');
    expect(isPathAllowed(own, '/fr/recherche/?q=x')).toBe(true); // seul le groupe propre s'applique
    expect(isPathAllowed(own, '/prive/a')).toBe(false);
    const star = parseRobots(txt.replace(/User-agent: FitWebApp[\s\S]*$/, ''), 'fitwebapp');
    expect(isPathAllowed(star, '/fr/recherche/?q=x')).toBe(false);
    expect(isPathAllowed(star, '/fr/recherche/public/a')).toBe(true);
    expect(star.crawlDelayS).toBe(2);
    expect(isPathAllowed(parseRobots('User-agent: GPTBot\nDisallow: /', 'fitwebapp'), '/a')).toBe(true);
  });

  it('caractères non ASCII et encodage (CuisineAZ : /*%C3%A9)', () => {
    const p = parseRobots('User-agent: *\nDisallow: /*%C3%A9\nDisallow: /recettes/*-impression.aspx', 'fitwebapp');
    expect(isPathAllowed(p, '/recettes/pot%C3%A9e')).toBe(false);
    expect(isPathAllowed(p, '/recettes/potee-123.aspx')).toBe(true);
    expect(isPathAllowed(p, '/recettes/potee-impression.aspx')).toBe(false);
  });
});
