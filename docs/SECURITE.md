# Sécurité — comptes multi-utilisateurs et exposition Internet

Phases 7 (comptes) et 8 (Cloudflare). Ce document est **normatif** : tout écart doit être justifié dans `docs/DECISIONS.md`.

Choix de l'utilisateur (2026-12-01) : inscription **sur invitation uniquement** ; exposition par **Cloudflare Tunnel + Cloudflare Access** ; connexion par **passkey** (Face ID / Touch ID) avec **mot de passe + TOTP** en secours ; **aucun e-mail** (récupération par codes de secours et par l'admin).

## 1. Modèle de menace

| Menace | Contre-mesure principale |
|---|---|
| Accès Internet par un inconnu | Cloudflare Access (liste d'e-mails autorisés) **et** vérification du JWT Access par le backend **et** connexion à l'app |
| Port du NAS exposé | Aucun port publié : `cloudflared` joint l'app sur un réseau Docker interne ; Tailscale reste optionnel |
| Vol / devinette de mot de passe | Passkeys ; scrypt (N=2^17) ; politique NIST (≥ 12 caractères, liste de mots de passe courants) ; 2FA obligatoire ; limitation par IP, par compte et globale |
| Vol de session | Jeton opaque 256 bits haché en base, cookie `__Host-` httpOnly Secure SameSite=Lax, rotation à la connexion, expiration d'inactivité + absolue, révocation |
| CSRF | SameSite + vérification `Origin`/`Sec-Fetch-Site` + en-tête `X-FW-Requested-With` obligatoire sur toute méthode non sûre |
| Un utilisateur lit/modifie les données d'un autre (IDOR) | `user_id` sur toutes les données ; **chaque requête SQL filtrée par `user_id`** ; 404 (jamais 403) sur la ressource d'autrui ; suite de tests à deux comptes sur toutes les routes |
| Élévation de privilège | Rôle stocké en base uniquement (jamais lu depuis la requête) ; `role` absent de tous les schémas d'entrée utilisateur ; routes `/api/admin/*` protégées par un garde serveur ; tests |
| Empoisonnement des données partagées | Catalogue (base suisse, cache OFF, exercices, programmes tout faits) en lecture seule pour les utilisateurs ; modifier un produit OFF crée une **copie personnelle** |
| Abus de l'API Claude (coût) | Quota quotidien par utilisateur (configurable par l'admin), journal `ai_usage` par utilisateur |
| IA piégée (instructions cachées dans une photo / un texte) | Pas d'outils, sortie structurée validée par zod, valeurs bornées, aucune donnée sensible dans le prompt, consigne d'ignorer tout texte présent dans l'image ; les sorties IA ne sont jamais interprétées comme HTML |
| XSS (« script dans le pseudo ») | React échappe tout ; `dangerouslySetInnerHTML` interdit (test) ; CSP stricte sans `unsafe-inline` ; validation des noms (lettres, chiffres, espaces, `-_.'`) |
| Injection SQL | Requêtes paramétrées uniquement ; FTS5 échappé ; test |
| Faux fichier | Type vérifié par signature binaire, taille bornée, jamais servi tel quel |
| `.env` / secrets dans Git | `.gitignore`, scan de secrets (gitleaks) en CI et en pré-commit documenté ; secrets uniquement dans `.env` du NAS |
| Dépendances vulnérables | `npm audit --audit-level=high` en CI, Dependabot |
| Fuite d'informations | Messages d'erreur génériques (pas d'énumération de comptes : même réponse et même durée pour un compte inexistant), pas de pile en production, journal d'audit sans secrets |

Correspondance avec la liste « 14/14 » : `/admin` → garde serveur + tests ; ID dans l'URL → scoping `user_id` ; clé d'API → uniquement côté serveur ; prix / quantité -1 / faux paiement / code promo → sans objet (pas de paiement) mais toutes les quantités sont bornées (> 0) par zod ; rôle admin → non modifiable par l'utilisateur ; code de connexion → TOTP anti-rejeu + limitation ; IA piégée → ci-dessus ; script pseudo → XSS ; faux fichier ; `.env` dans Git ; injection SQL.

## 2. Comptes et rôles

- Table `users` : `id`, `username` (unique, insensible à la casse, 3–32 caractères `[a-z0-9._-]`), `display_name` (1–40), `role` (`admin` | `user`), `password_hash` (nullable si passkeys seules), `totp_secret_enc` (AES-256-GCM, nullable), `totp_last_step` (anti-rejeu), `access_email` (optionnel, liaison Cloudflare Access), `ai_daily_limit` (nullable = valeur par défaut), `status` (`pending` | `active` | `disabled`), `created_at`, `updated_at`, `last_login_at`.
- **Premier administrateur** : au démarrage, s'il n'existe aucun admin actif, le serveur crée une invitation admin à usage unique (valable 1 h, régénérée à chaque démarrage) et **l'affiche uniquement dans les journaux du conteneur**. Sur une installation existante, cette invitation « réclame » l'utilisateur n° 1 auquel toutes les données mono-utilisateur existantes ont été rattachées par la migration. Commande de secours : `docker exec fitwebapp node dist/cli.js invite --role admin`.
- **Invitations** : créées par un admin (rôle, nom suggéré facultatif, e-mail Access facultatif), jeton aléatoire 256 bits haché, usage unique, expiration (24 h par défaut, max 7 j), révocables. Lien `https://<domaine>/invitation#<jeton>` (fragment : jamais envoyé dans les journaux ni dans le `Referer`).
- **Acceptation** : choix du nom d'utilisateur + mot de passe (ou passkey seule), puis **2FA obligatoire avant tout accès** : soit une passkey, soit TOTP. Affichage unique de **10 codes de secours**.
- **Admin** : liste des comptes (sans accès aux données nutrition/entraînement d'autrui), invitations, désactivation/réactivation, réinitialisation (lien de réinitialisation à usage unique 24 h ; **sans** l'option « retirer la 2FA et les passkeys » : nouveau mot de passe obligatoire, sessions révoquées, **aucune session ouverte**, connexion normale ensuite avec la 2FA existante ; **avec** l'option, pour un appareil perdu : session restreinte puis configuration d'une nouvelle 2FA), changement de rôle (un admin ne peut pas se rétrograder s'il est le dernier), quota IA, journal d'audit. Toute action admin exige une **réauthentification récente**.
- **Suppression de compte** (par l'utilisateur, avec réauthentification, ou par l'admin) : suppression en cascade de toutes ses données. **Export** JSON de ses données.

## 3. Authentification

- **Passkeys (WebAuthn)** via `@simplewebauthn/server` / `@simplewebauthn/browser` : RP ID = nom d'hôte de `PUBLIC_URL`, origines autorisées = `PUBLIC_URL` (+ `EXTRA_ORIGINS`), `userVerification: 'required'`, identifiants découvrables (connexion sans nom d'utilisateur), défis à usage unique stockés côté serveur (5 min). Table `passkeys` (id de credential, clé publique, compteur, transports, nom, created_at, last_used_at). Un utilisateur peut en avoir plusieurs, les renommer, les supprimer (pas la dernière méthode 2FA).
- **Mot de passe** : `crypto.scrypt` (N=2^17, r=8, p=1, sel 16 octets, sortie 64 octets, format `scrypt$N$r$p$sel$hash`), au plus 2 calculs simultanés. Politique : 12 à 128 caractères, refus des 10 000 mots de passe les plus courants (liste embarquée) et des mots de passe contenant le nom d'utilisateur. Pas de règle de composition.
- **TOTP** (RFC 6238, SHA-1, 6 chiffres, 30 s, fenêtre ±1) implémenté avec `node:crypto` ; secret chiffré AES-256-GCM avec `APP_ENCRYPTION_KEY` (32 octets base64, **obligatoire** dès que des comptes existent) ; **anti-rejeu** (`totp_last_step`) ; QR code généré côté client (bibliothèque `qrcode`), jamais d'image externe.
- **Codes de secours** : 10 codes `XXXX-XXXX` (base32, 40 bits), hachés (SHA-256 + poivre dérivé de `APP_ENCRYPTION_KEY`), usage unique ; régénérables (réauthentification).
- **Flux de connexion** : (a) passkey → session ; ou (b) nom d'utilisateur + mot de passe → si 2FA TOTP : ticket intermédiaire (5 min, haché, lié à l'IP) → code TOTP ou code de secours → session. Un compte avec mot de passe sans aucune 2FA ne peut faire qu'une chose : configurer sa 2FA (session « restreinte »).
- **Anti-énumération** : nom inconnu → calcul scrypt factice, même message (« Identifiants incorrects »), même délai.
- **Limitation** : 5 échecs / 15 min par IP ; par compte : délai progressif (1 s, 2 s, 4 s… max 15 min) après 5 échecs ; plafond global 50 échecs / 15 min ; même logique pour le TOTP. Persistée en base (table `auth_failures`), plus en mémoire.
- **Sessions** : jeton 256 bits, haché SHA-256 en base (`auth_sessions` + `user_id`, `created_at`, `last_seen_at`, `expires_at`, `idle_expires_at`, `ip`, `user_agent`, `auth_method`, `reauth_at`, `restricted`). Inactivité 30 jours, absolue 90 jours, rotation à chaque connexion et élévation. Cookie `__Host-fw_session` (Secure, httpOnly, SameSite=Lax, Path=/) ; en développement HTTP seulement : `fw_session`. Liste et révocation des sessions par l'utilisateur ; toutes révoquées au changement de mot de passe (sauf la courante), à la désactivation et à la réinitialisation.
- **Réauthentification** (« mode sensible », 10 min) : passkey ou mot de passe + TOTP ; requise pour : mot de passe, 2FA, passkeys, codes de secours, export, suppression, toutes les routes admin.

