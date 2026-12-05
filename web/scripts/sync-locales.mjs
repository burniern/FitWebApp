#!/usr/bin/env node
/**
 * Synchronise les fichiers de traduction DE/IT/EN avec le français (langue de référence) :
 * - ajoute les clés manquantes avec le texte français (à traduire : les tests de qualité des traductions le signalent) ;
 * - supprime les clés qui n'existent plus en français ;
 * - conserve les traductions existantes.
 * Usage : `node scripts/sync-locales.mjs` (depuis web/). Le test `src/i18n/locales.test.ts` vérifie le résultat.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DIR = new URL('../src/locales/', import.meta.url).pathname;
const LANGS = ['de', 'it', 'en'];

function sync(fr, target) {
  // Tableaux (sections des pages légales) : conservés comme tableaux, sinon `.map` échoue à l'affichage.
  if (Array.isArray(fr)) {
    const t = Array.isArray(target) ? target : target && typeof target === 'object' ? Object.values(target) : [];
    return fr.map((v, i) =>
      v && typeof v === 'object' ? sync(v, t[i] && typeof t[i] === 'object' ? t[i] : {}) : typeof t[i] === 'string' ? t[i] : v,
    );
  }
  const out = {};
  for (const [k, v] of Object.entries(fr)) {
    if (v && typeof v === 'object') out[k] = sync(v, target && typeof target[k] === 'object' ? target[k] : {});
    else out[k] = target && typeof target[k] === 'string' ? target[k] : v;
  }
  return out;
}

for (const file of readdirSync(join(DIR, 'fr'))) {
  const fr = JSON.parse(readFileSync(join(DIR, 'fr', file), 'utf8'));
  for (const lang of LANGS) {
    const path = join(DIR, lang, file);
    let current = {};
    try {
      current = JSON.parse(readFileSync(path, 'utf8'));
    } catch {
      current = {};
    }
    const merged = Object.keys(fr).length ? sync(fr, current) : {};
    writeFileSync(path, JSON.stringify(merged, null, 2) + '\n');
  }
}
console.log('Traductions synchronisées avec le français.');
