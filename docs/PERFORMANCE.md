# Performances et tests de charge

Ce document répond à une question : **combien d'utilisateurs le NAS peut-il servir, et qu'est-ce qui cède en premier ?** Les mesures sont reproductibles avec `load/run.mjs` (aucune dépendance, aucun appel réseau réel).

## 1. Méthode

- **Script** : `load/run.mjs`. Il démarre un serveur de test sur une base vierge, crée les comptes de test directement en base (`load/seed-users.ts`, un seul hachage scrypt partagé) et lance un faux Open Food Facts local qui répond immédiatement. Il ne doit **jamais** viser une instance réelle, car il crée des comptes et écrit des données.
- **Historique réaliste** : avant les mesures, chaque compte reçoit, par l'API, `--history-days` jours d'historique (90 par défaut : 6 aliments par jour et une séance terminée de 12 séries tous les 2 jours). Pour 50 comptes, cela fait 27 000 entrées de journal et 2 250 séances au départ. Le parcours « séance » ajoute ensuite des milliers de séances, ce qui rend la mesure de plus en plus défavorable.
- **Boucle fermée** : C clients simultanés enchaînent les requêtes sans pause pendant `--duration` secondes (15 par défaut). Le script relève le débit, les percentiles p50, p95 et p99, le maximum et les erreurs HTTP par route. Un client sans pause représente bien plus qu'un humain : 10 clients en boucle fermée chargent davantage le serveur que des centaines d'utilisateurs réels.
- **Parcours** :

  | Parcours | Requêtes |
  |---|---|
  | `connexion` | `POST /api/auth/login` (scrypt) |
  | `dashboard` | `GET /api/dashboard?date=…` |
  | `recherche` | `GET /api/foods/search?q=…` (base locale, FTS) |
  | `journal` | `POST /api/diary/entries` (réparties sur l'historique) |
  | `seance` | `PUT /api/workouts/:id` d'une séance terminée de 12 séries (avec calcul des records) |
  | `mixte` | journée type : 30 % tableau de bord, 20 % journal du jour, 20 % recherche, 15 % ajout au journal, 5 % séance, 10 % liste des séances |

- **« NAS » simulé** : `--docker` lance l'image de production avec `--cpus 1 --memory 512m`, en lecture seule, sans capacités et sans nouveaux privilèges, c'est-à-dire les réglages du `docker-compose.yml`. Un cœur de Xeon à 2,3 GHz reste plus rapide qu'un cœur de NAS d'entrée de gamme (Celeron J4125, Ryzen R1600). Divisez les débits par 1,5 à 3 pour un DS220+ ou un DS923+.

```bash
npm run build                                                   # mode local : serveur Node depuis server/dist
node load/run.mjs                                               # tous les parcours, C = 1, 10, 25, 50
node load/run.mjs --scenarios seance,mixte --connections 10 --duration 10
docker build -t fitwebapp:local .
node load/run.mjs --docker --image fitwebapp:local --cpus 1 --memory 512m   # « NAS » simulé
node load/run.mjs --smoke                                       # test de fumée : ~1 min, code de sortie ≠ 0 si erreur ou p95 ≥ 2 s
node load/run.mjs --profile --scenarios seance --connections 10 # profil CPU (.cpuprofile dans load/results/)
```

Les résultats (tableau Markdown sur la sortie standard, JSON dans `load/results/`, ignoré par git) contiennent la configuration de la machine.

**Hors CI**, par choix : sur les runners partagés, les chiffres varient trop pour servir de seuil, et la création de l'historique prend une quinzaine de secondes. Le test de fumée (`--smoke`) peut être lancé à la main avant une phase qui touche aux requêtes SQL.

## 2. Résultats (« NAS » simulé, décembre 2026)

Machine hôte : 4 vCPU Intel Xeon à 2,3 GHz, 16 Gio. Conteneur : image de production, `--cpus 1 --memory 512m`. 50 comptes, 90 jours d'historique, 15 s par mesure, migration 015 incluse. Aucune erreur HTTP sur l'ensemble des mesures.

| Parcours | Clients | Débit (req/s) | p50 (ms) | p95 (ms) | p99 (ms) |
|---|---:|---:|---:|---:|---:|
| connexion | 1 | 2,6 | 378 | 420 | 453 |
| connexion | 10 | 2,7 | 3 508 | 4 018 | 4 063 |
| dashboard | 1 | 560 | 1,5 | 3,3 | 5,3 |
| dashboard | 10 | 758 | 10,8 | 25 | 35,5 |
| dashboard | 25 | 848 | 25 | 50 | 88 |
| dashboard | 50 | 860 | 52 | 99 | 238 |
| recherche | 1 | 288 | 3,1 | 5,4 | 9 |
| recherche | 10 | 301 | 27 | 80 | 99 |
| recherche | 25 | 299 | 72 | 147 | 179 |
| recherche | 50 | 312 | 150 | 230 | 312 |
| journal | 1 | 619 | 1,4 | 2,7 | 6,1 |
| journal | 10 | 987 | 7,8 | 21 | 35 |
| journal | 25 | 829 | 21 | 46 | 73 |
| journal | 50 | 865 * | 52 | 106 | 138 |
| seance | 1 | 54 | 10,3 | 70 | 99 |
| seance | 10 | 118 | 74 | 189 | 212 |
| seance | 25 | 121 | 193 | 384 | 601 |
| seance | 50 | 147 | 316 | 444 | 688 |
| mixte | 1 | 79 | 9,8 | 43 | 75 |
| mixte | 10 | 202 | 34 | 133 | 189 |
| mixte | 25 | 272 | 62 | 246 | 305 |
| mixte | 50 | 302 | 110 | 434 | 518 |

\* Lors d'une première passe, `journal` à C = 50 est tombé à 225 req/s (p95 919 ms). Ce résultat n'a pas été reproduit en deux autres passes (865 et 1 018 req/s) ; il s'agit probablement d'un ramasse-miettes ou d'un vidage disque de l'hôte au même moment. Les mesures à un cœur varient d'environ ±15 % d'une passe à l'autre.

**Mémoire** : après l'ensemble des mesures, le cgroup affiche 360 à 470 Mio sur 512 Mio (cache disque compris) et le processus Node 400 à 490 Mio (RSS). Il n'y a eu ni OOM ni erreur. Node 24 adapte la taille de son tas à la limite du conteneur (environ 260 Mo), et le reste correspond au cache SQLite, aux tampons et au code. Au repos, la consommation est d'environ 50 à 80 Mio.

## 3. Goulets d'étranglement et corrections

### 3.1 Enregistrement d'une séance (corrigé, migration 015)

Le profil CPU (`--profile`) du parcours `seance` montrait que `recordsBeaten` (`server/src/services/workouts.ts`), appelé à chaque enregistrement d'une séance terminée, prenait environ 26 % du temps processeur. La requête « meilleures performances précédentes » lisait la table `workout_sets` ligne par ligne pour récupérer les répétitions, la charge et l'échauffement.

Correctif : `server/src/db/migrations/015_index_records.sql` remplace l'index `(user_id, exercise_id)` par un **index couvrant** `(user_id, exercise_id, done, workout_id, reps, weight_kg, is_warmup)`. `EXPLAIN QUERY PLAN` affiche désormais `SEARCH s USING COVERING INDEX idx_workout_sets_user_exercise_stats`. L'ancien index étant un préfixe du nouveau, aucune autre requête ne régresse.

| « NAS » simulé, `seance` | Avant | Après |
|---|---:|---:|
| C = 1 : débit, p95 | 20,8 req/s, 152 ms | 54 req/s, 70 ms |
| C = 10 : débit, p95 | 42,5 req/s, 493 ms | 118 req/s, 189 ms |
| C = 50 : débit, p95, p99 | 56 req/s, 1 028 ms, 1 796 ms | 147 req/s, 444 ms, 688 ms |
| `mixte` C = 50 : débit, p95 | 275 req/s, 477 ms | 302 req/s, 434 ms |

En local (sans limite de CPU, C = 10), le débit du parcours `seance` passe de 95 à 247 req/s.

### 3.2 Connexion par mot de passe (voulu, non modifié)

La vérification scrypt (N = 2^17, 128 Mio par calcul, au plus 2 en parallèle) coûte environ 380 ms par connexion sur un cœur, soit environ 2,6 connexions par seconde. À 10 connexions simultanées, la dernière attend environ 4 s. **C'est voulu** : ce coût protège les mots de passe en cas de vol de la base (`docs/SECURITE.md`), et la limite de deux calculs en parallèle évite de dépasser la mémoire. En pratique, les sessions durent de 30 à 90 jours, Face ID (passkeys) ne passe pas par scrypt, et 2,6 connexions par seconde font plus de 9 000 connexions par heure. Ce n'est pas un goulet réel. Une rafale (par exemple après une invalidation de toutes les sessions) se résorbe en quelques minutes.

### 3.3 Recherche d'aliments (acceptable)

Environ 300 req/s à un cœur, avec un p95 de 80 ms pour 10 clients. La recherche plein texte (FTS5) parcourt la base d'aliments locale (Open Food Facts est simulé ici et répond vide). Le débit plafonne dès C = 1, puisque le processeur est déjà saturé. Il n'y a pas d'optimisation évidente sans changer l'algorithme de classement, ce qui ne se justifie pas aux volumes actuels.

### 3.4 Cache SQLite (`PRAGMA cache_size`)

Un A/B en local (C = 10, 10 s) entre le cache par défaut (2 Mio) et 16 Mio donne : tableau de bord 763 contre 838 req/s (p95 28 contre 24 ms), autres parcours inchangés à ±3 %, RSS +50 Mio. Le gain est modeste, mais le coût mémoire reste négligeable sous la limite de 512 Mio : **16 Mio est retenu** (`server/src/db/index.ts`).

### 3.5 Écritures et WAL

Les écritures restent sérialisées (une seule connexion SQLite, `synchronous = NORMAL`, WAL). Le parcours `journal` atteint environ 1 000 insertions par seconde à un cœur. Le point de contrôle reste en mode PASSIVE (jamais TRUNCATE, pour ne pas gêner Litestream : `docs/SAUVEGARDES.md`) et ne cause aucun pic visible dans les mesures.

## 4. Capacité estimée

Un utilisateur réel actif envoie une requête toutes les 5 à 20 secondes pendant qu'il saisit un repas ou une séance, puis plus rien pendant des heures. Avec le parcours `mixte` à C = 10 (environ 200 req/s, p95 133 ms) comme limite confortable, et en divisant par 2 pour un NAS d'entrée de gamme :

- **environ 100 req/s soutenues**, soit **plus de 500 personnes en train d'utiliser l'application au même instant** ;
- avec 5 à 10 % de comptes actifs simultanément à l'heure de pointe, cela représente **plusieurs milliers de comptes inscrits** avant que le processeur du NAS devienne la limite.

Avant cela, d'autres limites apparaîtront : le quota et le budget de l'IA (photos de repas, fixés dans le super admin), la bande passante montante de la connexion Internet du NAS (photos, images d'exercices), et la disponibilité d'une installation domestique. Le passage à un serveur est décrit dans [MIGRATION_SERVEUR.md](MIGRATION_SERVEUR.md).

**Signaux à surveiller** (voir [SUPERVISION.md](SUPERVISION.md)) : p95 des pages durablement au-dessus de 500 ms aux heures de pointe, mémoire du conteneur proche de 512 Mio dans *Container Manager*, alertes de disque de `/api/health/ready`. Premières actions : passer `mem_limit` à 768m ; sur un serveur (pas sur un NAS Synology dont le noyau ne gère pas le quota CPU), ajouter `cpus: "1.5"` ; enfin, migrer.

## 5. Ce qui n'est pas mesuré

- Les appels à l'IA (Anthropic) et à Open Food Facts réels : ils sont externes, simulés ici, et leur latence (de 1 à 10 s pour une photo) ne dépend pas du serveur.
- Les envois de photos (taille variable, coût dominé par le réseau et le redimensionnement côté client).
- Le réseau Cloudflare Tunnel et Internet (entre 20 et 80 ms ajoutés à chaque requête depuis un iPhone en Suisse, selon la connexion).
- Un vrai NAS : les chiffres viennent d'un cœur de Xeon limité par Docker. Relancer `node load/run.mjs --docker …` sur le NAS lui-même (Node 22+ requis sur l'hôte, ou depuis un ordinateur avec `--image` et un hôte Docker distant) donnerait les chiffres exacts.