## 4. Défenses transverses

- **Cloudflare Access** : si `CF_ACCESS_TEAM_DOMAIN` et `CF_ACCESS_AUD` sont définis, **chaque requête** (sauf `/api/health` venant de 127.0.0.1 pour le healthcheck) doit porter un en-tête `Cf-Access-Jwt-Assertion` valide (RS256, clés JWKS `https://<team>.cloudflareaccess.com/cdn-cgi/access/certs` mises en cache, `aud`, `iss`, `exp`, horloge ±60 s) — bibliothèque `jose`. Sinon 403. Si l'utilisateur de l'app a un `access_email`, il doit correspondre à l'e-mail du JWT (sinon session refusée). En production (`NODE_ENV=production`) sans configuration Access, un avertissement est journalisé au démarrage.
- **IP cliente** : `CF-Connecting-IP` n'est cru que si la connexion vient d'un proxy de confiance (`TRUSTED_PROXIES`, défaut : `127.0.0.1/32,::1/128` seulement ; en production `docker-compose.yml` fixe l'adresse de `cloudflared` à `172.30.97.2` sur le réseau `fitwebapp_net` en `172.30.97.0/24` et impose `TRUSTED_PROXIES=172.30.97.2/32`) ; sinon IP de la socket. Le réseau local n'est jamais cru : un appareil du LAN ne peut pas falsifier son adresse pour contourner la limitation.
- **CSRF** : pour POST/PUT/PATCH/DELETE : en-tête `X-FW-Requested-With: fitwebapp` obligatoire ; `Origin` (s'il est présent) ∈ origines autorisées ; `Sec-Fetch-Site` ∉ {`cross-site`}. Pas de CORS.
- **En-têtes** : CSP stricte existante, HSTS (`max-age=31536000; includeSubDomains`) quand la requête est en HTTPS, `Permissions-Policy` autorisant `publickey-credentials-get=(self), publickey-credentials-create=(self), camera=(self)`, `Cache-Control: no-store` sur toutes les réponses `/api/*`.
- **Service worker** : vide ses caches de données (`api-*`) à la déconnexion et au changement d'utilisateur ; le cache `/api/exercises*` ne contient que le catalogue public (les routes `last`/`progress` personnelles en sont exclues).
- **Journal d'audit** (`audit_log`) : connexions (réussies/échouées, méthode), déconnexions, changements de mot de passe/2FA/passkeys/codes, invitations, actions admin, désactivations, réinitialisations, dépassements de quota, refus Access. Jamais de secrets. Visible par l'admin (tout) et par l'utilisateur (ses événements). Rétention 365 jours.
- **Quota IA** : `AI_DAILY_LIMIT` (défaut 40 appels/jour/utilisateur), surcharge par utilisateur ; 429 `AI_QUOTA` explicite.
- **Isolation des données** : colonne `user_id NOT NULL` (FK `ON DELETE CASCADE`) sur toutes les tables de données personnelles ; catalogue partagé (`foods` source swiss/off avec `user_id NULL`, exercices non `custom`, programmes `builtin`) en lecture seule ; préférences par utilisateur sur le catalogue (favoris, compteurs d'usage, programme actif, rotation) dans des tables de liaison par utilisateur.

## 5. Tests de sécurité obligatoires

1. Matrice IDOR : deux comptes A et B ; pour **chaque** route acceptant un identifiant, B reçoit 404 sur les ressources de A (lecture, modification, suppression), et les listes de B ne contiennent jamais de données de A. Test automatique qui échoue si une nouvelle route à paramètre n'est pas couverte.
2. Rôles : un `user` reçoit 404 sur toutes les routes `/api/admin/*` ; aucun schéma d'entrée n'accepte `role`/`user_id`/`status` ; l'élévation par champ supplémentaire est ignorée (zod `.strict()`).
3. CSRF : requête sans en-tête ou avec `Origin` étranger → 403.
4. Access : sans JWT / JWT mal signé / mauvais `aud` / expiré → 403 (JWKS simulé).
5. Authentification : anti-énumération (même message), limitation par IP/compte/globale, rejeu TOTP refusé, code de secours à usage unique, invitation à usage unique et expirée, ticket TOTP expiré, session restreinte sans 2FA, rotation des sessions, révocation.
6. XSS : un `display_name` contenant `<script>` est rejeté ; recherche d'aliment avec balises → rendu échappé (E2E) ; aucune occurrence de `dangerouslySetInnerHTML`.
7. Fichiers, SQL, quotas IA, IA piégée (réponse IA contenant du HTML ou des valeurs aberrantes → rejet/bornage).
8. E2E Chromium avec authentificateur WebAuthn virtuel : invitation → création de compte → passkey → déconnexion → connexion par passkey ; mot de passe + TOTP ; deux utilisateurs isolés.
