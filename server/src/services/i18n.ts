/**
 * Traductions des textes produits par le serveur (e-mails, notifications push, libellés par défaut).
 * Le français est la langue de référence (catalogue complet) ; les catalogues de, it et en sont en place et seront
 * remplis en phase 14 (docs/LANCEMENT_PUBLIC.md) : toute clé absente, et toute locale inconnue, retombe sur le
 * français. Paramètres : `{nom}` remplacé par `params.nom` (texte brut ; l'échappement HTML est fait par les modèles).
 * Les noms de repas par défaut (selon la langue et le pays) sont fournis pour les quatre langues (`defaultMealLabel`).
 */
import type { AppLocale, Meal } from '../../../shared/types';

const FR = {
  'mail.greeting': 'Bonjour {name},',
  'mail.signature': 'L’équipe FitWebApp',
  'mail.ignore': 'Si vous n’êtes pas à l’origine de cette demande, ignorez simplement ce message.',
  'mail.link_validity': 'Ce lien est valable {hours} heure(s) et ne peut servir qu’une seule fois.',
  'mail.footer': 'Cet e-mail a été envoyé automatiquement par FitWebApp ({url}). Merci de ne pas y répondre.',

  'mail.verify.subject': 'Confirmez votre adresse e-mail',
  'mail.verify.intro': 'Bienvenue sur FitWebApp ! Pour confirmer votre adresse e-mail, ouvrez le lien ci-dessous :',
  'mail.verify.button': 'Confirmer mon adresse',
  'mail.verify.after': 'Tant que votre adresse n’est pas confirmée, les fonctions d’intelligence artificielle restent désactivées.',

  'mail.reset.subject': 'Réinitialisation de votre mot de passe',
  'mail.reset.intro': 'Une réinitialisation du mot de passe de votre compte « {username} » a été demandée. Pour choisir un nouveau mot de passe, ouvrez le lien ci-dessous :',
  'mail.reset.by_admin': 'Cette réinitialisation a été demandée par l’administration de FitWebApp, à votre demande.',
  'mail.reset.button': 'Choisir un nouveau mot de passe',
  'mail.reset.after': 'Toutes vos sessions seront fermées. Votre double authentification éventuelle restera demandée à la connexion.',

  'mail.change.subject': 'Confirmez votre nouvelle adresse e-mail',
  'mail.change.intro': 'Vous avez demandé à utiliser cette adresse pour votre compte FitWebApp « {username} ». Pour la confirmer, ouvrez le lien ci-dessous :',
  'mail.change.button': 'Confirmer cette adresse',

  'mail.changed.subject': 'Votre adresse e-mail a été modifiée',
  'mail.changed.intro': 'L’adresse e-mail de votre compte FitWebApp « {username} » vient d’être remplacée par une autre adresse.',
  'mail.changed.after': 'Si vous n’êtes pas à l’origine de ce changement, réinitialisez votre mot de passe et contactez l’administration.',

  'mail.login.subject': 'Nouvelle connexion à votre compte',
  'mail.login.intro': 'Une nouvelle connexion à votre compte FitWebApp « {username} » a eu lieu le {date} (adresse IP {ip}).',
  'mail.login.after': 'Si c’était bien vous, rien à faire. Sinon, changez votre mot de passe et fermez les autres sessions dans « Mon compte ».',

  'mail.exists.subject': 'Tentative d’inscription avec votre adresse',
  'mail.exists.intro': 'Quelqu’un a tenté de créer un compte FitWebApp avec votre adresse e-mail, qui est déjà associée à un compte.',
  'mail.exists.after': 'Si c’était vous, connectez-vous avec votre compte existant ou utilisez « Mot de passe oublié ». Sinon, ignorez ce message : aucun compte n’a été créé.',

  'push.test.title': 'FitWebApp',
  'push.test.body': 'Notifications activées ✅',
  'push.rest.title': 'Repos terminé 💪',
  'push.rest.body': 'Place à la série suivante !',
  'push.rest.body_exercise': 'Place à la série suivante : {exercise}',
  'push.meal.body': 'Pensez à noter votre repas.',
  'push.meal.remaining': 'Il vous reste {energy} aujourd’hui.',
  'push.meal.over': 'Objectif dépassé de {energy} aujourd’hui.',
  'push.water.title': 'Hydratation 💧',
  'push.water.progress': 'Vous avez bu {drunk} ml sur {target} ml.',
  'push.water.today': 'Vous avez bu {drunk} ml aujourd’hui. Pensez à boire.',
  'push.workout.next': 'Au programme : {day} ({program}).',
  'push.workout.default': 'C’est l’heure de votre séance d’entraînement !',
  'push.batch.ready.title': 'Batch cooking prêt',
  'push.batch.ready.body': 'Votre plan de {count} recette(s) est prêt : {titles}.',
  'push.batch.failed.title': 'Batch cooking',
  'push.batch.failed.body': 'La génération du plan n’a pas abouti. Ouvrez le plan pour en savoir plus.',

  'reminder.water': 'Eau',
  'reminder.workout': 'Séance d’entraînement',
  'meal.custom': 'Repas {n}',
} as const;

