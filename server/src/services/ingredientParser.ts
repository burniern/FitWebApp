/**
 * Analyse déterministe d'une ligne d'ingrédient française/suisse (« 2 c. à soupe d'huile d'olive », « 1½ dl de lait »,
 * « 50 g (1/2 tasse) de pacanes, hachées », « 2 tranche(s) Lard »…) → quantité, unité métrique, poids en grammes,
 * nom nettoyé. Aucune IA. Les poids déduits d'une pièce, d'une cuillère ou d'un contenant sont signalés « estimés ».
 */
import { unitWeights } from './batchData';
import { foldText } from './htmlText';

export type QuantityKind = 'mass' | 'volume' | 'count';

export interface ParsedIngredient {
  original: string;
  /** Quantité normalisée (g, ml ou nombre de pièces), null si non précisée. */
  quantity: number | null;
  /** Unité normalisée : 'g', 'ml' ou 'pièce' (null si pas de quantité). */
  unit: 'g' | 'ml' | 'pièce' | null;
  kind: QuantityKind | null;
  /** Poids pour la recette d'origine (g), null si inconnu. */
  grams: number | null;
  grams_estimated: boolean;
  /** Nom lisible (minuscules, sans préparation ni quantité) : « huile d'olive », « crème fraîche ». */
  name: string;
  /** Nom réduit pour la recherche (sans adjectifs de taille/fraîcheur), replié. */
  core: string;
  /** Nom avec ses qualificatifs de préparation (« viande hachée ») pour la table de synonymes, replié. */
  full: string;
  /** Ustensile listé parmi les ingrédients (« plat à gratin », « papier sulfurisé ») : ni poids ni courses. */
  equipment: boolean;
}

/** Ustensiles parfois publiés comme ingrédients (Swissmilk : « plat à gratin d'env. 2 l »). */
const EQUIPMENT_RE =
  /^(?:\d+\s+)?(?:un\s+|une\s+)?(?:plat|moule|papier|plaque|film|cure-dents?|ficelle|emporte-pi[eè]ce|poche [àa] douille|cercle|bocal|bocaux|pinceau|piques?|brochettes en bois|thermom[eè]tre|feuille de papier)\b/i

const FRACTIONS: Record<string, string> = { '½': '1/2', '¼': '1/4', '¾': '3/4', '⅓': '1/3', '⅔': '2/3', '⅛': '1/8', '⅕': '1/5' };
const WORD_NUMBERS: Record<string, number> = {
  un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, onze: 11,
  douze: 12, quinze: 15, vingt: 20, demi: 0.5, demie: 0.5, 'un demi': 0.5, 'une demi': 0.5, 'une demie': 0.5,
};

const NUM = String.raw`(?:\d+\s+\d+\s*\/\s*\d+|\d+\s*\/\s*\d+|\d+(?:[.,]\d+)?|(?:une demie?|un demi|demie?|une|un|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|onze|douze|quinze|vingt)(?!\p{L}))`;
const QTY_RE = new RegExp(
  String.raw`^(?:environ|env\.?|approx\.?|ca\.?|max\.?)?\s*(${NUM})(?:\s*(?:-|–|à|a|ou)\s*(${NUM}))?(?![\d/])`,
  'iu',
);

interface UnitDef {
  re: RegExp;
  kind: QuantityKind;
  /** Facteur vers g ou ml ; pour 'count', 1. */
  factor: number;
  metric: boolean;
  /** Mot de contenant pour la table des poids (« gousse », « brique »…). */
  container?: string;
}

const W = String.raw`(?![\p{L}\d])`; // fin de mot (lettres accentuées comprises)
const u = (src: string, kind: QuantityKind, factor: number, metric: boolean, container?: string): UnitDef => ({
  re: new RegExp(`^(?:${src})${W}\\.?`, 'iu'),
  kind,
  factor,
  metric,
  container,
});

