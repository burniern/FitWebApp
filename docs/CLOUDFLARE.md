# Exposer FitWebApp sur Internet avec Cloudflare Tunnel et Cloudflare Access

Ce guide publie FitWebApp sur `https://fit.<votre-domaine>` **sans ouvrir aucun port** sur le NAS ni sur la box, en deux couches de protection avant même la page de connexion de l'application :

```
iPhone ──HTTPS──► Cloudflare (WAF, limitation de débit)
                     └─► Cloudflare Access : e-mail autorisé ? (code à usage unique / Google / Apple)
                            └─► Cloudflare Tunnel ◄── connexion SORTANTE du conteneur « cloudflared » (NAS)
                                   └─► http://fitwebapp:3000 (réseau Docker interne « fitwebapp_net »)
                                          └─► FitWebApp vérifie le jeton Access (JWT), puis passkey ou mot de passe + TOTP
```

- **Cloudflare Access** filtre tout le trafic : seules les adresses e-mail que vous avez autorisées voient l'application.
- **Le serveur FitWebApp revérifie le jeton Access** (`CF_ACCESS_TEAM_DOMAIN` + `CF_ACCESS_AUD`) : si Access était un jour désactivé ou mal configuré par erreur, l'application répond 403 au lieu de s'exposer.
- **L'application elle-même** exige ensuite un compte (passkey Face ID, ou mot de passe + code TOTP). Voir [SECURITE.md](SECURITE.md).

Prérequis : un nom de domaine **géré par Cloudflare** (serveurs DNS de Cloudflare, « full setup »), un compte Cloudflare avec Zero Trust activé (le plan gratuit suffit pour un usage personnel), et l'installation de base du README (§ 5) terminée.

