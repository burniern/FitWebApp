import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NAMESPACES } from './namespaces';

const DIR = join(__dirname, '..', 'locales');
const LANGS = ['fr', 'de', 'it', 'en'];

function keys(obj: unknown, prefix = ''): string[] {
  if (!obj || typeof obj !== 'object') return [prefix];
  return Object.entries(obj as Record<string, unknown>)
    .filter(([k]) => k !== '_status')
    .flatMap(([k, v]) => keys(v, prefix ? `${prefix}.${k}` : k));
}
const load = (lang: string, ns: string) => JSON.parse(readFileSync(join(DIR, lang, `${ns}.json`), 'utf8')) as Record<string, unknown>;

describe('fichiers de traduction', () => {
  it('un fichier par langue et par espace de noms', () => {
    for (const lang of LANGS) expect(readdirSync(join(DIR, lang)).sort()).toEqual(NAMESPACES.map((n) => `${n}.json`).sort());
  });

  it.each(NAMESPACES)('%s : mêmes clés dans les 4 langues (node scripts/sync-locales.mjs)', (ns) => {
    const ref = keys(load('fr', ns)).sort();
    for (const lang of LANGS.slice(1)) expect(keys(load(lang, ns)).sort(), `${lang}/${ns}`).toEqual(ref);
  });

  it.each(NAMESPACES)('%s : tableaux du français restés des tableaux (sections des pages légales)', (ns) => {
    const shape = (v: unknown): unknown =>
      Array.isArray(v)
        ? v.map(shape)
        : v && typeof v === 'object'
          ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== '_status').map(([k, x]) => [k, shape(x)]))
          : 'texte';
    const ref = shape(load('fr', ns));
    for (const lang of LANGS.slice(1)) expect(shape(load(lang, ns)), `${lang}/${ns}`).toEqual(ref);
  });

  it.each(NAMESPACES)('%s : mêmes variables {{x}} que le français', (ns) => {
    const fr = load('fr', ns);
    const vars = (s: unknown) => [...String(s).matchAll(/\{\{(\w+)/g)].map((m) => m[1]).sort();
    const get = (o: Record<string, unknown>, path: string) => path.split('.').reduce<unknown>((a, k) => (a as Record<string, unknown>)?.[k], o);
    for (const lang of LANGS.slice(1)) {
      const other = load(lang, ns);
      for (const k of keys(fr)) expect(vars(get(other, k)), `${lang}/${ns}:${k}`).toEqual(vars(get(fr, k)));
    }
  });
});
