# Avancement

État au 2026-12-06 : **les phases 1 à 16 sont terminées** (1 à 15 fusionnées sur `main`, 16 validée sur `phase/16-production`) ; l'application est prête pour le lancement public, qui ne dépend plus que de la liste de contrôle du propriétaire (`docs/CHECKLIST_LANCEMENT.md`). Chaque fusion a été validée par le testeur-relecteur (relecture, tests, captures iPhone) et par la CI (tests, E2E Chromium + WebKit, image Docker multi-arch publiée sur GHCR).

## Fait

- **Phase 1 — Fondations** : squelette server/web/shared, authentification par mot de passe (session 180 jours, limitation des tentatives par IP + plafond global), schéma SQLite + migrations, PWA (manifest, icônes iOS, service worker), design system sombre (accent `#C6FF3D`), Dockerfile multi-arch non root, docker-compose (app + Watchtower), CI GitHub Actions → GHCR, README, sauvegarde quotidienne cohérente de la base.
- **Phase 2 — Profil & objectifs** : onboarding en 4 étapes, Mifflin-St Jeor + facteur d'activité + objectif, macros, objectifs automatiques (suivent la dernière pesée) ou manuels, pesées et mensurations avec graphiques (tendance 7 jours), écran « À propos » (sources).
- **Phase 3 — Nutrition** : base suisse des valeurs nutritives (1246 aliments) importée au démarrage, Open Food Facts (code-barres, recherche, cache local), recherche plein texte insensible aux accents, journal par repas, eau (+250/+500 ml en un tap), saisie manuelle et ajout rapide, scan de code-barres ZXing, analyse photo par Claude (liste corrigeable), repas favoris, recettes par portion, micronutriments, tableau de bord du jour, historique nutrition 7/30 jours.
- **Phase 4 — Entraînement** : 876 exercices free-exercise-db (noms en français, images téléchargées sur le NAS au 1er démarrage, consignes traduites à la demande par Claude), recherche classée, séance en cours hors ligne (IndexedDB + synchro idempotente, survit au rechargement), reprise des charges de la dernière fois, minuteur de repos (son + notification push), modèles, 4 programmes tout faits, programmes générés par Claude et modifiables, records (charge max, 1RM Epley, volume), progression par exercice, historique. Correctif de sécurité : contournement de l'authentification par chemin encodé (`/%61pi/...`).
- **Phase 5 — Notifications** : Web Push (VAPID auto-générées), activation guidée sur iPhone, notification de fin de repos envoyée par le serveur, rappels configurables (repas, eau, séances, personnalisés) au fuseau Europe/Zurich avec contenu utile (kcal restantes, eau bue, prochaine séance).
- **Phase 6 — Finitions** : audit complet (français, métrique, cibles ≥ 48 px, formats fr-CH), ErrorBoundary, comportement hors ligne homogène, en-têtes de sécurité et CSP stricte, index SQLite, E2E sous WebKit (moteur de Safari) dans la CI, vérification Docker complète (y compris un cycle de mise à jour Watchtower), README final.

