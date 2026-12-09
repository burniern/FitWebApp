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
  'push.donation.title': 'Merci pour votre don 💚',
  'push.donation.body': 'Votre statut « Soutien » est actif. Merci de faire vivre FitWebApp !',
  'push.ops.title': 'FitWebApp : exploitation',
  'push.ops.backup_failed': 'La sauvegarde quotidienne de la base a échoué. Consultez le journal du conteneur.',
  'push.ops.disk_low': 'Espace disque presque plein sur le serveur ({free} % libre).',
  'push.ops.replication_stale': 'La réplication hors site (Litestream) semble arrêtée.',

  'reminder.water': 'Eau',
  'push.review.title': 'Votre bilan de la semaine',
  'push.review.body': '{logged} jour(s) noté(s) sur 7. Découvrez vos moyennes et vos progrès.',
  'push.fast.title': 'Jeûne terminé',
  'push.fast.body': 'Votre jeûne de {hours} h est atteint. Bravo !',
  'reminder.workout': 'Séance d’entraînement',
  'meal.custom': 'Repas {n}',

  'shortcut.water': '{amount} d’eau ajoutés.',
  'shortcut.weight': 'Poids noté : {amount}.',
  'shortcut.steps': '{amount} pas notés pour le {date}.',
  'shortcut.wellbeing': 'Bien-être noté pour le {date}.',
} as const;

export type MessageKey = keyof typeof FR;

