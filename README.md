# FitWebApp

Application web progressive (PWA) de suivi **fitness et nutrition**, inspirée de MyFitnessCoach et Foodvisor. Elle est auto-hébergée sur un NAS Synology (Docker) et s'utilise sur iPhone comme une app installée sur l'écran d'accueil. Elle accueille **plusieurs utilisateurs** (inscription libre ou sur code d'invitation, au choix du super admin), chacun avec ses propres données, et se publie sur Internet via **Cloudflare Tunnel**, sans ouvrir aucun port. Gratuite pour tous, financée par des dons ; l'IA est un bonus soumis à quota (voir [docs/LANCEMENT_PUBLIC.md](docs/LANCEMENT_PUBLIC.md)).

- Interface entièrement en français, système métrique (g, kg, ml, cm, kcal), dates et nombres au format suisse (`fr-CH`).
- Vos données restent sur votre NAS (base SQLite dans le dossier `data`).
- Aucun port ouvert : le NAS établit lui-même une connexion sortante vers Cloudflare (Tunnel, WAF, Turnstile) ; Cloudflare Access n'est plus placé devant l'app depuis la phase 10 (incompatible avec l'inscription libre). Chaque personne se connecte à son compte (passkey Face ID, ou e-mail / nom d'utilisateur + mot de passe, avec double authentification facultative ; obligatoire pour les administrateurs).
- Mises à jour automatiques : chaque fusion sur `main` est testée, scannée (secrets, dépendances, image), publiée sur GitHub Container Registry, puis installée sur le NAS par Watchtower.
- Exploitation de production : sauvegarde locale quotidienne vérifiée, réplication hors site chiffrée facultative (Litestream → Cloudflare R2), supervision (`/api/health/ready`, ping Healthchecks.io, alertes push au super admin), arrêt propre de SQLite, guide de migration vers un serveur.

> **Mise en service** : toutes les actions à faire soi-même (association, domaine, `.env`, e-mails, Turnstile, IA, dons, sauvegardes, supervision, pages légales, tests réels), dans l'ordre, sont dans **[docs/CHECKLIST_LANCEMENT.md](docs/CHECKLIST_LANCEMENT.md)**.

## Sommaire

