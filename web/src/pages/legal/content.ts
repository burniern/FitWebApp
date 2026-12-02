/**
 * Pages légales : MODÈLES à faire valider par un juriste / une fiduciaire avant l'ouverture publique
 * (docs/LANCEMENT_PUBLIC.md). Les éléments entre crochets sont à compléter par l'association.
 * Texte structuré (titres + paragraphes + listes) pour faciliter la relecture et la traduction (phase 13).
 */

export type LegalSlug = 'conditions' | 'confidentialite' | 'mentions' | 'avertissement-medical';

export interface LegalSection {
  title: string;
  paragraphs?: string[];
  items?: string[];
}

export interface LegalDocument {
  slug: LegalSlug;
  title: string;
  short: string;
  updated: string;
  sections: LegalSection[];
}

export const LEGAL_DRAFT_NOTICE = 'Modèle à faire valider par un juriste. Ce texte n’est pas encore définitif.';

const ASSOCIATION = '[Nom de l’association], association au sens des articles 60 et suivants du Code civil suisse';
const CONTACT = '[adresse e-mail de contact]';
const ADDRESS = '[adresse postale de l’association]';

export const LEGAL_DOCUMENTS: Record<LegalSlug, LegalDocument> = {
  conditions: {
    slug: 'conditions',
    title: 'Conditions d’utilisation',
    short: 'Conditions',
    updated: '2 décembre 2026',
    sections: [
      {
        title: '1. Qui propose FitWebApp',
        paragraphs: [
          `FitWebApp est proposée par ${ASSOCIATION}, ${ADDRESS} (ci-après « l’association »).`,
          'L’application est gratuite pour tout le monde, sans publicité. Elle est financée par des dons volontaires.',
        ],
      },
      {
        title: '2. Qui peut utiliser l’application',
        items: [
          'Vous devez avoir au moins 18 ans, car l’application traite des données de santé.',
          'Un compte est personnel : ne partagez pas vos moyens de connexion.',
          'Vous vous engagez à fournir une adresse e-mail valide et à la garder à jour.',
        ],
      },
      {
        title: '3. Ce que fait l’application',
        paragraphs: [
          'FitWebApp vous aide à suivre votre alimentation, votre poids, vos mensurations et vos séances d’entraînement. Les valeurs calculées (calories, objectifs, portions) sont des estimations.',
          'L’application ne remplace pas un avis médical (voir l’avertissement médical).',
        ],
      },
      {
        title: '4. Assistant IA (facultatif)',
        items: [
          'Certaines fonctions utilisent une intelligence artificielle (analyse de photos de repas, proposition de programmes). Elles sont signalées par la mention « IA ».',
          'Les résultats de l’IA peuvent être faux : vérifiez-les avant de les enregistrer.',
          'L’IA est un bonus : toutes les fonctions de l’app restent utilisables sans elle.',
          'Un nombre limité d’analyses est offert à chacun. L’association peut adapter ces limites ou suspendre l’IA, notamment pour respecter son budget.',
        ],
      },
      {
        title: '5. Dons et statut « Soutien »',
        paragraphs: [
          'Les dons sont libres et ne constituent pas l’achat d’un service. À titre de remerciement discrétionnaire, les personnes qui soutiennent l’app reçoivent généralement plus d’analyses IA pendant environ 3 mois, sans garantie ni droit acquis.',
        ],
      },
      {
        title: '6. Comportements interdits',
        items: [
          'Tenter d’accéder aux données d’autres personnes ou de contourner les protections.',
          'Automatiser des inscriptions ou des requêtes, ou surcharger le service.',
          'Utiliser l’application à des fins illégales.',
        ],
      },
      {
        title: '7. Disponibilité et responsabilité',
        paragraphs: [
          'L’association fait de son mieux pour assurer un service fiable, sans garantie de disponibilité continue. Dans les limites permises par la loi, sa responsabilité est exclue pour les dommages indirects et pour les décisions prises sur la base des estimations de l’application.',
        ],
      },
      {
        title: '8. Fin du compte',
        paragraphs: [
          'Vous pouvez exporter vos données et supprimer votre compte à tout moment depuis Profil › Sécurité. L’association peut désactiver un compte en cas d’abus.',
        ],
      },
      {
        title: '9. Modifications et droit applicable',
        paragraphs: [
          'En cas de modification importante de ces conditions, votre accord vous sera demandé à nouveau dans l’application.',
          'Le droit suisse est applicable. For : [siège de l’association], sous réserve des fors impératifs.',
        ],
      },
      { title: '10. Contact', paragraphs: [`Pour toute question : ${CONTACT}.`] },
    ],
  },
  confidentialite: {
    slug: 'confidentialite',
    title: 'Politique de confidentialité',
    short: 'Confidentialité',
    updated: '2 décembre 2026',
    sections: [
      {
        title: '1. Responsable du traitement',
        paragraphs: [`${ASSOCIATION}, ${ADDRESS}. Contact : ${CONTACT}.`],
      },
      {
        title: '2. Données traitées',
        items: [
          'Compte : adresse e-mail, nom d’utilisateur, nom affiché, année de naissance, moyens de connexion (mot de passe chiffré de manière irréversible, passkeys).',
          'Données de santé : repas et nutrition, poids, mensurations, profil (sexe, taille, niveau d’activité, objectifs), séances d’entraînement.',
          'Données techniques : journal de sécurité (connexions, adresse IP, type d’appareil), nécessaire pour protéger votre compte.',
          'Photos de repas envoyées à l’assistant : analysées puis non conservées.',
        ],
      },
      {
        title: '3. Données de santé et consentement',
        paragraphs: [
          'Vos données de santé sont des données sensibles. Nous les traitons uniquement avec votre consentement exprès, donné à l’inscription, et seulement pour vous fournir le service (suivi, calculs, graphiques).',
          'Vous pouvez retirer votre consentement en supprimant votre compte ; vos données sont alors effacées.',
        ],
      },
      {
        title: '4. Ce que nous ne faisons pas',
        items: [
          'Aucune vente ni location de vos données.',
          'Aucune publicité, aucun traceur publicitaire.',
          'Les administrateurs de la plateforme n’ont pas accès à vos données de santé ; ils ne voient que des statistiques globales.',
        ],
      },
      {
        title: '5. Sous-traitants',
        items: [
          'Anthropic (États-Unis) : analyse des photos de repas et proposition de programmes, uniquement quand vous utilisez l’assistant IA. Les contenus envoyés ne servent pas à entraîner les modèles selon les conditions commerciales d’Anthropic.',
          'Resend : envoi des e-mails (vérification d’adresse, réinitialisation du mot de passe).',
          'Cloudflare : protection du réseau et vérification anti-robots (Turnstile).',
          'Hébergement : [lieu d’hébergement, p. ex. serveur en Suisse].',
        ],
        paragraphs: [
          'Certains sous-traitants sont situés hors de Suisse et de l’UE. Les transferts sont encadrés par des garanties appropriées (p. ex. clauses contractuelles types).',
        ],
      },
      {
        title: '6. Durée de conservation',
        paragraphs: [
          'Vos données sont conservées tant que votre compte existe. Le journal de sécurité est conservé [durée] puis supprimé. Les sauvegardes sont effacées après [durée].',
        ],
      },
      {
        title: '7. Vos droits',
        items: [
          'Accès et copie : export complet depuis Profil › Sécurité.',
          'Rectification : directement dans l’application.',
          'Effacement : suppression du compte depuis Profil › Sécurité.',
          'Opposition, limitation, portabilité, retrait du consentement : écrivez-nous.',
          'Vous pouvez aussi vous adresser au Préposé fédéral à la protection des données et à la transparence (PFPDT) ou à l’autorité de votre pays.',
        ],
      },
      {
        title: '8. Sécurité',
        paragraphs: [
          'Connexion chiffrée (HTTPS), passkeys, double authentification possible, mots de passe chiffrés de manière irréversible, isolation stricte des données entre comptes.',
        ],
      },
      { title: '9. Contact', paragraphs: [`Pour exercer vos droits : ${CONTACT}.`] },
    ],
  },
  mentions: {
    slug: 'mentions',
    title: 'Mentions légales',
    short: 'Mentions légales',
    updated: '2 décembre 2026',
    sections: [
      { title: 'Éditeur', paragraphs: [`${ASSOCIATION}.`, `Adresse : ${ADDRESS}.`, `Contact : ${CONTACT}.`] },
      { title: 'Responsable de la publication', paragraphs: ['[Nom de la personne responsable, fonction au sein de l’association].'] },
      { title: 'Hébergement', paragraphs: ['[Nom et adresse de l’hébergeur].'] },
      {
        title: 'Sources des données',
        items: [
          'Base de données suisse des valeurs nutritives (OSAV), naehrwertdaten.ch.',
          'Open Food Facts, licence ODbL.',
          'free-exercise-db (domaine public).',
          'Recettes : sites d’origine, liens et photos affichés depuis ces sites.',
        ],
      },
      { title: 'Représentant dans l’UE', paragraphs: ['[À désigner si l’application est ouverte au public de l’Union européenne (art. 27 RGPD).]'] },
    ],
  },
  'avertissement-medical': {
    slug: 'avertissement-medical',
    title: 'Avertissement médical',
    short: 'Avertissement médical',
    updated: '2 décembre 2026',
    sections: [
      {
        title: 'Pas un dispositif médical',
        paragraphs: [
          'FitWebApp est un outil de suivi personnel. Ce n’est pas un dispositif médical et elle ne pose aucun diagnostic.',
        ],
      },
      {
        title: 'Des estimations',
        paragraphs: [
          'Les besoins caloriques, objectifs, portions et valeurs nutritionnelles sont des estimations basées sur des formules générales et des bases de données. Les résultats de l’assistant IA peuvent contenir des erreurs.',
        ],
      },
      {
        title: 'Demandez conseil',
        items: [
          'Consultez un médecin ou un·e diététicien·ne avant de changer fortement votre alimentation ou de commencer un entraînement intensif.',
          'C’est particulièrement important en cas de grossesse, de maladie chronique, de traitement médical ou d’antécédents de troubles alimentaires.',
          'Arrêtez l’effort et demandez de l’aide en cas de douleur, malaise ou essoufflement inhabituel.',
        ],
      },
      {
        title: 'Urgence',
        paragraphs: ['En cas d’urgence, appelez le 144 (Suisse) ou le 112.'],
      },
    ],
  },
};

export const LEGAL_ORDER: LegalSlug[] = ['conditions', 'confidentialite', 'mentions', 'avertissement-medical'];

export const isLegalSlug = (v: string | undefined): v is LegalSlug => !!v && (LEGAL_ORDER as string[]).includes(v);
