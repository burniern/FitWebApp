# Lancement public — plan directeur (phases 10 à 17)

Décisions du propriétaire (questions interactives du 2026-12-02), après trois études (architecture, juridique/dons, UX/i18n). Ce document est **normatif** pour les phases 10+ ; il complète `docs/SECURITE.md` (qui reste valable sauf mention contraire ci-dessous).

## 1. Décisions

| Sujet | Décision |
|---|---|
| Modèle | **Gratuit pour tout le monde**, financé par des **dons**. Aucune fonction n'est bloquée sans IA ; l'IA est un bonus |
| IA | Petit **quota gratuit** pour tous, quota plus élevé en **remerciement discrétionnaire** aux donateurs (statut « Soutien » ~3 mois après tout don, sans grille de prix, non garanti). Modèle **économique** : Haiku 5.5 (photo), Sonnet 5.5 (programmes) ; **budget global 30 CHF/mois** avec coupure automatique de l'IA gratuite au-delà ; plafond aussi dans la console Anthropic |
| Dons | **TWINT** (via l'association), **PayPal**, **Stripe Payment Links**. Reconnaissance **manuelle** par le super admin au lancement, **automatique** ensuite (webhook Stripe avec référence opaque) |
| Structure | **Association** (art. 60 ss CC) : reçoit les dons, responsable des données, adresse distincte du domicile |
| Hébergement | **NAS actuel** au départ (phase « amis »), mais **tout préparé comme un vrai serveur** : image Docker portable, sauvegardes hors site automatiques, guide de migration vers un serveur suisse (Infomaniak) ou Fly.io. **Pas de Vercel** (offre gratuite incompatible avec les dons et quotas trop bas ; offre payante = réécriture) |
| Inscription | **Libre** (e-mail vérifié, Cloudflare Turnstile, limites) avec un **interrupteur super admin** « sur invitation uniquement » pour la phase amis |
| E-mails | **Resend** (vérification, réinitialisation, alertes), domaine du propriétaire (SPF/DKIM/DMARC chez Cloudflare) |
| 2FA | **Facultative** pour les utilisateurs (passkey ou mot de passe + e-mail vérifié), **obligatoire** pour admins et super admin |
| Cloudflare Access | **Retiré** devant l'application (incompatible avec l'inscription libre) ; Tunnel conservé, WAF/limitation Cloudflare gratuits, Turnstile |
| Super admin | Nouveau rôle `superadmin` : statistiques agrégées, réglages (inscription, quotas, budget IA, coupure IA), comptes (lien de réinitialisation, retrait 2FA, désactivation, suppression, statut donateur), audit. **Aucun accès aux données de santé** des utilisateurs ; jamais de mot de passe visible ou fixé |
| Langues | **FR, DE, IT, EN** dès le lancement, interface **et** contenus du catalogue (exercices, consignes, programmes, aliments, libellés) traduits **une fois pour toutes** dans le dépôt (pas de traduction IA à la demande) |
| Marché | **Francophonie d'abord** (CH, FR, BE, CA), ouvert à tous |
| Unités | **Métrique + impérial au choix** (stockage toujours métrique, affichage selon préférence). La règle 2 de CLAUDE.md est amendée |
| Noms des repas | **Selon le pays** (CH : petit-déjeuner/dîner/souper ; FR : petit-déjeuner/déjeuner/dîner ; DE, IT, EN…) **et personnalisables** (renommer, ajouter des prises) |
| Fuseau | Par utilisateur (fin de `Europe/Zurich` global) |
| Design | Thèmes **clair + sombre + automatique**, accent vert conservé (variantes accessibles en clair), **mode « grand confort » complet** (texte, contraste, interface simplifiée), WCAG 2.2 AA, respect de la taille de texte du système |
| Responsive | **iPhone, tablette, PC à 100 %** : barre basse → rail → barre latérale, mises en page en grilles, dialogues centrés sur grand écran, tableaux pour l'admin |
| Mode salle | **Mode tablette en salle** dédié (paysage, très gros chiffres, écran maintenu allumé) |
| Nom | **FitWebApp** conservé |
| Batch cooking | **Import par lien uniquement** (recherche automatique désactivée), recettes dans la **bibliothèque personnelle** (plus de cache partagé), **photos chargées depuis le site d'origine** (pas de copie ; CSP élargie aux domaines d'images des sites autorisés, `referrerpolicy=no-referrer`). Analyse d'ingrédients FR au lancement ; DE/IT/EN ensuite |
| Âge minimum | **18 ans** (données de santé, politique d'usage d'Anthropic) |
| Légal | Politique de confidentialité, CGU, mentions légales, avertissement médical, consentement exprès aux données de santé, mention « IA » sur les résultats IA ; à **faire valider** par un juriste/fiduciaire avant l'ouverture publique (représentant RGPD art. 27 si ouverture UE) |

