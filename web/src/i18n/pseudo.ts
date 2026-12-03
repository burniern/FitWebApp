/**
 * Pseudo-localisation (`en-XA`, développement uniquement) : accentue chaque lettre et allonge le texte de 40 %
 * (« [Àújóúŕd'ĥúí ·····] ») pour repérer les chaînes non extraites et les mises en page trop serrées.
 * Les variables (`{{n}}`), imbrications (`$t(...)`) et balises (`<1>…</1>`) sont conservées.
 */
const MAP: Record<string, string> = {
  a: 'á', b: 'ƀ', c: 'ç', d: 'ď', e: 'é', f: 'ƒ', g: 'ĝ', h: 'ĥ', i: 'í', j: 'ĵ', k: 'ķ', l: 'ĺ', m: 'ɱ',
  n: 'ñ', o: 'ó', p: 'þ', q: 'ǫ', r: 'ŕ', s: 'š', t: 'ţ', u: 'ú', v: 'ṽ', w: 'ŵ', x: 'ẋ', y: 'ý', z: 'ž',
  A: 'Á', B: 'Ɓ', C: 'Ç', D: 'Ď', E: 'É', F: 'Ƒ', G: 'Ĝ', H: 'Ĥ', I: 'Í', J: 'Ĵ', K: 'Ķ', L: 'Ĺ', M: 'Ṁ',
  N: 'Ñ', O: 'Ó', P: 'Þ', Q: 'Ǫ', R: 'Ŕ', S: 'Š', T: 'Ţ', U: 'Ú', V: 'Ṽ', W: 'Ŵ', X: 'Ẋ', Y: 'Ý', Z: 'Ž',
};
const PROTECTED = /(\{\{[^}]*\}\}|\$t\([^)]*\)|<\/?[A-Za-z0-9_]+\s*\/?>)/;

export function pseudoize(text: string): string {
  const parts = text.split(PROTECTED);
  let letters = 0;
  const out = parts
    .map((p, i) => {
      if (i % 2 === 1) return p; // segment protégé
      return p.replace(/[A-Za-z]/g, (c) => {
        letters++;
        return MAP[c] ?? c;
      });
    })
    .join('');
  const pad = Math.ceil(Math.max(letters, text.length) * 0.4);
  return `[${out}${pad > 0 ? ' ' + '·'.repeat(pad) : ''}]`;
}

/** Applique `pseudoize` à toutes les chaînes d'un objet de traduction (récursif). */
export function pseudoizeResources<T>(value: T): T {
  if (typeof value === 'string') return pseudoize(value) as T;
  if (Array.isArray(value)) return value.map((v) => pseudoizeResources(v)) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = pseudoizeResources(v);
    return out as T;
  }
  return value;
}
