# Liste de contrôle du lancement — tout ce que le propriétaire fait lui-même

Liste **unique**, à suivre **dans l'ordre**, en une fois. Chaque étape dit quoi faire, où, quelle variable remplir et comment vérifier. Les guides détaillés sont cités ; ce document ne les répète pas.

Conventions : *NAS* = SSH sur le Synology, dossier `/volume1/docker/fitwebapp` ; *Construire* = Container Manager › Projet › fitwebapp › Action › **Construire** (relit `.env` ; un simple redémarrage ne suffit pas). Après chaque étape qui modifie `.env`, faites *Construire* puis la vérification indiquée.

Avant toute chose : ouvrez un **gestionnaire de mots de passe** (Bitwarden, 1Password, KeePassXC…) et créez une entrée « FitWebApp » : chaque secret généré ci-dessous y est noté **avant** d'être collé dans un fichier.

L'application fonctionne déjà sans les étapes facultatives (marquées *facultatif*) : sans e-mails, sans Turnstile, sans IA, sans dons, sans sauvegarde hors site (`docs/LANCEMENT_PUBLIC.md` § 3). *Super admin › Configuration* affiche l'état de chaque service.

| # | Étape | Obligatoire pour |
|---|---|---|
| 1 | Association | ouverture publique (dons, responsable des données) |
| 2 | Domaine, Tunnel Cloudflare, `tunnel.env` | tout |
| 3 | Container Manager du NAS | tout |
| 4 | `.env` complet | tout |
| 5 | Premier compte super admin | tout |
| 6 | Resend (SPF / DKIM / DMARC) | ouverture publique (vérification d'adresse, mot de passe oublié) |
| 7 | Turnstile | ouverture publique (anti-robots) |
| 8 | Clé Anthropic et budget | *facultatif* (IA) |
| 9 | Stripe (Payment Link et webhook) | *facultatif* (dons par carte) |
| 10 | TWINT et PayPal | *facultatif* (dons) |
| 11 | R2 et Litestream | fortement recommandé avant l'ouverture |
| 12 | Supervision | recommandé avant l'ouverture |
| 13 | VAPID | rien à faire (vérification seulement) |
| 14 | Validation juridique des pages légales (4 langues) | ouverture publique |
| 15 | Tests réels sur iPhone | ouverture publique |
| 16 | Test avec des seniors | ouverture publique |
| 17 | Ouverture | — |
| 18 | Raccourcis iPhone et Cloudflare Access | seulement si une application Access couvre le domaine |

---

## 1. Association

**Quoi** : fonder l'association (art. 60 ss CC) qui reçoit les dons et est responsable du traitement des données : statuts (but : mise à disposition gratuite de FitWebApp), assemblée constitutive, comité, **adresse postale distincte du domicile** (case postale ou siège chez un membre), adresse e-mail de contact (par exemple `contact@mondomaine.ch`, créée à l'étape 6), compte bancaire au nom de l'association (TWINT association à l'étape 10).