/** Toutes les clés (référence : le français), pour les tests de complétude des catalogues. */
export const MESSAGE_KEYS = Object.keys(FR) as MessageKey[];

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
  'push.donation.title': 'Danke für Ihre Spende 💚',
  'push.donation.body': 'Ihr Status «Supporter» ist aktiv. Danke, dass Sie FitWebApp unterstützen!',
  'push.ops.title': 'FitWebApp: Betrieb',
  'push.ops.backup_failed': 'Die tägliche Sicherung der Datenbank ist fehlgeschlagen. Prüfen Sie das Protokoll des Containers.',
  'push.ops.disk_low': 'Der Speicherplatz auf dem Server ist fast voll ({free} % frei).',
  'push.ops.replication_stale': 'Die externe Replikation (Litestream) scheint angehalten.',

  'reminder.water': 'Wasser',
  'push.review.title': 'Ihr Wochenrückblick',
  'push.review.body': '{logged} von 7 Tagen eingetragen. Entdecken Sie Ihre Durchschnittswerte und Fortschritte.',
  'push.fast.title': 'Fasten beendet',
  'push.fast.body': 'Ihr Fasten von {hours} Std. ist erreicht. Bravo!',
  'reminder.workout': 'Training',
  'meal.custom': 'Mahlzeit {n}',

  'shortcut.water': '{amount} Wasser hinzugefügt.',
  'shortcut.weight': 'Gewicht erfasst: {amount}.',
  'shortcut.steps': '{amount} Schritte für den {date} erfasst.',
  'shortcut.wellbeing': 'Wohlbefinden für den {date} erfasst.',
};
/** Italien : vouvoiement de politesse « Lei » (comme le français), compréhensible au Tessin. */
const IT: Catalog = {
  'mail.greeting': 'Buongiorno {name},',
  'mail.signature': 'Il team di FitWebApp',
  'mail.ignore': 'Se non ha fatto Lei questa richiesta, ignori semplicemente questo messaggio.',
  'mail.link_validity': 'Questo link è valido {hours} ora/e e può essere usato una sola volta.',
  'mail.footer': 'Questa e-mail è stata inviata automaticamente da FitWebApp ({url}). La preghiamo di non rispondere.',

  'mail.verify.subject': 'Confermi il Suo indirizzo e-mail',
  'mail.verify.intro': 'Benvenuto/a su FitWebApp! Per confermare il Suo indirizzo e-mail, apra il link qui sotto:',
  'mail.verify.button': 'Conferma il mio indirizzo',
  'mail.verify.after': 'Finché il Suo indirizzo non è confermato, le funzioni di intelligenza artificiale restano disattivate.',

  'mail.reset.subject': 'Reimpostazione della Sua password',
  'mail.reset.intro': 'È stata richiesta la reimpostazione della password del Suo account «{username}». Per scegliere una nuova password, apra il link qui sotto:',
  'mail.reset.by_admin': 'Questa reimpostazione è stata richiesta dall’amministrazione di FitWebApp, su Sua richiesta.',
  'mail.reset.button': 'Scegli una nuova password',
  'mail.reset.after': 'Tutte le Sue sessioni verranno chiuse. L’eventuale 2FA resterà richiesta all’accesso.',

  'mail.change.subject': 'Confermi il Suo nuovo indirizzo e-mail',
  'mail.change.intro': 'Ha chiesto di usare questo indirizzo per il Suo account FitWebApp «{username}». Per confermarlo, apra il link qui sotto:',
  'mail.change.button': 'Conferma questo indirizzo',

  'mail.changed.subject': 'Il Suo indirizzo e-mail è stato modificato',
  'mail.changed.intro': 'L’indirizzo e-mail del Suo account FitWebApp «{username}» è appena stato sostituito da un altro indirizzo.',
  'mail.changed.after': 'Se non ha fatto Lei questa modifica, reimposti la password e contatti l’amministrazione.',

  'mail.login.subject': 'Nuovo accesso al Suo account',
  'mail.login.intro': 'È stato effettuato un nuovo accesso al Suo account FitWebApp «{username}» il {date} (indirizzo IP {ip}).',
  'mail.login.after': 'Se era Lei, non deve fare nulla. Altrimenti, cambi la password e chiuda le altre sessioni in «Il mio account».',

  'mail.exists.subject': 'Tentativo di iscrizione con il Suo indirizzo',
  'mail.exists.intro': 'Qualcuno ha tentato di creare un account FitWebApp con il Suo indirizzo e-mail, che è già associato a un account.',
  'mail.exists.after': 'Se era Lei, acceda con il Suo account esistente o usi «Password dimenticata». Altrimenti, ignori questo messaggio: non è stato creato alcun account.',

  'push.test.title': 'FitWebApp',
  'push.test.body': 'Notifiche attivate ✅',
  'push.rest.title': 'Recupero finito 💪',
  'push.rest.body': 'Tocca alla serie successiva!',
  'push.rest.body_exercise': 'Tocca alla serie successiva: {exercise}',
  'push.meal.body': 'Si ricordi di registrare il Suo pasto.',
  'push.meal.remaining': 'Le restano {energy} oggi.',
  'push.meal.over': 'Obiettivo superato di {energy} oggi.',
  'push.water.title': 'Idratazione 💧',
  'push.water.progress': 'Ha bevuto {drunk} ml su {target} ml.',
  'push.water.today': 'Oggi ha bevuto {drunk} ml. Si ricordi di bere.',
  'push.workout.next': 'In programma: {day} ({program}).',
  'push.workout.default': 'È l’ora della Sua sessione di allenamento!',
  'push.batch.ready.title': 'Batch cooking pronto',
  'push.batch.ready.body': 'Il Suo piano di {count} ricetta/e è pronto: {titles}.',
  'push.batch.failed.title': 'Batch cooking',
  'push.batch.failed.body': 'La generazione del piano non è riuscita. Apra il piano per saperne di più.',
  'push.donation.title': 'Grazie per la Sua donazione 💚',
  'push.donation.body': 'Il Suo stato «Supporter» è attivo. Grazie per sostenere FitWebApp!',
  'push.ops.title': 'FitWebApp: gestione',
  'push.ops.backup_failed': 'Il backup giornaliero della banca dati non è riuscito. Consulti il registro del container.',
  'push.ops.disk_low': 'Lo spazio su disco del server è quasi esaurito ({free} % libero).',
  'push.ops.replication_stale': 'La replica esterna (Litestream) sembra ferma.',

  'reminder.water': 'Acqua',
  'push.review.title': 'Il Suo bilancio della settimana',
  'push.review.body': '{logged} giorni su 7 registrati. Scopra le Sue medie e i Suoi progressi.',
  'push.fast.title': 'Digiuno terminato',
  'push.fast.body': 'Ha raggiunto il Suo digiuno di {hours} h. Complimenti!',
  'reminder.workout': 'Sessione di allenamento',
  'meal.custom': 'Pasto {n}',

  'shortcut.water': '{amount} di acqua aggiunti.',
  'shortcut.weight': 'Peso registrato: {amount}.',
  'shortcut.steps': '{amount} passi registrati per il {date}.',
  'shortcut.wellbeing': 'Benessere registrato per il {date}.',
};