1. [Fonctionnalités](#1-fonctionnalités)
2. [Captures d'écran](#2-captures-décran)
3. [Architecture](#3-architecture)
4. [Prérequis](#4-prérequis)
5. [Installation sur le Synology, pas à pas](#5-installation-sur-le-synology-pas-à-pas)
6. [Le fichier `.env`](#6-le-fichier-env)
7. [Accès depuis Internet : Cloudflare (et Tailscale en secours)](#7-accès-depuis-internet--cloudflare-et-tailscale-en-secours)
8. [Premier démarrage et comptes](#8-premier-démarrage-et-comptes)
9. [Installation de la PWA sur l'iPhone](#9-installation-de-la-pwa-sur-liphone)
10. [Notifications](#10-notifications)
11. [Mises à jour automatiques et retour arrière](#11-mises-à-jour-automatiques-et-retour-arrière)
12. [Sauvegardes : copie quotidienne, Hyper Backup, Litestream](#12-sauvegardes--copie-quotidienne-hyper-backup-litestream)
13. [API Claude : usage et coût](#13-api-claude--usage-et-coût)
14. [Sécurité](#14-sécurité)
15. [Dépannage](#15-dépannage)
16. [Développement local et tests](#16-développement-local-et-tests)
17. [Sources de données et licences](#17-sources-de-données-et-licences)

---

## 1. Fonctionnalités

L'application comporte cinq onglets : **Aujourd'hui**, **Journal**, **Entraînement**, **Progrès** et **Profil**.

### Profil et objectifs

- **Assistant de démarrage** en 4 étapes : sexe, date de naissance, taille, poids, niveau d'activité, objectif (perdre, maintenir, prendre du poids) et rythme visé (0,25 à 1 kg par semaine).
- **Calcul des besoins** : métabolisme de base (Mifflin-St Jeor), dépense journalière selon l'activité, ajustement selon l'objectif, répartition en protéines, glucides et lipides, fibres et eau.
- **Objectifs automatiques** (recalculés à chaque nouvelle pesée) ou **manuels** (kcal, macros, fibres, eau saisis librement).
- **Pesées** (saisie décimale « 79,4 », une par jour, tendance sur 7 jours) et **mensurations** (taille, hanches, poitrine, bras, cuisse, cou, % de masse grasse), avec graphiques dans *Progrès*.

### Nutrition

- **Journal par repas** (petit-déjeuner, déjeuner, dîner, collation) et **tableau de bord du jour** : kcal consommées et restantes, macros, eau.
- **Cinq façons d'ajouter un aliment** (*Journal › Ajouter*) :
  1. **Rechercher** : base suisse des valeurs nutritives (1246 aliments génériques en français) et Open Food Facts, recherche plein texte insensible aux accents, aliments récents et favoris ;
  2. **Scanner** un code-barres avec l'appareil photo (ou le saisir à la main) : fiche Open Food Facts, mise en cache locale ; produit inconnu → création guidée de l'aliment ;
  3. **Photo** : Claude identifie les aliments du repas et estime les quantités ; le résultat est **corrigeable** avant l'ajout (onglet masqué sans clé API) ;
  4. **Manuel** : aliment personnalisé (valeurs pour la quantité consommée) ou **ajout rapide** de kcal seules ;
  5. **Favoris** : repas favoris et recettes, ajoutés en une touche.
- **Base suisse** (OSAV) : valeurs de référence très complètes pour les aliments bruts et les plats courants.
- **Open Food Facts** : produits emballés (codes-barres, marques), conservés en cache dans la base et donc retrouvables hors connexion ; un produit corrigé à la main n'est plus écrasé par les mises à jour du cache.
- **Micronutriments** : vitamines, minéraux, cholestérol, sodium… totalisés par jour (*Journal › Détails*) quand la source les fournit.
- **Eau** : ajout rapide (+250 ml) depuis le tableau de bord, objectif quotidien, total repris dans le journal.
- **Repas favoris** : le menu « … » d'un repas permet de l'enregistrer en favori ou de le **copier** vers un autre jour ou un autre repas.
- **Recettes** : ingrédients pesés, nombre de portions, valeurs calculées par portion (*Profil › Mes recettes*).
- **Historique nutrition** (*Progrès › Nutrition*) : calories par jour, moyennes, jours où l'objectif est respecté.

### Entraînement

- **Bibliothèque de 876 exercices** (free-exercise-db) : noms, muscles et matériel en français, images stockées sur le NAS (téléchargées au premier démarrage), consignes d'origine en anglais **traduites en français à la demande** par Claude (traduction conservée en base). Recherche classée, filtres par muscle, matériel et catégorie, et création de vos propres exercices.
- **Séance en cours utilisable hors ligne** : l'état est enregistré sur l'iPhone (IndexedDB), survit au rechargement et à la fermeture de l'app, et se synchronise dès que le réseau revient. Les charges de la dernière fois sont reprises.
- **Minuteur de repos** après chaque série validée, avec bip au premier plan et **notification de fin de repos** même écran verrouillé.
- **Modèles de séance** réutilisables, créés de zéro ou depuis le récapitulatif d'une séance.
- **Programmes tout faits** : Full body 3×/semaine, Upper/Lower 4×/semaine, Push/Pull/Legs 6×/semaine, Full body maison haltères. Le programme actif propose la prochaine séance (rotation des jours).
- **Programmes générés par IA** : séances par semaine, durée, niveau, objectif, matériel et remarques (blessures, préférences) ; Claude compose un programme avec les exercices de la bibliothèque, modifiable ensuite comme les autres.
- **Records** : charge maximale, 1RM estimé (formule d'Epley) et volume, signalés dans le récapitulatif de séance et listés dans *Progrès › Records*.
- **Progression par exercice** (graphiques) et **historique** détaillé des séances.

### Notifications (Web Push)

- Fin du repos pendant une séance (planifiée par le serveur, reçue même app fermée).
- **Rappels** configurables : repas, eau, séances, rappels personnalisés (heure, jours de la semaine), avec un contenu utile (kcal restantes, eau bue, prochaine séance).
- Sur iPhone : iOS 16.4 ou plus récent, app installée sur l'écran d'accueil (voir [§ 10](#10-notifications)).

### Comptes et sécurité

- **Inscription libre** (18 ans minimum, CGU et consentement exprès aux données de santé) ou **sur code d'invitation** (phase « amis ») ; chacun a ses propres journaux, séances, objectifs et rappels ; personne ne voit les données des autres (les administrateurs non plus).
- **Connexion par passkey** (Face ID / Touch ID), ou par **e-mail ou nom d'utilisateur + mot de passe** ; **double authentification facultative** pour les utilisateurs (recommandée), **obligatoire** pour les administrateurs et le super admin ; 10 **codes de secours**.
- **E-mails (Resend, facultatifs)** : vérification de l'adresse, « mot de passe oublié », alertes de connexion. Sans clé, l'app fonctionne en mode « e-mails désactivés ».
- **Super admin** : statistiques agrégées (aucune donnée de santé), état de la configuration, réglages (inscription, IA, budget, quotas, dons), statut « Soutien », codes d'invitation, journal d'audit. **Administration** : comptes, invitations, réinitialisations.

---

## 2. Captures d'écran

*Les captures seront ajoutées prochainement dans `docs/captures/`.*

<!--
| Aujourd'hui | Journal | Séance |
|---|---|---|
| ![Aujourd'hui](docs/captures/aujourdhui.png) | ![Journal](docs/captures/journal.png) | ![Séance](docs/captures/seance.png) |
-->

---

## 3. Architecture

```
iPhone (PWA, Safari) ──HTTPS──► Cloudflare : WAF, limitation de débit
                                  └─► Cloudflare Tunnel ◄── connexion sortante du NAS
                                                                       │
            réseau Docker interne « fitwebapp_net » (aucun port publié sur le NAS)
            ├─ conteneur « fitwebapp-cloudflared »  ──►  http://fitwebapp:3000
            └─ conteneur « fitwebapp » (Node 24, non root, système de fichiers en lecture seule)
               API Fastify + frontend React + SQLite ; sessions, comptes, limites par IP
               planificateur (rappels, fin de repos, sauvegarde)
                                       │
                              ./data  →  /data
conteneur « fitwebapp-watchtower » : surveille les images toutes les 5 min et met à jour l'app et le tunnel
```

- **Une seule image Docker** (`ghcr.io/burniern/fitwebapp`, privée) contient le frontend et le backend, pour `linux/amd64` et `linux/arm64` (Synology x86-64 et ARM64). Elle tourne avec l'utilisateur non administrateur `node` (uid/gid 1000). Taille : environ 95 Mo compressée, 430 Mo une fois installée.
- **Le dossier `data/`** contient tout l'état : `fitwebapp.db` (base SQLite), `exercises/` (images, ~100 Mo), `backups/` (copies quotidiennes). C'est le seul endroit où l'application peut écrire (avec `/tmp`, en mémoire).
- **Services externes** appelés par le NAS : Cloudflare (tunnel, connexion sortante ; vérification Turnstile si configurée), Open Food Facts (recherche et codes-barres), GitHub (images d'exercices, une seule fois), API Anthropic (fonctions IA, facultatives), Resend (e-mails, facultatifs), sites de recettes autorisés (import par lien du batch cooking), serveurs push d'Apple (notifications). Les photos des recettes sont chargées par le navigateur depuis le site d'origine.
- **Chaîne de livraison** : GitHub Actions exécute le scan de secrets, l'audit des dépendances, les tests (unitaires, intégration, E2E Playwright au format iPhone sous Chromium et WebKit), construit l'image multi-architecture, la scanne avec Trivy et la publie sur GHCR (uniquement depuis `main`). Watchtower l'installe ensuite sur le NAS.

Pile : Node.js 24, Fastify 5, SQLite (`node:sqlite`, FTS5), React 18, Vite, Tailwind CSS, React Query, vite-plugin-pwa. Détails : [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/SECURITE.md](docs/SECURITE.md) et [docs/DECISIONS.md](docs/DECISIONS.md).

---

## 4. Prérequis

| Élément | Version / remarque |
|---|---|
| NAS Synology | **DSM 7.2** ou plus récent, processeur x86-64 ou ARM64, ~1 Go d'espace libre |
| Container Manager | Paquet installé depuis le Centre de paquets |
| Accès SSH au NAS | *Panneau de configuration › Terminal et SNMP › Activer le service SSH* (désactivable ensuite) |
| Compte GitHub | Accès au dépôt, pour créer un jeton en lecture seule (image privée) |
| Nom de domaine | Géré par **Cloudflare** (serveurs DNS Cloudflare), par exemple `mondomaine.ch` |
| Compte Cloudflare (Zero Trust gratuit) | Pour le tunnel et, facultativement, Turnstile (Access n'est plus utilisé) |
| Compte Resend | **Facultatif** : e-mails (vérification, mot de passe oublié) depuis votre domaine (SPF/DKIM/DMARC) |
| iPhone | **iOS 16.4** ou plus récent (notifications des PWA), Safari ; Face ID / Touch ID pour les passkeys |
| Clé API Anthropic | Facultative, pour les fonctions IA (photo, programmes) |
| Tailscale | **Facultatif** : accès de secours sans passer par Cloudflare (§ 7.2) |

Les commandes ci-dessous supposent que vos dossiers Docker se trouvent sur `/volume1/docker`. Adaptez si votre volume porte un autre numéro. Les commandes `sudo` demandent le mot de passe de votre compte administrateur DSM.

---

## 5. Installation sur le Synology, pas à pas

Arborescence finale sur le NAS :

```
/volume1/docker/fitwebapp/
├─ docker-compose.yml        copié depuis ce dépôt
├─ .env                      vos réglages et secrets (jamais dans Git, chmod 600)
├─ tunnel.env                jeton du tunnel Cloudflare (chmod 600)
├─ litestream.env            clés du stockage hors site, facultatif (chmod 600 ; vide tant que non configuré)
├─ litestream.yml            configuration de Litestream (sans secret)
├─ scripts/restore.sh        restauration et test de restauration
├─ data/                     base SQLite, images d'exercices, sauvegardes (propriétaire 1000:1000)
└─ watchtower/config.json    identifiants GHCR en lecture seule pour Watchtower
```

### 5.1 Créer un jeton GitHub en lecture seule

L'image est publiée **en privé** sur GitHub Container Registry (GHCR). Le NAS a besoin d'un jeton GitHub pour la télécharger, et ce jeton ne doit pouvoir **que lire** les paquets.

> Les jetons « fine-grained » ne fonctionnent pas avec GHCR : il faut un **jeton classique**.

1. Sur GitHub : photo de profil → **Settings** → **Developer settings** → **Personal access tokens** → **Tokens (classic)** → **Generate new token (classic)**.
2. **Note** : `NAS Synology – lecture GHCR`. **Expiration** : choisissez une durée (et notez la date pour le renouveler) ou *No expiration*.
3. Cochez **uniquement** `read:packages`. Rien d'autre.
4. **Generate token**, puis copiez le jeton (`ghp_…`). Il ne sera plus affiché.

### 5.2 Connecter Docker du NAS à GHCR

Connectez-vous au NAS en SSH (`ssh votre-utilisateur@ip-du-nas`), puis :

```bash
sudo docker login ghcr.io -u VOTRE_UTILISATEUR_GITHUB
# Password : collez le jeton ghp_… (rien ne s'affiche, c'est normal)
```

Le message `Login Succeeded` doit s'afficher. Les identifiants sont enregistrés pour l'utilisateur root, celui qu'utilise Container Manager pour télécharger les images.

### 5.3 Fichier d'identifiants pour Watchtower

Watchtower tourne dans son propre conteneur et lit les identifiants dans `watchtower/config.json`. Toujours en SSH :

```bash
sudo mkdir -p /volume1/docker/fitwebapp/watchtower
cd /volume1/docker/fitwebapp

# Saisie masquée : le jeton n'apparaît ni à l'écran ni dans l'historique du shell
read -p "Utilisateur GitHub : " GH_USER
read -s -p "Jeton (ghp_…) : " GH_TOKEN; echo
AUTH=$(printf '%s:%s' "$GH_USER" "$GH_TOKEN" | base64 | tr -d '\n')
printf '{"auths":{"ghcr.io":{"auth":"%s"}}}\n' "$AUTH" | sudo tee watchtower/config.json > /dev/null
unset GH_TOKEN AUTH
sudo chmod 600 watchtower/config.json
sudo cat watchtower/config.json   # vérification : {"auths":{"ghcr.io":{"auth":"…"}}}
```

Le fichier a cette forme :

```json
{ "auths": { "ghcr.io": { "auth": "<base64 de utilisateur:jeton>" } } }
```

> Ce fichier contient votre jeton : ne le partagez pas et ne le mettez jamais dans Git. Quand le jeton expire, régénérez-le sur GitHub puis refaites **5.2** et **5.3**. Inutile de redémarrer Watchtower : c'est le dossier qui est monté (pas le fichier seul), et le fichier est relu à chaque vérification.


### 5.4 Dossier du projet et `docker-compose.yml`

1. **File Station** → dossier partagé `docker` (créé par Container Manager) → dossier `fitwebapp` (créé à l'étape 5.3).
2. Copiez dans `fitwebapp` le fichier [`docker-compose.yml`](docker-compose.yml) de ce dépôt : téléchargez-le depuis GitHub (bouton *Download raw file*), puis glissez-le dans File Station. Copiez de même [`litestream.yml`](litestream.yml), et [`scripts/restore.sh`](scripts/restore.sh) dans un sous-dossier `scripts`. En SSH, créez un `litestream.env` vide (il ne sera rempli que si vous activez la sauvegarde hors site, [docs/SAUVEGARDES.md](docs/SAUVEGARDES.md)) : `sudo touch /volume1/docker/fitwebapp/litestream.env && sudo chmod 600 /volume1/docker/fitwebapp/litestream.env`.
3. Si le dépôt appartient à un autre compte GitHub que `burniern` (dépôt dupliqué), adaptez la ligne `image: ghcr.io/<propriétaire>/fitwebapp:latest` (tout en minuscules).

Ce que contient `docker-compose.yml` :

| Réglage | Rôle |
|---|---|
| service `fitwebapp` | L'application. **Aucun port publié** : seul `cloudflared` la joint, par le réseau interne |
| service `cloudflared` (`cloudflare/cloudflared`, version épinglée) | Connecteur Cloudflare Tunnel ; démarre quand l'app est saine ; lit `TUNNEL_TOKEN` dans `tunnel.env` (fichier séparé, jamais transmis à l'app) |
| service `watchtower` (`nickfedor/watchtower`) | Vérifie les images toutes les 5 min, supprime les anciennes |
| service `litestream` (profil `litestream`, **inactif par défaut**) | Réplication continue et chiffrée de la base vers Cloudflare R2 / B2 / S3 ; activé par `COMPOSE_PROFILES=litestream` dans `.env` ([docs/SAUVEGARDES.md](docs/SAUVEGARDES.md)) |
| réseau `fitwebapp_net` | Réseau Docker dédié à l'app et au tunnel |
| `volumes: ./data:/data` | Toutes les données dans `/volume1/docker/fitwebapp/data` (sauvegardé par Hyper Backup) |
| `env_file: .env` | Réglages et secrets |
| `read_only: true`, `tmpfs: /tmp` | Système de fichiers en lecture seule : l'app n'écrit que dans `/data` et `/tmp` (en mémoire) |
| `cap_drop: [ALL]`, `no-new-privileges`, `pids_limit` | Aucun privilège Linux, aucune élévation possible, nombre de processus plafonné |
| `init: true`, `stop_grace_period: 30s` | Arrêt propre : requêtes en cours terminées, point de contrôle WAL, base fermée (moins d'une seconde ; 20 s au plus) |
| `logging: json-file` (`max-size`, `max-file`) | Journaux limités (3 × 10 Mo pour l'app) : le disque ne se remplit pas |
| `mem_limit` | Plafonds mémoire : 512 Mo (app), 256 Mo (tunnel), 128 Mo (Watchtower) |
| label `com.centurylinklabs.watchtower.enable=true` | Seuls les conteneurs étiquetés sont mis à jour par Watchtower |
| `ports: 127.0.0.1:3000:3000` (commenté) | À décommenter seulement pour l'accès de secours Tailscale (§ 7.2) ou un diagnostic local |

Le contrôle de santé (`HEALTHCHECK` sur `/api/health`, toutes les 30 s) est intégré à l'image. La supervision externe utilise `/api/health/ready` ([docs/SUPERVISION.md](docs/SUPERVISION.md)).

Limites de processeur : aucune n'est fixée (`cpus`), car le noyau de certains NAS Synology ne gère pas le quota CPU et refuserait de démarrer le conteneur. Sur un serveur, vous pouvez ajouter `cpus: "1.5"` au service `fitwebapp` ([docs/PERFORMANCE.md](docs/PERFORMANCE.md)).

### 5.5 Préparer Cloudflare, puis créer le fichier `.env`

**D'abord, Cloudflare** : suivez [docs/CLOUDFLARE.md](docs/CLOUDFLARE.md) **§ 2 (étapes 1 à 3)** pour créer le tunnel (l'application Access du § 1 n'est plus utilisée depuis la phase 10). Vous en retirez deux valeurs : le **jeton du tunnel** (`TUNNEL_TOKEN`) et votre **adresse publique** (`PUBLIC_URL`, par exemple `https://fit.mondomaine.ch`). Facultatif, plus tard : les clés **Turnstile** (anti-robots de l'inscription).

**Ensuite, le fichier `.env`.** File Station masque les fichiers commençant par un point : le plus simple est de passer par SSH.

```bash
cd /volume1/docker/fitwebapp
sudo vi .env     # touche i, collez le contenu de .env.example, puis Échap et :wq
```

Si le dépôt est public, vous pouvez aussi le télécharger directement :
`sudo curl -fsSL -o .env https://raw.githubusercontent.com/burniern/FitWebApp/main/.env.example`.

1. Générez la clé de chiffrement et notez-la :

   ```bash
   openssl rand -base64 32
   ```

   Collez le résultat dans **`APP_ENCRYPTION_KEY`**. Ne la changez plus ensuite et **sauvegardez-la hors du NAS** (gestionnaire de mots de passe) : sans elle, les codes TOTP et les codes de secours de tous les comptes deviennent inutilisables.
2. Renseignez **`PUBLIC_URL`** (laissez `CF_ACCESS_TEAM_DOMAIN` et `CF_ACCESS_AUD` **vides**), puis copiez `tunnel.env.example` en **`tunnel.env`** et collez-y **`TUNNEL_TOKEN`** (le jeton n'est lu que par le conteneur `cloudflared`, jamais par l'application).
3. Facultatif (configurable à la fin du chantier, voir § 6) : **`ANTHROPIC_API_KEY`** (IA), **`RESEND_API_KEY`** + **`MAIL_FROM`** (e-mails), **`TURNSTILE_SITE_KEY`** + **`TURNSTILE_SECRET_KEY`** (anti-robots), liens de dons. Sans eux, l'application fonctionne entièrement (bloc « Configuration » du super admin).
4. Protégez le fichier : `sudo chmod 600 .env`.

Toutes les variables sont décrites au [§ 6](#6-le-fichier-env).

### 5.6 Droits du dossier `data`

L'application tourne dans le conteneur sous un utilisateur non administrateur, **uid 1000 / gid 1000**. Un dossier créé dans File Station appartient à votre compte DSM (uid différent). Créez donc le dossier et donnez-le à l'uid 1000 :

```bash
sudo mkdir -p /volume1/docker/fitwebapp/data
sudo chown -R 1000:1000 /volume1/docker/fitwebapp/data
```

Sans cette étape, le conteneur s'arrête immédiatement et son journal affiche : *« ERREUR : le dossier de données « /data » n'est pas inscriptible »*, suivi de la commande à exécuter. Même message si `data/` n'existe pas au démarrage (Docker le crée alors au nom de root).

### 5.7 Créer le projet dans Container Manager

1. **Container Manager** → **Projet** → **Créer**.
2. **Nom du projet** : `fitwebapp`.
3. **Chemin** : `/docker/fitwebapp`.
4. **Source** : *Utiliser le fichier docker-compose.yml existant*.
5. **Suivant**. Ignorez la proposition de portail web Web Station, puis **Terminé**. Container Manager télécharge les images et démarre les trois conteneurs (`fitwebapp`, puis `fitwebapp-cloudflared` une fois l'app saine, et `fitwebapp-watchtower`).

### 5.8 Vérifier le démarrage

1. **Container Manager › Conteneur** : `fitwebapp` doit être **En cours d'exécution**, puis **sain** (*healthy*) en moins d'une minute ; `fitwebapp-cloudflared` démarre ensuite.
2. **Journal** du conteneur `fitwebapp` au premier démarrage : `Migrations appliquées`, `Base suisse des aliments importée` (`count: 1246`), `Exercices importés` (`count: 876`), `Programmes tout faits importés`, `Server listening…`, `Téléchargement des images d'exercices`, et **le lien d'invitation d'amorçage du super admin** (§ 8.1), ainsi que des avertissements pour les services facultatifs non configurés (e-mails, Turnstile, dons).
3. **Journal** de `fitwebapp-cloudflared` : des lignes `Registered tunnel connection`. Dans le tableau de bord Cloudflare (*Networking › Tunnels*), le tunnel passe à **Healthy**.
4. En SSH, état de santé vu de l'intérieur du conteneur (aucun port n'est publié sur le NAS) :

   ```bash
   sudo docker exec fitwebapp node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>r.text()).then(console.log)"
   # {"ok":true,"version":"0.1.0+a1b2c3d","aiEnabled":true,"exerciseImages":{"total":1746,"downloaded":1746,"status":"done"}}
   ```

   `aiEnabled` indique si la clé Anthropic est prise en compte ; `exerciseImages` suit le téléchargement des 1746 images (une à deux minutes avec une bonne connexion, stockées dans `data/exercises`). Si GitHub est injoignable, l'app fonctionne sans images et réessaie au démarrage suivant.

Terminez la configuration Cloudflare ([docs/CLOUDFLARE.md](docs/CLOUDFLARE.md) § 2 étape 5 : route `fit.mondomaine.ch` → `http://fitwebapp:3000`, puis § 5 : sécurité de la zone), puis passez au § 8.

---

## 6. Le fichier `.env`

Modèle commenté : [`.env.example`](.env.example). Syntaxe `NOM=valeur`, sans espace autour du `=`. **Si une valeur contient `$`, `#` ou des espaces, entourez-la d'apostrophes simples** (`EXEMPLE='valeur $avec #1'`) : sans apostrophes, Docker Compose remplace `$avec` par une variable (vide). Les clés produites par `openssl rand -base64 32` ne contiennent jamais `$`.

| Variable | Obligatoire | Défaut | Rôle |
|---|---|---|---|
| `APP_ENCRYPTION_KEY` | **oui** | — | 32 octets en base64 (`openssl rand -base64 32`). Chiffre les secrets TOTP et protège les codes de secours. **À ne jamais changer ni perdre** (sauvegarder hors du NAS) |
| `PUBLIC_URL` | **oui** (production) | — | Adresse publique, ex. `https://fit.mondomaine.ch`, sans `/` final. Identifiant des passkeys et vérification de l'origine des requêtes. La changer rend les passkeys existantes inutilisables |
| `TUNNEL_TOKEN` | **oui** | — | Jeton du tunnel Cloudflare (`eyJ…`), lu par le conteneur `cloudflared` uniquement. À mettre dans **`tunnel.env`** (pas dans `.env`) |
| `CF_ACCESS_TEAM_DOMAIN` / `CF_ACCESS_AUD` | **à laisser vides** | *(vide)* | Phase 10 : Cloudflare Access est retiré (incompatible avec l'inscription libre). Renseignées, elles imposent un jeton Access sur chaque requête (réservé à un usage privé) |
| `EXTRA_ORIGINS` | non | *(vide)* | Origines supplémentaires séparées par des virgules, ex. l'adresse Tailscale de secours. Les passkeys n'y fonctionnent pas (mot de passe + TOTP uniquement) |
| `TRUSTED_PROXIES` | non | `127.0.0.1/32,::1/128` | Proxys dont l'en-tête `CF-Connecting-IP` (IP réelle du visiteur) est cru. Ne pas le mettre dans `.env` : `docker-compose.yml` l'impose à `172.30.97.2/32`, l'adresse fixe du conteneur `cloudflared` (le réseau local n'est jamais cru) |
| `ANTHROPIC_API_KEY` | non | *(vide)* | Clé API Anthropic (`sk-ant-…`). Active l'analyse photo et la génération de programmes. Vide : fonctions IA masquées, alternatives sans IA proposées |
| `CLAUDE_MODEL_PHOTO` | non | `claude-haiku-5-5` | Modèle de l'analyse photo (économique). **`CLAUDE_MODEL` n'est plus lue** |
| `CLAUDE_MODEL_PROGRAM` | non | `claude-sonnet-5-5` | Modèle de la génération de programmes |
| `AI_MONTHLY_BUDGET_CHF` | non | `30` | Budget IA mensuel global (valeur initiale, modifiable par le super admin) : au-delà, IA gratuite coupée ; à 120 %, toute l'IA |
| `USD_CHF_RATE` / `AI_PRICES` | non | `0.9` / tarifs intégrés | Conversion et prix (USD par million de jetons, JSON) pour le calcul du coût |
| `AI_DAILY_LIMIT` | non | `40` | Plafond quotidien de sécurité par utilisateur, toutes fonctions IA (les quotas par palier « gratuit » / « Soutien » se règlent dans l'écran super admin) |
| `SIGNUP_MODE` | non | `invite_only` | Mode d'inscription initial : `invite_only` (codes d'invitation, phase « amis ») ou `open`. Modifiable ensuite par le super admin |
| `SIGNUP_DAILY_LIMIT` | non | `50` | Inscriptions maximum par 24 h, toutes IP confondues (en plus de 3 par jour et par IP, préfixe /64 en IPv6) |
| `LEGAL_VERSION` | non | `2026-12-02` | Version des CGU / confidentialité. La changer redemande le consentement à chaque utilisateur |
| `RESEND_API_KEY` / `MAIL_FROM` | non | *(vide)* | E-mails par Resend (`MAIL_FROM` obligatoire avec la clé, ex. `FitWebApp <no-reply@mondomaine.ch>`). Vide : mode « e-mails désactivés » |
| `TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY` | non | *(vide)* | Cloudflare Turnstile (anti-robots de l'inscription et du « mot de passe oublié »), à définir ensemble. Vide : seules les limites applicatives protègent l'inscription |
| `DONATION_TWINT_URL` / `DONATION_PAYPAL_URL` / `DONATION_STRIPE_URL` | non | *(vide)* | Liens de dons (https) initiaux, modifiables par le super admin. Vides : la page « Soutenir » affiche « bientôt » |
| `BATCH_AUTO_SEARCH` | non | `false` | Recherche automatique sur les sites de recettes (désactivée : import par lien uniquement) |
| `TZ` | non | `Europe/Zurich` | Fuseau horaire IANA : heure des rappels et de la sauvegarde de 03:00. Une valeur invalide empêche le démarrage |
| `LOG_LEVEL` | non | `info` | Niveau du journal : `fatal`, `error`, `warn`, `info`, `debug`, `trace` |
| `PORT` | non | `3000` | Port d'écoute **dans** le conteneur. Laisser 3000 |
| `DATA_DIR` | non | `/data` | Dossier des données dans le conteneur (monté depuis `./data`) |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | non | générées au 1er démarrage, stockées en base | Clés Web Push. Ne les fixer que pour imposer les vôtres (les changer oblige à réactiver les notifications) |
| `VAPID_SUBJECT` | non | `mailto:admin@example.invalid` | Contact transmis aux services push (`mailto:` ou `https:`) |
| `EXERCISE_IMAGES_URL` | non | `https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/exercises/` | Source des images d'exercices |
| `OFF_USER_AGENT` | non | `FitWebApp/1.0 (self-hosted)` | User-Agent envoyé à Open Food Facts (exigé par leurs conditions) |
| `OFF_BASE_URL` | non | `https://world.openfoodfacts.org` | API produit Open Food Facts (tests ou miroir uniquement) |
| `OFF_SEARCH_URL` | non | `https://search.openfoodfacts.org/search` | Recherche Open Food Facts (tests ou miroir uniquement) |
| `WEB_DIST_DIR` | — | `/app/web/dist` (image) | Interne : dossier du frontend compilé. Ne pas modifier |
| `APP_VERSION` | — | fixée par la CI | Interne : version affichée (*Profil › À propos*, `/api/health`). Ne pas modifier |

`APP_PASSWORD`, `SESSION_SECRET` et `COOKIE_SECURE` n'existent plus : ils sont remplacés par les comptes (§ 8) et le cookie `__Host-fw_session`, toujours *Secure* en HTTPS. S'ils restent dans votre `.env`, supprimez ces lignes.

**Après toute modification de `.env`** : *Container Manager › Projet › fitwebapp › Action › Construire* (ou `cd /volume1/docker/fitwebapp && sudo docker compose up -d` en SSH). Un simple *Redémarrer* ne relit pas le fichier : le conteneur doit être recréé.

---

## 7. Accès depuis Internet : Cloudflare (et Tailscale en secours)

Sur iPhone, l'appareil photo (scan, photo de repas), l'installation de la PWA, le service worker, les passkeys et les notifications exigent **HTTPS** avec un certificat valide. Cloudflare le fournit pour `https://fit.mondomaine.ch`.

### 7.1 Cloudflare Tunnel (voie principale)

Le guide complet, pas à pas, est dans **[docs/CLOUDFLARE.md](docs/CLOUDFLARE.md)**. Depuis la phase 10 (ouverture au public), **Cloudflare Access n'est plus placé devant l'application** : l'inscription libre et les liens reçus par e-mail doivent être joignables par tous. En résumé :

1. **Tunnel** : connecteur *Cloudflared*, jeton dans `TUNNEL_TOKEN`, route `fit.mondomaine.ch` → `http://fitwebapp:3000`.
2. **Zone** : *Always Use HTTPS*, TLS 1.2 minimum, HSTS, règles WAF / limitation de débit gratuites sur `/api/auth/*`, `/api/invitations/*` et `/api/reset/*`.
3. **Turnstile** (facultatif) : widget *Managed* pour `fit.mondomaine.ch`, clés dans `TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY`. Le serveur vérifie chaque jeton (succès, nom d'hôte, action, rejeu).
4. **`.env`** : `PUBLIC_URL` ; `CF_ACCESS_TEAM_DOMAIN` et `CF_ACCESS_AUD` **vides**. Si une application Access existait, supprimez-la dans Zero Trust.
5. **Vérifier** : `curl -sI https://fit.mondomaine.ch/` renvoie `200` ; aucun port n'est ouvert sur le NAS.

### 7.2 Tailscale : accès de secours (facultatif)

Tailscale permet de joindre l'app par votre réseau privé si Cloudflare est indisponible. **Les passkeys ne fonctionnent pas** par cette adresse (elles sont liées à `PUBLIC_URL`) : connexion par mot de passe + code TOTP uniquement.

1. **Installer Tailscale sur le Synology** : téléchargez le paquet `.spk` adapté à votre NAS sur <https://pkgs.tailscale.com/stable/#spks>, puis **Centre de paquets** → **Installation manuelle**. Ouvrez l'app Tailscale dans DSM et connectez-vous. Si le **pare-feu DSM** est actif, autorisez la source `100.64.0.0` / masque `255.192.0.0`.
2. **Certificats** : dans <https://login.tailscale.com/admin/dns>, activez **MagicDNS** et **HTTPS Certificates** ; notez le nom du tailnet (`tailxxxx.ts.net`). Le nom de la machine et du tailnet figurent dans les journaux publics de transparence des certificats : n'y mettez rien de confidentiel.
3. **Publier le port en local** : dans `docker-compose.yml` sur le NAS, sous le service `fitwebapp`, décommentez les lignes `ports:` et `- "127.0.0.1:3000:3000"` (le port reste invisible depuis le réseau local).
4. **`.env`** : `EXTRA_ORIGINS=https://<nom-du-nas>.<tailnet>.ts.net`, puis *Projet › Action › Construire*.
5. **Publier en HTTPS** sur le tailnet, en SSH :

   ```bash
   sudo tailscale serve --bg --https=443 http://127.0.0.1:3000
   ```

   (chemin complet si besoin : `/var/packages/Tailscale/target/bin/tailscale`). Vérifier : `sudo tailscale serve status`. Désactiver : `sudo tailscale serve --https=443 off`.
6. Sur l'iPhone : app **Tailscale** (même compte), VPN actif, puis `https://<nom-du-nas>.<tailnet>.ts.net` dans Safari.

> Si vous avez gardé `CF_ACCESS_TEAM_DOMAIN` et `CF_ACCESS_AUD` (déconseillé depuis la phase 10), les requêtes arrivant par Tailscale sont refusées (403) faute de jeton Access.

Limite connue du paquet Tailscale sous DSM 7 : il ne crée pas d'interface TUN, donc les applications du NAS ne peuvent pas *initier* de connexions vers le tailnet. Cela ne gêne pas FitWebApp (c'est l'iPhone qui se connecte au NAS).

---

## 8. Premier démarrage et comptes

### 8.1 Premier démarrage → super admin

Au démarrage, s'il n'existe aucun administrateur actif, le serveur crée une **invitation d'amorçage à usage unique, valable 1 heure**, et l'affiche **uniquement dans le journal du conteneur**. Le compte créé avec ce lien devient **super admin** (rôle `superadmin`) :

1. **Container Manager** → **Conteneur** → `fitwebapp` → **Journal** (ou `sudo docker logs fitwebapp` en SSH).
2. Repérez le lien de la forme `https://fit.mondomaine.ch/invitation#…` et ouvrez-le **sur l'iPhone**.
3. Choisissez votre nom d'utilisateur, configurez la double authentification (**obligatoire** pour le super admin, § 8.3), notez vos codes de secours, puis acceptez les conditions.

Le lien a expiré ? Redémarrez le conteneur, ou en SSH : `sudo docker exec fitwebapp node dist/cli.js invite --role admin`. Un super admin ne se nomme **que par la ligne de commande** : `sudo docker exec fitwebapp node dist/cli.js promote --role superadmin <nom_utilisateur>`.

**Installation existante** : la migration de la phase 10 promeut le premier administrateur actif en super admin ; les comptes existants (créés sur invitation, sans e-mail) gardent leurs données et l'écran de consentement (CGU + données de santé) leur est présenté à la prochaine visite. La 2FA devient facultative pour les comptes « utilisateur ».

### 8.2 Phase « amis » : inscription sur code d'invitation

Par défaut (`SIGNUP_MODE=invite_only`), l'inscription exige un **code d'invitation** :

1. Super admin → **Codes d'invitation** → nombre d'utilisations (1 à 1000) et validité → **Créer un code**. Le code `XXXX-XXXX-XXXX` n'est affiché **qu'une fois** (seule son empreinte est conservée) ; il est révocable.
2. Transmettez-le par un canal privé. La personne touche **« J'ai un code d'invitation »** sur l'écran de connexion, remplit le formulaire (e-mail, nom d'utilisateur, année de naissance — 18 ans minimum —, passkey ou mot de passe, CGU et consentement aux données de santé) et saisit le code.

Pour l'ouverture au public : super admin → **Réglages** → *Mode d'inscription* → **Ouvertes à tous**. Les liens d'invitation nominatifs de l'administration (§ 8.3 de la phase 7) restent disponibles.

Limites de l'inscription : 3 par jour et par IP (préfixe /64 en IPv6), `SIGNUP_DAILY_LIMIT` par 24 h au total, adresses jetables refusées, une adresse par compte (« +étiquette », points Gmail et majuscules ne permettent pas de doublon), Turnstile si configuré.

### 8.3 Connexion et double authentification

- **Passkey (recommandé)** : clé d'accès protégée par Face ID / Touch ID, synchronisée par le trousseau iCloud ; connexion d'un regard.
- **E-mail ou nom d'utilisateur + mot de passe** (12 caractères au moins, mots de passe courants refusés). Pour un **utilisateur**, la double authentification (code à 6 chiffres d'une application d'authentification, ou passkey) est **facultative mais recommandée** (*Profil › Sécurité*). Pour un **admin ou le super admin**, elle est **obligatoire** : tant qu'elle n'est pas configurée, aucune page d'administration n'est accessible.
- **10 codes de secours** (`XXXX-XXXX`) s'affichent **une seule fois** à l'activation de la 2FA.

Changer le mot de passe, la 2FA, les passkeys, l'adresse e-mail ou les codes de secours, exporter ou supprimer ses données, et toute action d'administration demandent de **se réauthentifier** (valable 10 minutes).

### 8.4 Mode « e-mails désactivés » et récupération

Tant que `RESEND_API_KEY` n'est pas définie : aucune vérification d'adresse n'est exigée, l'écran de connexion n'affiche pas « Mot de passe oublié ? » (mais « En cas d'oubli, contactez l'administrateur »), et **aucun lien n'est jamais renvoyé à l'utilisateur** : c'est un admin ou le super admin qui génère un lien de réinitialisation (*Super admin › Utilisateurs* ou *Administration*, bouton « Réinitialiser »), **affiché à l'écran** pour qu'il le transmette lui-même. Avec Resend : « Mot de passe oublié » par e-mail (lien d'une heure), vérification de l'adresse (lien de 48 h ; comptes jamais vérifiés supprimés après 7 jours), alerte de connexion depuis une nouvelle adresse, envoi du lien par le super admin.

| Situation | Solution |
|---|---|
| iPhone perdu ou remplacé, passkey synchronisée par iCloud | Connexion par passkey sur le nouvel appareil (même identifiant Apple) |
| Mot de passe oublié | Avec e-mails : « Mot de passe oublié ? ». Sans : un admin génère un lien de réinitialisation (24 h, usage unique) affiché à l'écran |
| Plus de passkey ni d'application TOTP, mot de passe connu | Mot de passe + **code de secours**, puis reconfigurez la 2FA |
| Plus aucun moyen de connexion | Lien de réinitialisation d'un admin, avec l'option « retirer la 2FA et les passkeys » si l'appareil est perdu |
| Le seul super admin a tout perdu | En SSH : `node dist/cli.js invite --role admin`, puis `promote --role superadmin` |
| Compte compromis | Un admin le **désactive** (toutes ses sessions sont révoquées), puis le réinitialise |

---

## 9. Installation de la PWA sur l'iPhone

1. Dans **Safari**, ouvrez `https://fit.mondomaine.ch`.
2. Connectez-vous à FitWebApp (passkey ou mot de passe), créez un compte ou acceptez votre invitation.
3. Touchez **Partager** (carré avec une flèche) → **Sur l'écran d'accueil** → **Ajouter**.
4. Lancez **FitWebApp depuis l'icône de l'écran d'accueil** (plein écran, sans barre Safari). L'app installée ne partage pas les cookies de Safari : connectez-vous une fois de plus (Face ID).
5. Au premier lancement, l'assistant vous demande votre profil et calcule vos objectifs.

Ensuite, la session FitWebApp dure 30 jours sans utilisation (90 jours au maximum). Si l'icône installée n'est pas le logo FitWebApp, voir [docs/CLOUDFLARE.md](docs/CLOUDFLARE.md) § 4.2.

Les notifications ne sont disponibles **que** dans l'app lancée depuis l'écran d'accueil (§ 10). Une séance d'entraînement commencée continue de fonctionner sans réseau.

---

## 10. Notifications

**Prérequis**

- **iOS 16.4 ou plus récent** et app **installée sur l'écran d'accueil** : dans un onglet Safari, iOS ne propose pas les notifications. La page *Profil › Notifications et rappels* l'explique si vous l'ouvrez depuis Safari.
- **HTTPS** (Cloudflare, § 7).
- Les clés VAPID sont générées automatiquement au premier démarrage du serveur et conservées en base : rien à configurer.

**Activation**

1. Ouvrez FitWebApp **depuis l'icône de l'écran d'accueil**.
2. *Profil* → **Notifications et rappels** → **Activer les notifications**, puis **Autoriser** dans la demande d'iOS.
3. Touchez **Envoyer une notification de test** : elle doit arriver en quelques secondes, même app fermée.
4. Le lien *Notifications et rappels* de la page Profil affiche l'état courant (Activées, Désactivées, Refusées…).

L'activation est propre à chaque appareil et à chaque compte. Au démarrage, l'app renvoie automatiquement son abonnement au serveur : après une restauration de la base, il suffit de rouvrir l'app (si les clés VAPID ont changé, touchez à nouveau *Activer*).

**Réglages iOS** : *Réglages › Notifications › FitWebApp* (style, sons). Si vous avez refusé la demande, c'est là qu'il faut **autoriser les notifications**. Le mode *Concentration* peut les masquer.

**Fin du repos** : le minuteur de repos programme une notification côté serveur, reçue **même écran verrouillé** et annulée si vous passez à la série suivante avant. Un iPhone ne vibre pas depuis une web app : le signal est la notification (avec le son choisi dans iOS) et un bip quand l'app est au premier plan.

**Rappels** (*Profil › Notifications et rappels › Rappels*) : six rappels par défaut (désactivés), groupés par type (Repas, Eau, Séances, Personnalisés). L'interrupteur les active immédiatement ; touchez un rappel pour modifier son libellé, son heure, ses jours (L M M J V S D) et son type, ou pour le supprimer. L'heure suit `TZ` (`Europe/Zurich` par défaut).

**Limites**

- Les notifications passent par les **serveurs push d'Apple** : le NAS doit pouvoir joindre **`*.push.apple.com`** en HTTPS sortant (port 443). Elles ne passent pas par Cloudflare Access.
- Si le NAS est éteint à l'heure prévue, la notification n'est pas envoyée (fin de repos ignorée au-delà de 2 minutes de retard, rappel au-delà de 30 minutes).
- iOS peut retarder ou regrouper les notifications (économie d'énergie, *Concentration*).

---

## 11. Mises à jour automatiques et retour arrière

```
fusion sur main ─► GitHub Actions : secrets, audit, tests, E2E, build, Trivy ─► ghcr.io/burniern/fitwebapp:latest
                                                                       (+ :sha-<commit>)
                                                                        │ vérifié toutes les 5 min
                                             Watchtower sur le NAS ◄────┘
                                             └─► télécharge, arrête proprement (SIGTERM), recrée le
                                                 conteneur fitwebapp, supprime l'ancienne image
```

- **Aucune action nécessaire** : une mise à jour coupe l'app quelques secondes ; les données de `data/` et les sessions sont conservées. Les migrations de la base s'appliquent automatiquement au démarrage.
- **Version installée** : *Profil › À propos et sources*, ou en SSH `sudo docker exec fitwebapp node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>r.text()).then(console.log)"` (`version` = `0.1.0+<commit>`).
- **Historique** : *Container Manager › Conteneur › fitwebapp-watchtower › Journal* (`Stopping container`, `Started new container`, `Removing image`).
- **Watchtower se met aussi à jour lui-même** et surveille `cloudflared` (même label). `cloudflared` utilisant une version épinglée, sa mise à jour se fait en changeant le tag dans `docker-compose.yml` ([docs/CLOUDFLARE.md](docs/CLOUDFLARE.md) § 8).
- **Mise à jour manuelle immédiate** : *Projet › fitwebapp › Action › Construire*, ou en SSH :
  `cd /volume1/docker/fitwebapp && sudo docker compose pull && sudo docker compose up -d`.

### Revenir à une version précédente

Chaque image publiée depuis `main` porte aussi le tag **`sha-<7 premiers caractères du commit>`** (liste : GitHub → dépôt → *Packages* → `fitwebapp`, ou historique des commits de `main`).

1. Dans `docker-compose.yml`, remplacez `ghcr.io/burniern/fitwebapp:latest` par, par exemple, `ghcr.io/burniern/fitwebapp:sha-a1b2c3d`.
2. *Projet › fitwebapp › Action › Construire* (ou `sudo docker compose up -d`).
3. Tant que ce tag fixe est utilisé, Watchtower ne remplace pas l'app (ce tag ne change jamais).
4. Pour reprendre les mises à jour automatiques, remettez `:latest` et reconstruisez.

> Une version récente a pu ajouter des migrations à la base. Si l'ancienne version refuse de démarrer, restaurez aussi la copie de la base datant d'avant la mise à jour (§ 12).

---

## 12. Sauvegardes : copie quotidienne, Hyper Backup, Litestream

Trois niveaux complémentaires, détaillés dans **[docs/SAUVEGARDES.md](docs/SAUVEGARDES.md)** : la copie locale quotidienne (automatique), Hyper Backup (ci-dessous) et la **réplication hors site Litestream** vers Cloudflare R2 (facultative, chiffrée, perte maximale d'environ 10 secondes en cas de sinistre). La restauration se fait avec `sudo sh scripts/restore.sh` (`--check` pour un test sans interruption, `--apply` pour restaurer).

Toutes les données (de tous les comptes) sont dans `/volume1/docker/fitwebapp/data`. Sauvegardez aussi `.env` (et `docker-compose.yml` si vous l'avez modifié) : il contient `APP_ENCRYPTION_KEY`, **indispensable** pour relire les secrets TOTP et les codes de secours d'une base restaurée. Gardez-en aussi une copie hors du NAS (gestionnaire de mots de passe). La sauvegarde contient des secrets chiffrés et des données personnelles : chiffrez la destination (option de chiffrement de Hyper Backup).

### Copie quotidienne cohérente

La base SQLite fonctionne en mode WAL : à un instant donné, les données sont réparties entre `fitwebapp.db`, `fitwebapp.db-wal` et `fitwebapp.db-shm`, et copier ces fichiers pendant une écriture peut donner une copie incohérente. **L'application crée donc chaque jour, à partir de 03:00** (heure de `TZ`), une copie cohérente et compacte de la base avec `VACUUM INTO` :

```
data/backups/fitwebapp-AAAA-MM-JJ.db
```

Ce fichier autonome (sans `-wal` ni `-shm`) est la sauvegarde fiable. Chaque copie est relue (`PRAGMA quick_check`) avant d'être retenue. Les **14 dernières copies** sont conservées (`BACKUP_RETENTION_DAYS`), les plus anciennes sont supprimées automatiquement. Le serveur vérifie toutes les 10 minutes : si le NAS était éteint à 03:00, la copie du jour est créée dans les 10 minutes qui suivent le démarrage. Le journal du conteneur affiche alors `Sauvegarde créée` ; un échec est signalé au super admin (notification push) et à la supervision. Copie manuelle à tout moment (par exemple avant une manipulation) : `sudo docker exec fitwebapp node dist/cli.js backup` → `data/backups/manuel-fitwebapp-….db`, jamais supprimée automatiquement.

### Tâche Hyper Backup

1. **Hyper Backup** → **+** → **Tâche de sauvegarde des données** → choisissez la destination (disque USB, autre NAS, Synology C2, cloud…).
2. **Dossiers sources** : cochez `docker/fitwebapp` (ou au minimum `docker/fitwebapp/data` et le fichier `.env`).
3. **Planification** : chaque jour, **après** la copie de l'application, par exemple à **04:00**.
4. **Rotation** : activez la rotation des versions (par exemple *Smart Recycle*).
5. Terminez, puis lancez une première sauvegarde (**Sauvegarder maintenant**).

### Restauration pas à pas

**Revenir à une copie quotidienne** (base abîmée, erreur de saisie importante), en SSH :

```bash
cd /volume1/docker/fitwebapp
ls data/backups/                                                     # choisir la date voulue
sudo sh scripts/restore.sh --apply --from-file data/backups/fitwebapp-AAAA-MM-JJ.db
```

Le script vérifie l'intégrité de la copie, arrête l'application, met l'ancienne base de côté dans `data/avant-restauration-<date>/`, installe la copie et redémarre. Avec Litestream, `sudo sh scripts/restore.sh --apply` restaure l'état d'il y a quelques secondes, ou `--timestamp 2026-12-01T18:30:00Z` un instant précis (docs/SAUVEGARDES.md § 5).

**Restaurer depuis Hyper Backup** (NAS remplacé, dossier supprimé) :

1. Arrêtez le projet s'il existe.
2. **Hyper Backup** → sélectionnez la tâche → **Restaurer** → **Données** → choisissez la **version** (date) → cochez `docker/fitwebapp` → restaurez vers l'emplacement d'origine.
3. Remplacez ensuite la base par la copie la plus récente de `data/backups/` avec `scripts/restore.sh --apply --from-file …`, comme ci-dessus (elle est garantie cohérente), ou par la réplique Litestream (`--apply`) si elle est plus récente.
4. `sudo chown -R 1000:1000 /volume1/docker/fitwebapp/data` ; sur un nouveau NAS, refaites aussi `sudo docker login ghcr.io` (§ 5.2) (et `tailscale serve`, § 7.2, si vous l'utilisez), puis créez ou démarrez le projet. Le tunnel Cloudflare se reconnecte seul grâce à `TUNNEL_TOKEN` dans `tunnel.env` ; arrêtez l'ancien NAS s'il tourne encore, sinon les deux se partageraient le trafic.
5. Sur l'iPhone, rouvrez l'app : la session et l'abonnement aux notifications sont rétablis automatiquement (sinon, reconnectez-vous et réactivez les notifications). Une restauration ramène aussi les comptes, passkeys et sessions à la date de la copie.

Faites un essai de restauration chaque mois : `sudo sh scripts/restore.sh --check` (Litestream) ou `sudo sh scripts/restore.sh --check --from-file data/backups/<copie>.db` restaure dans `data/restauration-test/`, vérifie l'intégrité et supprime le résultat, sans interrompre le service.

---

## 13. API Claude : usage et coût

Les fonctions IA sont **facultatives** et n'appellent l'API Anthropic que lorsque vous les déclenchez. Sans `ANTHROPIC_API_KEY`, elles sont masquées et le reste de l'app fonctionne normalement.

| Fonction (`kind` dans `ai_usage`) | Déclencheur | Envoyé à Anthropic | Fréquence |
|---|---|---|---|
| **Analyse photo** (`photo`) | *Journal › Ajouter › Photo* | La photo, réduite dans le navigateur (1280 px de côté au plus, ≤ 1,5 Mo) | Une requête par photo |
| **Génération de programme** (`program`) | *Entraînement › Programmes › Générer* | Vos critères, la liste des exercices disponibles, et sexe, date de naissance, taille, poids et objectif du profil | Une requête par programme |

- **Modèles par fonction** : `CLAUDE_MODEL_PHOTO` (défaut `claude-haiku-5-5`, économique) et `CLAUDE_MODEL_PROGRAM` (défaut `claude-sonnet-5-5`). L'ancienne variable `CLAUDE_MODEL` n'est plus lue. La traduction IA des consignes a été retirée (traductions intégrées au dépôt, phase 13).
- **Coût** : facturé au jeton d'entrée et de sortie selon les tarifs en vigueur (<https://www.anthropic.com/pricing>). Une photo représente de l'ordre de 1 500 à 2 000 jetons d'image ; la génération d'un programme est la requête la plus volumineuse (liste d'exercices en entrée, programme complet en sortie). Chaque réponse est plafonnée à 16 000 jetons de sortie.
- **Quotas par palier** (réglables par le super admin) : gratuit — 3 analyses photo par semaine, 1 programme par mois ; « Soutien » (remerciement discrétionnaire après un don) — 5 analyses par jour, 4 programmes par mois. Plafond quotidien de sécurité `AI_DAILY_LIMIT`. Le palier vient uniquement de la base (`supporter_until`), jamais de la requête. Quand l'IA n'est pas disponible, l'app propose toujours l'alternative sans IA (recherche, scan, saisie manuelle, favoris ; programmes tout faits ou personnels).
- **Budget global** : `AI_MONTHLY_BUDGET_CHF` (30 CHF par défaut) calculé depuis les jetons consommés ; au-delà, l'IA gratuite est coupée, à 120 % toute l'IA ; coupures manuelles dans l'écran super admin.
- **Limiter la dépense** : dans la Console Anthropic (<https://console.anthropic.com/>), fixez une limite de dépenses mensuelle et utilisez une clé dédiée à FitWebApp (révocable à tout moment).
- **Confidentialité** : les photos de repas ne sont **pas** conservées sur le NAS ; seule l'analyse (aliments, quantités) est enregistrée.

**Suivi de la consommation** : chaque appel est enregistré dans la table `ai_usage` de la base (utilisateur, fonction, modèle, jetons d'entrée et de sortie, date). Résumé par mois, en SSH :

```bash
sudo docker exec fitwebapp node --disable-warning=ExperimentalWarning -e "
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('/data/fitwebapp.db', { readOnly: true });
console.table(db.prepare(\"SELECT substr(created_at,1,7) AS mois, kind AS fonction, model AS modele, count(*) AS appels, sum(input_tokens) AS jetons_entree, sum(output_tokens) AS jetons_sortie FROM ai_usage GROUP BY 1,2,3 ORDER BY 1 DESC\").all());
"
```

Multipliez les jetons par les tarifs du modèle pour obtenir le coût, ou consultez *Usage* dans la Console Anthropic.

---

## 14. Sécurité

Le modèle de sécurité complet, **normatif**, est décrit dans [docs/SECURITE.md](docs/SECURITE.md). En résumé :

**Exposition**

- Aucun port publié sur le NAS : `cloudflared` établit une connexion sortante vers Cloudflare et joint l'app par un réseau Docker interne.
- Cloudflare (WAF, limitation de débit, Turnstile si configuré) puis **le compte FitWebApp** ; Cloudflare Access est retiré depuis la phase 10 (inscription libre).
- L'adresse IP réelle du visiteur (`CF-Connecting-IP`) n'est crue que si la requête vient d'un proxy de confiance (`TRUSTED_PROXIES`) : uniquement le conteneur `cloudflared`, à l'adresse fixe `172.30.97.2` du réseau `fitwebapp_net` (`172.30.97.0/24`). Un appareil du réseau local ne peut donc pas usurper une adresse IP pour contourner la limitation des tentatives. Si ce sous-réseau est déjà utilisé sur votre NAS, changez-le aux trois endroits de `docker-compose.yml` (sous-réseau, `ipv4_address`, `TRUSTED_PROXIES`).

**Comptes et sessions**

- Inscription libre ou sur code d'invitation : 18 ans minimum, consentements horodatés, 3 inscriptions par jour et par IP (/64 en IPv6) + plafond global, adresses jetables refusées, unicité de l'adresse sous forme canonique, réponses identiques si l'adresse ou le nom est pris, Turnstile vérifié côté serveur ; rôle et palier stockés en base, jamais acceptés depuis une requête.
- Passkeys (WebAuthn, vérification biométrique exigée) ; mots de passe hachés avec scrypt, 12 caractères minimum, mots de passe courants refusés ; **2FA facultative pour les utilisateurs, obligatoire pour les admins et le super admin** ; secrets TOTP chiffrés (AES-256-GCM, `APP_ENCRYPTION_KEY`) avec protection contre le rejeu ; codes de secours hachés.
- Limitation des tentatives par IP, par compte (délai progressif) et globale ; messages identiques pour un compte inexistant (pas d'énumération).
- Sessions : jeton opaque haché en base, cookie `__Host-` *httpOnly*, *Secure*, *SameSite=Lax*, expiration d'inactivité (30 j) et absolue (90 j), révocables ; réauthentification pour toute action sensible et toute action d'administration.

**Application**

- Chaque donnée personnelle est liée à son propriétaire ; chaque requête est filtrée par utilisateur (la ressource d'un autre répond 404). Le catalogue partagé (aliments, exercices, programmes tout faits) est en lecture seule.
- Protection CSRF (en-tête obligatoire, contrôle de `Origin` et `Sec-Fetch-Site`), CSP stricte, HSTS, `Cache-Control: no-store` sur l'API, requêtes SQL paramétrées, fichiers vérifiés par signature, sorties IA validées et bornées.
- Quotas IA par palier et budget mensuel global, journal d'audit (connexions, changements de sécurité, actions admin) sans aucun secret.

**Conteneurs**

- Image non root ; système de fichiers en lecture seule (écriture uniquement dans `/data` et `/tmp`) ; aucune capacité Linux ; `no-new-privileges` ; nombre de processus et mémoire plafonnés. Même durcissement pour `cloudflared`.

**Chaîne de livraison (CI)**

| Contrôle | Quand | Effet |
|---|---|---|
| **Scan de secrets** (gitleaks, tout l'historique Git, config. [`.gitleaks.toml`](.gitleaks.toml)) | chaque push et PR | bloquant |
| **Audit des dépendances** de production (`npm audit --omit=dev --audit-level=high`, `server/` et `web/`) | chaque push et PR, et chaque lundi | bloquant |
| **Scan de l'image Docker** (Trivy, vulnérabilités HIGH/CRITICAL corrigeables) | chaque push (informatif), `main` (bloquant : rien n'est publié), et chaque lundi sur l'image déployée | bloquant sur `main` |
| **Dependabot** (npm `server`/`web`/`e2e`, image Docker, `docker-compose.yml`, actions GitHub) | chaque lundi, PR groupées | PR soumises à toute la CI |
| Actions GitHub épinglées par SHA de commit, permissions minimales par job | — | — |

Le contrôle hebdomadaire est le workflow *Sécurité* (`.github/workflows/security.yml`) ; un échec vous est signalé par e-mail par GitHub.

**Checklist (à chaque installation et une fois par trimestre)**

- [ ] `.env` en `chmod 600`, jamais copié dans Git ni dans un ticket ; `APP_ENCRYPTION_KEY` sauvegardée hors du NAS.
- [ ] `docker-compose.yml` : aucune ligne `ports:` active (sauf accès de secours voulu, lié à `127.0.0.1`).
- [ ] Cloudflare : règles WAF / limitation de débit actives, Turnstile configuré avant l'ouverture publique, `CF_ACCESS_TEAM_DOMAIN` et `CF_ACCESS_AUD` vides.
- [ ] Super admin : bloc « Configuration » au vert (ou écarts assumés), budget IA et quotas revus, codes d'invitation inutiles supprimés ; journal d'audit consulté.
- [ ] Jeton GitHub du NAS (`read:packages` seulement) et sa date d'expiration ; version de `cloudflared` à jour.
- [ ] Derniers workflows *CI* et *Sécurité* au vert ; PR Dependabot traitées.

**Avant de committer (développeurs)** : lancez un scan local des fichiers modifiés, par exemple `gitleaks git --staged --redact` dans un hook `pre-commit`, ou `gitleaks dir . --redact`. Ne committez jamais `.env` ni `watchtower/config.json` (ignorés par `.gitignore`).

---

## 15. Dépannage

| Symptôme | Cause probable / solution |
|---|---|
| Le conteneur `fitwebapp` s'arrête aussitôt, journal « le dossier de données « /data » n'est pas inscriptible » | `sudo mkdir -p /volume1/docker/fitwebapp/data && sudo chown -R 1000:1000 /volume1/docker/fitwebapp/data`, puis redémarrer le projet |
| Journal « Configuration invalide : … » mentionnant `APP_ENCRYPTION_KEY` ou `PUBLIC_URL` | Renseigner la variable dans `.env` (`APP_ENCRYPTION_KEY` : `openssl rand -base64 32`, 32 octets en base64), puis *Projet › Action › Construire* |
| Container Manager refuse de construire : « tunnel.env: no such file » | Créer `tunnel.env` (copie de `tunnel.env.example`) avec le jeton du tunnel ([docs/CLOUDFLARE.md](docs/CLOUDFLARE.md) § 2) |
| Plus de lien d'invitation admin / lien expiré (1 h) | Redémarrer le conteneur `fitwebapp` (nouveau lien dans le journal), ou `sudo docker exec fitwebapp node dist/cli.js invite --role admin` |
| Journal « Fuseau horaire TZ invalide » | Corriger `TZ` (nom IANA, par exemple `Europe/Zurich`) |
| Journal : avertissement « Cloudflare Access est vérifié par le serveur » | Vider `CF_ACCESS_TEAM_DOMAIN` et `CF_ACCESS_AUD` (§ 6) : Access est incompatible avec l'inscription libre |
| « Accès refusé » (403) partout | Variables Cloudflare Access encore renseignées : les vider |
| Avertissements « RESEND_API_KEY absente » / « Turnstile non configuré » | Normal en phase « amis » (mode dégradé prévu) ; à configurer avant l'ouverture publique |
| Erreur Cloudflare 1033 / 502 / « Bad gateway » | Tunnel déconnecté ou app arrêtée : état et journal de `fitwebapp-cloudflared` (`Registered tunnel connection`), `fitwebapp` *healthy* ? Route du tunnel = `http://fitwebapp:3000` ? |
| Boucle de redirections (`ERR_TOO_MANY_REDIRECTS`) après la page Access | Cookie Access en *SameSite Strict*, ou Zaraz / Google tag gateway actifs avec le *Binding Cookie* ([docs/CLOUDFLARE.md](docs/CLOUDFLARE.md) § 1.4) |
| Face ID ne propose pas la passkey | Ouvrir l'app par `PUBLIC_URL` exactement (pas par l'adresse Tailscale) ; passkey enregistrée pour ce compte ? Sinon mot de passe + code TOTP |
| Code TOTP refusé alors qu'il est juste | Heure de l'iPhone automatique ? Un même code ne sert qu'une fois : attendre le suivant. `APP_ENCRYPTION_KEY` modifiée depuis la configuration ? |
| « Trop de tentatives de connexion. Réessayez dans … » | Protection contre les essais répétés (par IP, par compte et globale) : attendre la fin du délai indiqué |
| Message de quota IA atteint | Limite quotidienne `AI_DAILY_LIMIT` (ou celle du compte) atteinte : attendre le lendemain ou demander à l'admin |
| Container Manager : « pull access denied », « denied » ou « unauthorized » | Refaire `sudo docker login ghcr.io` (§ 5.2). Vérifier que le jeton a `read:packages` et n'a pas expiré |
| Journal Watchtower : « Could not pull image … denied » ou « no basic auth credentials » | Régénérer `watchtower/config.json` (§ 5.3) |
| Journal Watchtower : version d'API Docker refusée (« client version … is too new ») | Ajouter `DOCKER_API_VERSION: "1.43"` (version d'API du NAS, voir `sudo docker version`) dans `environment` du service `watchtower`, puis reconstruire le projet |
| Le conteneur reste *unhealthy* | Consulter son journal ; en SSH, `sudo docker exec fitwebapp node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>r.text()).then(console.log)"` doit répondre `{"ok":true,…}` |
| Journal : « read-only file system » (`EROFS`) | Une écriture hors de `/data` et `/tmp` : signaler le problème (issue) ; en attendant, commenter `read_only: true` dans `docker-compose.yml` |
| `https://….ts.net` (secours) ne répond pas | Port `127.0.0.1:3000` décommenté dans `docker-compose.yml` ? Tailscale actif sur l'iPhone ? `sudo tailscale serve status` ? |
| Le scan ou la photo n'accèdent pas à l'appareil photo | Ouvrir l'app en **HTTPS** et autoriser la caméra : *Réglages › Safari › Appareil photo* |
| Recherche : message « Open Food Facts indisponible » | Service lent ou injoignable depuis le NAS ; la base suisse et les produits déjà en cache restent disponibles |
| Exercices sans images | `exerciseImages.status` dans `/api/health` : `error` = source injoignable, nouvel essai au prochain redémarrage du conteneur |
| Fonctions IA absentes (pas d'onglet Photo, pas de génération de programme) | `ANTHROPIC_API_KEY` vide ; `aiEnabled` doit valoir `true` dans `/api/health` |
| « Clé API Anthropic refusée » ou « Quota ou crédit API épuisé » | Vérifier la clé et le crédit dans la Console Anthropic |
| Pas de bouton « Activer les notifications » | Ouvrir l'app depuis l'icône de l'écran d'accueil (pas Safari) ; iOS 16.4 ou plus récent |
| Notifications refusées | *Réglages › Notifications › FitWebApp* → Autoriser, puis rouvrir l'app |
| Le test de notification réussit côté app mais rien n'arrive | Le NAS doit joindre `*.push.apple.com` (HTTPS sortant) ; vérifier *Concentration* ; désactiver puis réactiver les notifications |
| Rappels à la mauvaise heure | Vérifier `TZ` dans `.env` |
| Rien dans `data/backups/` | La copie du jour est créée à partir de 03:00, au plus tard 10 minutes après le démarrage ; voir le journal (`Sauvegarde créée` ou `Échec de la sauvegarde`) |

Journaux : *Container Manager › Conteneur › fitwebapp › Journal*, ou `sudo docker logs -f fitwebapp`. Pour plus de détails, mettez `LOG_LEVEL=debug` dans `.env` et reconstruisez le projet.

---

## 16. Développement local et tests

Prérequis : Node.js 24 (22.13 au minimum, pour le module `node:sqlite`), npm, et Docker (facultatif).

```bash
npm run install:all      # installe server/, web/, e2e/
npm run dev              # backend (http://localhost:3000) + frontend Vite (http://localhost:5173, proxy /api)
npm test                 # tests unitaires/intégration (shared + server + web)
npm run typecheck        # tsc --noEmit sur server et web
npm run build            # build web puis server
npm run e2e              # Playwright (format iPhone) contre le build
```

En développement, ouvrez **http://localhost:5173** (et non `127.0.0.1` : les passkeys exigent le nom `localhost`). `npm run dev` fixe `PUBLIC_URL=http://localhost:5173` (origine acceptée par la protection CSRF et par WebAuthn, liens d'invitation), génère une clé `APP_ENCRYPTION_KEY` de développement conservée dans `server/data/dev-encryption-key`, et écrit les données dans `server/data`. Au premier démarrage, le lien d'invitation administrateur s'affiche dans la console du serveur (§ 8.1) ; en cas de besoin : `cd server && DATA_DIR=./data APP_ENCRYPTION_KEY=$(cat data/dev-encryption-key) PUBLIC_URL=http://localhost:5173 npx tsx src/cli.ts invite --role admin`.

**Tests**

- Unitaires et intégration : Vitest ; le backend est testé via `buildApp()` + `app.inject()` sur une base SQLite en mémoire. Aucun test n'appelle de service externe réel (Claude, Open Food Facts et GitHub sont simulés).
- E2E (`e2e/`, Playwright, appareil « iPhone 14 ») contre le build de production : lancez `npm run build` avant `npm run e2e`. Chaque navigateur démarre son propre serveur compilé, avec une base vierge dans un dossier temporaire (port 3100 pour Chromium, 3101 pour WebKit ; base réglable avec `E2E_PORT`). Les tests créent leurs comptes eux-mêmes : lien d'invitation d'amorçage relevé dans la sortie du serveur, invitations supplémentaires par `server/dist/cli.js`, connexion par mot de passe + code TOTP (calculé par le test) ou par passkey (authentificateur WebAuthn virtuel de Chromium ; les scénarios passkey sont ignorés sous WebKit).

  ```bash
  npx --prefix e2e playwright install --with-deps chromium webkit   # une fois
  npm run e2e                     # Chromium seul
  E2E_WEBKIT=1 npm run e2e        # Chromium + WebKit (moteur de Safari), comme la CI
  ```

  Sous WebKit, le test « séance hors ligne + rechargement » (et le test suivant, qui en dépend) est exclu : Playwright WebKit sous Linux échoue à recharger une page hors ligne (voir `e2e/playwright.config.ts`).

**Intégration continue** (`.github/workflows/ci.yml`), à chaque push et pull request :

1. scan de secrets gitleaks sur tout l'historique, `npm audit` des dépendances de production (`server/`, `web/`) ;
2. typecheck, tests unitaires et d'intégration, build ;
3. E2E Playwright sous Chromium **et** WebKit (tous deux bloquants) ;
4. build de l'image `linux/amd64` et scan Trivy (bloquant sur `main`), puis build `linux/amd64` + `linux/arm64` (buildx + QEMU, cache GitHub Actions), **publiée sur GHCR uniquement depuis `main`** (tags `latest` et `sha-<commit>`) ; les autres branches et les PR construisent sans publier.

Contrôles hebdomadaires : `.github/workflows/security.yml` ; mises à jour : `.github/dependabot.yml` (voir § 14).

**Tester l'image Docker en local**

```bash
docker build -t fitwebapp:dev --build-arg APP_VERSION=dev .
mkdir -p data && sudo chown 1000:1000 data
# clé générée une seule fois (la changer rendrait illisibles les secrets TOTP déjà stockés dans data/)
[ -f .env.docker-local ] || echo "APP_ENCRYPTION_KEY=$(openssl rand -base64 32)" > .env.docker-local
docker run --rm -p 3000:3000 --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true \
  --env-file .env.docker-local -e PUBLIC_URL=http://localhost:3000 -v "$PWD/data:/data" fitwebapp:dev
curl http://localhost:3000/api/health
```

**Vérifier la chaîne de sauvegarde et de restauration** (Docker requis, aucun service externe : un faux S3 local remplace R2) :

```bash
docker build -t fitwebapp:local .
FITWEBAPP_IMAGE=fitwebapp:local sh scripts/verify-restore.sh    # « TOUT EST VERT »
```

**Tests de charge** (hors CI, sans dépendance ; résultats et analyse dans [docs/PERFORMANCE.md](docs/PERFORMANCE.md)) :

```bash
npm run build
node load/run.mjs --smoke                                         # test de fumée (quelques secondes)
node load/run.mjs                                                 # serveur Node local
node load/run.mjs --docker --image fitwebapp:local --cpus 1 --memory 512m   # « NAS » simulé
```

Organisation du code, conventions et règles : [CLAUDE.md](CLAUDE.md) et [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Chaque phase est développée sur une branche `phase/N-nom` ; `main` doit toujours être déployable, car chaque fusion part en production sur le NAS.

---

## 17. Sources de données et licences

| Données | Source | Licence / conditions |
|---|---|---|
| Aliments génériques (1246, en français) | **Source : Base de données suisse des valeurs nutritives, OSAV, naehrwertdaten.ch** (version 7.1) | Utilisation gratuite, y compris commerciale, à condition de mentionner la source |
| Produits emballés (codes-barres) | [Open Food Facts](https://world.openfoodfacts.org) | Base de données sous licence [ODbL](https://opendatacommons.org/licenses/odbl/1-0/) ; © contributeurs d'Open Food Facts |
| Exercices et images (876) | [free-exercise-db](https://github.com/yuhonas/free-exercise-db) (yuhonas) | [Unlicense](https://unlicense.org/) (domaine public) |
| Analyse IA (facultative) | API Claude d'[Anthropic](https://www.anthropic.com) | Selon vos conditions d'utilisation Anthropic ; les photos de repas ne sont pas conservées sur le NAS |
| Mises à jour automatiques | [nickfedor/watchtower](https://github.com/nicholas-fedor/watchtower) | Apache 2.0 |
| Tunnel | [cloudflared](https://github.com/cloudflare/cloudflared) (Cloudflare) | Apache 2.0 |

Ces mentions figurent aussi dans l'application (*Profil › À propos et sources*).