> **Libellés des menus.** Les chemins ci-dessous sont ceux de l'interface **anglaise** du tableau de bord Cloudflare, d'après la documentation officielle (<https://developers.cloudflare.com/cloudflare-one/>, consultée le 2026-12-01). Cloudflare réorganise régulièrement ses menus : si un libellé diffère, cherchez le terme indiqué entre parenthèses ou utilisez la recherche du tableau de bord. Si votre tableau de bord est en français, les libellés sont traduits.

Dans tout ce guide, remplacez `mondomaine.ch` par votre domaine et `monequipe` par votre nom d'équipe Zero Trust.

---

## 1. Créer l'application Access (avant le tunnel)

Cloudflare recommande de créer l'application Access **avant** de publier le nom d'hôte : sinon, pendant quelques minutes, `fit.mondomaine.ch` serait joignable sans filtrage (l'application FitWebApp refuserait quand même les requêtes sans jeton Access si `CF_ACCESS_*` est déjà renseigné).

### 1.1 Méthode de connexion Access

1. Tableau de bord Cloudflare → **Zero Trust** → **Integrations** → **Identity providers**.
2. **Add new identity provider** → **One-time PIN** (code à usage unique envoyé par e-mail, valable 10 minutes). C'est la méthode la plus simple et elle fonctionne bien dans la PWA iPhone.
3. Facultatif : ajoutez aussi **Google** ou **Apple** si vous préférez (chacun demande de créer des identifiants OAuth chez Google/Apple, voir la documentation Cloudflare de chaque fournisseur).

### 1.2 Domaine d'équipe (→ `CF_ACCESS_TEAM_DOMAIN`)

**Zero Trust** → **Settings** : notez le **Team domain**, de la forme `monequipe.cloudflareaccess.com`. C'est la valeur de `CF_ACCESS_TEAM_DOMAIN` (sans `https://`).

### 1.3 Stratégie « Autoriser » (Allow)

1. **Zero Trust** → **Access controls** → **Policies** → **Add a policy**.
2. **Policy name** : `FitWebApp – utilisateurs autorisés`.
3. **Action** : **Allow**.
4. **Session duration** : **1 month** (voir § 1.5).
5. **Add include** → sélecteur **Emails** → saisissez **une à une** les adresses autorisées (la vôtre et celles des personnes que vous inviterez). N'utilisez pas *Emails ending in* (`@gmail.com` autoriserait tout le monde) ni *Everyone*.
6. **Save**.

Pour ajouter une personne plus tard : modifiez cette stratégie (ajout de son e-mail) **et** créez-lui une invitation dans FitWebApp (*Profil › Administration*). Les deux sont nécessaires.

### 1.4 Application « Self-hosted »

1. **Zero Trust** → **Access controls** → **Applications** → **Create new application** → **Self-hosted and private**.
2. **Application name** : `FitWebApp`.
3. **Add public hostname** : **Subdomain** `fit`, **Domain** `mondomaine.ch`, **Path** vide (protège tout le site).
4. **Access policies** : **Select existing policies** → cochez `FitWebApp – utilisateurs autorisés`.
5. **Login methods** : cochez uniquement la ou les méthodes du § 1.1. Avec une seule méthode, activez **Apply instant authentication** (l'écran de choix du fournisseur est sauté).
6. **Session Duration** : **1 month** (valeur maximale ; voir § 1.5).
7. Onglet **Advanced settings** (ou *Additional settings*) → **Cookie settings** :
   - **SameSite attribute** : **Lax** (pas *Strict* : boucle de redirections possible) ;
   - **HTTP Only** : activé (le JavaScript de l'application n'a pas besoin de lire le cookie Access) ;
   - **Enable Binding Cookie** : activé (un cookie `CF_Authorization` volé ne peut pas être réutilisé ailleurs ; incompatible avec Zaraz et Google tag gateway, à laisser désactivés sur la zone).
8. Ne configurez **pas** de CORS (FitWebApp n'en a pas besoin).
9. **Create** (ou **Save**).

> **Ne créez jamais de stratégie *Bypass* sur tout le site** (ni d'*Everyone*) : cela retirerait la première couche de protection. Seule exception éventuelle, limitée aux icônes de la PWA : § 4.2.

### 1.5 Durée de session et reconnexions

Deux durées comptent : la **session globale** (connexion au fournisseur d'identité) et la **session de l'application** (cookie sur `fit.mondomaine.ch`). Quand la seconde expire, Access en délivre une nouvelle sans rien demander tant que la première est valide.

- **Zero Trust** → **Access controls** → **Access settings** → **Set your global session duration** → **Edit** → **1 month**.
- Session de l'application et de la stratégie : **1 month** (étapes 1.3 et 1.4).

Vous ressaisirez donc un code Access environ une fois par mois et par appareil. La sécurité ne repose pas sur cette durée : chaque ouverture de l'app exige ensuite votre compte FitWebApp (sessions de 30 jours d'inactivité / 90 jours au maximum, révocables).

### 1.6 Tag AUD (→ `CF_ACCESS_AUD`)

**Zero Trust** → **Access controls** → **Applications** → `FitWebApp` → **Edit** → onglet **Additional settings** (ou *Overview*) → copiez **Application Audience (AUD) Tag** (64 caractères hexadécimaux). C'est la valeur de `CF_ACCESS_AUD`. Elle ne change jamais, sauf si vous supprimez et recréez l'application Access.

---

## 2. Créer le tunnel

1. Tableau de bord Cloudflare → **Networking** → **Tunnels** (selon la version : *Zero Trust › Networks › Connectors › Cloudflare Tunnels*) → **Create a tunnel**.
2. Type de connecteur : **Cloudflared**. Nom : `nas-fitwebapp` → **Create Tunnel** (ou *Save tunnel*).
3. Écran d'installation : choisissez l'environnement **Docker**. La commande affichée ressemble à :

   ```
   docker run cloudflare/cloudflared:latest tunnel --no-autoupdate run --token eyJhIjoi…
   ```

   **N'exécutez pas cette commande.** Copiez uniquement la longue valeur qui suit `--token` (elle commence par `eyJ`) : c'est le **jeton du tunnel**, un secret qui permet à quiconque le possède de faire passer son propre serveur pour le vôtre.
4. Collez-la dans `tunnel.env` sur le NAS (copie de `tunnel.env.example` : `TUNNEL_TOKEN=eyJ…`, voir § 3), puis démarrez le projet (§ 3). Revenez sur cet écran : le connecteur doit apparaître **Connected** / **Healthy**. Sélectionnez **Continue** (ou *Next*).
5. Route publique (onglet **Routes** → **Add route** → **Published application**, ou écran *Public Hostnames* selon la version) :
   - **Subdomain** : `fit` ; **Domain** : `mondomaine.ch` ; **Path** : vide ;
   - **Service** : type **HTTP**, URL **`fitwebapp:3000`** (soit `http://fitwebapp:3000`) : c'est le nom du service Docker, résolu sur le réseau interne `fitwebapp_net`. Pas `localhost` : à l'intérieur du conteneur `cloudflared`, `localhost` désigne `cloudflared` lui-même.
   - **Add route** / **Save**. Cloudflare crée automatiquement l'enregistrement DNS `fit.mondomaine.ch`.
6. Facultatif, défense supplémentaire : dans les réglages de la route → **Additional application settings** → **Access** → activez **Protect with Access** et indiquez le même tag AUD. `cloudflared` refusera alors lui aussi toute requête sans jeton Access valide (en plus de FitWebApp). Incompatible avec l'exception *Bypass* du § 4.2.

Le jeton peut être réaffiché plus tard : **Networking › Tunnels** → votre tunnel → **Edit** / **Configure** → commande d'installation. Si vous pensez qu'il a fuité, régénérez-le (option de renouvellement du jeton si elle est proposée, sinon supprimez et recréez le tunnel avec sa route), mettez à jour `.env` et reconstruisez le projet.

---

## 3. Variables `.env` et démarrage

Dans `/volume1/docker/fitwebapp/.env` (voir [`.env.example`](../.env.example) et README § 6) :

| Variable | Valeur | Où la trouver |
|---|---|---|
| `TUNNEL_TOKEN` | `eyJ…` | § 2, étape 3 (utilisée par le conteneur `cloudflared` uniquement) |
| `PUBLIC_URL` | `https://fit.mondomaine.ch` | Nom d'hôte public du § 2, étape 5, **sans** `/` final |
| `CF_ACCESS_TEAM_DOMAIN` | `monequipe.cloudflareaccess.com` | § 1.2 |
| `CF_ACCESS_AUD` | 64 caractères hexadécimaux | § 1.6 |
| `APP_ENCRYPTION_KEY` | résultat de `openssl rand -base64 32` | à générer une fois sur le NAS (README § 5.5) |
| `EXTRA_ORIGINS` | facultatif, par ex. `https://nas.tailxxxx.ts.net` | uniquement si vous gardez l'accès Tailscale de secours (§ 6) |
| `TRUSTED_PROXIES` | ne pas définir | imposé par `docker-compose.yml` : `172.30.97.2/32`, adresse fixe de `cloudflared` sur `fitwebapp_net` (`172.30.97.0/24`). Défaut du serveur hors Compose : boucle locale seulement |

Puis : **Container Manager › Projet › fitwebapp › Action › Construire** (ou `cd /volume1/docker/fitwebapp && sudo docker compose up -d` en SSH). Le conteneur `fitwebapp-cloudflared` ne démarre qu'une fois `fitwebapp` **sain** (*healthy*). Si le fichier `tunnel.env` est absent, Compose refuse de démarrer ; s'il est vide, le conteneur `cloudflared` s'arrête en erreur.

> **Ne changez pas `PUBLIC_URL` à la légère** : les passkeys (Face ID) sont liées à ce nom d'hôte. Après un changement de domaine, chacun se connecte avec mot de passe + code TOTP et enregistre une nouvelle passkey.

---

## 4. L'application sur iPhone (PWA)

### 4.1 Première ouverture

1. Dans **Safari**, ouvrez `https://fit.mondomaine.ch` : la page Cloudflare Access s'affiche. Saisissez votre e-mail, puis le code reçu.
2. La page de connexion de FitWebApp apparaît : connectez-vous (ou acceptez votre invitation, README § 8).
3. **Partager** → **Sur l'écran d'accueil** → **Ajouter**.
4. Ouvrez l'app depuis l'icône : l'app installée **ne partage pas les cookies de Safari**. La page Access s'affiche donc **une fois de plus, dans l'app** : saisissez à nouveau e-mail et code (basculez vers Mail pour lire le code, puis revenez). Ensuite, plus de page Access pendant la durée de session (§ 1.5).

Avec Google ou Apple comme méthode Access, la connexion depuis l'app installée peut ouvrir une fenêtre séparée ; si elle ne revient pas correctement dans l'app, préférez le code à usage unique par e-mail.

### 4.2 Icône de l'écran d'accueil (compromis facultatif)

Lors de l'ajout à l'écran d'accueil, iOS télécharge `manifest.webmanifest` et `apple-touch-icon.png`, normalement avec les cookies de la page, donc sans problème. Si l'icône installée est **une capture d'écran grise ou générique** au lieu du logo FitWebApp, c'est qu'iOS a reçu la page Access à la place de l'icône. Solution, **seulement dans ce cas** :

1. **Access controls › Applications** → **Create new application** → **Self-hosted and private**, nom `FitWebApp – icônes publiques`.
2. Ajoutez **trois noms d'hôte publics** sur `fit.mondomaine.ch` avec les chemins : `manifest.webmanifest`, `apple-touch-icon.png` et `pwa-*.png`.
3. Stratégie : **Action Bypass**, **Include** → **Everyone**. La règle la plus précise l'emporte : seuls ces fichiers deviennent publics, le reste du site reste protégé.

**Compromis** : ces fichiers ne contiennent aucune donnée personnelle (nom de l'app, couleurs, icônes), mais ils révèlent à quiconque connaît l'adresse qu'une instance FitWebApp tourne derrière, et les requêtes *Bypass* ne sont pas journalisées par Access.

> **À vérifier avant d'activer cette exception** : FitWebApp vérifie lui-même le jeton Access sur **chaque** requête (seul `/api/health` depuis le conteneur est exempté). Une requête passée en *Bypass* sans cookie Access recevrait donc un 403 de l'application, et l'exception serait sans effet, à moins que le serveur n'exempte explicitement ces trois fichiers statiques. Elle est aussi incompatible avec l'option *Protect with Access* du tunnel (§ 2, étape 6). Tant que l'icône s'affiche correctement, ne créez pas cette exception.

### 4.3 Notifications

Les notifications Web Push partent **du NAS vers les serveurs d'Apple** (`*.push.apple.com`), qui les livrent à l'iPhone : elles ne passent pas par `fit.mondomaine.ch` et ne sont **pas concernées par Access**. Seules l'inscription (activation dans l'app) et l'ouverture de l'app au toucher d'une notification passent par Access, comme le reste de l'app.

---

## 5. Sécurité de la zone `mondomaine.ch`

Tableau de bord Cloudflare → sélectionnez le domaine.

### 5.1 TLS

**SSL/TLS** → **Edge Certificates** :

- **Always Use HTTPS** : activé.
- **Minimum TLS Version** : **TLS 1.2**.
- **TLS 1.3** : activé.
- **HTTP Strict Transport Security (HSTS)** → **Enable HSTS** → **I understand** → **Next** : *Max Age* **6 months** (ou 12), *Apply HSTS policy to subdomains* **uniquement si tous vos sous-domaines sont en HTTPS**, *Preload* **désactivé** (difficile à annuler), *No-Sniff* activé. FitWebApp envoie aussi son propre en-tête HSTS.

Le mode de chiffrement **SSL/TLS › Overview** (*Flexible*, *Full*, *Full (strict)*) ne s'applique **pas** au trafic du tunnel : le lien Cloudflare ↔ `cloudflared` est chiffré par le tunnel lui-même, et `cloudflared` joint l'app en HTTP sur le réseau Docker interne. Laissez **Full (strict)** si d'autres sous-domaines l'utilisent.

### 5.2 Limitation de débit sur l'authentification

**Security** → **Security rules** → **Create rule** → **Rate limiting rules** :

- **Rule name** : `FitWebApp – authentification`.
- **If incoming requests match** → **Edit expression** :

  ```
  (http.host eq "fit.mondomaine.ch" and (starts_with(http.request.uri.path, "/api/auth/") or starts_with(http.request.uri.path, "/api/invitations/")))
  ```

  (Sur le plan gratuit, seul le champ *URI Path* est disponible : utilisez alors seulement les deux conditions `starts_with(http.request.uri.path, …)`.)
- **With the same characteristics** : **IP**.
- **When rate exceeds** et **Duration**, selon le plan de la zone :

  | Plan de la zone | Seuil | Période | Action | Durée du blocage |
  |---|---|---|---|---|
  | **Pro** ou plus | 20 requêtes | 1 minute | **Block** | 10 minutes |
  | **Free** (1 seule règle, période et blocage fixés à 10 s) | 8 requêtes | 10 secondes | **Block** | 10 secondes |

- **Deploy**.

L'abonnement Zero Trust ne change pas le plan de la zone (Free, Pro…) : vérifiez-le dans **Overview** du domaine. Cette règle complète la limitation interne de FitWebApp (5 échecs / 15 min par IP, délai progressif par compte, plafond global), elle ne la remplace pas.

### 5.3 Bot Fight Mode

**Security** → **Settings** → **Bot traffic** → **Bot fight mode**. Il peut présenter des défis JavaScript aux requêtes de fond de la PWA (service worker, appels `/api` en arrière-plan) que l'app ne peut pas résoudre, et ses règles ne peuvent pas être ajustées par chemin. **Laissez-le désactivé** ; si vous l'activez, testez l'app installée (ouverture à froid, hors ligne puis retour réseau, notifications) et désactivez-le au moindre problème. Access filtre déjà tout visiteur non autorisé.

### 5.4 Géoblocage (facultatif)

**Security** → **Security rules** → **Create rule** → **Custom rules** :

- **Rule name** : `FitWebApp – pays autorisés`.
- Expression :

  ```
  (http.host eq "fit.mondomaine.ch" and not ip.src.country in {"CH" "FR" "DE" "IT" "AT" "LI"})
  ```

- **Action** : **Block** → **Deploy**.

Inconvénient : en voyage hors de ces pays, l'app sera inaccessible (ajoutez temporairement le pays, ou utilisez l'accès Tailscale de secours, § 6). Les notifications continuent d'arriver (elles ne passent pas par ce nom d'hôte).

---

## 6. Tailscale : accès de secours facultatif

Tailscale n'est plus nécessaire. Vous pouvez le garder comme **accès de secours** (panne Cloudflare, problème Access) :

1. Dans `docker-compose.yml`, décommentez `ports:` et `- "127.0.0.1:3000:3000"` sous le service `fitwebapp` (port lié au NAS lui-même uniquement).
2. Sur le NAS : `sudo tailscale serve --bg --https=443 http://127.0.0.1:3000` (README § 7).
3. Dans `.env` : `EXTRA_ORIGINS=https://nas.tailxxxx.ts.net` (votre adresse Tailscale).
4. Reconstruisez le projet.

Par cet accès, les requêtes arrivent par la passerelle Docker (`172.30.97.1`), qui n'est pas un proxy de confiance : tous les appareils Tailscale partagent donc la même adresse pour la limitation des tentatives (comportement voulu, rien à régler).

Limites : **les passkeys ne fonctionnent pas** sur cette adresse (elles sont liées à `PUBLIC_URL`) : connexion par mot de passe + code TOTP uniquement. Et si `CF_ACCESS_TEAM_DOMAIN`/`CF_ACCESS_AUD` sont définis, les requêtes arrivant par Tailscale ne portent pas de jeton Access : vérifiez auprès de la version installée si cet accès est accepté (sinon, videz temporairement ces deux variables le temps du dépannage, puis remettez-les).

---

## 7. Vérifications

Depuis un ordinateur **hors** de votre session Access (ou en navigation privée) :

```bash
# 1. Sans cookie Access : redirection vers la page de connexion Access (302 vers …cloudflareaccess.com)
curl -sI https://fit.mondomaine.ch/ | grep -iE '^(HTTP|location)'
#   HTTP/2 302
#   location: https://monequipe.cloudflareaccess.com/cdn-cgi/access/login/fit.mondomaine.ch?...

# 2. L'API n'est pas joignable non plus sans Access
curl -sI https://fit.mondomaine.ch/api/health | head -1      # 302 (ou 401/403), jamais 200

# 3. Aucun port ouvert sur le NAS (depuis un autre appareil du réseau local)
curl -s --max-time 3 http://IP-DU-NAS:3000/ || echo "fermé : OK"
```

Sur le NAS, en SSH :

```bash
# 4. Santé de l'application (depuis le conteneur lui-même, seul cas exempté du contrôle Access)
sudo docker exec fitwebapp node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>r.text()).then(console.log)"
#   {"ok":true,"version":"…",...}

# 5. État des conteneurs : fitwebapp et fitwebapp-cloudflared « healthy »
sudo docker ps --format 'table {{.Names}}\t{{.Status}}'

# 6. Journal du tunnel : « Registered tunnel connection » (4 connexions)
sudo docker logs --tail 30 fitwebapp-cloudflared
```

Puis dans Safari (iPhone) : `https://fit.mondomaine.ch` → page Access → code → page de connexion FitWebApp. Dans **Networking › Tunnels**, le tunnel est **Healthy** ; les journaux d'authentification Access de Zero Trust (*Logs › Access*) listent vos connexions.

Si l'app répond « Accès refusé » (403) **après** la page Access : `CF_ACCESS_AUD` ou `CF_ACCESS_TEAM_DOMAIN` ne correspond pas à l'application Access (journal du conteneur `fitwebapp` : refus Access).

---

## 8. Mises à jour de `cloudflared`

Le service `cloudflared` utilise une **version épinglée** (`cloudflare/cloudflared:2026.11.2`) : reproductible, et une nouvelle version ne peut pas casser l'accès à votre insu. Watchtower le surveille (étiquette), mais un tag de version ne change pas : il ne sera remplacé que si Cloudflare republie ce même tag.

Pour mettre à jour (Dependabot ouvre une pull request dans le dépôt quand une version sort) : remplacez le tag dans `docker-compose.yml` sur le NAS, puis **Projet › fitwebapp › Action › Construire**. Cloudflare ne prend en charge les versions de `cloudflared` que pendant environ un an : mettez à jour au moins quelques fois par an.

---

## 9. Récapitulatif des réglages

| Où | Réglage | Valeur |
|---|---|---|
| Zero Trust › Integrations › Identity providers | Méthode | One-time PIN (et/ou Google, Apple) |
| Zero Trust › Access controls › Policies | Stratégie | Allow, Include › Emails : liste explicite, session 1 mois |
| Zero Trust › Access controls › Applications | Application | Self-hosted, `fit.mondomaine.ch`, chemin vide |
| | Cookies | SameSite Lax, HTTP Only, Binding Cookie |
| | Bypass | **aucun** (sauf icônes, § 4.2, si nécessaire) |
| Zero Trust › Access controls › Access settings | Session globale | 1 mois |
| Networking › Tunnels | Route | `fit.mondomaine.ch` → `http://fitwebapp:3000` |
| SSL/TLS › Edge Certificates | HTTPS | Always Use HTTPS, TLS ≥ 1.2, HSTS sans preload |
| Security › Security rules | Limitation | `/api/auth/*`, `/api/invitations/*` par IP |
| Security › Settings | Bot Fight Mode | désactivé (ou testé) |
| Security › Security rules | Géoblocage | facultatif |
| `tunnel.env` | | `TUNNEL_TOKEN` |
| `.env` | | `PUBLIC_URL`, `CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_AUD`, `APP_ENCRYPTION_KEY` |
