/**
 * Traductions des textes produits par le serveur (e-mails). Phase 10 : français uniquement ; les autres langues
 * (de, it, en) viendront en phase 13 (docs/LANCEMENT_PUBLIC.md) — toute locale inconnue retombe sur le français.
 * Paramètres : `{nom}` remplacé par `params.nom` (texte brut ; l'échappement HTML est fait par les modèles).
 */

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
} as const;

export type MessageKey = keyof typeof FR;

const CATALOGS: Record<string, Readonly<Record<MessageKey, string>>> = { fr: FR };

/** Langue prise en charge pour une locale (« fr-CH » → « fr »), français par défaut. */
export function languageOf(locale: string | null | undefined): string {
  const lang = (locale ?? 'fr').slice(0, 2).toLowerCase();
  return lang in CATALOGS ? lang : 'fr';
}

export function t(locale: string | null | undefined, key: MessageKey, params: Record<string, string | number> = {}): string {
  const text = CATALOGS[languageOf(locale)]![key] ?? FR[key];
  return text.replace(/\{(\w+)\}/g, (m, name: string) => (name in params ? String(params[name]) : m));
}
