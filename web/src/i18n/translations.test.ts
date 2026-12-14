/**
 * Qualité des traductions italienne et anglaise (phase 14) :
 * - aucune valeur identique au français (sauf termes invariables : noms propres, unités, sigles) ;
 * - mêmes variables {{x}} et mêmes balises <x>…</x> (composant Trans) que le français ;
 * - anglais britannique (colour, programme, litre, centre, organise…), italien au vouvoiement « Lei ».
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NAMESPACES } from './namespaces';

const DIR = join(__dirname, '..', 'locales');
type Tree = { [k: string]: string | Tree | Tree[] | string[] };

function flatten(obj: unknown, prefix = '', out: Record<string, string> = {}): Record<string, string> {
  if (typeof obj === 'string') out[prefix] = obj;
  else if (obj && typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj as Tree)) if (k !== '_status') flatten(v, prefix ? `${prefix}.${k}` : k, out);
  }
  return out;
}
const load = (lang: string): Record<string, string> =>
  Object.assign({}, ...NAMESPACES.map((ns) => flatten(JSON.parse(readFileSync(join(DIR, lang, `${ns}.json`), 'utf8')), ns)));

const FR = load('fr');
const LANGS = { it: load('it'), en: load('en') };

/**
 * Termes invariables (identiques en français, italien et anglais) : retirés avant de chercher du texte à traduire.
 * Noms propres, sigles, unités et termes fixes du glossaire (Coach, Passkey, 2FA, Batch cooking, Supporter…).
 */
const INVARIANT = [
  'FitWebApp', 'Batch cooking', 'Cloudflare Access', 'Cloudflare', 'Turnstile', 'Open Food Facts', 'TWINT', 'PayPal', 'Stripe',
  'Face ID', 'Touch ID', 'iCloud', 'iPhone', 'Super admin', 'Coach', 'Passkeys?', 'passkeys?', '2FA', '1RM', 'OFF', 'EZ',
  'Kettlebells?', 'kettlebells?', 'Volume', 'Records?', 'records?', 'Total', 'Notifications', 'Administration', 'Description',
  'Notes', 'Note', 'Date', 'Photo', 'Version', 'Configuration', 'Options', 'Minimum', 'Maximum', 'Min', 'Max', 'Total', 'Machine',
  'Triceps', 'Biceps', 'Quadriceps', 'Sodium', 'Potassium', 'Calcium', 'Zinc', 'Programme', 'Invitations?', 'Session', 'Code',
  'Plan', 'Instructions', 'Abdominaux', 'Supporter', 'Air fryer', 'Slow cooker', 'Account', 'Backup', 'Hosting', 'Hotel',
  'kcal', 'kJ', 'MB', 'min', 'ml', 'kg', 'lb', 'cm', 'in', 'ft', 'fl oz', 'g', 'h', 's', 'd', 'P', 'W', 'R', 'C', 'F', 'G', 'L', 'M',
  'T', 'S', 'D', 'V', 'J', 'BW', 'CL', 'CHF', 'JSON', 'API', 'HTTPS', 'XXXX-XXXX', 'en-XA', 'Unlicense', 'ODbL', 'naehrwertdaten.ch',
  'free-exercise-db', 'Ciqual', 'ANSES', 'menuCH', 'TDEE', 'BMR', 'IA', 'AI', 'Cardio', 'MET', 'iOS', 'Safari', 'Windows', 'PC', 'Thermomix', 'Cookeo', 'Google Authenticator', '1Password',
  'MyFitnessPal', 'mmHg', 'bpm', 'CSV',
];
const INVARIANT_RE = new RegExp(`(?<![\\p{L}])(?:${INVARIANT.join('|')})(?![\\p{L}])`, 'gu');
/** Reste-t-il du texte traduisible une fois retirés variables, balises et termes invariables ? */
const hasWords = (s: string) => /\p{L}{2,}/u.test(s.replace(/\{\{[^}]+\}\}/g, ' ').replace(/<\/?\w+>/g, ' ').replace(INVARIANT_RE, ' '));

