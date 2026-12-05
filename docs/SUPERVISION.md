# Supervision de production (phase 16)

Tout est **facultatif** : sans configuration, l'application tourne normalement ; les états restent visibles dans *Super admin › Configuration* et dans le journal du conteneur.

## 1. Points de contrôle HTTP

| Route | Rôle | Réponse |
|---|---|---|
| `GET /api/health` | **Vivacité** : le processus répond. Utilisée par le `HEALTHCHECK` Docker (toutes les 30 s) : un échec répété redémarre le conteneur. Volontairement indépendante de la base et du disque | `200 {"ok":true,"version":…}` |
| `GET /api/health/ready` | **Préparation** : l'application est-elle en état de servir et de protéger les données ? Pour un moniteur externe | `200` si aucune vérification n'est en échec, sinon `503` |

Exemple de réponse de `/api/health/ready` (publique, sans authentification, mise en cache 10 s) :

```json
{"ok":true,"status":"ok","checks":{"database":"ok","migrations":"ok","disk":"ok","backup":"ok","replication":"disabled"}}
```

Aucune fuite d'information : uniquement des états (`ok`, `warn`, `fail`, `disabled`), jamais de chemin, de taille, de date ni de version. Les détails (âge de la copie, espace libre en Gio et en %, retard de la réplication) sont réservés au super admin (*Configuration › Sauvegardes*).

| Vérification | `ok` | `warn` | `fail` |
|---|---|---|---|
| `database` | lecture possible | — | base illisible |
| `migrations` | toutes appliquées | — | migration manquante |
| `disk` (volume de `data/`) | ≥ 10 % et ≥ 5 Gio libres | < 10 % ou < 5 Gio | < 3 % ou < 1 Gio |
| `backup` (copie locale quotidienne) | ≤ 30 h (ou installation de moins de 27 h) | 30 à 54 h | > 54 h, aucune copie, ou dernière tentative en échec |
| `replication` (Litestream) | suit les écritures | — | la base change depuis plus de 15 min sans activité de Litestream |

`replication` vaut `disabled` tant que Litestream n'a jamais tourné (dossier `data/.fitwebapp.db-litestream` absent). Si vous désactivez Litestream durablement, supprimez ce dossier, sinon l'état passera à `fail` à la première écriture.

`status` vaut `degraded` s'il y a au moins un `warn` (réponse 200).

## 2. Alertes au super admin

Une notification **push** est envoyée aux super admins actifs (sur les appareils où ils ont activé les notifications), au plus **une fois par 24 h et par motif**, dans leur langue :

- sauvegarde quotidienne en échec (immédiatement, ou si la copie est trop ancienne) ;
- disque presque plein (`warn` ou `fail`) ;
- réplication Litestream arrêtée.

Les vérifications tournent toutes les 5 minutes (`HEALTHCHECK_PING_INTERVAL_MIN`), la première une minute après le démarrage. Chaque alerte est aussi journalisée (`Alerte d’exploitation`).

## 3. Ping sortant (Healthchecks.io ou Uptime Kuma)

Principe du « dead man's switch » : l'application signale régulièrement qu'elle va bien ; si le service ne reçoit plus rien (NAS éteint, coupure Internet, conteneur arrêté), il vous prévient par e-mail, SMS, Telegram… Contrairement à une sonde qui interroge le site, cela fonctionne même si l'application n'est pas exposée.

| Variable (`.env`) | Envoi |
|---|---|
| `HEALTHCHECK_PING_URL` | toutes les 5 min : succès si `/api/health/ready` est `ok`/`degraded`, échec sinon ; et après chaque sauvegarde quotidienne si la variable suivante est vide |
| `HEALTHCHECK_BACKUP_PING_URL` | après chaque sauvegarde quotidienne : succès ou échec (facultatif, check séparé) |
| `HEALTHCHECK_ALLOWED_HOSTS` | hôtes supplémentaires autorisés (instance auto-hébergée) |
| `HEALTHCHECK_PING_INTERVAL_MIN` | intervalle (défaut 5) |
| `LITESTREAM_HEARTBEAT_URL` (`litestream.env`) | ping de Litestream lui-même toutes les 5 min, seulement si la réplication fonctionne |

Sécurité : l'URL vient uniquement de l'environnement ; son hôte doit être `hc-ping.com` (https) ou figurer dans `HEALTHCHECK_ALLOWED_HOSTS` (http accepté seulement pour ces hôtes : instance sur le réseau local). Une URL non conforme empêche le démarrage avec un message clair. Aucun contenu n'est envoyé (pas de corps, pas de détail d'erreur), les redirections sont refusées, délai maximal 10 s ; un service de supervision injoignable n'a aucun effet sur l'application.

Format des appels : Healthchecks.io — `GET <url>` (succès), `GET <url>/fail` (échec) ; Uptime Kuma (*Push*, chemin `/api/push/<jeton>`) — `?status=up&msg=OK` ou `?status=down&msg=fail`.

