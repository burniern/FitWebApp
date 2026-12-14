/**
 * Qualité de la traduction allemande (allemand de Suisse, vouvoiement « Sie ») :
 * - aucune valeur identique au français, sauf liste blanche justifiée (noms propres, unités, sigles, formats) ;
 * - aucun « ß » (orthographe suisse : « ss ») ;
 * - mêmes variables {{x}} et mêmes balises <x>…</x> (composant Trans) que le français ;
 * - pas de tutoiement (« du », « dein »…) ni de mots français oubliés ;
 * - guillemets suisses «…» sans espace intérieure.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NAMESPACES } from './namespaces';

const DIR = join(__dirname, '..', 'locales');

function flat(obj: unknown, prefix = ''): [string, string][] {
  if (typeof obj === 'string') return [[prefix, obj]];
  if (Array.isArray(obj)) return obj.flatMap((v, i) => flat(v, `${prefix}.${i}`));
  if (obj && typeof obj === 'object') {
    return Object.entries(obj as Record<string, unknown>)
      .filter(([k]) => k !== '_status')
      .flatMap(([k, v]) => flat(v, prefix ? `${prefix}.${k}` : k));
  }
  return [];
}

const load = (lang: string, ns: string) => new Map(flat(JSON.parse(readFileSync(join(DIR, lang, `${ns}.json`), 'utf8'))));

/** Valeurs identiques au français admises : mots identiques dans les deux langues, noms propres, sigles. */
const SAME_AS_FRENCH = new Set([
  'common:appName', // FitWebApp
  'common:nav.profile', // « Profil » en allemand aussi
  'common:macros.proteinShort', // P = Protein
  'common:macros.proteinLetter',
  'admin:audit.methods.passkey', // terme fixe
  'admin:audit.details.limit', // « Limite » : helvétisme usuel
  'admin:audit.details.version',
  'admin:super.health.cloudflare_access', // nom de produit
  'admin:sa.settings.linkUrl', // « Adresse (https://) »
  'auth:security.passkeys', // « Passkeys (Face ID) »
  'batch:recipe.total', // « Total » : usuel en Suisse
  'batch:plan.fallback', // « Plan »
  'batch:plan.tabs.plan',
  'coach:kinds.kettlebells',
  'coach:gear.defaultNames.kettlebells',
  'coach:stagnation.title',
  'coach:gear.min',
  'coach:gear.max',
  'journal:food.sources.off', // Open Food Facts
  'journal:food.sources.ciqual', // Ciqual : nom propre de la table de l'ANSES
  'journal:photo.total',
  'journal:micros.calcium_mg',
  'profile:support.kinds.twint',
  'profile:support.kinds.paypal',
  'profile:support.mine.sources.twint', // noms de marque
  'profile:support.mine.sources.paypal',
  'admin:sa.donations.sources.stripe',
  'admin:sa.donations.sources.twint',
  'admin:sa.donations.sources.paypal',
  'profile:about.version',
  'social:person.cardio', // « Cardio » : même mot en allemand
  'social:shared.cardio',
  'social:tour.steps.profile.title', // « Profil »
  'profile:reminders.days.wed.initial', // M(ittwoch)
  'profile:reminders.days.sat.initial', // S(amstag)
  'training:detail.coach',
  'training:detail.min',
  'training:detail.max',
  'training:editor.level', // « Niveau »
  'training:cardio.title', // « Cardio » : même mot en allemand
  'progress:tabs.cardio',
  'progress:review.activity.cardio',
  'health:import.sources.mfp', // MyFitnessPal (nom de marque)
]);

/** Valeur sans mot à traduire : variables, balises, unités, symboles et chiffres seulement. */
const UNITS = /\b(?:g|kg|ml|cm|in|ft|s|kcal|kJ|XXXX|bpm|mmHg|min|h)\b/g;
function isFormatOnly(v: string): boolean {
  const rest = v
    .replace(/\{\{[^}]+\}\}/g, '')
    .replace(/<\/?[\w-]+>/g, '')
    .replace(UNITS, '');
  return !/\p{L}{2,}/u.test(rest);
}

const tags = (s: string) => [...s.matchAll(/<\/?([\w-]+)>/g)].map((m) => m[0]).sort();
const vars = (s: string) => [...s.matchAll(/\{\{(\w+)/g)].map((m) => m[1]).sort();

describe.each(NAMESPACES)('allemand — %s', (ns) => {
  const fr = load('fr', ns);
  const de = load('de', ns);

  it('chaque valeur est traduite (sauf liste blanche)', () => {
    const same = [...fr].filter(([k, v]) => de.get(k) === v && !isFormatOnly(v) && !SAME_AS_FRENCH.has(`${ns}:${k}`));
    expect(same.map(([k, v]) => `${ns}:${k} = ${v}`)).toEqual([]);
  });

  it('aucun « ß » (orthographe suisse)', () => {
    expect([...de].filter(([, v]) => v.includes('ß')).map(([k]) => k)).toEqual([]);
  });

  it('mêmes variables et balises que le français', () => {
    for (const [k, v] of fr) {
      const d = de.get(k) ?? '';
      expect(vars(d), `${ns}:${k}`).toEqual(vars(v));
      expect(tags(d), `${ns}:${k}`).toEqual(tags(v));
    }
  });

  it('vouvoiement, pas de français oublié, guillemets suisses', () => {
    const bad = [...de].filter(([, v]) => {
      const text = v.replace(/\{\{[^}]+\}\}/g, '');
      return (
        /\b(du|dich|dir|dein|deine|deinen|deinem|deiner|deines)\b/.test(text) ||
        /\b(vous|votre|vos|avec|pour|dans|une|séance|aliment|réessayez)\b/i.test(text) ||
        /« | »/.test(text)
      );
    });
    expect(bad.map(([k, v]) => `${ns}:${k} = ${v}`)).toEqual([]);
  });
});

describe('détecteur de valeurs non traduites', () => {
  it('ignore les formats purs et repère le texte', () => {
    expect(isFormatOnly('{{weight}} × {{reps}}')).toBe(true);
    expect(isFormatOnly('/ {{target}} {{unit}}')).toBe(true);
    expect(isFormatOnly('−15 s')).toBe(true);
    expect(isFormatOnly('Ajouter {{meal}}')).toBe(false);
  });
});
