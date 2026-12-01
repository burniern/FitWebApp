# FitWebApp

Application web progressive (PWA) **personnelle** de suivi **fitness et nutrition**, inspirée de MyFitnessCoach et Foodvisor. Elle est auto-hébergée sur un NAS Synology (Docker) et s'utilise sur iPhone comme une app installée sur l'écran d'accueil, via Tailscale en HTTPS. Elle n'a qu'un utilisateur, protégé par un mot de passe.

- Interface entièrement en français, système métrique (g, kg, ml, cm, kcal).
- Vos données restent sur votre NAS (base SQLite dans le dossier `data`).
- Aucun port ouvert sur Internet : l'accès passe uniquement par votre réseau privé Tailscale.

## Sommaire

1. [Fonctionnalités](#fonctionnalités)
2. [Captures d'écran](#captures-décran)
3. [Architecture en bref](#architecture-en-bref)
4. [Prérequis](#prérequis)
5. [Jeton GitHub en lecture seule (image privée)](#1-jeton-github-en-lecture-seule-image-privée)
6. [Installation dans Container Manager](#2-installation-dans-container-manager)
7. [Tailscale et HTTPS](#3-tailscale-et-https)
8. [Installation de la PWA sur l'iPhone](#4-installation-de-la-pwa-sur-liphone)
9. [Mises à jour automatiques](#mises-à-jour-automatiques)
10. [Sauvegarde](#sauvegarde-avec-hyper-backup)
11. [Dépannage](#dépannage)
12. [Développement local](#développement-local)
13. [Sources de données et licences](#sources-de-données-et-licences)

## Fonctionnalités

- **Nutrition** : journal par repas, recherche dans la base suisse des valeurs nutritives et Open Food Facts, scan de codes-barres, analyse de repas en photo par IA (Claude), eau, favoris et recettes.
- **Entraînement** : bibliothèque de plus de 800 exercices avec images, séance en cours utilisable hors ligne, minuteur de repos, programmes tout faits ou générés par IA, records et progression.
- **Corps** : objectifs caloriques et macros calculés, suivi du poids et des mensurations avec graphiques.
- **Notifications** : rappels et fin de repos sur l'iPhone (Web Push).

*(Détails à compléter au fil des phases de développement.)*

## Captures d'écran

*(À venir.)*

<!-- ![Tableau de bord](docs/captures/aujourdhui.png) ![Journal](docs/captures/journal.png) ![Séance](docs/captures/seance.png) -->

## Architecture en bref

```
iPhone (PWA, Safari)  ──HTTPS *.ts.net──►  tailscale serve (NAS)  ──►  127.0.0.1:3000
                                                                       │
                                                       conteneur « fitwebapp » (Node 24)
                                                       API Fastify + frontend React + SQLite
                                                                       │
                                                              volume ./data → /data
conteneur « fitwebapp-watchtower » : surveille ghcr.io toutes les 5 min et met à jour l'app
```

- Une seule image Docker (`ghcr.io/burniern/fitwebapp`, privée) contient le frontend et le backend, pour `linux/amd64` et `linux/arm64`.
- La base SQLite, les images d'exercices et les sauvegardes nocturnes sont dans `data/`.
- Chaque fusion sur `main` déclenche la CI GitHub Actions (tests, puis construction et publication de l'image). Watchtower installe ensuite la nouvelle version sur le NAS.

Détails : [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) et [docs/DECISIONS.md](docs/DECISIONS.md).

## Prérequis

| Élément | Version / remarque |
|---|---|
| NAS Synology | **DSM 7.2** ou plus récent, processeur x86-64 ou ARM64 |
| Container Manager | Paquet installé depuis le Centre de paquets |
| Accès SSH au NAS | Panneau de configuration → Terminal et SNMP → Activer le service SSH (à désactiver ensuite si vous le souhaitez) |
| Tailscale | Compte gratuit, paquet installé sur le NAS et app installée sur l'iPhone |
| iPhone | **iOS 16.4** ou plus récent (notifications des PWA), Safari |
| Clé API Anthropic | Facultative, pour les fonctions IA |

Les commandes ci-dessous supposent que vos dossiers Docker se trouvent sur `/volume1/docker`. Adaptez si votre volume porte un autre numéro.

---

## 1. Jeton GitHub en lecture seule (image privée)

L'image est publiée **en privé** sur GitHub Container Registry (GHCR). Le NAS a donc besoin d'un jeton GitHub pour la télécharger. Ce jeton ne doit pouvoir **que lire** les paquets.

> Les jetons « fine-grained » ne fonctionnent pas avec GHCR : il faut un **jeton classique**.

1. Sur GitHub : photo de profil → **Settings** → **Developer settings** → **Personal access tokens** → **Tokens (classic)** → **Generate new token (classic)**.
2. **Note** : `NAS Synology – lecture GHCR`. **Expiration** : choisissez une durée (et notez de le renouveler) ou « No expiration ».
3. Cochez **uniquement** `read:packages`. Rien d'autre.
4. **Generate token**, puis copiez le jeton (`ghp_…`). Il ne sera plus affiché.

### 1a. Connexion de Docker au registre (pour Container Manager)

Connectez-vous au NAS en SSH (`ssh votre-utilisateur@ip-du-nas`), puis :

```bash
sudo docker login ghcr.io -u VOTRE_UTILISATEUR_GITHUB
# Password : collez le jeton ghp_… (rien ne s'affiche, c'est normal)
```

Le message `Login Succeeded` doit s'afficher. Les identifiants sont enregistrés pour l'utilisateur root. C'est ce compte que Container Manager utilise pour télécharger les images.

### 1b. Fichier d'identifiants pour Watchtower

Watchtower tourne dans son propre conteneur et lit les identifiants dans `watchtower/config.json`. Toujours en SSH :

```bash
mkdir -p /volume1/docker/fitwebapp/watchtower
cd /volume1/docker/fitwebapp

# Saisie masquée : le jeton n'apparaît ni à l'écran ni dans l'historique du shell
read -p "Utilisateur GitHub : " GH_USER
read -s -p "Jeton (ghp_…) : " GH_TOKEN; echo
AUTH=$(printf '%s:%s' "$GH_USER" "$GH_TOKEN" | base64 | tr -d '\n')
printf '{"auths":{"ghcr.io":{"auth":"%s"}}}\n' "$AUTH" > watchtower/config.json
unset GH_TOKEN AUTH
chmod 600 watchtower/config.json
cat watchtower/config.json   # vérification : {"auths":{"ghcr.io":{"auth":"…"}}}
```

Le fichier obtenu a cette forme :

```json
{ "auths": { "ghcr.io": { "auth": "<base64 de utilisateur:jeton>" } } }
```

> Ce fichier contient votre jeton : ne le partagez pas et ne le mettez jamais dans Git. Si le jeton expire, régénérez-le sur GitHub, puis refaites **1a** et **1b**. Il est inutile de redémarrer Watchtower : il relit le fichier à chaque vérification.

---

## 2. Installation dans Container Manager

### 2.1 Dossier du projet

1. **File Station** → dossier partagé `docker` (créé par Container Manager) → **Créer un dossier** `fitwebapp`.
2. Dans `fitwebapp`, créez le sous-dossier `data`. Le sous-dossier `watchtower` a été créé à l'étape 1b.
3. Copiez dans `fitwebapp` le fichier [`docker-compose.yml`](docker-compose.yml) de ce dépôt (téléchargez-le depuis GitHub, puis glissez-le dans File Station).

### 2.2 Fichier `.env`

1. Copiez [`.env.example`](.env.example) dans `fitwebapp` et renommez-le **`.env`**. File Station masque parfois les fichiers commençant par un point. Le plus simple est de passer par SSH :

   ```bash
   cd /volume1/docker/fitwebapp
   curl -fsSL -o .env https://raw.githubusercontent.com/burniern/FitWebApp/main/.env.example  # si le dépôt est public
   # sinon : créez le fichier avec « vi .env » et collez-y le contenu de .env.example
   ```

2. Renseignez au minimum `APP_PASSWORD`. Ajoutez `ANTHROPIC_API_KEY` pour activer les fonctions IA. Toutes les variables sont commentées dans le fichier.
3. Protégez le fichier : `chmod 600 /volume1/docker/fitwebapp/.env`.

### 2.3 Droits du dossier `data`

L'application tourne dans le conteneur sous un utilisateur non administrateur, **uid 1000 / gid 1000**. Sur Synology, un dossier créé dans File Station appartient à votre compte DSM, dont l'uid est différent. Il faut donc donner les droits sur `data` à l'uid 1000 :

```bash
sudo chown -R 1000:1000 /volume1/docker/fitwebapp/data
```

Sans cette étape, le conteneur s'arrête immédiatement. Le journal affiche alors : *« ERREUR : le dossier de données « /data » n'est pas inscriptible »*, suivi de la commande à exécuter.

### 2.4 Création du projet

1. **Container Manager** → **Projet** → **Créer**.
2. **Nom du projet** : `fitwebapp`.
3. **Chemin** : `/docker/fitwebapp`.
4. **Source** : *Utiliser le fichier docker-compose.yml existant*.
5. **Suivant**. Ignorez la proposition de portail web Web Station. Cliquez ensuite sur **Terminé**. Container Manager télécharge les images et démarre les deux conteneurs.
6. Vérification : **Conteneur** → `fitwebapp` doit afficher l'état **En cours d'exécution**, puis **sain** (*healthy*) après environ 1 minute. En SSH, `curl -s http://127.0.0.1:3000/api/health` doit répondre `{"ok":true,…}`.

> Au premier démarrage, l'application importe la base d'aliments. Elle télécharge ensuite en tâche de fond les images d'exercices (quelques minutes). Ces images vont dans `data/exercises`.

L'application écoute uniquement sur `127.0.0.1:3000` : elle n'est **pas** accessible depuis le réseau local. Voir le commentaire dans `docker-compose.yml` pour changer ce comportement, ce qui n'est pas recommandé.

---

## 3. Tailscale et HTTPS

Sur iPhone, l'appareil photo (scan de codes-barres, photo de repas), l'installation de la PWA et les notifications exigent **HTTPS**. Tailscale fournit gratuitement un certificat valide pour `https://<nom-du-nas>.<votre-tailnet>.ts.net`, sans ouvrir aucun port sur Internet.

### 3.1 Installer Tailscale sur le Synology

1. Téléchargez le paquet `.spk` adapté à l'architecture de votre NAS sur <https://pkgs.tailscale.com/stable/#spks>. D'après la documentation Tailscale, la version du Centre de paquets Synology n'est plus à jour.
2. **Centre de paquets** → **Installation manuelle** → choisissez le fichier `.spk`.
3. Ouvrez l'app Tailscale dans DSM et connectez-vous avec votre compte (Google, Apple, GitHub, Microsoft…).
4. Si le **pare-feu DSM** est actif, ajoutez une règle *Autoriser* pour la source `100.64.0.0` / masque `255.192.0.0`.

> **Limite connue du paquet sous DSM 7** : le paquet n'a pas le droit de créer l'interface réseau TUN. Les applications du NAS ne peuvent donc pas *initier* de connexions vers les autres appareils du tailnet. Cela ne gêne **pas** FitWebApp, car c'est l'iPhone qui se connecte au NAS. Si vous en avez besoin pour autre chose, la documentation Tailscale (<https://tailscale.com/kb/1131/synology>) propose une tâche planifiée DSM **déclenchée au démarrage**, exécutée en `root`, avec ce script :
> `/var/packages/Tailscale/target/bin/tailscale configure-host; synosystemctl restart pkgctl-Tailscale.service`
> Il faut la relancer après chaque mise à jour du paquet.

### 3.2 Activer MagicDNS et les certificats HTTPS

Dans la console d'administration Tailscale (<https://login.tailscale.com/admin/dns>) :

1. **MagicDNS** → **Enable MagicDNS** (souvent déjà actif).
2. **HTTPS Certificates** → **Enable HTTPS**.
3. Notez le nom de votre tailnet, de la forme `tailxxxx.ts.net`, affiché en haut de cette page.

> Le nom de la machine et celui du tailnet figurent dans les journaux publics de transparence des certificats. N'y mettez rien de confidentiel.

### 3.3 Publier l'application en HTTPS avec `tailscale serve`

En SSH sur le NAS :

```bash
sudo tailscale serve --bg --https=443 http://127.0.0.1:3000
```

Si la commande `tailscale` est introuvable, utilisez le chemin complet `/var/packages/Tailscale/target/bin/tailscale`.

- `--bg` rend la configuration permanente : elle survit aux redémarrages du NAS et de Tailscale.
- Le premier accès peut prendre quelques secondes, le temps d'obtenir le certificat.
- Vérifier : `sudo tailscale serve status` (affiche l'URL `https://<nom-du-nas>.<tailnet>.ts.net`).
- Désactiver : `sudo tailscale serve --https=443 off` (ou `sudo tailscale serve reset` pour tout effacer).

L'application est alors accessible à l'adresse **`https://<nom-du-nas>.<tailnet>.ts.net`**, uniquement depuis les appareils connectés à votre tailnet. Pour un nom plus court, renommez la machine dans la console Tailscale (onglet *Machines*, par exemple `nas`).

### 3.4 Tailscale sur l'iPhone

1. Installez **Tailscale** depuis l'App Store et connectez-vous avec le **même compte**.
2. Activez le VPN Tailscale. Laissez-le actif en permanence : il consomme peu, et l'option *VPN On Demand* le réactive automatiquement.
3. Dans Safari, ouvrez `https://<nom-du-nas>.<tailnet>.ts.net` : la page de connexion de FitWebApp s'affiche.

---

## 4. Installation de la PWA sur l'iPhone

1. Dans **Safari** (obligatoire, les autres navigateurs ne permettent pas l'installation avec notifications), ouvrez l'adresse `https://…ts.net`.
2. Touchez **Partager** (carré avec une flèche) → **Sur l'écran d'accueil** → **Ajouter**.
3. Lancez **FitWebApp depuis l'icône de l'écran d'accueil** et connectez-vous avec `APP_PASSWORD`. La session dure 180 jours.
4. **Notifications** : voir ci-dessous.

### 4.1 Notifications (Web Push)

**Prérequis**

- **iOS 16.4 ou plus récent**, et l'application **installée sur l'écran d'accueil** : dans un onglet Safari, iOS ne propose pas les notifications des sites web. La page *Profil › Notifications* l'explique si vous l'ouvrez depuis Safari.
- **HTTPS** (fourni par Tailscale, § 3) : sans HTTPS, ni le service worker ni Web Push ne fonctionnent.
- Les clés VAPID sont générées automatiquement au premier démarrage du serveur et conservées en base : rien à configurer.

**Activation**

1. Ouvrez FitWebApp **depuis l'icône de l'écran d'accueil**.
2. *Profil* → **Notifications et rappels** → **Activer les notifications**, puis touchez **Autoriser** dans la demande d'iOS.
3. Touchez **Envoyer une notification de test** : elle doit apparaître en quelques secondes, même application fermée.
4. Le lien *Notifications et rappels* de la page Profil affiche l'état courant (Activées, Désactivées, Refusées…).

L'activation est propre à chaque appareil. Au démarrage, l'app renvoie automatiquement son abonnement au serveur : après une restauration de la base ou un changement de serveur, il suffit de rouvrir l'app (si la clé VAPID a changé, touchez à nouveau *Activer*).

**Réglages iOS** : *Réglages › Notifications › FitWebApp* permet de choisir le style (bannières, écran verrouillé, centre de notifications) et les sons. Si vous avez refusé la demande, c'est là qu'il faut **autoriser les notifications**, puis revenir dans l'app. Le mode *Concentration* peut les masquer.

**Fin du repos** : pendant une séance, le minuteur de repos programme une notification côté serveur. Elle arrive à la fin du repos **même écran verrouillé ou app en arrière-plan**, et elle est annulée si vous passez à la série suivante avant. L'iPhone ne vibre pas depuis une web app : le signal est la notification (avec son selon vos réglages iOS) et un bip quand l'app est au premier plan.

**Rappels** : *Profil › Notifications et rappels › Rappels*.

- Rappels groupés par type : Repas, Eau, Séances, Personnalisés. L'interrupteur active ou désactive un rappel immédiatement.
- Touchez un rappel pour modifier son libellé, son heure, ses jours (pastilles L M M J V S D) et son type, ou pour le supprimer. **Ajouter un rappel** en crée un nouveau.
- L'heure est celle du fuseau du serveur (`TZ` dans `.env`, `Europe/Zurich` par défaut).
- Les rappels ne sont reçus que si les notifications sont activées sur l'iPhone (un bandeau le signale sinon).

**Limites**

- Les notifications passent par les **serveurs push d'Apple** : le NAS doit pouvoir joindre **`*.push.apple.com`** en HTTPS sortant (port 443). Un pare-feu sortant ou un DNS filtrant qui bloque ce domaine empêche toute notification, alors que l'app elle-même fonctionne.
- Si le NAS est éteint ou redémarre à l'heure prévue, la notification n'est pas envoyée (fin de repos ignorée au-delà de 2 minutes de retard, rappel au-delà de 30 minutes).
- iOS peut retarder ou regrouper les notifications en mode économie d'énergie ou *Concentration*.

---

## Mises à jour automatiques

```
fusion sur main ─► GitHub Actions : tests + build amd64/arm64 ─► ghcr.io/burniern/fitwebapp:latest
                                                                       │ (vérifié toutes les 5 min)
                                             Watchtower sur le NAS ◄───┘
                                             └─► télécharge, recrée le conteneur fitwebapp, supprime l'ancienne image
```

- Aucune action n'est nécessaire sur le NAS. Une mise à jour coupe l'app quelques secondes, et vos données dans `data/` sont conservées.
- Version installée : *Profil → À propos*, ou `curl -s http://127.0.0.1:3000/api/health` en SSH.
- Historique des mises à jour : Container Manager → Conteneur → `fitwebapp-watchtower` → **Journal**.
- **Mise à jour manuelle** : Container Manager → Projet → `fitwebapp` → **Action** → **Construire**, qui retélécharge les images et recrée les conteneurs. En SSH : `cd /volume1/docker/fitwebapp && sudo docker compose pull && sudo docker compose up -d`.
- **Revenir à une version précédente** : chaque image est aussi publiée sous un tag `sha-<commit>`. Remplacez temporairement `:latest` par ce tag dans `docker-compose.yml`, puis reconstruisez le projet.

---

## Sauvegarde avec Hyper Backup

Toutes vos données se trouvent dans `/volume1/docker/fitwebapp/data`. Il faut aussi sauvegarder le fichier `.env`.

La base SQLite fonctionne en mode WAL : à un instant donné, les données sont réparties entre `fitwebapp.db`, `fitwebapp.db-wal` et `fitwebapp.db-shm`. Copier ces fichiers pendant que l'application écrit peut donner une copie incohérente. Pour éviter ce problème, **l'application crée chaque nuit une copie cohérente et compacte** de la base, avec `VACUUM INTO` :

```
data/backups/fitwebapp-AAAA-MM-JJ.db
```

C'est ce fichier, autonome et sans `-wal` ni `-shm`, qui sert de sauvegarde fiable. Les copies les plus anciennes sont supprimées automatiquement.

Configuration dans **Hyper Backup** :

1. **Créer** → **Tâche de sauvegarde des données** → choisissez la destination : disque USB, autre NAS, C2, cloud…
2. Dans **Dossiers sources**, cochez `docker/fitwebapp`, ou au minimum `docker/fitwebapp/data` et le fichier `.env`.
3. Planifiez la tâche **après** la copie nocturne de l'application, par exemple chaque jour à **04:00**, et activez la rotation des versions.
4. Faites un test de restauration de temps en temps.

**Restauration** : arrêtez le projet dans Container Manager. Dans `data/`, remplacez `fitwebapp.db` par la copie `backups/fitwebapp-AAAA-MM-JJ.db` en la renommant, et supprimez `fitwebapp.db-wal` et `fitwebapp.db-shm` s'ils existent. Vérifiez les droits (`sudo chown -R 1000:1000 data`), puis redémarrez le projet.

---

## Dépannage

| Symptôme | Cause probable / solution |
|---|---|
| Le conteneur `fitwebapp` redémarre en boucle, journal « dossier de données non inscriptible » | `sudo chown -R 1000:1000 /volume1/docker/fitwebapp/data` |
| Container Manager : « pull access denied » ou « unauthorized » | Refaire `sudo docker login ghcr.io` (§ 1a). Vérifier que le jeton a `read:packages` et n'a pas expiré |
| Watchtower : « no basic auth credentials » / « unauthorized » | Régénérer `watchtower/config.json` (§ 1b) |
| Le journal indique que `APP_PASSWORD` est manquant | Le renseigner dans `.env`, puis Projet → Action → Construire |
| `https://….ts.net` ne répond pas | Tailscale est-il actif sur l'iPhone ? `sudo tailscale serve status` sur le NAS ? Le conteneur est-il *healthy* ? |
| Pas de bouton « Activer les notifications » | Ouvrir l'app depuis l'icône de l'écran d'accueil (pas Safari) et vérifier iOS 16.4 ou plus récent |
| Notifications refusées | *Réglages › Notifications › FitWebApp* → Autoriser, puis rouvrir l'app |
| Le test indique « Notifications non configurées » | Le serveur n'a pas de clé VAPID : consulter le journal du conteneur |
| Le test réussit côté app mais rien n'arrive | Le NAS doit joindre `*.push.apple.com` (HTTPS sortant) ; vérifier le mode *Concentration* ; désactiver puis réactiver les notifications |
| Fonctions IA absentes | `ANTHROPIC_API_KEY` vide ou invalide dans `.env` |

Journaux : Container Manager → Conteneur → `fitwebapp` → **Journal**, ou `sudo docker logs -f fitwebapp`.

---

## Développement local

Prérequis : Node.js 24 (22.13 au minimum, pour le module `node:sqlite`), npm, et Docker (facultatif).

```bash
npm run install:all      # installe server/, web/, e2e/
npm run dev              # backend (http://localhost:3000) + frontend Vite (http://localhost:5173, proxy /api)
npm test                 # tests unitaires/intégration (shared + server + web)
npm run typecheck        # tsc --noEmit sur server et web
npm run build            # build web puis server
npm run e2e              # Playwright (format iPhone) contre le build
```

Les tests E2E (`e2e/`, Playwright, appareil « iPhone 14 » avec Chromium) s'exécutent contre le build de production : lancez `npm run build` avant `npm run e2e`. Ils démarrent le serveur compilé sur le port 3100 avec une base vierge dans un dossier temporaire. Navigateur : `npx --prefix e2e playwright install chromium` (WebKit en plus avec `E2E_WEBKIT=1`, après `npx --prefix e2e playwright install webkit`).

En développement, le mot de passe par défaut est `dev` (surchargeable par `APP_PASSWORD`), et les données sont écrites dans `server/data`.

Tester l'image Docker en local :

```bash
docker build -t fitwebapp:dev --build-arg APP_VERSION=dev .
mkdir -p data && sudo chown 1000:1000 data
docker run --rm -p 3000:3000 -e APP_PASSWORD=test -v "$PWD/data:/data" fitwebapp:dev
curl http://localhost:3000/api/health
```

Organisation du code, conventions et règles : [CLAUDE.md](CLAUDE.md) et [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Chaque phase est développée sur une branche `phase/N-nom`. `main` doit toujours être déployable, car chaque fusion part en production sur le NAS.

---

## Sources de données et licences

| Données | Source | Licence / conditions |
|---|---|---|
| Aliments génériques (≈ 1 250, en français) | **Source : Base de données suisse des valeurs nutritives, OSAV, naehrwertdaten.ch** (version 7.1) | Utilisation gratuite, y compris commerciale, à condition de mentionner la source |
| Produits emballés (codes-barres) | [Open Food Facts](https://world.openfoodfacts.org) | Base de données sous licence [ODbL](https://opendatacommons.org/licenses/odbl/1-0/) ; contributeurs d'Open Food Facts |
| Exercices et images | [free-exercise-db](https://github.com/yuhonas/free-exercise-db) (yuhonas) | [Unlicense](https://unlicense.org/) (domaine public) |
| Analyse IA (facultative) | API Claude d'[Anthropic](https://www.anthropic.com) | Selon vos conditions d'utilisation Anthropic ; les photos de repas ne sont pas conservées sur le NAS |

Ces mentions figurent aussi dans l'application (*Profil → À propos*).