**Où** : modèles de statuts de la Confédération ([kmu.admin.ch › Association](https://www.kmu.admin.ch), rubrique « Association ») ; inscription au registre du commerce **facultative** sauf activité commerciale ; banque de votre choix.

**Variables** : aucune. Les nom, adresse et contact de l'association vont dans les pages légales (étape 14).

**Vérification** : statuts signés, procès-verbal de l'assemblée constitutive, compte bancaire ouvert.

## 2. Domaine, Tunnel Cloudflare et `tunnel.env`

**Quoi** : un domaine géré par Cloudflare (par exemple `mondomaine.ch`), un tunnel et le sous-domaine de l'application (`fit.mondomaine.ch`).

**Où** : registraire de votre choix, puis [dash.cloudflare.com](https://dash.cloudflare.com) → *Add a domain* (serveurs DNS de Cloudflare chez le registraire) → *Networking › Tunnels*. Suivez [CLOUDFLARE.md](CLOUDFLARE.md) **§ 2 (étapes 1 à 3)**, puis **§ 5** (TLS « Full (strict) », limitation de débit, Bot Fight Mode). **N'activez pas Cloudflare Access** devant l'application (§ 1 obsolète depuis la phase 10). Si une règle WAF existe, exemptez `POST /api/webhooks/stripe` ([DONS.md](DONS.md) § 2.3).

**Variables** :

- `tunnel.env` : `TUNNEL_TOKEN=eyJ…` (copier `tunnel.env.example`, puis `sudo chmod 600 tunnel.env`) ;
- `.env` : `PUBLIC_URL=https://fit.mondomaine.ch` (étape 4). **Ne changez plus de domaine ensuite** : les passkeys y sont liées.

**Vérification** : tunnel *Healthy* dans le tableau de bord après l'étape 3 ; route publique `fit.mondomaine.ch` → `http://fitwebapp:3000` ([CLOUDFLARE.md](CLOUDFLARE.md) § 2 étape 5).

## 3. Container Manager du NAS

**Quoi** : installer le projet Docker. Suivez le [README](../README.md) **§ 4 et § 5.1 à 5.8** : jeton GitHub en lecture seule, `docker login ghcr.io`, `watchtower/config.json`, dossier `/volume1/docker/fitwebapp` avec `docker-compose.yml`, `litestream.yml`, `scripts/restore.sh`, `tunnel.env`, `litestream.env` (copie vide de `litestream.env.example` en attendant l'étape 11), dossier `data/` en `1000:1000`.

**Où** : DSM › Centre de paquets › **Container Manager** ; SSH activé (*Panneau de configuration › Terminal et SNMP*).

**Variables** : aucune ici (fichiers créés à l'étape 4).

**Vérification** : après l'étape 4, les conteneurs `fitwebapp` (**healthy**), `fitwebapp-cloudflared` et `fitwebapp-watchtower` tournent ; `https://fit.mondomaine.ch` affiche l'écran de connexion.

## 4. `.env` complet

**Quoi** : créer `/volume1/docker/fitwebapp/.env` à partir de [`.env.example`](../.env.example) (README § 5.5, toutes les variables au README § 6). Pour l'instant, seules les variables obligatoires ; les autres sont remplies aux étapes suivantes.

**Variables** :

| Variable | Valeur |
|---|---|
| `APP_ENCRYPTION_KEY` | `openssl rand -base64 32` (une seule fois, **ne plus jamais la changer**, copie dans le gestionnaire de mots de passe) |
| `PUBLIC_URL` | `https://fit.mondomaine.ch` |
| `CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_AUD` | **vides** |
| `SIGNUP_MODE` | `invite_only` (phase « amis ») |
| `VAPID_SUBJECT` | `mailto:contact@mondomaine.ch` (contact transmis à Apple pour les notifications) |

Puis `sudo chmod 600 .env tunnel.env litestream.env` et *Construire*.

**Variables remplies plus loin** : `RESEND_API_KEY`, `MAIL_FROM` (étape 6) ; `TURNSTILE_*` (7) ; `ANTHROPIC_API_KEY`, `AI_MONTHLY_BUDGET_CHF` (8) ; `STRIPE_*` (9) ; `DONATION_*` (10) ; `COMPOSE_PROFILES` (11) ; `HEALTHCHECK_*` (12) ; `LEGAL_VERSION` (14).

**Variables à laisser commentées (valeur par défaut adaptée)** — chacune est décrite dans `.env.example` ; ne les touchez que pour la raison indiquée :

| Variable | Défaut | À changer seulement si… |
|---|---|---|
| `CF_ACCESS_EXEMPT_CIDRS` | vide | Cloudflare Access est réactivé (cas non prévu) |
| `EXTRA_ORIGINS` | vide | vous utilisez l'accès de secours Tailscale (README § 7.2) |
| `TRUSTED_PROXIES` | fixé par `docker-compose.yml` | jamais (la valeur du compose est prioritaire) |
| `SIGNUP_DAILY_LIMIT` | 50 | vague d'inscriptions légitimes bloquée |
| `AI_DAILY_LIMIT`, `USD_CHF_RATE`, `AI_PRICES`, `CLAUDE_MODEL_*` | 40, 0.9, tarifs actuels | tarifs ou taux de change modifiés |
| `SUPPORTER_MONTHS`, `EUR_CHF_RATE` | 3, 0.95 | autre durée du statut « Soutien » (aussi réglable dans l'app) |
| `BACKUP_RETENTION_DAYS` | 14 | rétention locale différente (adaptez alors les pages légales, étape 14) |
| `HEALTHCHECK_PING_INTERVAL_MIN` | 5 | période du check Healthchecks.io différente |
| `RECIPE_SITES`, `BATCH_DAILY_LIMIT`, `BATCH_AUTO_SEARCH` | liste suisse/francophone, 10, `false` | autres sites de recettes |
| `OFF_BASE_URL`, `OFF_SEARCH_URL`, `OFF_USER_AGENT`, `EXERCISE_IMAGES_URL` | services publics officiels | jamais en usage normal |
| `PORT`, `DATA_DIR`, `TZ`, `LOG_LEVEL`, `NODE_ENV`, `WEB_DIST_DIR`, `APP_VERSION` | fixés par l'image | `LOG_LEVEL=debug` le temps d'un diagnostic |

**Vérification** : journal de `fitwebapp` sans « Configuration invalide » ; `sudo docker exec fitwebapp node -e "fetch('http://127.0.0.1:3000/api/health/ready').then(r=>r.text()).then(console.log)"` affiche `"database":"ok","migrations":"ok"`.

## 5. Premier compte super admin

**Quoi** : créer votre compte avec le lien d'amorçage. [README](../README.md) **§ 8.1** (et § 8.3 pour la double authentification, obligatoire).

**Où** : *Container Manager › Conteneur › fitwebapp › Journal* : lien `https://fit.mondomaine.ch/invitation#…` (valable 1 h), à ouvrir **sur l'iPhone**. Installez ensuite la PWA (README § 9).

**Variables** : aucune.

**Vérification** : *Profil* affiche le menu **Super admin** ; *Super admin › Configuration* liste les services (la plupart « inactifs » à ce stade) ; les 10 codes de secours sont notés dans le gestionnaire de mots de passe.

## 6. Resend (e-mails : SPF / DKIM / DMARC)

**Quoi** : envoi des e-mails (vérification d'adresse, mot de passe oublié, alertes de connexion).

**Où** : [resend.com](https://resend.com) → *Domains › Add Domain* : `mondomaine.ch` (région **EU** si proposée) → ajoutez les enregistrements DNS affichés (DKIM `resend._domainkey`, SPF/MX du sous-domaine d'envoi) dans *Cloudflare › DNS* (« DNS only », nuage gris) → *Verify*. Ajoutez un enregistrement **DMARC** : `TXT _dmarc.mondomaine.ch` = `v=DMARC1; p=quarantine; rua=mailto:contact@mondomaine.ch`. Puis *API Keys › Create API Key* (*Sending access*, limité au domaine). Créez aussi l'adresse de contact de l'association (*Cloudflare › Email Routing* vers votre boîte personnelle, gratuit).

**Variables** (`.env`) : `RESEND_API_KEY=re_…`, `MAIL_FROM=FitWebApp <no-reply@mondomaine.ch>`.

**Vérification** : domaine *Verified* chez Resend ; après *Construire*, *Super admin › Configuration › E-mails* actif ; *Mot de passe oublié* sur l'écran de connexion envoie un e-mail reçu en quelques secondes, **non classé en indésirables** (en-têtes : `dkim=pass`, `spf=pass`, `dmarc=pass`).

## 7. Turnstile (anti-robots)

**Quoi** : protège l'inscription et « mot de passe oublié ».

**Où** : *Cloudflare › Turnstile › Add widget* : nom « FitWebApp », domaine `fit.mondomaine.ch`, mode *Managed*.

**Variables** (`.env`) : `TURNSTILE_SITE_KEY=0x…`, `TURNSTILE_SECRET_KEY=0x…` (les deux ensemble).

**Vérification** : *Configuration › Turnstile* actif ; la page d'inscription affiche le widget Cloudflare ; une inscription de test aboutit.

## 8. Clé Anthropic et budget (*facultatif*)

**Quoi** : active l'analyse des repas en photo et la génération de programmes (bonus ; tout fonctionne sans).

**Où** : [console.anthropic.com](https://console.anthropic.com) → compte d'organisation au nom de l'association → *Billing* (crédit prépayé) → *Limits* : **plafond mensuel de dépenses** (par exemple l'équivalent de 30 CHF) → *API Keys › Create Key* (« fitwebapp-nas »).

**Variables** (`.env`) : `ANTHROPIC_API_KEY=sk-ant-…` ; `AI_MONTHLY_BUDGET_CHF=30` (valeur initiale, ensuite réglable dans *Super admin › Réglages*). Laissez `CLAUDE_MODEL_PHOTO` / `CLAUDE_MODEL_PROGRAM` par défaut.

**Vérification** : `/api/health` renvoie `"aiEnabled":true` ; *Configuration › IA* active ; une photo de repas donne une estimation ; *Super admin › Statistiques* affiche le coût IA du mois. Détails : README § 13.

## 9. Stripe : Payment Link et webhook (*facultatif*)

**Quoi** : dons par carte, reconnus automatiquement.

**Où** : [dashboard.stripe.com](https://dashboard.stripe.com) (compte au nom de l'association). Suivez [DONS.md](DONS.md) **§ 2.1** (Payment Link à montant libre en CHF, redirection vers `https://fit.mondomaine.ch/soutenir`) et **§ 2.2** (webhook `https://fit.mondomaine.ch/api/webhooks/stripe`, événements `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `charge.refunded`). Testez d'abord en **mode test**, puis refaites lien et webhook en **mode réel**.

**Variables** (`.env`) : `STRIPE_PAYMENT_LINK_URL=https://buy.stripe.com/…`, `STRIPE_WEBHOOK_SECRET=whsec_…`.

**Vérification** : *Configuration › Dons* : « Webhook Stripe actif » ; *Send test webhook* répond 200 ; un vrai don de 1 CHF apparaît dans *Super admin › Dons* rattaché à votre compte, statut « Soutien » actif ; remboursez-le ensuite depuis Stripe (le don passe à « remboursé »).

## 10. TWINT et PayPal (*facultatif*)

**Quoi** : liens de dons reconnus à la main ([DONS.md](DONS.md) § 3).

**Où** : TWINT : solution de dons pour associations de votre banque ou d'un prestataire (lien ou QR de paiement) ; PayPal : compte PayPal de l'association → *PayPal.me* ou bouton de don.

**Variables** (`.env`) : `DONATION_TWINT_URL=https://…`, `DONATION_PAYPAL_URL=https://…` (ou *Super admin › Réglages › Liens de dons*).

**Vérification** : la page **Soutenir** affiche les deux boutons (et le QR TWINT sur ordinateur) ; un don de test saisi à la main dans *Super admin › Utilisateurs › fiche › Saisir un don* active le statut « Soutien ».

## 11. R2 et Litestream (sauvegarde hors site)

**Quoi** : réplication continue et chiffrée de la base vers Cloudflare R2. Suivez [SAUVEGARDES.md](SAUVEGARDES.md) **§ 2** en entier.

**Où** : *Cloudflare › R2 Object Storage* : bucket privé `fitwebapp-sauvegardes` (juridiction UE recommandée), jeton *Object Read & Write* limité à ce bucket.

**Variables** :

- `litestream.env` : `LITESTREAM_ENDPOINT`, `LITESTREAM_REGION=auto`, `LITESTREAM_BUCKET`, `LITESTREAM_PATH=fitwebapp`, `LITESTREAM_ACCESS_KEY_ID`, `LITESTREAM_SECRET_ACCESS_KEY`, `LITESTREAM_SSE_C_KEY` (`openssl rand -base64 32`, **dans le gestionnaire de mots de passe**), `LITESTREAM_RETENTION=720h` ;
- `.env` : `COMPOSE_PROFILES=litestream`.

**Vérification** (SAUVEGARDES.md § 2.5) : conteneur `fitwebapp-litestream` en marche, journal `snapshot complete` ; fichiers `.ltx` dans le bucket ; **téléchargement d'un `.ltx` depuis le tableau de bord refusé** (preuve de la SSE-C) ; `sudo sh scripts/restore.sh --check` → « Test de restauration réussi » ; `/api/health/ready` → `"replication":"ok"`. Ajoutez un rappel mensuel « restore.sh --check » dans votre agenda. Configurez aussi Hyper Backup (README § 12).

## 12. Supervision

**Quoi** : être prévenu si le NAS, l'application, la sauvegarde ou la réplication s'arrêtent. Suivez [SUPERVISION.md](SUPERVISION.md) **§ 3.1** (Healthchecks.io, trois checks) et, si vous le souhaitez, § 3.2 (Uptime Kuma : sonde HTTP sur `https://fit.mondomaine.ch/api/health/ready`).

**Où** : [healthchecks.io](https://healthchecks.io) (et/ou Uptime Kuma sur le NAS).

**Variables** : `.env` : `HEALTHCHECK_PING_URL=https://hc-ping.com/<uuid-1>`, `HEALTHCHECK_BACKUP_PING_URL=https://hc-ping.com/<uuid-2>` ; `litestream.env` : `LITESTREAM_HEARTBEAT_URL=https://hc-ping.com/<uuid-3>`. Instance auto-hébergée : `HEALTHCHECK_ALLOWED_HOSTS`.

**Vérification** : les trois checks passent à **Up** en moins de 10 minutes (le check « sauvegarde » après 03:00 le lendemain) ; activez les notifications sur l'iPhone du super admin (étape 13) pour recevoir les alertes push d'exploitation ; test : arrêtez le projet 20 minutes → e-mail de Healthchecks.io.

## 13. VAPID (notifications push)

**Quoi** : rien à générer : les clés VAPID sont créées au premier démarrage et stockées dans la base (donc sauvegardées et restaurées avec elle). Ne renseignez **pas** `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` (les changer invaliderait tous les abonnements). Seul `VAPID_SUBJECT` (étape 4) doit contenir une adresse de contact réelle.

**Où** : iPhone, PWA installée depuis l'écran d'accueil, *Profil › Notifications et rappels* (README § 10).

**Vérification** : *Activer les notifications* puis *Envoyer une notification de test* → reçue en quelques secondes, app fermée.

## 14. Validation juridique des pages légales (4 langues)

**Quoi** : faire valider par un juriste ou une fiduciaire les **quatre documents** (conditions d'utilisation, politique de confidentialité, mentions légales, avertissement médical) en **français, allemand, italien et anglais**, avec : nom, adresse et contact de l'association, hébergeur et lieu des données (NAS en Suisse, Cloudflare, Resend, Anthropic, Stripe, Cloudflare R2 et sa juridiction), durées de conservation (sauvegardes : 14 jours en local, 30 jours hors site), âge minimum 18 ans, consentement exprès aux données de santé, mention « IA » ; représentant RGPD (art. 27) si l'ouverture vise l'UE.

**Où** : `web/src/locales/{fr,de,it,en}/legal.json` (valeurs `placeholders` : association, adresse, contact ; textes des sections). Les modifications passent par une pull request (elles sont déployées par la CI et Watchtower).

**Variables** (`.env`) : après validation, incrémentez `LEGAL_VERSION` (par exemple `LEGAL_VERSION=2027-01-15`) : chaque utilisateur accepte à nouveau les textes à sa prochaine visite. Retirez la mention « Modèle à faire valider » (`draftNotice`) dans les quatre langues.

**Vérification** : `https://fit.mondomaine.ch/legal/conditions`, `/legal/confidentialite`, `/legal/mentions`, `/legal/avertissement-medical` dans chacune des 4 langues (*Profil › Préférences › Langue*) : plus aucun texte entre crochets, plus de bandeau « modèle » ; l'écran de consentement réapparaît après le changement de `LEGAL_VERSION`.

## 15. Tests réels sur iPhone

**Quoi** : ce qui n'a pu être vérifié qu'en simulation (`docs/PROGRESS.md`, « Non testé sur un vrai iPhone »). Sur un iPhone récent **et** un plus ancien (iOS 16.4 minimum), PWA installée :

- [ ] **Caméra** : scan d'un code-barres (Journal › Ajouter › Scanner) et photo de repas (étape 8) ;
- [ ] **Notifications** : test, rappel programmé à l'heure, fin de repos écran verrouillé ;
- [ ] **Passkeys** : création, connexion Face ID, connexion sur un second appareil Apple (trousseau iCloud) ;
- [ ] **Mode salle** sur iPad en paysage : très gros chiffres, écran maintenu allumé pendant toute une séance ;
- [ ] mode hors ligne : séance en mode avion, synchronisation au retour du réseau ;
- [ ] taille de texte du système au maximum, mode sombre, mode « grand confort ».

**Vérification** : chaque case cochée ; anomalies ouvertes en *issues* GitHub.

## 16. Test avec des seniors

**Quoi** : suivez [TEST_SENIORS.md](TEST_SENIORS.md) (recrutement, tâches, grille d'observation, questionnaire SUS). En résumé : 5 à 8 personnes de 60 à 80 ans, idéalement sur leur propre iPhone, sans aide : s'inscrire avec un code d'invitation, installer l'app sur l'écran d'accueil, noter un repas, faire une séance, activer le mode « grand confort ». Observez sans intervenir, notez où elles hésitent.

**Où** : en personne, environ 45 minutes par personne.

**Vérification** : aucun problème « bloquant » restant (TEST_SENIORS.md § 7) ; une *issue* `test-seniors` par problème ; résumé (participants, SUS moyen, taux de réussite) ajouté à `docs/PROGRESS.md` ; corrections faites, puis contre-test avec 3 nouvelles personnes sur les tâches en échec.

## 17. Ouverture

Prérequis : étapes 1 à 7 et 11 à 16 terminées.

1. Revérifiez *Super admin › Configuration* : e-mails, Turnstile, sauvegardes (« Réplication hors site active ») au vert ; `GET https://fit.mondomaine.ch/api/health/ready` → `"ok":true`.
2. `sudo sh scripts/restore.sh --check` une dernière fois.
3. *Super admin › Réglages › Mode d'inscription* → **Ouvertes à tous** (ou `SIGNUP_MODE=open` pour une nouvelle installation).
4. Surveillez pendant la première semaine : *Statistiques* (inscriptions, coût IA), Healthchecks.io, journal du conteneur ; la capacité du NAS est estimée dans [PERFORMANCE.md](PERFORMANCE.md), et [MIGRATION_SERVEUR.md](MIGRATION_SERVEUR.md) décrit le passage à un serveur si nécessaire.

**Vérification** : une inscription libre (sans code) depuis un appareil extérieur aboutit, e-mail de vérification reçu.

## 18. Raccourcis iPhone et Cloudflare Access (*seulement si Access est actif*)

**Pourquoi** : les Raccourcis iPhone (phase 21, `docs/DONNEES.md` § 6) appellent `POST /api/shortcuts/*` avec un jeton personnel, sans navigateur. Ils ne peuvent pas passer l'écran de connexion de Cloudflare Access. Par défaut (depuis la phase 10), aucune application Access ne protège FitWebApp : **rien à faire**. Cette étape ne concerne que les installations qui ont ajouté une application Access sur le domaine.

**Quoi** : choisir **une** des deux options dans *Cloudflare Zero Trust › Access › Applications* :

1. **Jeton de service (recommandé si Access protège tout le site)** : créez un *Service Token* (*Access › Service Auth*), ajoutez à l'application une règle *Service Auth* qui l'autorise, puis, dans chaque raccourci, ajoutez les en-têtes `CF-Access-Client-Id` et `CF-Access-Client-Secret` en plus de `Authorization: Bearer fwa_…`.
   - *Avantage* : les requêtes restent filtrées par Cloudflare avant d'atteindre le NAS.
   - *Inconvénient* : chaque utilisateur doit recevoir et saisir un second secret, commun à tous ; sa révocation coupe les raccourcis de tout le monde ; il expire (renouvellement à planifier). Ne convient qu'à un petit cercle.
   - Le backend (`CF_ACCESS_*`) accepte alors le JWT émis pour le jeton de service.
2. **Règle *Bypass* limitée au chemin** : créez une seconde application Access de type *Self-hosted* sur `fit.mondomaine.ch/api/shortcuts/*` avec une politique *Bypass* (Everyone). Le backend doit alors exempter ce chemin de sa propre vérification Access : laissez `CF_ACCESS_TEAM_DOMAIN` / `CF_ACCESS_AUD` vides (cas par défaut), car `CF_ACCESS_EXEMPT_CIDRS` n'exempte que des adresses, pas des chemins. **Conséquence** : la vérification du JWT Access par le serveur (défense en profondeur, `docs/SECURITE.md` § 4) est alors désactivée pour **toutes** les routes ; le reste du site n'est plus protégé que par Cloudflare Access à la périphérie (plus aucun contrôle si le tunnel était contourné) puis par la session de l'application. Si vous tenez à cette vérification côté serveur, choisissez l'option 1.
   - *Avantage* : aucun secret supplémentaire ; seul le jeton personnel (256 bits, autorisations d'écriture uniquement, expirant, révocable, limité à 30 requêtes / 10 min par jeton et 20 échecs / 15 min par IP) protège ces quatre routes.
   - *Inconvénient* : ces routes sont exposées à Internet sans filtre Access. Gardez la règle WAF de limitation de débit et ne l'étendez jamais à un autre chemin.

Ne créez **jamais** de *Bypass* sur `/api/*` ni sur `/api/shortcut-tokens` (la gestion des jetons reste derrière la session et la réauthentification).

**Où** : tableau de bord Cloudflare Zero Trust ; dans l'app Raccourcis pour les en-têtes (option 1).

**Vérification** : depuis un iPhone hors du réseau local, un raccourci « eau » répond « 250 ml d'eau ajoutés » ; `curl -X POST https://fit.mondomaine.ch/api/shortcuts/water` sans jeton → 401 (option 2) ou page Access / 403 (option 1) ; `https://fit.mondomaine.ch/api/weights` sans session → 401 ou Access, jamais de données.