export type MessageKey = keyof typeof FR;

type Catalog = Readonly<Partial<Record<MessageKey, string>>>;

/** Catalogues DE/IT/EN : à compléter en phase 14 (repli sur le français pour toute clé absente). */
const DE: Catalog = {
  // Allemand de Suisse : vouvoiement (« Sie »), jamais de « ß », guillemets «…».
  'mail.greeting': 'Guten Tag {name}',
  'mail.signature': 'Ihr FitWebApp-Team',
  'mail.ignore': 'Falls Sie diese Anfrage nicht gestellt haben, können Sie diese Nachricht einfach ignorieren.',
  'mail.link_validity': 'Dieser Link ist {hours} Stunde(n) gültig und kann nur einmal verwendet werden.',
  'mail.footer': 'Diese E-Mail wurde automatisch von FitWebApp ({url}) gesendet. Bitte antworten Sie nicht darauf.',

  'mail.verify.subject': 'Bestätigen Sie Ihre E-Mail-Adresse',
  'mail.verify.intro': 'Willkommen bei FitWebApp! Um Ihre E-Mail-Adresse zu bestätigen, öffnen Sie den folgenden Link:',
  'mail.verify.button': 'Adresse bestätigen',
  'mail.verify.after': 'Solange Ihre Adresse nicht bestätigt ist, bleiben die Funktionen der künstlichen Intelligenz deaktiviert.',

  'mail.reset.subject': 'Zurücksetzen Ihres Passworts',
  'mail.reset.intro': 'Für Ihr Konto «{username}» wurde das Zurücksetzen des Passworts angefordert. Um ein neues Passwort zu wählen, öffnen Sie den folgenden Link:',
  'mail.reset.by_admin': 'Dieses Zurücksetzen wurde auf Ihren Wunsch von der Administration von FitWebApp angefordert.',
  'mail.reset.button': 'Neues Passwort wählen',
  'mail.reset.after': 'Alle Ihre Sitzungen werden beendet. Eine allfällige Zwei-Faktor-Authentifizierung wird bei der Anmeldung weiterhin verlangt.',

  'mail.change.subject': 'Bestätigen Sie Ihre neue E-Mail-Adresse',
  'mail.change.intro': 'Sie möchten diese Adresse für Ihr FitWebApp-Konto «{username}» verwenden. Um sie zu bestätigen, öffnen Sie den folgenden Link:',
  'mail.change.button': 'Diese Adresse bestätigen',

  'mail.changed.subject': 'Ihre E-Mail-Adresse wurde geändert',
  'mail.changed.intro': 'Die E-Mail-Adresse Ihres FitWebApp-Kontos «{username}» wurde soeben durch eine andere Adresse ersetzt.',
  'mail.changed.after': 'Falls Sie diese Änderung nicht vorgenommen haben, setzen Sie Ihr Passwort zurück und wenden Sie sich an die Administration.',

  'mail.login.subject': 'Neue Anmeldung bei Ihrem Konto',
  'mail.login.intro': 'Am {date} gab es eine neue Anmeldung bei Ihrem FitWebApp-Konto «{username}» (IP-Adresse {ip}).',
  'mail.login.after': 'Wenn Sie das waren, müssen Sie nichts tun. Andernfalls ändern Sie Ihr Passwort und beenden Sie die anderen Sitzungen unter «Mein Konto».',

  'mail.exists.subject': 'Registrierungsversuch mit Ihrer Adresse',
  'mail.exists.intro': 'Jemand hat versucht, mit Ihrer E-Mail-Adresse ein FitWebApp-Konto zu erstellen. Diese Adresse ist bereits mit einem Konto verknüpft.',
  'mail.exists.after': 'Wenn Sie das waren, melden Sie sich mit Ihrem bestehenden Konto an oder verwenden Sie «Passwort vergessen». Andernfalls ignorieren Sie diese Nachricht: Es wurde kein Konto erstellt.',

  'push.test.title': 'FitWebApp',
  'push.test.body': 'Benachrichtigungen aktiviert ✅',
  'push.rest.title': 'Pause vorbei 💪',
  'push.rest.body': 'Weiter zum nächsten Satz!',
  'push.rest.body_exercise': 'Weiter zum nächsten Satz: {exercise}',
  'push.meal.body': 'Denken Sie daran, Ihre Mahlzeit einzutragen.',
  'push.meal.remaining': 'Heute bleiben Ihnen noch {energy}.',
  'push.meal.over': 'Ziel heute um {energy} überschritten.',
  'push.water.title': 'Trinken 💧',
  'push.water.progress': 'Sie haben {drunk} ml von {target} ml getrunken.',
  'push.water.today': 'Sie haben heute {drunk} ml getrunken. Denken Sie ans Trinken.',
  'push.workout.next': 'Auf dem Programm: {day} ({program}).',
  'push.workout.default': 'Zeit für Ihr Training!',
  'push.batch.ready.title': 'Batch-Cooking bereit',
  'push.batch.ready.body': 'Ihr Plan mit {count} Rezept(en) ist bereit: {titles}.',
  'push.batch.failed.title': 'Batch-Cooking',
  'push.batch.failed.body': 'Der Plan konnte nicht erstellt werden. Öffnen Sie den Plan, um mehr zu erfahren.',

  'reminder.water': 'Wasser',
  'reminder.workout': 'Training',
  'meal.custom': 'Mahlzeit {n}',
};
const IT: Catalog = {};
const EN: Catalog = {};