/** Anglais britannique (programme, colour, litre…), ton neutre. */
const EN: Catalog = {
  'mail.greeting': 'Hello {name},',
  'mail.signature': 'The FitWebApp team',
  'mail.ignore': 'If you did not make this request, simply ignore this message.',
  'mail.link_validity': 'This link is valid for {hours} hour(s) and can only be used once.',
  'mail.footer': 'This email was sent automatically by FitWebApp ({url}). Please do not reply.',

  'mail.verify.subject': 'Confirm your email address',
  'mail.verify.intro': 'Welcome to FitWebApp! To confirm your email address, open the link below:',
  'mail.verify.button': 'Confirm my address',
  'mail.verify.after': 'Until your address is confirmed, the artificial intelligence features remain switched off.',

  'mail.reset.subject': 'Resetting your password',
  'mail.reset.intro': 'A password reset has been requested for your account “{username}”. To choose a new password, open the link below:',
  'mail.reset.by_admin': 'This reset was requested by the FitWebApp administrators, at your request.',
  'mail.reset.button': 'Choose a new password',
  'mail.reset.after': 'All your sessions will be closed. If you use 2FA, it will still be required when you sign in.',

  'mail.change.subject': 'Confirm your new email address',
  'mail.change.intro': 'You asked to use this address for your FitWebApp account “{username}”. To confirm it, open the link below:',
  'mail.change.button': 'Confirm this address',

  'mail.changed.subject': 'Your email address has been changed',
  'mail.changed.intro': 'The email address of your FitWebApp account “{username}” has just been replaced by another address.',
  'mail.changed.after': 'If you did not make this change, reset your password and contact the administrators.',

  'mail.login.subject': 'New sign-in to your account',
  'mail.login.intro': 'There was a new sign-in to your FitWebApp account “{username}” on {date} (IP address {ip}).',
  'mail.login.after': 'If this was you, there is nothing to do. Otherwise, change your password and sign out your other sessions in “My account”.',

  'mail.exists.subject': 'Sign-up attempt with your address',
  'mail.exists.intro': 'Someone tried to create a FitWebApp account with your email address, which is already linked to an account.',
  'mail.exists.after': 'If this was you, sign in with your existing account or use “Forgotten your password?”. Otherwise, ignore this message: no account has been created.',

  'push.test.title': 'FitWebApp',
  'push.test.body': 'Notifications turned on ✅',
  'push.rest.title': 'Rest over 💪',
  'push.rest.body': 'Time for your next set!',
  'push.rest.body_exercise': 'Time for your next set: {exercise}',
  'push.meal.body': 'Remember to log your meal.',
  'push.meal.remaining': 'You have {energy} left today.',
  'push.meal.over': 'Target exceeded by {energy} today.',
  'push.water.title': 'Hydration 💧',
  'push.water.progress': 'You have drunk {drunk} ml of {target} ml.',
  'push.water.today': 'You have drunk {drunk} ml today. Remember to drink.',
  'push.workout.next': 'On the programme: {day} ({program}).',
  'push.workout.default': 'Time for your workout!',
  'push.batch.ready.title': 'Batch cooking ready',
  'push.batch.ready.body': 'Your plan with {count} recipe(s) is ready: {titles}.',
  'push.batch.failed.title': 'Batch cooking',
  'push.batch.failed.body': 'The plan could not be generated. Open the plan to find out more.',
  'push.donation.title': 'Thank you for your donation 💚',
  'push.donation.body': 'Your “Supporter” status is active. Thank you for keeping FitWebApp going!',
  'push.ops.title': 'FitWebApp: operations',
  'push.ops.backup_failed': 'The daily database backup failed. Check the container log.',
  'push.ops.disk_low': 'Disk space on the server is almost full ({free}% free).',
  'push.ops.replication_stale': 'Off-site replication (Litestream) appears to have stopped.',

  'reminder.water': 'Water',
  'push.review.title': 'Your weekly review',
  'push.review.body': '{logged} of 7 days logged. See your averages and progress.',
  'push.fast.title': 'Fast complete',
  'push.fast.body': 'You have reached your {hours} h fast. Well done!',
  'reminder.workout': 'Workout',
  'meal.custom': 'Meal {n}',

  'shortcut.water': '{amount} of water added.',
  'shortcut.weight': 'Weight logged: {amount}.',
  'shortcut.steps': '{amount} steps logged for {date}.',
  'shortcut.wellbeing': 'Wellbeing logged for {date}.',
};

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
