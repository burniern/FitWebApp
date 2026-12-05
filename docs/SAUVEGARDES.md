# Sauvegardes et restauration (phase 16)

Trois niveaux de protection, du plus simple au plus complet. Les deux premiers fonctionnent sans aucune configuration ; le troisième (hors site) est **facultatif et désactivé** tant qu'il n'est pas configuré.

| Niveau | Quoi | Où | Perte maximale | Configuration |
|---|---|---|---|---|
| 1. Copie locale quotidienne | `VACUUM INTO` vérifiée (`quick_check`), 14 copies conservées (`BACKUP_RETENTION_DAYS`) | `data/backups/fitwebapp-AAAA-MM-JJ.db` (sur le NAS) | 24 h | Aucune (automatique, à partir de 03:00) |
| 2. Hyper Backup | Copie du dossier `docker/fitwebapp` (dont `data/backups/`) | Disque USB, autre NAS, Synology C2… | 24 h | README § 12 |
| 3. Litestream (hors site) | Réplication continue de la base | Cloudflare R2 (défaut), Backblaze B2 ou tout stockage S3 | ~10 secondes | Ce document |

Le niveau 3 protège contre la perte **du NAS entier** (panne, vol, incendie, rançongiciel qui chiffre aussi le disque USB). Il sert aussi au déménagement vers un serveur ([MIGRATION_SERVEUR.md](MIGRATION_SERVEUR.md)).

Dans tous les cas, gardez **hors du NAS** (gestionnaire de mots de passe) : `.env` (surtout `APP_ENCRYPTION_KEY`), `tunnel.env` et `litestream.env` (surtout `LITESTREAM_SSE_C_KEY`). Sans `APP_ENCRYPTION_KEY`, une base restaurée perd la double authentification TOTP et les codes de secours ; sans `LITESTREAM_SSE_C_KEY`, la réplique hors site est illisible.

---

## 1. Fonctionnement de Litestream

