/**
 * Saisie vocale (phase 22, docs/SOCIAL.md §Saisie vocale) : analyse **à règles, sans IA**, du texte reconnu par le
 * navigateur (Web Speech API) ou tapé au clavier, en français, allemand, italien et anglais.
 *
 * Exemples : « 200 g de riz au déjeuner », « 3 séries de 10 pompes », « 2 Sätze 12 Wiederholungen Kniebeugen mit
 * 40 kg », « 30 secondes de gainage », « una banana a colazione », « 8 oz of chicken for dinner ».
 * Le résultat est une **proposition** : l'interface la fait toujours confirmer (aliment ou exercice choisi dans la
 * liste, quantités modifiables) avant tout ajout. Stockage métrique : grammes, millilitres, kilogrammes, secondes.
 * TypeScript pur, sans dépendance.
 */
import type { AppLocale, Meal } from './types';

export type VoiceUnit = 'g' | 'ml' | 'piece';

export interface VoiceFood {
  kind: 'food';
  /** Texte à rechercher dans les aliments. */
  query: string;
  /** Quantité en grammes, millilitres ou nombre de pièces. */
  quantity: number;
  unit: VoiceUnit;
  meal: Meal | null;
}
export interface VoiceExercise {
  kind: 'exercise';
  /** Texte à rechercher dans les exercices. */
  query: string;
  sets: number;
  reps: number | null;
  duration_s: number | null;
  weight_kg: number | null;
}
export type VoiceResult = VoiceFood | VoiceExercise | { kind: 'unknown' };

export const VOICE_MAX_LENGTH = 200;
const OZ_G = 28.349523125;
const LB_KG = 0.45359237;

// ───────────── Nombres en toutes lettres ─────────────

const UNITS: Readonly<Record<AppLocale, Record<string, number>>> = {
  fr: {
    zéro: 0, un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10,
    onze: 11, douze: 12, treize: 13, quatorze: 14, quinze: 15, seize: 16, vingt: 20, vingts: 20, trente: 30,
    quarante: 40, cinquante: 50, soixante: 60, cent: 100, cents: 100, mille: 1000,
  },
  de: {
    null: 0, ein: 1, eine: 1, einen: 1, eins: 1, zwei: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8,
    neun: 9, zehn: 10, elf: 11, zwölf: 12, dreizehn: 13, vierzehn: 14, fünfzehn: 15, sechzehn: 16, siebzehn: 17,
    achtzehn: 18, neunzehn: 19, zwanzig: 20, dreissig: 30, dreißig: 30, vierzig: 40, fünfzig: 50, sechzig: 60,
    siebzig: 70, achtzig: 80, neunzig: 90, hundert: 100, tausend: 1000,
  },
  it: {
    zero: 0, un: 1, uno: 1, una: 1, due: 2, tre: 3, quattro: 4, cinque: 5, sei: 6, sette: 7, otto: 8, nove: 9,
    dieci: 10, undici: 11, dodici: 12, tredici: 13, quattordici: 14, quindici: 15, sedici: 16, diciassette: 17,
    diciotto: 18, diciannove: 19, venti: 20, trenta: 30, quaranta: 40, cinquanta: 50, sessanta: 60, settanta: 70,
    ottanta: 80, novanta: 90, cento: 100, mille: 1000,
  },
  en: {
    zero: 0, one: 1, a: 1, an: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
    eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18,
    nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
    hundred: 100, thousand: 1000,
  },
};
/** « demi », « half »… : 0,5 (« un demi-litre » → 0,5 l). */
const HALF: Readonly<Record<AppLocale, string[]>> = { fr: ['demi', 'demie'], de: ['halb', 'halbe', 'halben'], it: ['mezzo', 'mezza'], en: ['half'] };

const IT_TENS: ReadonlyArray<[string, number]> = [
  ['venti', 20], ['vent', 20], ['trenta', 30], ['trent', 30], ['quaranta', 40], ['quarant', 40], ['cinquanta', 50],
  ['cinquant', 50], ['sessanta', 60], ['sessant', 60], ['settanta', 70], ['settant', 70], ['ottanta', 80],
  ['ottant', 80], ['novanta', 90], ['novant', 90],
];