/** Unités, des plus spécifiques aux plus générales. */
const UNITS: UnitDef[] = [
  u(String.raw`kg|kilos?|kilogrammes?`, 'mass', 1000, true),
  u(String.raw`mg|milligrammes?`, 'mass', 0.001, true),
  u(String.raw`g|gr|grammes?`, 'mass', 1, true),
  u(String.raw`ml|millilitres?`, 'volume', 1, true),
  u(String.raw`cl|centilitres?`, 'volume', 10, true),
  u(String.raw`dl|décilitres?|decilitres?`, 'volume', 100, true),
  u(String.raw`l|litres?|lt`, 'volume', 1000, true),
  // Le « s » du pluriel de « cuillères » n'est jamais relu comme l'abréviation « s » (essai réel : « 2 cuillères à café »
  // comptées comme des cuillères à soupe) ; « grosses/petites cuillères » acceptées.
  // Cuillère à soupe = 15 ml (« c. à soupe », « c.à.s. », « càs », « CS », « c. à table » au Québec).
  u(String.raw`(?:(?:grosses?|grandes?|petites?|bonnes?|belles?)\s+)?c(?:uill?(?:[eè]res?|er[ée]es?)(?![\p{L}]))?\.?\s*(?:[àa]\.?\s*)?(?:s(?:oupe)?|table)|càs|cas|cs|c\.s|tbsp|tbs`, 'volume', 15, false),
  // Cuillère à café = 5 ml (« c. à café », « c.à.c. », « càc », « cc », « c. à thé »).
  u(String.raw`(?:(?:grosses?|grandes?|petites?|bonnes?|belles?)\s+)?c(?:uill?(?:[eè]res?|er[ée]es?)(?![\p{L}]))?\.?\s*(?:[àa]\.?\s*)?(?:c(?:af[ée])?|th[ée])|càc|cac|cc|c\.c|tsp`, 'volume', 5, false),
  u(String.raw`(?:(?:grosses?|grandes?|petites?|bonnes?|belles?)\s+)?(?:cuill?[eè]res?|cuiller[ée]es?)`, 'volume', 15, false),
  u(String.raw`pinc[ée]es?`, 'mass', 0.5, false),
  u(String.raw`verres?`, 'volume', 200, false),
  u(String.raw`tasses?`, 'volume', 250, false),
  u(String.raw`bols?`, 'volume', 350, false),
  u(String.raw`louches?`, 'volume', 100, false),
  u(String.raw`traits?`, 'volume', 5, false),
  u(String.raw`gouttes?`, 'volume', 0.05, false),
  u(String.raw`filets?(?=\s+(?:d'|de\s+)(?:huile|vinaigre|citron|jus|cr[èe]me|lait|miel|sauce|sirop))`, 'volume', 5, false),
  u(String.raw`sachets?`, 'count', 1, false, 'sachet'),
  u(String.raw`bo[iî]tes?|conserves?`, 'count', 1, false, 'boite'),
  u(String.raw`briques?`, 'count', 1, false, 'brique'),
  u(String.raw`pots?`, 'count', 1, false, 'pot'),
  u(String.raw`gousses?`, 'count', 1, false, 'gousse'),
  u(String.raw`tranches?`, 'count', 1, false, 'tranche'),
  u(String.raw`bottes?`, 'count', 1, false, 'botte'),
  u(String.raw`bouquets?(?!\s+garnis?)`, 'count', 1, false, 'bouquet'), // « 1 bouquet garni » : l'article est le bouquet garni
  u(String.raw`brins?`, 'count', 1, false, 'brin'),
  u(String.raw`branches?|tiges?`, 'count', 1, false, 'brin'),
  u(String.raw`feuilles?`, 'count', 1, false, 'feuille'),
  u(String.raw`noix(?=\s+de\s+beurre)`, 'count', 1, false, 'noix'),
  u(String.raw`noisettes?(?=\s+de\s+beurre)`, 'count', 1, false, 'noisette'),
  u(String.raw`morceaux?`, 'count', 1, false, 'morceau'),
  u(String.raw`cubes?`, 'count', 1, false, 'cube'),
  u(String.raw`poign[ée]es?`, 'count', 1, false, 'poignee'),
  u(String.raw`rouleaux?|p[âa]tes?(?=\s+(?:feuillet|bris|sabl|[àa] pizza))`, 'count', 1, false, 'rouleau'),
  u(String.raw`pi[èe]ces?|pces?|unit[ée]s?|pc`, 'count', 1, false),
];