## 2. Phases

| Phase | Branche | Contenu |
|---|---|---|
| 10 | `phase/10-ouverture` | Inscription libre (e-mail vérifié, Resend, Turnstile, limites, interrupteur), réinitialisation par e-mail, 2FA facultative/obligatoire admins, rôle super admin + statistiques + réglages, retrait de Cloudflare Access, statut donateur manuel + quotas IA par statut + budget/coupe-circuit + modèles par fonction, capacité IA par utilisateur (aucun bouton mort), 18+, consentement santé, pages légales (modèles), batch cooking : import par lien seul + bibliothèque personnelle + photos d'origine |
| 11 | `phase/11-coach` | **Coach de musculation** (voir `docs/COACH.md`) : double progression, matériel réel (lieux, haltères, barre + disques, machines), séance proposée par le coach sans IA, suggestions de charge sur toute séance, stagnation signalée |
| 12 | `phase/12-fondations-ui` | Design system : jetons clair/sombre/contraste, typographie en rem + taille système, `prefers-reduced-motion`, coquille responsive (barre basse / rail / barre latérale), `ResponsiveDialog`, infrastructure i18n (react-i18next, namespaces, types, détection, pseudo-locale), préférences utilisateur (langue, pays, fuseau, unités, thème, confort, noms de repas) |
| 13 | `phase/13-ecrans` | Refonte écran par écran en parallèle (Aujourd'hui/Progrès, Journal, Entraînement + mode salle, Profil/Compte/Sécurité/Admin, Batch) : responsive, extraction des chaînes, mode confort, langage simple |
| 14 | `phase/14-traductions` | Traductions DE/IT/EN de l'interface, des e-mails, notifications et messages serveur ; catalogue traduit (exercices + consignes, programmes, libellés, aliments OSAV en 4 langues, noms OFF par langue, recherche multilingue) ; unités impériales ; noms de repas par pays |
| 15 | `phase/15-dons-auto` | Webhook Stripe (référence opaque), table des dons, expiration du statut, page « Soutenir » (TWINT/PayPal/Stripe, transparence des coûts) |
| 16 | `phase/16-production` | Sauvegardes hors site (Litestream → R2/B2), supervision, guide de migration NAS → serveur, tests de charge, matrice E2E (390/820/1180/1440 px × fr/de/en × clair/sombre/confort) + axe-core, test avec des seniors |
| 17 | — | Ouverture publique (après validation juridique) |

## 3. Fonctionnement avant configuration des services externes

Le propriétaire configurera Resend, Turnstile, les dons, etc. **en une fois à la fin du chantier**. D'ici là (et en phase « amis » sur le NAS) l'application fonctionne entièrement : sans e-mails, la vérification n'est pas exigée et le super admin génère des liens de réinitialisation affichés à l'écran ; sans Turnstile, seules les limites applicatives protègent l'inscription ; sans liens de dons, la page Soutenir indique « bientôt ». Le tableau de bord super admin affiche l'état de chaque service. Une **liste de contrôle finale** (`docs/CHECKLIST_LANCEMENT.md`) regroupera toutes les actions du propriétaire, dans l'ordre.