/** Valeur d'un mot-nombre isolé (composés allemands et italiens compris), ou null. */
function wordValue(word: string, locale: AppLocale): number | null {
  const table = UNITS[locale];
  if (word in table) return table[word]!;
  if (locale === 'de') {
    const h = /^(.+?)hundert(.*)$/.exec(word);
    if (h) {
      const head = wordValue(h[1]!, locale);
      const tail = h[2] ? wordValue(h[2], locale) : 0;
      if (head !== null && tail !== null) return head * 100 + tail;
    }
    const und = /^(.+?)und(.+)$/.exec(word);
    if (und) {
      const a = wordValue(und[1]!, locale);
      const b = wordValue(und[2]!, locale);
      if (a !== null && b !== null && a < 10 && b >= 20) return a + b;
    }
  }
  if (locale === 'it') {
    const c = /^(.+?)cento(.*)$/.exec(word);
    if (c) {
      const head = wordValue(c[1]!, locale);
      const tail = c[2] ? wordValue(c[2], locale) : 0;
      if (head !== null && tail !== null) return head * 100 + tail;
    }
    for (const [prefix, v] of IT_TENS) {
      if (word.startsWith(prefix) && word.length > prefix.length) {
        const rest = wordValue(word.slice(prefix.length), locale);
        if (rest !== null && rest < 10) return v + rest;
      }
    }
  }
  return null;
}

/**
 * Remplace les suites de mots-nombres par des chiffres (« trois » → 3, « vingt-cinq » → 25, « quatre-vingt-dix »
 * → 90, « fünfundzwanzig » → 25, « venticinque » → 25, « two hundred » → 200). Les articles indéfinis isolés devant
 * un nom (« un yaourt », « a banana ») deviennent 1.
 */
export function wordsToNumbers(text: string, locale: AppLocale): string {
  const src = locale === 'fr' ? text.replace(/\bquatre[- ]vingts?\b/g, 'quatrevingt') : text;
  const tokens = src.split(' ');
  const out: string[] = [];
  let i = 0;
  while (i < tokens.length) {
    let total = 0;
    let current = 0;
    let used = 0;
    let j = i;
    while (j < tokens.length) {
      const tok = tokens[j]!;
      const parts = tok.split('-');
      let vals: number[] | null = [];
      for (const p of parts) {
        const v = p === 'quatrevingt' ? 80 : wordValue(p, locale);
        if (v === null) {
          vals = null;
          break;
        }
        vals.push(v);
      }
      // « et » / « and » / « e » entre deux nombres (« vingt et un », « one hundred and five »).
      const joiner = (tok === 'et' && locale === 'fr') || (tok === 'and' && locale === 'en') || (tok === 'e' && locale === 'it');
      if (joiner && used > 0 && j + 1 < tokens.length && wordValue(tokens[j + 1]!.split('-')[0]!, locale) !== null) {
        j += 1;
        continue;
      }
      if (!vals) break;
      for (const v of vals) {
        if (v === 100) current = (current || 1) * 100;
        else if (v === 1000) {
          total += (current || 1) * 1000;
          current = 0;
        } else current += v;
      }
      used += 1;
      j += 1;
    }
    if (used > 0) {
      out.push(String(total + current));
      i = j;
    } else {
      const half = HALF[locale].includes(tokens[i]!);
      out.push(half ? '0.5' : tokens[i]!);
      i += 1;
    }
  }
  return out.join(' ');
}

// ───────────── Normalisation ─────────────