### 3.1 Healthchecks.io (hébergé, gratuit)

1. Compte sur [healthchecks.io](https://healthchecks.io) (offre gratuite : 20 checks au moment de la rédaction, à vérifier).
2. **Add Check** « FitWebApp — disponibilité » : *Period* 5 minutes, *Grace* 15 minutes. Copiez l'URL `https://hc-ping.com/<uuid>` dans **`HEALTHCHECK_PING_URL`**.
3. **Add Check** « FitWebApp — sauvegarde » : *Period* 1 jour, *Grace* 2 heures → **`HEALTHCHECK_BACKUP_PING_URL`**.
4. Si Litestream est actif : **Add Check** « FitWebApp — Litestream » : *Period* 5 minutes, *Grace* 30 minutes → `LITESTREAM_HEARTBEAT_URL` dans `litestream.env`.
5. *Integrations* : e-mail (par défaut), Telegram, Signal…
6. Projet › Action › Construire. Vérification : en quelques minutes, chaque check passe à **Up** (vert). Pour tester une alerte, arrêtez le projet 20 minutes.

### 3.2 Uptime Kuma (auto-hébergé sur le NAS)

Uptime Kuma surveille et affiche un tableau de bord. Installé sur le **même** NAS, il ne détecte pas la panne du NAS lui-même : combinez-le avec Healthchecks.io, ou installez-le ailleurs (autre machine, petit serveur).

Projet Container Manager séparé (`/volume1/docker/uptime-kuma/docker-compose.yml`) :

```yaml
services:
  uptime-kuma:
    image: louislam/uptime-kuma:2   # épinglez une version précise (voir Docker Hub)
    container_name: uptime-kuma
    restart: unless-stopped
    volumes:
      - ./data:/app/data
    ports:
      - "127.0.0.1:3001:3001"       # accès par Tailscale (tailscale serve) ou tunnel SSH, jamais publié sur le LAN
    security_opt:
      - no-new-privileges:true
    mem_limit: 256m
```

Moniteurs conseillés :

- **HTTP(s) – mot-clé** sur `https://fit.mondomaine.ch/api/health/ready`, mot-clé `"ok":true`, toutes les 60 s (passe par Cloudflare : teste aussi le tunnel) ;
- **Push** : créez un moniteur *Push* (intervalle 300 s), copiez son URL (`http://<IP-du-NAS>:3001/api/push/<jeton>`) dans `HEALTHCHECK_PING_URL` et ajoutez l'IP dans `HEALTHCHECK_ALLOWED_HOSTS` (par exemple `HEALTHCHECK_ALLOWED_HOSTS=192.168.1.10`). Attention : avec le port lié à `127.0.0.1`, l'application ne peut joindre Kuma que si le port est publié sur l'IP du NAS ; à défaut, utilisez Healthchecks.io pour le ping et Kuma pour la sonde HTTP ;
- notifications : e-mail (SMTP), Telegram, ntfy…

### 3.3 Autres moniteurs externes gratuits

UptimeRobot, Better Stack (Uptime) ou Cronitor proposent des offres gratuites (conditions **à vérifier**) : utilisez une sonde HTTP sur `/api/health/ready` (mot-clé `"ok":true`). Leur ping entrant n'est pas dans la liste d'hôtes par défaut : ajoutez l'hôte dans `HEALTHCHECK_ALLOWED_HOSTS` si vous voulez l'utiliser pour `HEALTHCHECK_PING_URL`.

## 4. Journaux

- Format : JSON structuré (pino, intégré à Fastify) sur la sortie standard ; niveau `LOG_LEVEL` (défaut `info`). Les jetons présents dans les URL (invitation, réinitialisation) sont masqués.
- Rotation : pilote `json-file` de Docker avec `max-size` / `max-file` dans `docker-compose.yml` (application 3 × 10 Mo, autres conteneurs 2 × 5 Mo) : le disque du NAS ne peut pas se remplir à cause des journaux.
- Lecture : *Container Manager › Conteneur › fitwebapp › Journal*, ou `sudo docker logs --tail 100 fitwebapp`. Lignes utiles : `Sauvegarde créée`, `Échec de la sauvegarde`, `Alerte d’exploitation`, `Ping de supervision sans succès`, `SIGTERM reçu, arrêt en cours…`, `Base fermée, arrêt terminé`.

## 5. Arrêt propre

À la réception de `SIGTERM` (mise à jour par Watchtower, redémarrage, Container Manager), l'application arrête ses tâches périodiques, termine les requêtes en cours, fait un point de contrôle WAL PASSIVE, ferme la base et sort avec le code 0 (moins d'une seconde en pratique). Un délai de garde de 20 s force la fermeture de la base si une requête ne se termine pas, avant le `stop_grace_period` de 30 s de Docker. Litestream dispose de 40 s pour envoyer ses dernières transactions. Vérifié par `server/test/lifecycle.test.ts` (processus réel) et `scripts/verify-restore.sh` (conteneur réel).