- **Phase 7 — Comptes et sécurité** : comptes sur invitation (premier admin par lien affiché dans les journaux, rattachement des données existantes), passkeys (Face ID), mot de passe scrypt + TOTP obligatoire en secours, codes de secours, réauthentification pour les actions sensibles, sessions révocables, administration (invitations, désactivation, réinitialisation, quotas IA, journal d'audit), isolation stricte des données par `user_id` (matrice IDOR sur toutes les routes), CSRF, quota IA par utilisateur, export et suppression du compte. Test d'intrusion indépendant sur la liste « 14/14 » : aucune vulnérabilité critique ou haute.
- **Phase 8 — Cloudflare** : Tunnel + Access, JWT Access vérifié par le backend, aucun port publié, conteneurs en lecture seule sans capacités, jeton du tunnel isolé (`tunnel.env`), proxys de confiance limités à `cloudflared`, CI de sécurité (gitleaks, npm audit, Trivy, Dependabot, actions épinglées), guide `docs/CLOUDFLARE.md`.

- **Phase 9 — Batch cooking (gratuit, sans IA)** : plans paramétrables (jours, repas, nombre de recettes, temps, régime, envies, convives, appareils) à partir de vraies recettes (recherche Marmiton/Swissmilk dans le respect de robots.txt, import par lien depuis 7 sites, lecture JSON-LD/microdonnées), nutrition calculée avec la base suisse, portions ajustées aux objectifs, liste des courses par rayon (ordre personnalisable, partage, hors ligne), ordre de préparation, repas « Prévu » à confirmer d'un tap dans le journal, photos via un proxy sécurisé, noms de repas suisses dans toute l'app.

- **Phase 10 — Ouverture au public** : inscription libre avec interrupteur « sur invitation » (codes à usages), e-mails Resend (vérification, mot de passe oublié) avec mode « e-mails désactivés », Turnstile, 18 ans minimum, consentement aux données de santé, pages légales (modèles), 2FA facultative pour les utilisateurs et obligatoire pour les admins, rôle super admin (statistiques agrégées, réglages, donateurs, codes, configuration), IA par palier (gratuit / Soutien) avec budget mensuel et coupe-circuit, aucune fonction bloquée sans IA, page Soutenir, batch cooking par import de lien uniquement, Cloudflare Access retiré.

- **Phase 11 — Coach de musculation** (gratuit, sans IA) : double progression (fourchettes de répétitions, saut de charge > 10 % → répétitions d'abord), matériel réel par lieu (haltères fixes/réglables, barre + disques avec chargement par côté, machines pas/min/max/micro-plaque, kettlebells, élastiques, lests), séance proposée par le coach (programme ou objectif, temps, matériel, récupération 48 h, équilibre poussée/tirage/jambes, mode confort), suggestions de charge sur toute séance (aussi hors ligne), saisie rapide charge × répétitions, historique série par série par équipement, stagnation signalée avec conseils.

- **Phase 12 — Fondations de l'interface** : jetons de design (thèmes clair / sombre / auto, contraste élevé, test WCAG), mode « grand confort », coquille responsive (barre basse iPhone, rail tablette, barre latérale PC), i18n FR/DE/IT/EN (espaces de noms typés, textes DE/IT/EN à traduire en phase 14), unités (stockage métrique ; choix impérial/kJ masqué jusqu'à la fin de la phase 13), noms de repas selon le pays et personnalisables, page Préférences synchronisée entre appareils, fuseau horaire par utilisateur (serveur et client), E2E tablette et bureau.
- **Phase 13 — Refonte des écrans** : tous les écrans responsive (iPhone, tablette, PC) et extraits pour la traduction, grand confort simplifié partout, unités impériales et kJ ouvertes, mode salle pour tablette, prises supplémentaires dans le journal et le batch, i18next 27, accessibilité des composants partagés.

- **Phase 14 — Traductions** : allemand de Suisse (« Sie », « ss »), italien (« Lei »), anglais britannique ; catalogue multilingue (aliments OSAV en 4 langues, recherche plein texte multilingue, noms d'exercices DE/IT rédigés à la main, programmes tout faits traduits), erreurs du serveur à clé stable traduites par le client, notifications et e-mails dans la langue du compte, pages légales en 4 langues (modèles).
- **Phase 15 — Dons automatiques** (`docs/DONS.md`) : table `donations` et statut « Soutien » calculé, webhook Stripe signé sans SDK à référence opaque, remboursements, saisie manuelle TWINT/PayPal par le super admin, onglet Dons, « Mon soutien », rappel avant expiration, transparence des coûts.
- **Phase 16 — Production** : réplication hors site Litestream (profil Compose `litestream`, R2 par défaut, SSE-C, image épinglée par digest, conteneur durci), `scripts/restore.sh` (`--check` sans interruption, `--apply` avec confirmation, `--timestamp`, `--from-file`) vérifié de bout en bout par `scripts/verify-restore.sh` contre un faux S3 ; copie locale vérifiée (`quick_check`) avec rétention `BACKUP_RETENTION_DAYS`, commandes `backup` et `check-db` ; `GET /api/health/ready` publique sans détail ; pings Healthchecks.io / Uptime Kuma (liste d'hôtes autorisés) ; alertes push au super admin (une par 24 h et par motif) ; arrêt propre sur SIGTERM (point de contrôle WAL PASSIVE, garde de 20 s) ; tests de charge `load/` et index couvrant des records (migration 015) ; image sans npm ; matrice E2E de qualité visible (390/820/1180/1440 px × fr/de/it/en × clair/sombre/confort) + axe-core, zoom 200 %, clavier, mouvement réduit, workflow `e2e-matrice.yml` ; protocole `docs/TEST_SENIORS.md` ; guides `SAUVEGARDES.md`, `SUPERVISION.md`, `MIGRATION_SERVEUR.md`, `PERFORMANCE.md`, `CHECKLIST_LANCEMENT.md`.

### Qualité (validation de la phase 16, 2026-12-06)
- Tests backend (Vitest, intégration via `app.inject`, services externes simulés) : 884 tests (48 fichiers).
- Tests frontend (Vitest + Testing Library) : 779 tests (58 fichiers).
- E2E Playwright : 219 tests, 201 exécutés et verts, 18 exclus par conception (iPhone 14 Chromium 91, WebKit 85, tablette 5, bureau 5, qualité 15 dont axe-core) en 13,8 min sur 4 cœurs ; en CI, deux jobs parallèles (Chromium / WebKit). Matrice qualité complète (40 combinaisons) chaque nuit.
- `npm audit --audit-level=high` : 0 vulnérabilité haute ou critique (server, web, e2e, load) ; gitleaks sur tout l'historique : aucune fuite.
- Restauration de bout en bout (`scripts/verify-restore.sh`, faux S3 local) : toutes les étapes vertes.

## En cours
- Rien : en attente de la liste de contrôle du lancement par le propriétaire (`docs/CHECKLIST_LANCEMENT.md` : association, domaine et Tunnel, NAS, `.env`, super admin, Resend, Turnstile, IA, dons, R2/Litestream, supervision, validation juridique, tests iPhone réels, test seniors, ouverture).

## Limites connues
- Unités : les notifications push suivent kcal / kJ, mais l'eau y reste en ml même avec le système impérial ; les e-mails n'affichent pas de mesures.
- **Non testé sur un vrai iPhone ni sur le NAS** depuis l'environnement de développement : caméra, son du minuteur, wake lock, notifications iOS, Tailscale serve et Container Manager ont été vérifiés par simulation, par la documentation et par des tests Docker locaux. À valider lors de la première installation.
- **Aucun appel réel à l'API Claude** pendant le développement (clé absente, appels toujours simulés) : la qualité des estimations photo et des programmes générés reste à juger à l'usage.
- **WebKit headless** : deux E2E (rechargement de page hors ligne pendant une séance) sont exclus sous WebKit, `page.reload()` hors ligne y provoquant une erreur interne de Playwright ; ils passent sous Chromium.
- Consignes des exercices en anglais tant qu'elles n'ont pas été traduites (bouton, nécessite la clé API) ; quelques noms d'exercices exotiques ont une traduction approximative.
- Recherche Open Food Facts : jusqu'à 10 lectures de fiches par recherche (l'API de recherche ne renvoie pas les nutriments) ; dépend de la disponibilité d'OFF. Un produit OFF sans énergie connue est enregistré à 0 kcal (visible et corrigeable).
- Passkeys liées au domaine Cloudflare : l'accès de secours par Tailscale n'accepte que mot de passe + TOTP.
- Limitation de débit Cloudflare fine (20 req/min) réservée au plan Pro ; en plan Free, la limitation applicative fait l'essentiel.
- Records uniquement pour les séries avec charge (pas de record de répétitions au poids du corps).
- Les photos de repas ne sont pas conservées (choix de confidentialité).
- Batch cooking : recherche automatique limitée à Marmiton et Swissmilk (autres sites par import de lien) ; adaptateurs dépendants du HTML des sites ; portions en poids cru ; ordre de session perfectible ; doublons possibles dans la liste des courses (« Thym » / « Feuilles de thym ») ; import par lien sans quota quotidien (seulement 1 requête/s par site) ; DNS rebinding théorique (vérification avant connexion, sans épinglage).

- Exploitation : la réplication Litestream vers un **vrai R2** et la **SSE-C** n'ont pas été testées (faux S3 local rclone, HTTP, sans SSE-C) ; première réplication, refus de téléchargement d'un `.ltx` et `restore.sh --check` à valider sur le NAS (checklist, étape 11). Les pings Healthchecks.io et les alertes push d'exploitation n'ont été vérifiés que simulés.
- Charge mesurée hors NAS (un cœur de Xeon limité par Docker, `docs/PERFORMANCE.md`) : capacité réelle du NAS à confirmer après l'ouverture.
- **Test avec des seniors à faire** (`docs/TEST_SENIORS.md`, checklist étape 16) ; validation juridique des pages légales (4 langues) à faire.
- Taille de texte du système à 200 % sur 390 px : les libellés de la barre de navigation du bas sont à l'étroit (le contenu reste lisible et défilable ; à revoir après le test seniors).
- 4 vulnérabilités modérées dans des outils de build (`glob` / `minimatch` via `workbox-build`), sans correctif non cassant publié ; aucune dans le code livré.
- La route publique `/api/health/ready` révèle (états seulement) si la réplication hors site est utilisée et si la dernière sauvegarde est récente ; choix assumé pour la supervision externe.
- Dons : limitation de débit du webhook en mémoire (remise à zéro au redémarrage) ; remboursement partiel sans effet ; conversion EUR/USD à taux fixes ; Cloudflare Access/WAF doivent exempter `/api/webhooks/stripe` ; TWINT et PayPal reconnus à la main.

## Idées d'amélioration
- Export/import des données (CSV/JSON) ; import du poids depuis Apple Santé (l'écriture dans Santé est impossible depuis une web app).
- Records de répétitions et de durée pour le poids du corps ; suivi du cardio (distance en km, durée).
- Surcharge progressive suggérée selon les séances précédentes.
- Objectifs nutritionnels différents les jours d'entraînement et de repos.
- Traduction en lot de toutes les consignes d'exercices en tâche de fond, et relecture des noms par un coach.
- Mémorisation des corrections de l'analyse photo pour affiner les estimations suivantes.
- Bilan hebdomadaire (moyennes, adhérence, volume par groupe musculaire).
- Raccourci Apple « Ajouter 250 ml d'eau » via une URL dédiée.
- Persistance de la limitation des connexions et journal des connexions.