export function normalizeVoiceText(raw: string): string {
  return raw
    .normalize('NFC')
    .slice(0, VOICE_MAX_LENGTH)
    .toLowerCase()
    .replace(/[’‘`´]/g, "'")
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/(\d)\s*(?:x|×)\s*(\d)/g, '$1 x $2')
    .replace(/(\d)([a-zà-ÿ])/g, '$1 $2')
    .replace(/[!?;:«»"()[\]{}]/g, ' ')
    .replace(/\.(?!\d)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// ───────────── Repas ─────────────

/** Expressions de repas par langue (les plus longues d'abord), avec les variantes régionales du français. */
function mealPhrases(locale: AppLocale, region: string | undefined): Array<[string, Meal]> {
  const r = (region ?? '').toUpperCase();
  switch (locale) {
    case 'fr': {
      // Suisse, Belgique, Québec : déjeuner (matin), dîner (midi), souper (soir). France : déjeuner (midi), dîner (soir).
      const traditional = r === 'CH' || r === 'BE' || r === 'CA';
      return [
        ['petit-déjeuner', 'breakfast'], ['petit déjeuner', 'breakfast'], ['petit-dej', 'breakfast'], ['petit dej', 'breakfast'],
        ['ce matin', 'breakfast'], ['à midi', 'lunch'], ['ce midi', 'lunch'], ['ce soir', 'dinner'],
        ['déjeuner', traditional ? 'breakfast' : 'lunch'], ['dejeuner', traditional ? 'breakfast' : 'lunch'],
        ['dîner', traditional ? 'lunch' : 'dinner'], ['diner', traditional ? 'lunch' : 'dinner'],
        ['souper', 'dinner'], ['collation', 'snack'], ['goûter', 'snack'], ['gouter', 'snack'], ['en-cas', 'snack'],
        ['encas', 'snack'], ['quatre-heures', 'snack'], ['dix-heures', 'snack'],
      ];
    }
    case 'de':
      return [
        ['heute morgen', 'breakfast'], ['frühstück', 'breakfast'], ['zmorge', 'breakfast'], ['zu mittag', 'lunch'],
        ['am mittag', 'lunch'], ['mittagessen', 'lunch'], ['zmittag', 'lunch'], ['heute abend', 'dinner'],
        ['abendessen', 'dinner'], ['nachtessen', 'dinner'], ['znacht', 'dinner'], ['abendbrot', 'dinner'],
        ['zwischenmahlzeit', 'snack'], ['znüni', 'snack'], ['zvieri', 'snack'], ['snack', 'snack'],
      ];
    case 'it':
      return [
        ['prima colazione', 'breakfast'], ['stamattina', 'breakfast'], ['colazione', 'breakfast'], ['a mezzogiorno', 'lunch'],
        ['pranzo', 'lunch'], ['stasera', 'dinner'], ['cena', 'dinner'], ['spuntino', 'snack'], ['merenda', 'snack'],
      ];
    case 'en':
      return [
        ['this morning', 'breakfast'], ['breakfast', 'breakfast'], ['at noon', 'lunch'], ['lunch', 'lunch'],
        ['this evening', 'dinner'], ['tonight', 'dinner'], ['dinner', 'dinner'], ['supper', 'dinner'],
        ['snack', 'snack'],
      ];
  }
}

/** Mots qui précèdent un repas (« au déjeuner », « zum Frühstück », « a colazione », « for lunch »). */
const MEAL_LEAD: Readonly<Record<AppLocale, string[]>> = {
  fr: ['au', 'à', 'a', 'pour', 'le', 'la', 'en', 'du', 'mon', 'ma', 'comme', 'pendant'],
  de: ['zum', 'zu', 'beim', 'als', 'am', 'zur', 'fürs', 'für', 'das', 'den', 'zum'],
  it: ['a', 'per', 'al', 'alla', 'la', 'il', 'come', 'durante'],
  en: ['for', 'at', 'with', 'my', 'as', 'during', 'the'],
};

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function extractMeal(text: string, locale: AppLocale, region?: string): { text: string; meal: Meal | null } {
  for (const [phrase, meal] of mealPhrases(locale, region)) {
    const re = new RegExp(`(^|\\s)${escapeRe(phrase)}(?=$|\\s)`);
    const m = re.exec(text);
    if (!m) continue;
    let before = text.slice(0, m.index).trim().split(' ').filter(Boolean);
    const after = text.slice(m.index + m[0].length).trim();
    while (before.length > 0 && MEAL_LEAD[locale].includes(before[before.length - 1]!)) before = before.slice(0, -1);
    return { text: [before.join(' '), after].filter(Boolean).join(' ').trim(), meal };
  }
  return { text, meal: null };
}

// ───────────── Unités ─────────────

type MassOrVolume = { unit: 'g' | 'ml'; factor: number };
const UNIT_WORDS: ReadonlyArray<[RegExp, MassOrVolume]> = [
  [/^(kg|kilos?|kilogrammes?|kilograms?|kilogramm|chili|chilo|chilogrammi|chilogrammo)$/, { unit: 'g', factor: 1000 }],
  [/^(g|gr|grs|grammes?|grams?|gramm|grammi|grammo)$/, { unit: 'g', factor: 1 }],
  [/^(ml|millilitres?|milliliters?|milliliter|millilitri|millilitro)$/, { unit: 'ml', factor: 1 }],
  [/^(cl|centilitres?|centiliters?|zentiliter|centilitri|centilitro)$/, { unit: 'ml', factor: 10 }],
  [/^(dl|décilitres?|decilitres?|deciliters?|deziliter|decilitri|decilitro)$/, { unit: 'ml', factor: 100 }],
  [/^(l|litres?|liters?|liter|litri|litro)$/, { unit: 'ml', factor: 1000 }],
  [/^(oz|ounces?)$/, { unit: 'g', factor: OZ_G }],
  [/^(lbs?|pounds?)$/, { unit: 'g', factor: LB_KG * 1000 }],
];

const FOOD_LINK = new Set(["de", "d'", 'du', 'des', 'of', 'di', 'del', 'della', 'dei', 'delle', 'degli', 'dello', "dell'", 'von', 'vom']);
const ARTICLES = new Set(['le', 'la', 'les', "l'", 'the', 'der', 'die', 'das', 'den', 'il', 'lo', 'gli', 'i', 'some', 'du', 'des', 'de']);

function cleanQuery(words: string[]): string {
  let w = words.filter(Boolean);
  // « d'avoine » → « avoine » ; « l'eau » → « eau ».
  w = w.map((x, i) => (i === 0 ? x.replace(/^(d|l|dell|dall|all|un)'/, '') : x));
  while (w.length > 0 && (FOOD_LINK.has(w[0]!) || ARTICLES.has(w[0]!))) w = w.slice(1);
  return w.join(' ').replace(/\s+/g, ' ').trim();
}

// ───────────── Exercices ─────────────

const SET_WORDS = /^(séries?|series|sets?|sätze|satz|serien|serie|tours?|rounds?|runden|giri)$/;
const REP_WORDS = /^(répétitions?|repetitions?|rép|reps?|wiederholungen|wdh|ripetizioni|ripetizione|rip)$/;
const TIMES_WORDS = /^(x|fois|mal|volte|times)$/;
const SECOND_WORDS = /^(secondes?|sec|s|sekunden|sekunde|secondi|secondo|seconds?)$/;
const MINUTE_WORDS = /^(minutes?|min|minuten|minute|minuti|minuto)$/;
const EX_LINK = new Set(['de', "d'", 'of', 'di', 'mit', 'von', 'à', 'a', 'da', 'x']);

/** Exercices au poids du corps courants : « 10 pompes » est un exercice, pas 10 pièces d'un aliment. */
const EXERCISE_HINTS = new RegExp(
  '^(pompes?|tractions?|squats?|abdos?|abdominaux|burpees?|fentes?|dips|crunchs?|gainage|planche|jumping|montées?|' +
    'push-?ups?|pull-?ups?|chin-?ups?|sit-?ups?|lunges?|plank|crunches|' +
    'liegestütze?n?|klimmzüge?n?|kniebeugen?|ausfallschritte?n?|unterarmstütz|sit-ups|' +
    'flessioni|piegamenti|trazioni|addominali|affondi|squat|plank)$',
);

function extractWeight(words: string[]): { words: string[]; weight_kg: number | null } {
  for (let i = 0; i < words.length - 1; i++) {
    const n = Number(words[i]);
    const u = words[i + 1]!;
    if (!Number.isFinite(n) || n <= 0) continue;
    let kg: number | null = null;
    if (/^(kg|kilos?|kilogrammes?|kilograms?|kilogramm|chili|chilo)$/.test(u)) kg = n;
    else if (/^(lbs?|pounds?)$/.test(u)) kg = n * LB_KG;
    if (kg === null) continue;
    let start = i;
    if (start > 0 && /^(avec|à|a|with|at|mit|con|bei|charge|de)$/.test(words[start - 1]!)) start -= 1;
    return { words: [...words.slice(0, start), ...words.slice(i + 2)], weight_kg: Math.round(kg * 100) / 100 };
  }
  return { words, weight_kg: null };
}

function parseExercise(words: string[]): VoiceExercise | null {
  const { words: w, weight_kg } = extractWeight(words);
  const num = (k: number) => (k < w.length ? Number(w[k]) : NaN);
  const isInt = (n: number) => Number.isInteger(n) && n > 0;
  let i = 0;
  let sets = 1;
  let reps: number | null = null;
  let duration: number | null = null;
  // « 3 séries (de) … » ou « 3 x 10 … »
  if (isInt(num(0)) && w[1] !== undefined && SET_WORDS.test(w[1])) {
    sets = num(0);
    i = 2;
    if (w[i] !== undefined && EX_LINK.has(w[i]!)) i += 1;
  } else if (isInt(num(0)) && w[1] !== undefined && TIMES_WORDS.test(w[1]) && isInt(num(2))) {
    sets = num(0);
    i = 2;
  }
  if (isInt(num(i))) {
    const value = num(i);
    const unit = w[i + 1];
    if (unit !== undefined && SECOND_WORDS.test(unit)) {
      duration = value;
      i += 2;
    } else if (unit !== undefined && MINUTE_WORDS.test(unit)) {
      duration = value * 60;
      i += 2;
    } else if (unit !== undefined && REP_WORDS.test(unit)) {
      reps = value;
      i += 2;
    } else if (i > 0 || (unit !== undefined && EXERCISE_HINTS.test(unit))) {
      reps = value;
      i += 1;
    } else return null;
  } else if (i === 0) return null;
  // « 3 séries de 10 répétitions de pompes » : liaison facultative avant le nom.
  while (w[i] !== undefined && (EX_LINK.has(w[i]!) || ARTICLES.has(w[i]!))) i += 1;
  const query = cleanQuery(w.slice(i));
  if (!query || sets > 50 || (reps !== null && reps > 1000) || (duration !== null && duration > 7200)) return null;
  if (reps === null && duration === null) return null;
  return { kind: 'exercise', query, sets, reps, duration_s: duration, weight_kg };
}

function parseFood(words: string[], meal: Meal | null): VoiceFood | null {
  const n = Number(words[0]);
  if (!(n > 0) || !Number.isFinite(n)) return null;
  const unitWord = words[1];
  const unit = unitWord === undefined ? undefined : UNIT_WORDS.find(([re]) => re.test(unitWord))?.[1];
  if (unit) {
    const query = cleanQuery(words.slice(2));
    if (!query) return null;
    const quantity = Math.round(n * unit.factor * 10) / 10;
    if (quantity > 10_000) return null;
    return { kind: 'food', query, quantity, unit: unit.unit, meal };
  }
  const query = cleanQuery(words.slice(1));
  if (!query || !Number.isInteger(n) || n > 50) return null;
  return { kind: 'food', query, quantity: n, unit: 'piece', meal };
}

/**
 * Analyse un texte dicté (ou tapé). `region` (code pays) précise le sens des repas en français (« dîner » = midi en
 * Suisse, en Belgique et au Québec, soir en France). Renvoie `unknown` si rien n'est reconnu avec certitude.
 */
export function parseVoice(raw: string, locale: AppLocale, region?: string): VoiceResult {
  const normalized = normalizeVoiceText(raw);
  if (!normalized) return { kind: 'unknown' };
  const withNumbers = wordsToNumbers(normalized, locale);
  const { text, meal } = extractMeal(withNumbers, locale, region);
  const words = text.split(' ').filter(Boolean);
  if (words.length < 2) return { kind: 'unknown' };
  // Un repas désigne un aliment ; sinon, un motif d'exercice l'emporte (« 3 séries de 10 pompes », « 30 s de gainage »).
  if (meal === null) {
    const ex = parseExercise(words);
    if (ex) return ex;
  }
  return parseFood(words, meal) ?? { kind: 'unknown' };
}