/** Densités (g/ml) pour convertir les volumes ; défaut : 1 (eau, lait, bouillon). */
const DENSITIES: Array<[RegExp, number]> = [
  [/huile/, 0.92],
  [/miel|sirop|melasse/, 1.4],
  [/sucre glace|sucre en poudre glace/, 0.5],
  [/sucre|cassonade/, 0.85],
  [/farine|fecule|maizena|amidon|poudre d'amande|amande en poudre|chapelure|panko/, 0.55],
  [/flocons|avoine|muesli|granola|corn ?flakes/, 0.4],
  [/cacao|levure|bicarbonate|cannelle|curry|cumin|paprika|curcuma|epice|piment|gingembre moulu|muscade/, 0.5],
  [/\bsel\b/, 1.2],
  [/riz|lentille|semoule|quinoa|couscous|boulgour|pois casses/, 0.85],
  [/noix|noisette|amande|pignon|graine|cacahuete|pistache|pacane/, 0.55],
  [/fromage rape|parmesan|gruyere rape|emmental rape|pecorino/, 0.4],
  [/beurre|margarine/, 0.95],
  [/creme|lait|yaourt|yogourt|bouillon|eau|vin|jus|sauce|coulis|puree/, 1.0],
];

export function densityOf(foldedName: string): number {
  for (const [re, d] of DENSITIES) if (re.test(foldedName)) return d;
  return 1;
}

function parseNumber(raw: string): number | null {
  const s = raw.trim().toLowerCase();
  if (s in WORD_NUMBERS) return WORD_NUMBERS[s]!;
  const mixed = /^(\d+)\s+(\d+)\s*\/\s*(\d+)$/.exec(s);
  if (mixed) return Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
  const frac = /^(\d+)\s*\/\s*(\d+)$/.exec(s);
  if (frac) return Number(frac[2]) === 0 ? null : Number(frac[1]) / Number(frac[2]);
  const n = Number(s.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

/** Mots de préparation retirés du nom (le nom reste celui de l'aliment acheté). */
const PREP_WORDS = String.raw`hach[ée]e?s?|[ée]minc[ée]e?s?|coup[ée]e?s?|d[ée]coup[ée]e?s?|r[âa]p[ée]e?s?|pel[ée]e?s?|[ée]pluch[ée]e?s?|lav[ée]e?s?|[ée]goutt[ée]e?s?|rinc[ée]e?s?|[ée]cras[ée]e?s?|cisel[ée]e?s?|moulue?s?|press[ée]e?s?|fondue?s?|ramollie?s?|d[ée]cortiqu[ée]e?s?|d[ée]noyaut[ée]e?s?|effil[ée]e?s?|concass[ée]e?s?|torr[ée]fi[ée]e?s?|grill[ée]e?s?|battue?s?|tamis[ée]e?s?|bross[ée]e?s?|finement|grossi[èe]rement|en (?:d[ée]s|rondelles|lamelles|morceaux|cubes|tranches|julienne|quartiers|b[âa]tonnets|brunoise|fines? tranches|poudre|grains)|bien m[ûu]re?s?|[àa] temp[ée]rature ambiante|du commerce|maison|non sucr[ée]e?s?|bio|env\.?`;
const SIZE_WORDS = String.raw`frais|fra[îi]che?s?|surgel[ée]e?s?|cuite?s?|crue?s?|entier|enti[èe]re?s?|moyen(?:ne)?s?|gros(?:se)?s?|petite?s?|grande?s?|beaux?|belles?|nature|sec|s[èe]che?s?|jeunes?|nouveaux?|nouvelles?`;
// Jamais en tête : « émincé de bœuf » est un aliment, « bœuf émincé » une préparation.
const PREP_RE = new RegExp(String.raw`(\s)(?:${PREP_WORDS})(?=\s|$)`, 'giu');
const SIZE_RE = new RegExp(String.raw`(^|\s)(?:${SIZE_WORDS})(?=\s|$)`, 'giu');

/** Nom lisible : sans parenthèses, sans « (s) », coupé à la virgule / « ou » / « pour » / « selon ». */
export function cleanName(raw: string, keepPrep = false): string {
  let s = raw
    .toLowerCase()
    .replace(/\(s\)|\(es\)|\(x\)/g, '')
    .replace(/\([^)]*\)?/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\d+(?:[.,]\d+)?\s*%(?:\s*(?:de\s+)?m\.?\s?g\.?)?/g, ' ');
  s = s.split(/\s*[,;:]\s*|\s+(?:ou|pour|selon|à volonté|au goût|\+)\s+/u)[0] ?? s;
  s = s.replace(/^\s*(?:de\s+|d'|du\s+|des\s+|de la\s+|de l')/u, '');
  if (!keepPrep) s = s.replace(PREP_RE, ' ').replace(PREP_RE, ' ');
  s = s.replace(/[.*!?«»"]/g, ' ').replace(/\s+/g, ' ').trim();
  s = s.replace(/\s+(?:et|de|d'|du|des|à|a|en)$/u, '').trim();
  return s;
}

/** Nom réduit pour la recherche : sans adjectifs de taille/fraîcheur, replié. */
export function coreName(name: string): string {
  const s = name.replace(SIZE_RE, ' ').replace(SIZE_RE, ' ').replace(/\s+/g, ' ').trim();
  return foldText(s || name);
}

/** Poids unitaire (g) d'une pièce : « <contenant> de <nom> », puis contenant, puis nom (clé la plus longue). */
export function unitWeightFor(foldedName: string, container?: string): number | null {
  const candidates = container ? [`${container} de ${foldedName}`, `${container} d'${foldedName}`, foldedName, container] : [foldedName];
  for (const text of candidates) {
    for (const w of unitWeights()) {
      if (text === w.key || new RegExp(`(^|[^a-z])${w.key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(s|x)?($|[^a-z])`).test(text)) {
        // Le contenant seul ne s'applique que s'il est la clé exacte.
        if (text === container && w.key !== container) continue;
        return w.grams;
      }
    }
  }
  return null;
}

const r1 = (n: number) => Math.round(n * 10) / 10;

export function parseIngredient(original: string): ParsedIngredient {
  let s = original.normalize('NFC').replace(/[’‘´`]/g, "'").replace(/ /g, ' ');
  s = s.replace(/(\d)\s*([½¼¾⅓⅔⅛⅕])/g, (_m, d: string, f: string) => `${d} ${FRACTIONS[f]}`);
  s = s.replace(/[½¼¾⅓⅔⅛⅕]/g, (f) => FRACTIONS[f]!);
  s = s.replace(/\s+/g, ' ').trim();

  // Masse métrique entre parenthèses (« 1 oignon (100 g) ») : prioritaire sur une estimation.
  let parenGrams: number | null = null;
  const pm = /\((?:env\.?|environ|ca\.?)?\s*(\d+(?:[.,]\d+)?)\s*(kg|g)\s*\)/i.exec(s);
  if (pm) parenGrams = Number(pm[1]!.replace(',', '.')) * (pm[2]!.toLowerCase() === 'kg' ? 1000 : 1);
  // Les parenthèses (souvent des équivalences non métriques « (1/2 tasse) », « (4 oz) ») sont retirées.
  let rest = s.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();

  let qty: number | null = null;
  let unit: UnitDef | null = null;
  const qm = QTY_RE.exec(rest);
  // « un peu de », « une pincée » : « un/une » seul suivi d'un mot non quantitatif n'est pas un nombre ici.
  if (qm && !/^(?:un|une)\s+peu\b/i.test(rest)) {
    const a = parseNumber(qm[1]!);
    const b = qm[2] ? parseNumber(qm[2]) : null;
    if (a !== null) {
      qty = b !== null && b > a ? (a + b) / 2 : a;
      rest = rest.slice(qm[0].length).trim();
    }
  } else if (/^(?:un|une)\s+(?:peu|pointe|soupçon)\s+(?:de\s+|d')/i.test(rest)) {
    rest = rest.replace(/^(?:un|une)\s+(?:peu|pointe|soupçon)\s+(?:de\s+|d')/i, '');
  } else if (/^quelques\b/i.test(rest)) {
    qty = 3;
    rest = rest.replace(/^quelques\s*/i, '');
  }
  if (qty !== null) {
    // « 2 x 400 g » : multiplicateur.
    const mult = /^x\s*(\d+(?:[.,]\d+)?)\s*/i.exec(rest);
    if (mult) {
      qty *= Number(mult[1]!.replace(',', '.'));
      rest = rest.slice(mult[0].length);
    }
    for (const def of UNITS) {
      const um = def.re.exec(rest);
      if (um) {
        unit = def;
        rest = rest.slice(um[0].length).trim();
        break;
      }
    }
  } else {
    // Quantité en fin de ligne : « Farine : 200 g », « lait 2 dl ».
    const tail = /^(.*?)[\s:,]+(\d+(?:[.,]\d+)?)\s*(kg|g|mg|ml|cl|dl|l)\.?$/i.exec(rest);
    if (tail) {
      qty = Number(tail[2]!.replace(',', '.'));
      unit = UNITS.find((d) => d.metric && d.re.test(tail[3]!)) ?? null;
      rest = tail[1]!;
    }
  }
  // « un » / « une » devant un nom sans unité (« une gousse d'ail » est déjà traité) : « un oignon » = 1 pièce.
  rest = rest.replace(/^(?:de\s+|d'|du\s+|des\s+)/i, '');
  const name = cleanName(rest) || cleanName(s) || s.toLowerCase().slice(0, 80);
  const core = coreName(name);
  const folded = foldText(name);
  const full = foldText(cleanName(rest, true) || name);
  if (EQUIPMENT_RE.test(s)) {
    return { original, quantity: null, unit: null, kind: null, grams: null, grams_estimated: false, name, core, full, equipment: true };
  }

  let quantity: number | null = null;
  let unitOut: ParsedIngredient['unit'] = null;
  let kind: QuantityKind | null = null;
  let grams: number | null = null;
  let estimated = false;

  if (qty !== null && qty > 0) {
    if (unit && unit.kind === 'mass') {
      quantity = r1(qty * unit.factor);
      unitOut = 'g';
      kind = 'mass';
      grams = quantity;
      estimated = !unit.metric;
    } else if (unit && unit.kind === 'volume') {
      quantity = r1(qty * unit.factor);
      unitOut = 'ml';
      kind = 'volume';
      grams = r1(quantity * densityOf(folded));
      estimated = !unit.metric || densityOf(folded) !== 1;
    } else {
      quantity = r1(qty);
      unitOut = 'pièce';
      kind = 'count';
      const each = unitWeightFor(folded, unit?.container) ?? unitWeightFor(core, unit?.container);
      if (each !== null) {
        grams = r1(qty * each);
        estimated = true;
      }
    }
  } else if (/^(huile|beurre|margarine)\b/.test(folded)) {
    // « huile pour la cuisson », « beurre pour faire revenir » : 10 g estimés.
    grams = 10;
    estimated = true;
  }
  if (parenGrams !== null && kind !== 'mass') {
    grams = parenGrams;
    estimated = false;
  }
  if (grams !== null && (!(grams > 0) || grams > 20_000)) grams = null;
  return { original, quantity, unit: unitOut, kind, grams, grams_estimated: grams !== null && estimated, name, core, full, equipment: false };
}