/** Valeurs identiques au français, acceptées clé par clé (justification). */
const SAME_OK: Record<'it' | 'en', Record<string, string>> = {
  it: {
    'training.detail.min': 'abréviation « Min. » identique en italien',
    'training.detail.max': 'abréviation « Max. » identique en italien',
    'coach.gear.bandLevels.heavy': 'élastique « Forte » : même mot en italien',
    'profile.reminders.days.mon.short': 'abréviation « Lun » identique',
    'profile.reminders.days.tue.short': 'abréviation « Mar » identique',
    'profile.reminders.days.wed.short': 'abréviation « Mer » identique',
    'profile.reminders.days.fri.short': 'abréviation « Ven » identique',
    'admin.audit.details.limit': '« Limite » : même mot en italien',
    'admin.audit.details.email': '« E-mail » : même mot en italien',
    'admin.audit.details.via': '« Origine » : même mot en italien',
    'admin.audit.details.budget_chf': '« Budget IA (CHF) » : mêmes mots en italien',
    'admin.audit.values.via.email': '« e-mail » : même mot en italien',
    'admin.audit.settings.ai_monthly_budget_chf': '« budget IA » : mêmes mots en italien',
    'admin.user.accessTitle': '« E-mail Cloudflare Access » : mêmes mots en italien',
  },
  en: {
    'social.challenges.participants': '« Participants » : même mot en anglais',
    'social.shares.category.nutrition': '« Nutrition » : même mot en anglais',
    'training.info.imageAlt': '« position » : même mot en anglais',
    'training.exercises.allMuscles': '« Muscles » : même mot en anglais',
    'training.programs.title': '« Programmes » : orthographe britannique, identique au français',
    'training.cardio.fields.minutes': '« Minutes » : même mot en anglais',
    'training.cardio.fields.distance': '« Distance » : même mot en anglais',
    'training.cardio.stopwatch.pause': '« Pause » : même mot en anglais',
    'training.group.kinds.superset': '« Superset » : terme de musculation identique en anglais',
    'training.group.kinds.circuit': '« Circuit » : même mot en anglais',
    'progress.tabs.nutrition': '« Nutrition » : même mot en anglais',
    'health.form.minutes': '« Minutes » : même mot en anglais',
    'health.report.sectionsTitle': '« Sections » : même mot en anglais',
    'health.import.columns.date': '« date » : même mot en anglais (nom de colonne)',
    'profile.page.version': '« version » : même mot en anglais',
    'profile.notif.type': '« Type » : même mot en anglais',
    'batch.new.exclusions': '« Exclusions » : même mot en anglais',
    'legal.docs.conditions.sections.9.title': '« Contact » : même mot en anglais',
    'legal.docs.confidentialite.sections.8.title': '« Contact » : même mot en anglais',
  },
};

const vars = (s: string) => [...s.matchAll(/\{\{\s*(\w+)/g)].map((m) => m[1]).sort();
const tags = (s: string) => [...s.matchAll(/<\/?(\w+)>/g)].map((m) => m[0]).sort();

describe.each(Object.entries(LANGS))('traduction %s', (lang, tr) => {
  const l = lang as 'it' | 'en';

  it('aucune clé manquante ni en trop', () => {
    expect(Object.keys(tr).sort()).toEqual(Object.keys(FR).sort());
  });

  it('aucune valeur restée en français (hors termes invariables et liste blanche justifiée)', () => {
    const same = Object.keys(FR).filter((k) => tr[k] === FR[k] && hasWords(FR[k]!) && !(k in SAME_OK[l]));
    expect(same).toEqual([]);
  });

  it('mêmes variables {{x}} et mêmes balises <x> que le français', () => {
    for (const k of Object.keys(FR)) {
      expect(vars(tr[k] ?? ''), `${lang}:${k}`).toEqual(vars(FR[k]!));
      expect(tags(tr[k] ?? ''), `${lang}:${k}`).toEqual(tags(FR[k]!));
    }
  });

  it('pas de mots français oubliés', () => {
    const french = /\b(vous|votre|vos|avec|pour|être|aujourd’hui|séance|repas|réglages|enregistrer)\b/i;
    const hits = Object.entries(tr).filter(([, v]) => french.test(v));
    expect(hits).toEqual([]);
  });
});

describe('anglais britannique', () => {
  it('aucune graphie américaine courante', () => {
    const us =
      /\b(colors?|programs?|liters?|centers?|organiz\w*|favorites?|behaviors?|analyz\w*|fibers?|grays?|catalogs?|optimiz\w*|recogniz\w*|personaliz\w*|customiz\w*|canceled|traveled|labeled|meters?|centimeters?|kilometers?|ounces? \(US\))\b/i;
    const hits = Object.entries(LANGS.en).filter(([, v]) => us.test(v));
    expect(hits).toEqual([]);
  });
});

describe('italien', () => {
  it('vouvoiement « Lei » : aucune forme de tutoiement', () => {
    const tu = /\b(tu|tuo|tua|tuoi|tue|ti|puoi|vuoi|devi|hai|sei sicuro|sei pronto|scegli il tuo)\b/i;
    // « Scegli », « Inizia »… à l’impératif sur les boutons restent acceptables (libellés d’action, comme en français
    // « Ajouter ») ; on vérifie ici l’absence de pronoms et de verbes conjugués à la 2ᵉ personne du singulier.
    const hits = Object.entries(LANGS.it).filter(([, v]) => tu.test(v));
    expect(hits).toEqual([]);
  });

  it('les possessifs de politesse prennent la majuscule (Suo, Sua, Suoi, Sue)', () => {
    const lower = /\b(il suo|la sua|i suoi|le sue) (account|profilo|indirizzo|password|telefono|iPhone|dispositivo|identità|consenso|dati|obiettiv\w+|pasti|sessioni)\b/;
    // Administration : « suo/sua » minuscule = le compte d’une autre personne (3ᵉ personne), pas le vouvoiement.
    const hits = Object.entries(LANGS.it).filter(([k, v]) => !k.startsWith('admin.') && lower.test(v));
    expect(hits).toEqual([]);
  });
});