[Litestream](https://litestream.io) tourne dans son propre conteneur (`fitwebapp-litestream`, profil Compose `litestream`). Il partage le dossier `data/` avec l'application, lit le journal WAL de SQLite au fil de l'eau et envoie les nouvelles transactions dans le bucket **toutes les 10 secondes**, plus un instantané complet par jour. Il ne transmet rien d'autre que la base (`data/fitwebapp.db`).

- **Version** : `litestream/litestream:0.5.19`, épinglée par tag **et** empreinte dans `docker-compose.yml` (image multi-architecture amd64/arm64). Watchtower ne la met pas à jour ; Dependabot propose les nouvelles versions par pull request.
- **Durcissement** : utilisateur 1000:1000 (comme l'application), système de fichiers en lecture seule (sauf `data/`, indispensable : Litestream fait les points de contrôle du WAL et tient son dossier de travail `data/.fitwebapp.db-litestream`), aucune capacité Linux, `no-new-privileges`, 256 Mo de mémoire au plus, journal limité (`json-file`, 2 × 5 Mo).
- **Secrets** : les clés du bucket sont dans `litestream.env`, lu **uniquement** par ce conteneur (jamais par l'application), comme `tunnel.env` pour le tunnel.
- **Configuration** : [`litestream.yml`](../litestream.yml) (sans secret, à placer à côté de `docker-compose.yml`).

### Compatibilité avec SQLite (`node:sqlite`)

Vérifiée par des tests (`server/test/lifecycle.test.ts`) et de bout en bout (`scripts/verify-restore.sh`) :

| Exigence de Litestream | Réglage de l'application |
|---|---|
| Mode WAL | `PRAGMA journal_mode = WAL` à l'ouverture (persistant dans le fichier) |
| Attendre au lieu d'échouer quand Litestream tient brièvement le verrou d'écriture | `PRAGMA busy_timeout = 5000` (Litestream : `busy-timeout: 5s`) |
| Ne jamais réinitialiser le WAL sous ses pieds | L'application ne fait que des points de contrôle **PASSIVE** (autocheckpoint par défaut, 1000 pages, et à l'arrêt) ; jamais `RESTART` ni `TRUNCATE` |
| Durabilité | `synchronous = NORMAL`, sûr en mode WAL (aucune corruption possible ; seule la dernière transaction peut être perdue en cas de coupure de courant) |
| Copies cohérentes | La copie quotidienne `VACUUM INTO` lit la base dans une transaction de lecture : compatible, sans blocage |
| Même machine, même système de fichiers | `data/` est un dossier local du NAS monté dans les deux conteneurs (jamais un partage réseau NFS/SMB : la mémoire partagée `-shm` de SQLite ne fonctionne pas à travers le réseau) |

Litestream fait lui-même un point de contrôle PASSIVE chaque minute ou dès 1000 pages (`checkpoint-interval`, `min-checkpoint-page-count`).

### Chiffrement : choix retenu

Les données de santé sont sensibles. Options étudiées :

1. **Chiffrement côté client `age`** (Litestream chiffre avant l'envoi) : idéal, mais **retiré de Litestream 0.5** (le binaire affiche « age encryption is not currently supported, if you need encryption please revert back to Litestream v0.3.x »). La branche 0.3 n'est plus maintenue : **écartée**.
2. **SSE-C** (*Server-Side Encryption with Customer-provided keys*) — **retenu** : Litestream envoie avec chaque fichier une clé AES-256 que **nous** générons ; le fournisseur chiffre le fichier avec cette clé puis **l'oublie** (il ne garde qu'une empreinte pour vérifier la clé). Sans la clé, les fichiers sont illisibles, même pour quelqu'un qui obtiendrait les clés d'accès du bucket ou un accès au compte Cloudflare. Litestream 0.5.19 refuse d'ailleurs la SSE-C sur une connexion non chiffrée (HTTPS obligatoire). Limite honnête : le fournisseur voit les données en clair **pendant** l'écriture (ce n'est pas du chiffrement de bout en bout). Cloudflare R2 et Backblaze B2 annoncent la prise en charge de la SSE-C : **à vérifier lors de la configuration** (§ 2.5, test de lecture refusée).
3. **Au minimum, dans tous les cas** : bucket **privé** (aucun accès public, aucun domaine public R2), jeton d'API **limité à ce seul bucket** (lecture et écriture d'objets, rien d'autre), clés uniquement dans `litestream.env` (`chmod 600`).

Si la SSE-C n'est pas utilisée (`LITESTREAM_SSE_C_KEY` vide), seul le chiffrement standard du fournisseur s'applique (clés détenues par le fournisseur) : déconseillé.

### Rétention

- Bucket : instantanés et journaux conservés **30 jours** (`LITESTREAM_RETENTION=720h`), puis supprimés par Litestream lui-même. La restauration à un instant précis (`--timestamp`) est possible dans cette fenêtre, avec une granularité qui diminue pour les dates anciennes (compaction de Litestream : niveaux 30 s, 5 min, 1 h, puis instantanés quotidiens).
- Copies locales : 14 jours (`BACKUP_RETENTION_DAYS`). Les copies manuelles (`node dist/cli.js backup` → `manuel-fitwebapp-…db`) ne sont jamais supprimées automatiquement.
- Volume : la base fait quelques dizaines de Mo ; 30 jours de réplique restent très en dessous du palier gratuit de R2 (10 Go-mois de stockage par mois au moment de la rédaction, **à vérifier** sur la page de tarifs de Cloudflare).

---

## 2. Mise en place avec Cloudflare R2 (recommandé)

Durée : 15 minutes. Prérequis : le compte Cloudflare qui gère déjà le domaine et le tunnel.

### 2.1 Créer le bucket privé

1. [dash.cloudflare.com](https://dash.cloudflare.com) → **R2 Object Storage**. À la première utilisation, Cloudflare demande d'activer R2 (un moyen de paiement est exigé même pour le palier gratuit).
2. **Create bucket** : nom `fitwebapp-sauvegardes` ; **Location** : *Automatic* avec l'indication *Western Europe (WEUR)*, ou la **juridiction UE** (*Specify jurisdiction › European Union*) pour garantir le stockage dans l'UE (recommandé pour des données de santé ; le point d'accès contient alors `.eu.`) ; **Storage class** : *Standard*.
3. Dans **Settings** du bucket : vérifiez que **Public access** est *Disabled* (pas de domaine personnalisé, pas de « r2.dev »).

### 2.2 Créer un jeton limité à ce bucket

1. R2 → **Manage API tokens** (ou *API › Manage API tokens*) → **Create API token** (*User API token* ou *Account API token*).
2. **Permissions** : *Object Read & Write*. **Specify bucket(s)** : *Apply to specific buckets only* → `fitwebapp-sauvegardes`. **TTL** : sans expiration (ou une date notée dans votre agenda).
3. Notez **Access Key ID**, **Secret Access Key** et le point d'accès **S3** (`https://<ID_DU_COMPTE>.r2.cloudflarestorage.com`, ou `https://<ID_DU_COMPTE>.eu.r2.cloudflarestorage.com` pour la juridiction UE). Le secret n'est affiché qu'une fois.

### 2.3 Remplir `litestream.env` sur le NAS

En SSH :

```bash
cd /volume1/docker/fitwebapp
sudo cp litestream.env.example litestream.env      # copié depuis le dépôt (comme tunnel.env.example)
sudo chmod 600 litestream.env
openssl rand -base64 32                             # clé SSE-C : notez-la dans le gestionnaire de mots de passe
sudo vi litestream.env
```

| Variable | Valeur |
|---|---|
| `LITESTREAM_ENDPOINT` | `https://<ID_DU_COMPTE>.r2.cloudflarestorage.com` (sans le nom du bucket) |
| `LITESTREAM_REGION` | `auto` |
| `LITESTREAM_BUCKET` | `fitwebapp-sauvegardes` |
| `LITESTREAM_PATH` | `fitwebapp` |
| `LITESTREAM_ACCESS_KEY_ID` / `LITESTREAM_SECRET_ACCESS_KEY` | Clés du § 2.2 |
| `LITESTREAM_SSE_C_KEY` | Résultat de `openssl rand -base64 32` |
| `LITESTREAM_RETENTION` | `720h` (30 jours) |
| `LITESTREAM_HEARTBEAT_URL` | Facultatif : URL d'un « check » Healthchecks.io dédié (§ 4) |

Copiez aussi **`litestream.yml`** et **`scripts/restore.sh`** du dépôt dans `/volume1/docker/fitwebapp/` (même arborescence : `scripts/restore.sh`).

### 2.4 Activer le profil

1. Dans `.env`, ajoutez la ligne : `COMPOSE_PROFILES=litestream` (Docker Compose lit cette variable dans `.env`).
2. **Container Manager › Projet › fitwebapp › Action › Construire** (ou en SSH : `sudo docker compose up -d`).
3. Un quatrième conteneur `fitwebapp-litestream` apparaît. Son journal doit afficher `replicating to type=s3 … bucket=fitwebapp-sauvegardes`, puis `snapshot complete` dans la minute.

Si Container Manager ignore `COMPOSE_PROFILES` (ancienne version), lancez en SSH : `cd /volume1/docker/fitwebapp && sudo docker compose --profile litestream up -d`. Si Compose signale `litestream.env not found` alors que Litestream n'est pas activé, créez un fichier vide : `sudo touch litestream.env`.

### 2.5 Vérifier

1. R2 → bucket → **Objects** : un dossier `fitwebapp/` contient des fichiers `.ltx` (dossiers `0000`, `0001`, `0009`…).
2. **Chiffrement SSE-C** : cliquez sur un fichier `.ltx` → *Download*. Le téléchargement doit **échouer** (le tableau de bord ne connaît pas la clé). S'il réussit, la SSE-C n'est pas appliquée : vérifiez `LITESTREAM_SSE_C_KEY`.
3. **Test de restauration** (sans interruption) :

   ```bash
   cd /volume1/docker/fitwebapp
   sudo sh scripts/restore.sh --check
   # ==> Restauration de la réplique Litestream dans data/restauration-test/ …
   # Intégrité : ok … Résultat : base saine.
   # ==> Test de restauration réussi (rien n'a été modifié).
   ```

4. **Super admin › Configuration** : la ligne « Sauvegardes » indique « Réplication hors site (Litestream) active ». `GET /api/health/ready` renvoie `"replication":"ok"`.

**Refaites `restore.sh --check` une fois par mois** (rappel dans votre agenda) : une sauvegarde jamais restaurée n'est pas une sauvegarde.

---

## 3. Autres fournisseurs S3

**Backblaze B2** : *Buckets › Create a Bucket* (privé, *Default Encryption* au choix), région **EU Central** ; *Application Keys › Add a New Application Key* limitée au bucket, *Read and Write*. Dans `litestream.env` : `LITESTREAM_ENDPOINT=https://s3.eu-central-003.backblazeb2.com` (point d'accès affiché sur la page du bucket), `LITESTREAM_REGION=eu-central-003`, `LITESTREAM_ACCESS_KEY_ID` = *keyID*, `LITESTREAM_SECRET_ACCESS_KEY` = *applicationKey*. Activez une règle de cycle de vie *Keep only the last version* pour que les fichiers supprimés par Litestream ne soient pas conservés en versions cachées.

**Autre S3 compatible** (Infomaniak Swiss Backup / Object Storage, Exoscale SOS, Scaleway, MinIO auto-hébergé ailleurs…) : mêmes variables avec le point d'accès et la région du fournisseur. `force-path-style: true` est déjà réglé dans `litestream.yml`. Vérifiez que le fournisseur accepte la SSE-C ; sinon laissez `LITESTREAM_SSE_C_KEY` vide et choisissez un fournisseur suisse ou européen avec chiffrement au repos.

---

## 4. Supervision des sauvegardes

- **Copie locale** : en échec ou vieille de plus de 30 h → `/api/health/ready` passe `backup` à `warn` (> 30 h) ou `fail` (> 54 h, ou dernière tentative en échec) ; le super admin reçoit une notification push (une par jour au plus) ; le ping `HEALTHCHECK_BACKUP_PING_URL` (ou `HEALTHCHECK_PING_URL`) reçoit `/fail`.
- **Litestream** : `LITESTREAM_HEARTBEAT_URL` reçoit un ping toutes les 5 minutes **seulement si la réplication fonctionne** ; un check Healthchecks.io dédié (période 5 min, grâce 30 min) vous prévient par e-mail sinon. Côté application, si la base change sans que Litestream suive depuis 15 minutes, `replication` passe à `fail` et le super admin est prévenu.

Détails : [SUPERVISION.md](SUPERVISION.md).

---

## 5. Restaurer

`scripts/restore.sh` fait tout, dans l'ordre sûr : il restaure **à côté** de la base en service, vérifie l'intégrité avec l'image de l'application (`node dist/cli.js check-db`), et seulement ensuite arrête l'application, met l'ancienne base de côté et installe la nouvelle.

```bash
cd /volume1/docker/fitwebapp
sudo sh scripts/restore.sh --check                                  # test sans interruption
sudo sh scripts/restore.sh --apply                                  # dernier état répliqué (≈ 10 s avant)
sudo sh scripts/restore.sh --apply --timestamp 2026-12-01T18:30:00Z # état à un instant (UTC)
sudo sh scripts/restore.sh --apply --from-file data/backups/fitwebapp-2026-12-01.db   # copie locale
```

`--apply` demande de taper `oui`, puis :

1. arrête `fitwebapp` et `litestream` ;
2. déplace `fitwebapp.db`, `-wal`, `-shm` et `.fitwebapp.db-litestream` dans `data/avant-restauration-<date>/` (rien n'est supprimé) ;
3. installe la base restaurée, redémarre le projet et attend l'état « healthy ».

Litestream reprend ensuite la réplication **à partir de la base restaurée**, y compris après une restauration depuis une copie plus ancienne que la réplique (vérifié par `scripts/verify-restore.sh`, étapes 6 et 8). Une fois les données vérifiées, supprimez `data/avant-restauration-<date>/`.

**Sur un NAS ou un serveur neuf** (le NAS a disparu) : réinstallez selon le README § 5 (ou [MIGRATION_SERVEUR.md](MIGRATION_SERVEUR.md)) **avec les mêmes** `.env`, `tunnel.env` et `litestream.env`, **sans démarrer** le projet, puis `sudo sh scripts/restore.sh --apply --yes` : la base est restaurée depuis R2 et le projet démarré.

**Retour arrière** d'une restauration : arrêter le projet, remettre les fichiers de `data/avant-restauration-<date>/` dans `data/`, redémarrer.

---

## 6. Vérification automatisée (développement)

`scripts/verify-restore.sh` rejoue la chaîne complète **sans aucun service externe** (un faux S3 local, `rclone serve s3`, remplace R2) avec les fichiers de production (`docker-compose.yml`, `litestream.yml`, `scripts/restore.sh`) :

```bash
npm run build && docker build -t fitwebapp:local .
FITWEBAPP_IMAGE=fitwebapp:local sh scripts/verify-restore.sh
```

Étapes vérifiées : réplique identique à la base en service (toutes les tables) ; restauration à un instant passé ; arrêt propre (SIGTERM → code 0) ; sinistre (base supprimée) puis `--apply` ; reprise de la réplication ; restauration depuis une copie locale ; reprise de la réplication après celle-ci ; `/api/health/ready` voit Litestream actif. À lancer sur une machine de développement uniquement (noms de conteneurs identiques à la production). La SSE-C ne peut pas être vérifiée ainsi (le faux S3 ne la gère pas) : elle l'est au § 2.5 lors de la mise en place réelle.