const CATALOGS: Readonly<Record<AppLocale, Catalog>> = { fr: FR, de: DE, it: IT, en: EN };

/** Langue prise en charge pour une locale (« fr-CH » → « fr »), français par défaut. */
export function languageOf(locale: string | null | undefined): AppLocale {
  const lang = (locale ?? 'fr').slice(0, 2).toLowerCase();
  return lang in CATALOGS ? (lang as AppLocale) : 'fr';
}

export function t(locale: string | null | undefined, key: MessageKey, params: Record<string, string | number> = {}): string {
  const text = CATALOGS[languageOf(locale)][key] ?? FR[key];
  return text.replace(/\{(\w+)\}/g, (m, name: string) => (name in params ? String(params[name]) : m));
}

// ───────────── Noms de repas par défaut (langue + pays) ─────────────

type StandardMealLabels = Readonly<Record<Meal, string>>;

const MEAL_LABELS: Readonly<Record<AppLocale, StandardMealLabels>> = {
  // France (et défaut francophone hors CH/BE/CA) : déjeuner = midi, dîner = soir.
  fr: { breakfast: 'Petit-déjeuner', lunch: 'Déjeuner', dinner: 'Dîner', snack: 'Collations' },
  de: { breakfast: 'Frühstück', lunch: 'Mittagessen', dinner: 'Abendessen', snack: 'Zwischenmahlzeiten' },
  it: { breakfast: 'Colazione', lunch: 'Pranzo', dinner: 'Cena', snack: 'Spuntini' },
  en: { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snacks' },
};
/** Suisse, Belgique, Canada (français) : dîner = midi, souper = soir. */
const FR_CH_BE_CA: StandardMealLabels = { breakfast: 'Petit-déjeuner', lunch: 'Dîner', dinner: 'Souper', snack: 'Collations' };
const FR_SOUPER_REGIONS = new Set(['CH', 'BE', 'CA']);

/** Nom par défaut d'un repas standard selon la langue et le pays (CH/BE/CA : petit-déjeuner/dîner/souper). */
export function defaultMealLabel(meal: Meal, locale: string | null | undefined, region: string | null | undefined): string {
  const lang = languageOf(locale);
  if (lang === 'fr' && FR_SOUPER_REGIONS.has((region ?? '').toUpperCase())) return FR_CH_BE_CA[meal];
  return MEAL_LABELS[lang][meal];
}

/** Étiquette de langue BCP 47 pour `Intl` (« fr » + « CH » → « fr-CH ») ; repli « fr-CH » si invalide. */
export function intlLocale(locale: string | null | undefined, region?: string | null): string {
  const lang = languageOf(locale);
  const tag = region ? `${lang}-${region.toUpperCase()}` : lang;
  try {
    return Intl.getCanonicalLocales(tag)[0] ?? 'fr-CH';
  } catch {
    return 'fr-CH';
  }
}
