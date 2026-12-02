/**
 * Conversion du contenu des pages externes (donnée non fiable) en texte brut : balises supprimées, entités
 * décodées, espaces normalisés, longueur bornée. Le résultat n'est jamais interprété comme du HTML.
 */

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ensp: ' ', emsp: ' ', thinsp: ' ', shy: '',
  rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', laquo: '«', raquo: '»', hellip: '…', ndash: '–', mdash: '—',
  deg: '°', frac12: '½', frac14: '¼', frac34: '¾', frac13: '⅓', frac23: '⅔', times: '×', middot: '·', bull: '•',
  euro: '€', copy: '©', reg: '®', trade: '™', oelig: 'œ', OElig: 'Œ', aelig: 'æ', AElig: 'Æ', szlig: 'ß',
  agrave: 'à', aacute: 'á', acirc: 'â', atilde: 'ã', auml: 'ä', aring: 'å', ccedil: 'ç', egrave: 'è', eacute: 'é',
  ecirc: 'ê', euml: 'ë', igrave: 'ì', iacute: 'í', icirc: 'î', iuml: 'ï', ntilde: 'ñ', ograve: 'ò', oacute: 'ó',
  ocirc: 'ô', otilde: 'õ', ouml: 'ö', oslash: 'ø', ugrave: 'ù', uacute: 'ú', ucirc: 'û', uuml: 'ü', yacute: 'ý',
  yuml: 'ÿ', Agrave: 'À', Aacute: 'Á', Acirc: 'Â', Auml: 'Ä', Ccedil: 'Ç', Egrave: 'È', Eacute: 'É', Ecirc: 'Ê',
  Euml: 'Ë', Icirc: 'Î', Iuml: 'Ï', Ocirc: 'Ô', Ouml: 'Ö', Ugrave: 'Ù', Ucirc: 'Û', Uuml: 'Ü', micro: 'µ',
};

/** Décode les entités HTML (nommées courantes, décimales, hexadécimales). */
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z][a-z0-9]{1,8});?/gi, (m, code: string) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      if (!Number.isFinite(n) || n <= 0 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) return '';
      return String.fromCodePoint(n);
    }
    const v = NAMED_ENTITIES[code];
    return v ?? m;
  });
}

/** Supprime les balises, commentaires, scripts et styles (le contenu des scripts/styles est retiré). */
export function stripTags(s: string): string {
  return s
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template|iframe|svg|math)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<\/?(br|p|div|li|tr|td|th|h[1-6]|ul|ol)\b[^>]*>/gi, ' ')
    .replace(/<\/?[a-z!?/][^>]*>/gi, '')
    .replace(/<\/?[a-z][^>]*$/i, '');
}

/**
 * Texte brut borné : balises retirées, entités décodées (puis balises éventuellement reconstituées par le décodage
 * de nouveau retirées), caractères de contrôle supprimés, espaces fusionnés.
 */
export function plainText(input: unknown, maxLen: number): string {
  if (typeof input !== 'string' && typeof input !== 'number') return '';
  let s = String(input);
  if (s.length > maxLen * 20) s = s.slice(0, maxLen * 20);
  s = stripTags(s);
  s = decodeEntities(s);
  s = stripTags(s);
  s = s
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2064\ufeff]/g, ' ')
    .replace(/[<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (s.length > maxLen) s = `${s.slice(0, maxLen - 1).trimEnd()}…`;
  return s;
}

/** Minuscules sans accents, ligatures dépliées (« Œufs » → « oeufs »). */
export function foldText(s: string): string {
  return s
    .replace(/œ/g, 'oe')
    .replace(/Œ/g, 'OE')
    .replace(/æ/g, 'ae')
    .replace(/Æ/g, 'AE')
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[’‘`´]/g, "'");
}
