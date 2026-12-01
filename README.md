# FitWebApp

Application web progressive (PWA) **personnelle** de suivi **fitness et nutrition**, inspirée de MyFitnessCoach et Foodvisor. Elle est auto-hébergée sur un NAS Synology (Docker) et s'utilise sur iPhone comme une app installée sur l'écran d'accueil, via Tailscale en HTTPS. Elle n'a qu'un utilisateur, protégé par un mot de passe.

- Interface entièrement en français, système métrique (g, kg, ml, cm, kcal), dates et nombres au format suisse (`fr-CH`).
- Vos données restent sur votre NAS (base SQLite dans le dossier `data`).
- Aucun port ouvert sur Internet : l'accès passe uniquement par votre réseau privé Tailscale.
- Mises à jour automatiques : chaque fusion sur `main` est testée, publiée sur GitHub Container Registry, puis installée sur le NAS par Watchtower.

## Sommaire

1. [Fonctionnalités](#1-fonctionnalités)
2. [Captures d'écran](#2-captures-décran)
3. [Architecture](#3-architecture)
4. [Prérequis](#4-prérequis)
5. [Installation sur le Synology, pas à pas](#5-installation-sur-le-synology-pas-à-pas)
6. [Le fichier `.env`](#6-le-fichier-env)
7. [Tailscale et HTTPS](#7-tailscale-et-https)
8. [Installation de la PWA sur l'iPhone](#8-installation-de-la-pwa-sur-liphone)
9. [Notifications](#9-notifications)
10. [Mises à jour automatiques et retour arrière](#10-mises-à-jour-automatiques-et-retour-arrière)
11. [Sauvegarde avec Hyper Backup](#11-sauvegarde-avec-hyper-backup)
12. [API Claude : usage et coût](#12-api-claude--usage-et-coût)
13. [Dépannage](#13-dépannage)
14. [Développement local et tests](#14-développement-local-et-tests)
15. [Sources de données et licences](#15-sources-de-données-et-licences)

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
- Sur iPhone : iOS 16.4 ou plus récent, app installée sur l'écran d'accueil (voir [§ 9](#9-notifications)).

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
iPhone (PWA, Safari)  ──HTTPS *.ts.net──►  tailscale serve (NAS)  ──►  127.0.0.1:3000
                                                                       │
                                                       conteneur « fitwebapp » (Node 24, non root)
                                                       API Fastify + frontend React + SQLite
                                                       planificateur (rappels, fin de repos, sauvegarde)
                                                                       │
                                                              ./data  →  /data
conteneur « fitwebapp-watchtower » : surveille ghcr.io toutes les 5 min et met à jour l'app
```

- **Une seule image Docker** (`ghcr.io/burniern/fitwebapp`, privée) contient le frontend et le backend, pour `linux/amd64` et `linux/arm64` (Synology x86-64 et ARM64). Elle tourne avec l'utilisateur non administrateur `node` (uid/gid 1000). Taille : environ 95 Mo compressée, 430 Mo une fois installée.
- **Le dossier `data/`** contient tout l'état : `fitwebapp.db` (base SQLite), `exercises/` (images, ~100 Mo), `backups/` (copies quotidiennes).
- **Services externes** appelés par le NAS : Open Food Facts (recherche et codes-barres), GitHub (images d'exercices, une seule fois), API Anthropic (fonctions IA, facultatives), serveurs push d'Apple (notifications).
- **Chaîne de livraison** : GitHub Actions exécute les tests (unitaires, intégration, E2E Playwright au format iPhone sous Chromium et WebKit), construit l'image multi-architecture et la publie sur GHCR (uniquement depuis `main`). Watchtower l'installe ensuite sur le NAS.

Pile : Node.js 24, Fastify 5, SQLite (`node:sqlite`, FTS5), React 18, Vite, Tailwind CSS, React Query, vite-plugin-pwa. Détails : [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) et [docs/DECISIONS.md](docs/DECISIONS.md).

---

## 4. Prérequis

| Élément | Version / remarque |
|---|---|
| NAS Synology | **DSM 7.2** ou plus récent, processeur x86-64 ou ARM64, ~1 Go d'espace libre |
| Container Manager | Paquet installé depuis le Centre de paquets |
| Accès SSH au NAS | *Panneau de configuration › Terminal et SNMP › Activer le service SSH* (désactivable ensuite) |
| Compte GitHub | Accès au dépôt, pour créer un jeton en lecture seule (image privée) |
| Tailscale | Compte gratuit, paquet installé sur le NAS et app installée sur l'iPhone |
| iPhone | **iOS 16.4** ou plus récent (notifications des PWA), Safari |
| Clé API Anthropic | Facultative, pour les fonctions IA (photo, programmes, traduction) |

Les commandes ci-dessous supposent que vos dossiers Docker se trouvent sur `/volume1/docker`. Adaptez si votre volume porte un autre numéro. Les commandes `sudo` demandent le mot de passe de votre compte administrateur DSM.

---

## 5. Installation sur le Synology, pas à pas

Arborescence finale sur le NAS :

```
/volume1/docker/fitwebapp/
├─ docker-compose.yml        copié depuis ce dépôt
├─ .env                      vos réglages et secrets (jamais dans Git)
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
2. Copiez dans `fitwebapp` le fichier [`docker-compose.yml`](docker-compose.yml) de ce dépôt : téléchargez-le depuis GitHub (bouton *Download raw file*), puis glissez-le dans File Station.
3. Si le dépôt appartient à un autre compte GitHub que `burniern` (dépôt dupliqué), adaptez la ligne `image: ghcr.io/<propriétaire>/fitwebapp:latest` (tout en minuscules).

Ce que contient `docker-compose.yml` :

| Réglage | Rôle |
|---|---|
| `ports: "127.0.0.1:3000:3000"` | L'app n'est joignable que depuis le NAS lui-même, donc uniquement via `tailscale serve` |
| `volumes: ./data:/data` | Toutes les données dans `/volume1/docker/fitwebapp/data` (sauvegardé par Hyper Backup) |
| `env_file: .env` | Réglages et secrets |
| `init: true`, `stop_grace_period: 30s` | Arrêt propre : la base est fermée correctement lors des mises à jour |
| `mem_limit: 512m` | Plafond mémoire (l'app utilise ~50 Mo au repos) |
| label `com.centurylinklabs.watchtower.enable=true` | Seuls les conteneurs étiquetés sont mis à jour par Watchtower |
| service `watchtower` (`nickfedor/watchtower`) | Vérifie GHCR toutes les 5 min, supprime les anciennes images |

Le contrôle de santé (`HEALTHCHECK` sur `/api/health`, toutes les 30 s) est intégré à l'image.

### 5.5 Créer le fichier `.env`

File Station masque les fichiers commençant par un point : le plus simple est de passer par SSH.

```bash
cd /volume1/docker/fitwebapp
sudo vi .env     # touche i, collez le contenu de .env.example, puis Échap et :wq
```

Si le dépôt est public, vous pouvez aussi le télécharger directement :
`sudo curl -fsSL -o .env https://raw.githubusercontent.com/burniern/FitWebApp/main/.env.example`.

1. Renseignez au minimum **`APP_PASSWORD`** (générez-en un avec `openssl rand -base64 24`).
2. Ajoutez **`ANTHROPIC_API_KEY`** pour activer les fonctions IA.
3. Protégez le fichier : `sudo chmod 600 .env`.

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
5. **Suivant**. Ignorez la proposition de portail web Web Station, puis **Terminé**. Container Manager télécharge les images et démarre les deux conteneurs.

### 5.8 Vérifier le démarrage

1. **Container Manager › Conteneur** : `fitwebapp` doit être **En cours d'exécution**, puis **sain** (*healthy*) en moins d'une minute.
2. **Journal** du conteneur `fitwebapp` au premier démarrage : `Migrations appliquées`, `Base suisse des aliments importée` (`count: 1246`), `Exercices importés` (`count: 876`), `Programmes tout faits importés`, `Server listening…`, puis `Téléchargement des images d'exercices`.
3. En SSH :

   ```bash
   curl -s http://127.0.0.1:3000/api/health
   # {"ok":true,"version":"0.1.0+a1b2c3d","aiEnabled":true,"exerciseImages":{"total":1746,"downloaded":1746,"status":"done"}}
   ```

   `aiEnabled` indique si la clé Anthropic est prise en compte ; `exerciseImages` suit le téléchargement des 1746 images (une à deux minutes avec une bonne connexion, stockées dans `data/exercises`). Si GitHub est injoignable, l'app fonctionne sans images et réessaie au démarrage suivant.

L'application n'est **pas** accessible depuis le réseau local (c'est voulu) : passez à l'étape suivante, Tailscale.

---

## 6. Le fichier `.env`

Modèle commenté : [`.env.example`](.env.example). Syntaxe `NOM=valeur`, sans espace autour du `=`. **Si une valeur contient `$`, `#` ou des espaces, entourez-la d'apostrophes simples** (`APP_PASSWORD='ma $phrase #1'`) : sans apostrophes, Docker Compose remplace `$phrase` par une variable (vide).

| Variable | Obligatoire | Défaut | Rôle |
|---|---|---|---|
| `APP_PASSWORD` | **oui** | — | Mot de passe de connexion (seul utilisateur). Sans lui, le conteneur refuse de démarrer |
| `ANTHROPIC_API_KEY` | non | *(vide)* | Clé API Anthropic (`sk-ant-…`). Active l'analyse photo, la génération de programmes et la traduction des consignes. Vide : fonctions IA masquées |
| `CLAUDE_MODEL` | non | `claude-opus-5-5` | Modèle Claude utilisé (doit accepter les images et les sorties structurées) |
| `TZ` | non | `Europe/Zurich` | Fuseau horaire IANA : heure des rappels et de la sauvegarde de 03:00. Une valeur invalide empêche le démarrage |
| `LOG_LEVEL` | non | `info` | Niveau du journal : `fatal`, `error`, `warn`, `info`, `debug`, `trace` |
| `COOKIE_SECURE` | non | `auto` | Attribut *Secure* du cookie de session : `auto` (selon `X-Forwarded-Proto`, recommandé derrière `tailscale serve`), `true` ou `false` |
| `PORT` | non | `3000` | Port d'écoute **dans** le conteneur. Laisser 3000 (le port publié se règle dans `docker-compose.yml`) |
| `DATA_DIR` | non | `/data` | Dossier des données dans le conteneur (monté depuis `./data`) |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | non | générées au 1er démarrage, stockées en base | Clés Web Push. Ne les fixer que pour imposer les vôtres (les changer oblige à réactiver les notifications) |
| `VAPID_SUBJECT` | non | `mailto:admin@example.invalid` | Contact transmis aux services push (`mailto:` ou `https:`) |
| `SESSION_SECRET` | non | généré, stocké en base | Conservé pour compatibilité, inutile en pratique (les sessions sont des jetons aléatoires dont seule l'empreinte est stockée) |
| `EXERCISE_IMAGES_URL` | non | `https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/exercises/` | Source des images d'exercices |
| `OFF_USER_AGENT` | non | `FitWebApp/1.0 (self-hosted)` | User-Agent envoyé à Open Food Facts (exigé par leurs conditions) |
| `OFF_BASE_URL` | non | `https://world.openfoodfacts.org` | API produit Open Food Facts (tests ou miroir uniquement) |
| `OFF_SEARCH_URL` | non | `https://search.openfoodfacts.org/search` | Recherche Open Food Facts (tests ou miroir uniquement) |
| `WEB_DIST_DIR` | — | `/app/web/dist` (image) | Interne : dossier du frontend compilé. Ne pas modifier |
| `APP_VERSION` | — | fixée par la CI | Interne : version affichée (*Profil › À propos*, `/api/health`). Ne pas modifier |

**Après toute modification de `.env`** : *Container Manager › Projet › fitwebapp › Action › Construire* (ou `cd /volume1/docker/fitwebapp && sudo docker compose up -d` en SSH). Un simple *Redémarrer* ne relit pas le fichier : le conteneur doit être recréé.

---

## 7. Tailscale et HTTPS

Sur iPhone, l'appareil photo (scan, photo de repas), l'installation de la PWA, le service worker et les notifications exigent **HTTPS**. Tailscale fournit gratuitement un certificat valide pour `https://<nom-du-nas>.<votre-tailnet>.ts.net`, sans ouvrir aucun port sur Internet.

### 7.1 Installer Tailscale sur le Synology

1. Téléchargez le paquet `.spk` adapté à l'architecture de votre NAS sur <https://pkgs.tailscale.com/stable/#spks> (la version du Centre de paquets Synology est souvent en retard).
2. **Centre de paquets** → **Installation manuelle** → choisissez le fichier `.spk`.
3. Ouvrez l'app Tailscale dans DSM et connectez-vous avec votre compte.
4. Si le **pare-feu DSM** est actif, ajoutez une règle *Autoriser* pour la source `100.64.0.0` / masque `255.192.0.0`.

> **Limite connue du paquet sous DSM 7** : il ne peut pas créer d'interface TUN, donc les applications du NAS ne peuvent pas *initier* de connexions vers les autres appareils du tailnet. Cela ne gêne **pas** FitWebApp, car c'est l'iPhone qui se connecte au NAS. Si vous en avez besoin pour autre chose, voir <https://tailscale.com/kb/1131/synology> (tâche planifiée `tailscale configure-host` au démarrage).

### 7.2 Activer MagicDNS et les certificats HTTPS

Dans la console d'administration Tailscale (<https://login.tailscale.com/admin/dns>) :

1. **MagicDNS** → **Enable MagicDNS** (souvent déjà actif).
2. **HTTPS Certificates** → **Enable HTTPS**.
3. Notez le nom de votre tailnet, de la forme `tailxxxx.ts.net`.

> Le nom de la machine et celui du tailnet figurent dans les journaux publics de transparence des certificats : n'y mettez rien de confidentiel. Pour une adresse plus courte, renommez la machine (onglet *Machines*, par exemple `nas`).

### 7.3 Publier l'application avec `tailscale serve`

En SSH sur le NAS :

```bash
sudo tailscale serve --bg --https=443 http://127.0.0.1:3000
```

Si la commande `tailscale` est introuvable, utilisez le chemin complet `/var/packages/Tailscale/target/bin/tailscale`.

- `--bg` rend la configuration permanente : elle survit aux redémarrages du NAS et de Tailscale.
- Vérifier : `sudo tailscale serve status` (affiche l'URL `https://<nom-du-nas>.<tailnet>.ts.net`).
- Le premier accès peut prendre quelques secondes (obtention du certificat).
- Désactiver : `sudo tailscale serve --https=443 off` (ou `sudo tailscale serve reset` pour tout effacer).

`tailscale serve` transmet `X-Forwarded-Proto: https` : avec `COOKIE_SECURE=auto`, le cookie de session est alors marqué *Secure*.

### 7.4 Tailscale sur l'iPhone

1. Installez **Tailscale** depuis l'App Store et connectez-vous avec le **même compte**.
2. Activez le VPN Tailscale et laissez-le actif (il consomme peu ; l'option *VPN On Demand* le réactive automatiquement).
3. Dans Safari, ouvrez `https://<nom-du-nas>.<tailnet>.ts.net` : la page de connexion de FitWebApp s'affiche.

---

## 8. Installation de la PWA sur l'iPhone

1. Dans **Safari**, ouvrez `https://<nom-du-nas>.<tailnet>.ts.net`.
2. Touchez **Partager** (carré avec une flèche) → **Sur l'écran d'accueil** → **Ajouter**.
3. Lancez **FitWebApp depuis l'icône de l'écran d'accueil** (plein écran, sans barre Safari) et connectez-vous avec `APP_PASSWORD`. La session dure **180 jours** et se prolonge à chaque utilisation.
4. Au premier lancement, l'assistant vous demande votre profil et calcule vos objectifs.

Les notifications ne sont disponibles **que** dans l'app lancée depuis l'écran d'accueil (§ 9). Une séance d'entraînement commencée continue de fonctionner sans réseau.

---

## 9. Notifications

**Prérequis**

- **iOS 16.4 ou plus récent** et app **installée sur l'écran d'accueil** : dans un onglet Safari, iOS ne propose pas les notifications. La page *Profil › Notifications et rappels* l'explique si vous l'ouvrez depuis Safari.
- **HTTPS** (Tailscale, § 7).
- Les clés VAPID sont générées automatiquement au premier démarrage du serveur et conservées en base : rien à configurer.

**Activation**

1. Ouvrez FitWebApp **depuis l'icône de l'écran d'accueil**.
2. *Profil* → **Notifications et rappels** → **Activer les notifications**, puis **Autoriser** dans la demande d'iOS.
3. Touchez **Envoyer une notification de test** : elle doit arriver en quelques secondes, même app fermée.
4. Le lien *Notifications et rappels* de la page Profil affiche l'état courant (Activées, Désactivées, Refusées…).

L'activation est propre à chaque appareil. Au démarrage, l'app renvoie automatiquement son abonnement au serveur : après une restauration de la base, il suffit de rouvrir l'app (si les clés VAPID ont changé, touchez à nouveau *Activer*).

**Réglages iOS** : *Réglages › Notifications › FitWebApp* (style, sons). Si vous avez refusé la demande, c'est là qu'il faut **autoriser les notifications**. Le mode *Concentration* peut les masquer.

**Fin du repos** : le minuteur de repos programme une notification côté serveur, reçue **même écran verrouillé** et annulée si vous passez à la série suivante avant. Un iPhone ne vibre pas depuis une web app : le signal est la notification (avec le son choisi dans iOS) et un bip quand l'app est au premier plan.

**Rappels** (*Profil › Notifications et rappels › Rappels*) : six rappels par défaut (désactivés), groupés par type (Repas, Eau, Séances, Personnalisés). L'interrupteur les active immédiatement ; touchez un rappel pour modifier son libellé, son heure, ses jours (L M M J V S D) et son type, ou pour le supprimer. L'heure suit `TZ` (`Europe/Zurich` par défaut).

**Limites**

- Les notifications passent par les **serveurs push d'Apple** : le NAS doit pouvoir joindre **`*.push.apple.com`** en HTTPS sortant (port 443).
- Si le NAS est éteint à l'heure prévue, la notification n'est pas envoyée (fin de repos ignorée au-delà de 2 minutes de retard, rappel au-delà de 30 minutes).
- iOS peut retarder ou regrouper les notifications (économie d'énergie, *Concentration*).

---

## 10. Mises à jour automatiques et retour arrière

```
fusion sur main ─► GitHub Actions : tests + E2E + build amd64/arm64 ─► ghcr.io/burniern/fitwebapp:latest
                                                                       (+ :sha-<commit>)
                                                                        │ vérifié toutes les 5 min
                                             Watchtower sur le NAS ◄────┘
                                             └─► télécharge, arrête proprement (SIGTERM), recrée le
                                                 conteneur fitwebapp, supprime l'ancienne image
```

- **Aucune action nécessaire** : une mise à jour coupe l'app quelques secondes ; les données de `data/` et la session de l'iPhone sont conservées. Les migrations de la base s'appliquent automatiquement au démarrage.
- **Version installée** : *Profil › À propos et sources*, ou `curl -s http://127.0.0.1:3000/api/health` en SSH (`version` = `0.1.0+<commit>`).
- **Historique** : *Container Manager › Conteneur › fitwebapp-watchtower › Journal* (`Stopping container`, `Started new container`, `Removing image`).
- **Watchtower se met aussi à jour lui-même** (il porte le même label).
- **Mise à jour manuelle immédiate** : *Projet › fitwebapp › Action › Construire*, ou en SSH :
  `cd /volume1/docker/fitwebapp && sudo docker compose pull && sudo docker compose up -d`.

### Revenir à une version précédente

Chaque image publiée depuis `main` porte aussi le tag **`sha-<7 premiers caractères du commit>`** (liste : GitHub → dépôt → *Packages* → `fitwebapp`, ou historique des commits de `main`).

1. Dans `docker-compose.yml`, remplacez `ghcr.io/burniern/fitwebapp:latest` par, par exemple, `ghcr.io/burniern/fitwebapp:sha-a1b2c3d`.
2. *Projet › fitwebapp › Action › Construire* (ou `sudo docker compose up -d`).
3. Tant que ce tag fixe est utilisé, Watchtower ne remplace pas l'app (ce tag ne change jamais).
4. Pour reprendre les mises à jour automatiques, remettez `:latest` et reconstruisez.

> Une version récente a pu ajouter des migrations à la base. Si l'ancienne version refuse de démarrer, restaurez aussi la copie de la base datant d'avant la mise à jour (§ 11).

---

## 11. Sauvegarde avec Hyper Backup

Toutes vos données sont dans `/volume1/docker/fitwebapp/data`. Sauvegardez aussi `.env` (et `docker-compose.yml` si vous l'avez modifié).

### Copie quotidienne cohérente

La base SQLite fonctionne en mode WAL : à un instant donné, les données sont réparties entre `fitwebapp.db`, `fitwebapp.db-wal` et `fitwebapp.db-shm`, et copier ces fichiers pendant une écriture peut donner une copie incohérente. **L'application crée donc chaque jour, à partir de 03:00** (heure de `TZ`), une copie cohérente et compacte de la base avec `VACUUM INTO` :

```
data/backups/fitwebapp-AAAA-MM-JJ.db
```

Ce fichier autonome (sans `-wal` ni `-shm`) est la sauvegarde fiable. Les **14 dernières copies** sont conservées, les plus anciennes sont supprimées automatiquement. Le serveur vérifie toutes les 10 minutes : si le NAS était éteint à 03:00, la copie du jour est créée dans les 10 minutes qui suivent le démarrage. Le journal du conteneur affiche alors `Sauvegarde créée : /data/backups/…`.

### Tâche Hyper Backup

1. **Hyper Backup** → **+** → **Tâche de sauvegarde des données** → choisissez la destination (disque USB, autre NAS, Synology C2, cloud…).
2. **Dossiers sources** : cochez `docker/fitwebapp` (ou au minimum `docker/fitwebapp/data` et le fichier `.env`).
3. **Planification** : chaque jour, **après** la copie de l'application, par exemple à **04:00**.
4. **Rotation** : activez la rotation des versions (par exemple *Smart Recycle*).
5. Terminez, puis lancez une première sauvegarde (**Sauvegarder maintenant**).

### Restauration pas à pas

**Revenir à une copie quotidienne** (base abîmée, erreur de saisie importante) :

1. *Container Manager › Projet › fitwebapp* → **Arrêter**.
2. En SSH :

   ```bash
   cd /volume1/docker/fitwebapp/data
   ls backups/                                         # choisir la date voulue
   sudo mv fitwebapp.db fitwebapp.db.avant-restauration
   sudo rm -f fitwebapp.db-wal fitwebapp.db-shm
   sudo cp backups/fitwebapp-AAAA-MM-JJ.db fitwebapp.db
   sudo chown -R 1000:1000 /volume1/docker/fitwebapp/data
   ```

3. Projet → **Démarrer**. Vérifiez vos données, puis supprimez `fitwebapp.db.avant-restauration`.

**Restaurer depuis Hyper Backup** (NAS remplacé, dossier supprimé) :

1. Arrêtez le projet s'il existe.
2. **Hyper Backup** → sélectionnez la tâche → **Restaurer** → **Données** → choisissez la **version** (date) → cochez `docker/fitwebapp` → restaurez vers l'emplacement d'origine.
3. Remplacez ensuite `data/fitwebapp.db` par la copie la plus récente de `data/backups/`, comme ci-dessus (elle est garantie cohérente).
4. `sudo chown -R 1000:1000 /volume1/docker/fitwebapp/data` ; sur un nouveau NAS, refaites aussi `sudo docker login ghcr.io` (§ 5.2) et `tailscale serve` (§ 7.3), puis créez ou démarrez le projet.
5. Sur l'iPhone, rouvrez l'app : la session et l'abonnement aux notifications sont rétablis automatiquement (sinon, reconnectez-vous et réactivez les notifications).

Faites un essai de restauration de temps en temps (par exemple vers un dossier de test).

---

## 12. API Claude : usage et coût

Les fonctions IA sont **facultatives** et n'appellent l'API Anthropic que lorsque vous les déclenchez. Sans `ANTHROPIC_API_KEY`, elles sont masquées et le reste de l'app fonctionne normalement.

| Fonction (`kind` dans `ai_usage`) | Déclencheur | Envoyé à Anthropic | Fréquence |
|---|---|---|---|
| **Analyse photo** (`photo`) | *Journal › Ajouter › Photo* | La photo, réduite dans le navigateur (1280 px de côté au plus, ≤ 1,5 Mo) | Une requête par photo |
| **Génération de programme** (`program`) | *Entraînement › Programmes › Générer* | Vos critères, la liste des exercices disponibles, et sexe, date de naissance, taille, poids et objectif du profil | Une requête par programme |
| **Traduction des consignes** (`translate`) | *Traduire en français* sur une fiche d'exercice | Les consignes en anglais de l'exercice | Une seule fois par exercice (traduction gardée en base) |

- **Modèle** : `claude-opus-5-5` par défaut, modifiable avec `CLAUDE_MODEL` dans `.env` (le modèle doit accepter les images et les sorties structurées). Un modèle plus petit coûte moins cher mais estime les portions moins finement.
- **Coût** : facturé au jeton d'entrée et de sortie selon les tarifs en vigueur (<https://www.anthropic.com/pricing>). Une photo représente de l'ordre de 1 500 à 2 000 jetons d'image ; la génération d'un programme est la requête la plus volumineuse (liste d'exercices en entrée, programme complet en sortie). Chaque réponse est plafonnée à 16 000 jetons de sortie.
- **Limiter la dépense** : dans la Console Anthropic (<https://console.anthropic.com/>), fixez une limite de dépenses mensuelle et utilisez une clé dédiée à FitWebApp (révocable à tout moment).
- **Confidentialité** : les photos de repas ne sont **pas** conservées sur le NAS ; seule l'analyse (aliments, quantités) est enregistrée.

**Suivi de la consommation** : chaque appel est enregistré dans la table `ai_usage` de la base (fonction, modèle, jetons d'entrée et de sortie, date). Résumé par mois, en SSH :

```bash
sudo docker exec fitwebapp node --disable-warning=ExperimentalWarning -e "
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('/data/fitwebapp.db', { readOnly: true });
console.table(db.prepare(\"SELECT substr(created_at,1,7) AS mois, kind AS fonction, model AS modele, count(*) AS appels, sum(input_tokens) AS jetons_entree, sum(output_tokens) AS jetons_sortie FROM ai_usage GROUP BY 1,2,3 ORDER BY 1 DESC\").all());
"
```

Multipliez les jetons par les tarifs du modèle pour obtenir le coût, ou consultez *Usage* dans la Console Anthropic.

---

## 13. Dépannage

| Symptôme | Cause probable / solution |
|---|---|
| Le conteneur `fitwebapp` s'arrête aussitôt, journal « le dossier de données « /data » n'est pas inscriptible » | `sudo mkdir -p /volume1/docker/fitwebapp/data && sudo chown -R 1000:1000 /volume1/docker/fitwebapp/data`, puis redémarrer le projet |
| Journal « Configuration invalide : … APP_PASSWORD est obligatoire » | Renseigner `APP_PASSWORD` dans `.env`, puis *Projet › Action › Construire* |
| Journal « Fuseau horaire TZ invalide » | Corriger `TZ` (nom IANA, par exemple `Europe/Zurich`) |
| Le mot de passe est refusé alors qu'il est correct | Il contient `$` ou `#` : l'entourer d'apostrophes simples dans `.env` (§ 6), puis reconstruire le projet |
| « Trop de tentatives de connexion. Réessayez dans … » | Protection contre les essais répétés (5 échecs par 15 min) : attendre, ou redémarrer le conteneur |
| Container Manager : « pull access denied », « denied » ou « unauthorized » | Refaire `sudo docker login ghcr.io` (§ 5.2). Vérifier que le jeton a `read:packages` et n'a pas expiré |
| Journal Watchtower : « Could not pull image … denied » ou « no basic auth credentials » | Régénérer `watchtower/config.json` (§ 5.3) |
| Journal Watchtower : version d'API Docker refusée (« client version … is too new ») | Ajouter `DOCKER_API_VERSION: "1.43"` (version d'API du NAS, voir `sudo docker version`) dans `environment` du service `watchtower`, puis reconstruire le projet |
| Le conteneur reste *unhealthy* | Consulter son journal ; en SSH, `curl -s http://127.0.0.1:3000/api/health` doit répondre `{"ok":true,…}` |
| `https://….ts.net` ne répond pas | Tailscale actif sur l'iPhone ? `sudo tailscale serve status` sur le NAS ? Conteneur *healthy* ? |
| Le scan ou la photo n'accèdent pas à l'appareil photo | Ouvrir l'app en **HTTPS** (`….ts.net`) et autoriser la caméra : *Réglages › Safari › Appareil photo* |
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

## 14. Développement local et tests

Prérequis : Node.js 24 (22.13 au minimum, pour le module `node:sqlite`), npm, et Docker (facultatif).

```bash
npm run install:all      # installe server/, web/, e2e/
npm run dev              # backend (http://localhost:3000) + frontend Vite (http://localhost:5173, proxy /api)
npm test                 # tests unitaires/intégration (shared + server + web)
npm run typecheck        # tsc --noEmit sur server et web
npm run build            # build web puis server
npm run e2e              # Playwright (format iPhone) contre le build
```

En développement, le mot de passe est `dev` (surchargeable par `APP_PASSWORD`) et les données sont écrites dans `server/data`.

**Tests**

- Unitaires et intégration : Vitest ; le backend est testé via `buildApp()` + `app.inject()` sur une base SQLite en mémoire. Aucun test n'appelle de service externe réel (Claude, Open Food Facts et GitHub sont simulés).
- E2E (`e2e/`, Playwright, appareil « iPhone 14 ») contre le build de production : lancez `npm run build` avant `npm run e2e`. Chaque navigateur démarre son propre serveur compilé, avec une base vierge dans un dossier temporaire (port 3100 pour Chromium, 3101 pour WebKit ; base réglable avec `E2E_PORT`).

  ```bash
  npx --prefix e2e playwright install --with-deps chromium webkit   # une fois
  npm run e2e                     # Chromium seul
  E2E_WEBKIT=1 npm run e2e        # Chromium + WebKit (moteur de Safari), comme la CI
  ```

  Sous WebKit, le test « séance hors ligne + rechargement » (et le test suivant, qui en dépend) est exclu : Playwright WebKit sous Linux échoue à recharger une page hors ligne (voir `e2e/playwright.config.ts`).

**Intégration continue** (`.github/workflows/ci.yml`), à chaque push et pull request :

1. typecheck, tests unitaires et d'intégration, build ;
2. E2E Playwright sous Chromium **et** WebKit (tous deux bloquants) ;
3. build de l'image `linux/amd64` + `linux/arm64` (buildx + QEMU, cache GitHub Actions), **publiée sur GHCR uniquement depuis `main`** (tags `latest` et `sha-<commit>`) ; les autres branches et les PR construisent sans publier.

**Tester l'image Docker en local**

```bash
docker build -t fitwebapp:dev --build-arg APP_VERSION=dev .
mkdir -p data && sudo chown 1000:1000 data
docker run --rm -p 3000:3000 -e APP_PASSWORD=test -v "$PWD/data:/data" fitwebapp:dev
curl http://localhost:3000/api/health
```

Organisation du code, conventions et règles : [CLAUDE.md](CLAUDE.md) et [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Chaque phase est développée sur une branche `phase/N-nom` ; `main` doit toujours être déployable, car chaque fusion part en production sur le NAS.

---

## 15. Sources de données et licences

| Données | Source | Licence / conditions |
|---|---|---|
| Aliments génériques (1246, en français) | **Source : Base de données suisse des valeurs nutritives, OSAV, naehrwertdaten.ch** (version 7.1) | Utilisation gratuite, y compris commerciale, à condition de mentionner la source |
| Produits emballés (codes-barres) | [Open Food Facts](https://world.openfoodfacts.org) | Base de données sous licence [ODbL](https://opendatacommons.org/licenses/odbl/1-0/) ; © contributeurs d'Open Food Facts |
| Exercices et images (876) | [free-exercise-db](https://github.com/yuhonas/free-exercise-db) (yuhonas) | [Unlicense](https://unlicense.org/) (domaine public) |
| Analyse IA (facultative) | API Claude d'[Anthropic](https://www.anthropic.com) | Selon vos conditions d'utilisation Anthropic ; les photos de repas ne sont pas conservées sur le NAS |
| Mises à jour automatiques | [nickfedor/watchtower](https://github.com/nicholas-fedor/watchtower) | Apache 2.0 |

Ces mentions figurent aussi dans l'application (*Profil › À propos et sources*).
