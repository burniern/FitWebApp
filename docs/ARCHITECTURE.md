# Architecture — FitWebApp

> Depuis la phase 7, l'application est **multi-utilisateurs** (invitation) et exposée sur Internet par Cloudflare Tunnel + Access. La sécurité est spécifiée dans `docs/SECURITE.md` (normatif).

Application web progressive (PWA) de suivi **fitness + nutrition**, multi-utilisateurs sur invitation (depuis la phase 7, voir `docs/SECURITE.md`), hébergée sur un NAS Synology (Docker), exposée par Cloudflare Tunnel + Access et utilisée sur iPhone.

## 1. Vue d'ensemble

```
iPhone (PWA plein écran, Safari)
   │  HTTPS (certificat Tailscale, *.ts.net)
   ▼
tailscale serve (sur le NAS)  ──►  http://127.0.0.1:3000
                                     │
                         ┌───────────┴────────────┐
                         │ conteneur « fitwebapp »│
                         │  Fastify (Node 24)     │
                         │   ├─ /api/*  JSON      │
                         │   ├─ /media/* images   │
                         │   └─ /*  frontend SPA  │
                         │  SQLite (node:sqlite)  │
                         │  Planificateur push    │
                         └───────────┬────────────┘
                                     │ volume /data
                     fitwebapp.db, exercises/ (images), cache
Services externes (depuis le NAS) : API Anthropic, Open Food Facts, GitHub (images d'exercices au 1er démarrage), Apple Push (Web Push).
Conteneur « watchtower » (nickfedor/watchtower) : met à jour l'image depuis GHCR.
```

## 2. Pile technique

| Couche | Choix |
|---|---|
| Runtime | Node.js 24 LTS (image `node:24-bookworm-slim`), TypeScript strict |
| Backend | Fastify 5, `@fastify/cookie`, `@fastify/static`, `@fastify/multipart`, `zod` (validation), `web-push`, `@anthropic-ai/sdk` |
| Base de données | SQLite via le module intégré `node:sqlite` (`DatabaseSync`), WAL, FTS5 pour la recherche d'aliments/exercices. Aucune dépendance native → build multi-arch simple |
| Build backend | `esbuild` (bundle unique `server/dist/index.js`) ; dev avec `tsx watch` |
| Frontend | React 18 + TypeScript + Vite 6, `react-router-dom` 7, `@tanstack/react-query` 5, Tailwind CSS 3.4, `vite-plugin-pwa` (stratégie `injectManifest`, service worker maison), `recharts` (graphiques), `@zxing/browser` (codes-barres), `idb-keyval` (stockage local hors ligne) |
| Tests | Vitest (unitaires + intégration backend via `fastify.inject`, base SQLite en mémoire), Playwright (E2E, appareil « iPhone 14 », WebKit et Chromium) |
| CI/CD | GitHub Actions → tests → `docker buildx` (linux/amd64 + linux/arm64) → GHCR (privé) |
| Mises à jour NAS | `nickfedor/watchtower` (fork maintenu de Watchtower) |

## 3. Arborescence du dépôt

```
/
├─ CLAUDE.md                 règles et contexte pour les agents
├─ README.md                 guide d'installation (français)
├─ .env.example
├─ Dockerfile                build multi-étapes (web + server) → image finale
├─ docker-compose.yml        app + watchtower (Synology Container Manager)
├─ .github/workflows/ci.yml  tests + build + push GHCR
├─ docs/                     ARCHITECTURE, DECISIONS, PROGRESS
├─ shared/                   TypeScript pur, partagé front/back (types API + calculs)
│   ├─ types.ts              types des DTO de l'API (source de vérité du contrat)
│   ├─ nutrition.ts          Mifflin-St Jeor, TDEE, macros, mise à l'échelle des nutriments
│   ├─ training.ts           1RM Epley, volume, records
│   └─ *.test.ts
├─ server/                   package npm indépendant (backend)
│   ├─ src/
│   │   ├─ index.ts          point d'entrée (lit la config, migre, démarre)
│   │   ├─ app.ts            buildApp(opts) → instance Fastify (testable)
│   │   ├─ config.ts         lecture/validation des variables d'environnement
│   │   ├─ db/               connexion, migrations SQL numérotées, helpers
│   │   ├─ plugins/          auth, gestion d'erreurs
│   │   ├─ routes/           un fichier par domaine (auth, profile, body, foods, diary, ai, exercises, workouts, programs, push, reminders…)
│   │   ├─ services/         logique métier (openfoodfacts, claude, seed, scheduler, push…)
│   │   └─ seed/             données embarquées (aliments suisses, exercices, programmes)
│   ├─ test/                 tests Vitest d'intégration
│   └─ package.json
├─ web/                      package npm indépendant (frontend)
│   ├─ src/
│   │   ├─ main.tsx, App.tsx (routes), sw.ts (service worker)
│   │   ├─ api/              client fetch typé (+ hooks React Query)
│   │   ├─ components/       composants UI réutilisables
│   │   ├─ pages/            écrans
│   │   ├─ lib/              utilitaires (format fr-CH, compression d'image, stockage hors ligne…)
│   │   └─ styles.css
│   ├─ public/               icônes, apple-touch-icon, splash
│   └─ package.json
└─ e2e/                      tests Playwright (package indépendant)
```

`shared/` est importé par chemin relatif (`../../shared/…`) ; esbuild (server) et Vite (web) le bundlent. Il ne doit contenir **aucune dépendance**.

## 4. Configuration (variables d'environnement)

| Variable | Obligatoire | Défaut | Rôle |
|---|---|---|---|
| `APP_ENCRYPTION_KEY` | oui | — | 32 octets base64 (`openssl rand -base64 32`) : chiffrement AES-256-GCM des secrets TOTP, poivre des codes de secours. Ne plus la changer ensuite |
| `PUBLIC_URL` | oui en production | `http://localhost:3000` | origine publique sans `/` final : RP ID des passkeys, origine CSRF/WebAuthn autorisée, liens d'invitation et de réinitialisation |
| `EXTRA_ORIGINS` | non | — (en dev sans `PUBLIC_URL` : `http://localhost:5173`) | origines supplémentaires acceptées (accès de secours Tailscale : mot de passe + TOTP seulement) |
| `CF_ACCESS_TEAM_DOMAIN` / `CF_ACCESS_AUD` | non (**à laisser vides** depuis la phase 10) | — | vérification du JWT Cloudflare Access sur chaque requête ; incompatible avec l'inscription libre |
| `CF_ACCESS_EXEMPT_CIDRS` | non | — | sources dispensées du JWT Access (accès de secours) |
| `TRUSTED_PROXIES` | non | `127.0.0.1/32,::1/128` (Compose : `172.30.97.2/32`, adresse fixe de `cloudflared`) | proxys dont `CF-Connecting-IP` est cru |
| `AI_DAILY_LIMIT` | non | `40` | plafond quotidien de sécurité par utilisateur, toutes fonctions IA (surchargeable par l'admin) |
| `ANTHROPIC_API_KEY` | non | — | active les fonctions IA (photo, programmes) |
| `CLAUDE_MODEL_PHOTO` / `CLAUDE_MODEL_PROGRAM` | non | `claude-haiku-5-5` / `claude-sonnet-5-5` | modèle par fonction (`CLAUDE_MODEL` n'est plus lue) |
| `AI_MONTHLY_BUDGET_CHF` / `USD_CHF_RATE` / `AI_PRICES` | non | `30` / `0.9` / tarifs intégrés | budget IA mensuel initial et calcul du coût |
| `SIGNUP_MODE` / `SIGNUP_DAILY_LIMIT` | non | `invite_only` / `50` | mode d'inscription initial, plafond global d'inscriptions par 24 h |
| `LEGAL_VERSION` | non | `2026-12-02` | version des CGU (la changer redemande le consentement) |
| `RESEND_API_KEY` / `MAIL_FROM` | non | — | e-mails Resend ; absents : mode « e-mails désactivés » |
| `TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY` | non | — | anti-robots Cloudflare Turnstile (inscription, mot de passe oublié) |
| `DONATION_TWINT_URL` / `DONATION_PAYPAL_URL` / `DONATION_STRIPE_URL` | non | — | liens de dons initiaux |
| `STRIPE_PAYMENT_LINK_URL` / `STRIPE_WEBHOOK_SECRET` | non | — | phase 15 (`docs/DONS.md`) : Payment Link (prioritaire sur `DONATION_STRIPE_URL`) et secret `whsec_…` du webhook ; sans secret, `/api/webhooks/stripe` répond 404 |
| `SUPPORTER_MONTHS` / `EUR_CHF_RATE` | non | `3` / `0.95` | durée initiale du statut « Soutien » après un don (1–24 mois, réglable par le super admin), conversion EUR→CHF des statistiques |
| `BATCH_AUTO_SEARCH` | non | `false` | recherche automatique sur les sites de recettes (phase 10 : import par lien seul) |
| `PORT` | non | `3000` | |
| `DATA_DIR` | non | `/data` | base SQLite + images |
| `TZ` | non | `Europe/Zurich` | fuseau des rappels |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | non | générées et stockées en base | Web Push |
| `VAPID_SUBJECT` | non | `mailto:admin@example.invalid` | |
| `EXERCISE_IMAGES_URL` | non | dépôt free-exercise-db (raw GitHub) | source des images |
| `OFF_USER_AGENT` | non | `FitWebApp/1.0 (self-hosted)` | User-Agent Open Food Facts |
| `OFF_BASE_URL` | non | `https://world.openfoodfacts.org` | API produit Open Food Facts (tests / miroir) |
| `OFF_SEARCH_URL` | non | `https://search.openfoodfacts.org/search` | recherche Open Food Facts (tests / miroir) |
| `BACKUP_RETENTION_DAYS` | non | `14` | phase 16 : copies quotidiennes locales conservées dans `DATA_DIR/backups` (1–365) ; copie manuelle : `node dist/cli.js backup` |
| `HEALTHCHECK_PING_URL` | non | — | phase 16 (`docs/SUPERVISION.md`) : ping sortant périodique (`/fail` si `/api/health/ready` échoue) ; `https://hc-ping.com/…` seulement, sauf hôte de `HEALTHCHECK_ALLOWED_HOSTS` ; URL jamais journalisée |
| `HEALTHCHECK_BACKUP_PING_URL` | non | — (repli sur `HEALTHCHECK_PING_URL`) | ping après chaque sauvegarde quotidienne |
| `HEALTHCHECK_ALLOWED_HOSTS` | non | — | hôtes supplémentaires autorisés pour les pings (Uptime Kuma / Healthchecks auto-hébergé ; http accepté pour ces hôtes seulement) |
| `HEALTHCHECK_PING_INTERVAL_MIN` | non | `5` | intervalle des vérifications de supervision et du ping (1–1440 min) |
| `COMPOSE_PROFILES` | non | — | lu par Docker Compose seulement : `litestream` active la réplication hors site (variables `LITESTREAM_*` dans `litestream.env`, jamais transmises à l'application ; `docs/SAUVEGARDES.md`) |

## 5. Modèle de données (SQLite)

Conventions : dates `TEXT` ISO (`YYYY-MM-DD` pour les jours, ISO 8601 UTC pour les horodatages), masses en **g** / **kg**, volumes en **ml**, énergie en **kcal**, longueurs en **cm**. Nutriments d'un aliment exprimés **pour 100 g**. Migrations SQL numérotées dans `server/src/db/migrations/NNN_nom.sql`, appliquées au démarrage (table `schema_migrations`).

```sql
meta(key TEXT PK, value TEXT)                       -- secrets générés, état des imports
-- ── Comptes et authentification (migrations 006 et 007, voir docs/SECURITE.md) ──
users(id INTEGER PK, username TEXT UNIQUE COLLATE NOCASE /*3–32 [a-z0-9._-]*/, display_name TEXT /*1–40*/,
      role TEXT /*admin|user*/, status TEXT /*pending|active|disabled*/, password_hash TEXT NULL /*scrypt$N$r$p$sel$hash*/,
      totp_secret_enc TEXT NULL /*AES-256-GCM*/, totp_last_step INTEGER /*anti-rejeu*/, totp_pending_enc, totp_pending_at,
      webauthn_user_id TEXT UNIQUE, access_email TEXT NULL, ai_daily_limit INTEGER NULL, created_at, updated_at, last_login_at,
      -- phase 10 (migration 009) : role ∈ superadmin|admin|user
      email TEXT NULL, email_canonical TEXT UNIQUE NULL, email_verified_at, birth_year, locale,
      consent_version, consent_at, health_consent_at, supporter_until)
auth_sessions(id TEXT PK /*sha256 du jeton*/, public_id TEXT UNIQUE, user_id → users, created_at, last_seen_at,
      expires_at /*absolue 90 j*/, idle_expires_at /*inactivité 30 j*/, ip, user_agent, auth_method, reauth_at, restricted INTEGER)
passkeys(id TEXT PK /*credential id base64url*/, user_id → users, public_key BLOB, counter, transports, device_type,
      backed_up, name, created_at, last_used_at)
recovery_codes(id INTEGER PK, user_id → users, code_hash /*SHA-256 + poivre*/, created_at, used_at)
invitations(id INTEGER PK, token_hash UNIQUE, role, suggested_name, access_email, claims_user_id /*amorçage*/, bootstrap,
      created_by, created_at, expires_at, used_at, used_by, revoked_at)
reset_tokens(id INTEGER PK, token_hash UNIQUE, user_id → users, remove_2fa, created_by, created_at, expires_at, used_at)
webauthn_challenges(id TEXT PK /*sha256 du flow*/, purpose /*login|register|reauth*/, challenge, user_id, session_id,
      created_at, expires_at /*5 min*/)
login_tickets(id TEXT PK /*sha256 du ticket*/, user_id, ip, attempts, created_at, expires_at /*5 min*/)
auth_failures(id INTEGER PK, kind, ip, account, at)          -- limitation des tentatives (persistée)
audit_log(id INTEGER PK, at, event, user_id, actor_id, username, ip, details TEXT /*JSON, jamais de secret*/)
-- ── Phase 10 (migration 009, docs/LANCEMENT_PUBLIC.md) ──
email_tokens(id INTEGER PK, user_id → users, purpose /*verify|reset|email_change*/, token_hash UNIQUE /*SHA-256*/, email,
      created_by → users NULL, created_at, expires_at, used_at)
invite_codes(id INTEGER PK, code_hash UNIQUE /*HMAC-SHA-256*/, uses_total, uses_left, created_by, created_at, expires_at, revoked_at)
platform_settings(key TEXT PK, value TEXT /*JSON*/, updated_at, updated_by)   -- réglages du super admin
signup_attempts(id INTEGER PK, kind /*signup|forgot|resend*/, ip_prefix /*IPv4 ou /64*/, created_at)
email_log(id INTEGER PK, kind, ok, created_at)                             -- statistiques, sans adresse ni contenu
-- ── Phase 15 (migration 014, docs/DONS.md) ──
donations(id INTEGER PK, user_id → users ON DELETE SET NULL /*NULL : non rattaché ou compte supprimé*/, account_deleted INTEGER,
      source /*stripe|manual|twint|paypal*/, amount_cents NULL /*NULL : don d'avant la phase 15*/, currency /*CHF|EUR|USD*/,
      external_ref /*cs_…, référence saisie ; UNIQUE (source, external_ref)*/, payment_ref /*pi_… pour les remboursements*/,
      donated_at, valid_until NULL /*échéance figée des dons repris*/, status /*completed|refunded|cancelled*/,
      created_by → users NULL, created_at, updated_at)   -- aucune donnée de carte, ni e-mail, ni nom du payeur
donation_refs(token_hash TEXT PK /*SHA-256 du client_reference_id*/, user_id → users CASCADE, created_at, expires_at /*24 h*/)
stripe_events(id TEXT PK /*evt_…*/, type, received_at)   -- idempotence du webhook, purgé après 90 jours
-- users.supporter_until : cache de max(donated_at + N mois) des dons « completed » (N = réglage supporter_months)
-- supprimée : recipe_image_cache (photos des recettes chargées depuis le site d'origine)

-- ── Données personnelles : toutes portent user_id NOT NULL → users ON DELETE CASCADE ──
-- (profile a user_id pour clé primaire ; les colonnes listées ci-dessous restent valables, avec user_id en plus).
-- Catalogue partagé en lecture seule : foods (source swiss/off, user_id NULL), exercises (custom = 0, user_id NULL),
-- programs (source builtin, user_id NULL). Préférences par utilisateur sur le catalogue :
user_food_stats(user_id, food_id, favorite, use_count, last_used_at)   -- favoris / compteurs d'usage
user_program_state(user_id, program_id, active, next_day_index, updated_at)  -- programme actif, rotation

profile(user_id INTEGER PK → users, sex TEXT /*male|female*/, birth_date TEXT, height_cm REAL, weight_kg REAL /*repli si aucune pesée*/,
        activity_level TEXT /*sedentary|light|moderate|active|very_active*/,
        goal TEXT /*lose|maintain|gain*/, weekly_rate_kg REAL /*0.25..1*/,
        targets_mode TEXT /*auto|manual*/, kcal_target REAL, protein_g REAL, carbs_g REAL, fat_g REAL,
        fiber_g REAL, water_ml REAL, onboarded INTEGER, updated_at TEXT)
weights(id INTEGER PK, user_id, date TEXT /*UNIQUE par utilisateur*/, weight_kg REAL, note TEXT)
measurements(id INTEGER PK, user_id, date TEXT /*UNIQUE par utilisateur*/, waist_cm, hips_cm, chest_cm, arm_cm, thigh_cm, neck_cm, body_fat_pct REAL)

foods(id INTEGER PK, source TEXT /*swiss|off|custom|recipe|ai*/, source_id TEXT, barcode TEXT,
      name TEXT, brand TEXT, category TEXT, serving_g REAL, serving_label TEXT,
      kcal, protein_g, carbs_g, fat_g, fiber_g, sugars_g, sat_fat_g, salt_g REAL,  -- /100 g
      micros TEXT /*JSON {cle: valeur pour 100 g}, voir shared/types.ts MICRONUTRIENTS*/,
      user_id INTEGER NULL /*NULL : catalogue partagé (swiss, cache off) ; sinon aliment personnel*/,
      i18n TEXT NULL /*phase 14 : JSON {fr|de|it|en: {name, category?, synonyms?}} (OSAV : 4 langues ; OFF : product_name_<l>)*/,
      created_at, updated_at)   -- favoris / compteurs : user_food_stats
foods_fts(name, brand, category, name_fr, name_de, name_it, name_en, extra)
      -- phase 14 (migration 013) : FTS5 sans contenu (content='', contentless_delete=1), tokenize
      -- 'unicode61 remove_diacritics 2', alimentée par déclencheurs via la vue foods_fts_source ;
      -- extra = catégories, synonymes et graphies sans tréma (ß→ss, ä→ae…) dans toutes les langues ;
      -- poids bm25 : langue de l'utilisateur d'abord, puis tri JS (mot exact > préfixe > ailleurs)

diary_entries(id INTEGER PK, date TEXT, meal TEXT /*breakfast|lunch|dinner|snack*/,
      food_id INTEGER NULL REFERENCES foods ON DELETE SET NULL, name TEXT, quantity_g REAL,
      kcal, protein_g, carbs_g, fat_g, fiber_g, sugars_g, sat_fat_g, salt_g REAL, micros TEXT,
      -- valeurs DÉJÀ calculées pour quantity_g (instantané, l'historique ne bouge pas)
      per100 TEXT /*JSON nutriments /100 g, pour recalculer si la quantité change*/,
      origin TEXT /*search|barcode|photo|manual|favorite|recipe|quick*/, created_at)
water_entries(id INTEGER PK, date TEXT, ml REAL, created_at)
meal_favorites(id INTEGER PK, name TEXT, meal TEXT, items TEXT /*JSON MealItem[]*/, created_at)
recipes(id INTEGER PK, name TEXT, servings REAL, notes TEXT, items TEXT /*JSON MealItem[]*/,
        food_id INTEGER /*aliment source='recipe' synchronisé : 1 portion = serving_g*/, created_at, updated_at)

exercises(id TEXT PK /*slug free-exercise-db ou custom-xxx*/, name_en, name_fr, name_de, name_it TEXT /*de/it : phase 14*/,
      category, level, force, mechanic, equipment TEXT,
      primary_muscles TEXT /*JSON*/, secondary_muscles TEXT /*JSON*/,
      instructions_en TEXT /*JSON string[]*/, instructions_fr TEXT NULL,
      images TEXT /*JSON chemins relatifs*/, custom INTEGER DEFAULT 0, user_id NULL /*propriétaire si custom*/)
exercises_fts(exercise_id UNINDEXED, name_fr, name_en, name_de, name_it, muscles, extra)  -- phase 14 : muscles en 4 langues, prefix '2 3'

programs(id INTEGER PK, name, description, source TEXT /*builtin|ai|custom*/, builtin_key TEXT UNIQUE,
         days_per_week INTEGER, level TEXT, goal TEXT, days TEXT /*JSON ProgramDay[]*/,
         user_id NULL /*NULL : builtin*/, created_at, updated_at)  -- programme actif / rotation : user_program_state
workout_templates(id INTEGER PK, name, notes, exercises TEXT /*JSON TemplateExercise[]*/, created_at, updated_at)
workouts(id TEXT PK /*UUID généré par le client (démarrage hors ligne)*/, name, status TEXT /*active|done*/,
         started_at, ended_at, template_id, program_id, program_day_index, notes, updated_at)
workout_sets(id TEXT PK /*UUID client*/, workout_id TEXT REFERENCES workouts ON DELETE CASCADE,
         exercise_id TEXT, exercise_order INTEGER, set_index INTEGER, reps INTEGER, weight_kg REAL,
         rest_s INTEGER, done INTEGER, is_warmup INTEGER, completed_at TEXT)

push_subscriptions(id INTEGER PK, endpoint TEXT UNIQUE, p256dh, auth, user_agent, created_at)
reminders(id INTEGER PK, kind TEXT /*meal|workout|water|custom*/, label TEXT, time TEXT /*HH:MM*/,
          days TEXT /*JSON [1..7], 1=lundi*/, enabled INTEGER, last_fired_on TEXT)
scheduled_pushes(id INTEGER PK, kind TEXT /*rest_timer*/, fire_at TEXT, payload TEXT, sent INTEGER DEFAULT 0)
-- Phase 18 (migration 016) : cardio, exercices doux au temps, programmes doux (docs/CARDIO.md, docs/SENIORS.md)
cardio_sessions(id TEXT PK /*UUID client*/, user_id → users ON DELETE CASCADE, activity, started_at, date /*jour local*/,
          duration_s /*1–86 400*/, distance_m, elevation_m, avg_hr, rpe /*1–10*/, notes, met, energy_kcal, created_at, updated_at)
exercises     + measure /*reps|time*/, loadable /*0 : exercice doux sans charge*/, texts_i18n /*catalogue maison FWA_*/
workout_sets  + duration_s, target_duration_s   -- séries au temps
programs      + gentle                          -- programmes doux (seniors)
user_preferences + activity_to_target           -- 0 par défaut : l'énergie du cardio n'est jamais ajoutée à l'objectif
-- Phase 18 (migration 017) : objectifs jours d'entraînement / jours de repos (shared/cycling.ts)
nutrition_cycling(user_id PK → users, enabled, gap_mode /*preset|custom*/, gap_kcal /*0–1500*/, split /*carbs|proportional*/,
          training_days_source /*program|manual*/, training_days_per_week /*1–6*/, updated_at)
day_types(user_id → users, date TEXT, type /*training|rest*/, updated_at, PK (user_id, date))  -- choix manuel, prioritaire
-- Phase 19 (migration 018) : Nutrition +
--   foods : source 'ciqual' ajoutée, dish (plat composé, filtre « Restaurant / plats »), serving_source ('menuch' | NULL)
--   diary_entries.copy_of : entrée d'origine d'une copie (idempotence, sans clé étrangère)
review_settings(user_id PK → users, push_enabled, push_time HH:MM, last_sent_on /*lundi local*/, updated_at)
fasts(id PK, user_id → users, client_id /*UUID de l'appareil, UNIQUE (user_id, client_id)*/, started_at, ended_at /*NULL : en
      cours, un seul par utilisateur*/, target_minutes 60–4320, preset /*12:12|14:10|16:8|18:6|custom*/, notify, notified,
      created_at, updated_at)
photo_corrections(id PK, user_id → users, label_key /*libellé IA replié*/, label, food_id → foods ON DELETE SET NULL, food_name,
      per100 JSON, quantity_factor 0,25–4, uses, applied_count, created_at, updated_at, UNIQUE (user_id, label_key))  -- 200 au plus
-- Phase 20 (migration 020) : supersets / circuits, programmes maison (docs/ENTRAINEMENT.md)
workouts          + groups TEXT /*JSON ExerciseGroup[] | NULL*/
workout_sets      + group_key TEXT /*'A'…'Z' | NULL*/
workout_templates + groups TEXT NOT NULL DEFAULT '[]'
programs          + home INTEGER /*0|1 : programme maison au poids du corps*/
-- calculs partagés : shared/groups.ts (enchaînement, repos), shared/warmup.ts (échauffement), shared/stretches.ts
-- Phase 21 (migration 021) : santé et données (docs/DONNEES.md, docs/SECURITE.md § 6)
wellbeing_settings(user_id PK → users, enabled /*1*/, vitals_enabled /*0*/, today_card /*0*/, updated_at)  -- défauts sans ligne
wellbeing_days(id, user_id → users, date, sleep_min /*0–1440*/, sleep_quality, energy, mood /*1–5*/, steps /*0–150 000*/,
          resting_hr /*25–220*/, created_at, updated_at, UNIQUE (user_id, date))
blood_pressure(id, user_id → users, measured_at /*UTC à la minute*/, date /*jour local*/, systolic /*60–260*/, diastolic /*30–160, < sys*/,
          pulse, note, created_at, UNIQUE (user_id, measured_at))  -- plusieurs mesures par jour
shortcut_tokens(id, user_id → users, name, token_hash /*SHA-256, unique*/, prefix /*8 car.*/, scopes /*JSON, écriture seule*/,
          created_at, expires_at, last_used_at, use_count, revoked_at)
ai_usage(id INTEGER PK, user_id → users ON DELETE SET NULL /*phase 10 : conservé pour le budget*/, kind TEXT /*photo|program*/, model TEXT, input_tokens, output_tokens, created_at)
```

## 6. API REST

Préfixe `/api`, JSON. Authentification par cookie de session opaque (jeton 256 bits, seule son empreinte est en base) : `__Host-fw_session` (httpOnly, Secure, SameSite=Lax, Path=/) dès que `PUBLIC_URL` ou la requête est en HTTPS, `fw_session` en développement HTTP ; expiration d'inactivité 30 jours (prolongée à l'usage), absolue 90 jours ; détails dans `docs/SECURITE.md` §3. Toutes les routes exigent la session (401 sinon), sauf `/api/health` et `/api/health/ready` (phase 16), la connexion (`/api/auth/login`, `/api/auth/login/totp`, `/api/auth/passkey/login/*`), les routes publiques d'invitation et de réinitialisation et, depuis la phase 10, `/api/public/config`, `/api/auth/signup`, `/api/auth/email/verify`, `/api/auth/password/forgot|reset`. Une session restreinte (admin/superadmin sans 2FA, ou compte sans aucun moyen de connexion) n'accède qu'à `/api/auth/me`, à la déconnexion, au consentement et à la configuration de la 2FA (403 `FORBIDDEN` sinon). Sans consentement à la version courante des CGU, seules les routes `/api/account*`, réauthentification, `/me`, déconnexion et renvoi du lien de vérification répondent (403 `CONSENT_REQUIRED` sinon). Toute méthode non sûre exige l'en-tête `X-FW-Requested-With: fitwebapp` (403 `CSRF`). Erreurs : `{ "error": { "code": "…", "message": "message en français", "key"?: "…", "params"?: {…} } }`. Phase 14 : `key` est une clé stable du catalogue `server/src/services/errorMessages.ts` (explicite via `AppError(…, i18n)` ou retrouvée d'après le texte français exact), `params` ses paramètres (`{{nom}}`) ; le client (`web/src/api/client.ts`, `serverErrorMessage`) traduit avec l'espace de noms `server` (`errors.<key>`), sinon, hors français, le libellé du code (`codes.<CODE>`), sinon affiche `message`. Un test garantit que le catalogue serveur est identique à `web/src/locales/fr/server.json`. Les erreurs de validation zod n'ont pas de clé (détail technique en français, libellé générique traduit).

Langue des données (phase 14) : les noms d'aliments OSAV et OFF, d'exercices, les étiquettes (muscles, matériel, catégories), les programmes tout faits et le nom des lieux/séances du coach sont rendus dans la langue du compte (`user_preferences.locale`, `userLocale()`), recherche comprise. Les consignes d'exercices restent en anglais d'origine (`instructions_lang = 'en'`), sauf exercices personnels et anciennes consignes françaises (comptes en français). Avertissements d'un plan de batch : `BatchPlan.warnings` (textes français, inchangés) + `warning_codes` (`BatchWarning` : clé + paramètres métriques), traduits et convertis dans les unités de l'utilisateur par le client (`batchWarningText`, `web/src/lib/batch.ts`).

Codes d'erreur notables : `UNAUTHORIZED`, `VALIDATION`, `NOT_FOUND` (y compris ressource d'un autre utilisateur, route admin pour un non-admin, jeton d'invitation invalide), `CONFLICT`, `CSRF`, `ACCESS_DENIED` (Cloudflare Access), `REAUTH_REQUIRED` (action sensible : réauthentification de moins de 10 min), `FORBIDDEN` (session restreinte), `CONSENT_REQUIRED` (CGU / consentement santé à accepter), `AI_DISABLED` (pas de clé, IA coupée, e-mail non vérifié), `AI_QUOTA` (quota du palier, plafond quotidien, budget mensuel, ou 429 Anthropic / crédit épuisé), `AI_UNRECOGNIZED` (photo sans aliment), `AI_ERROR`, `UPSTREAM_UNAVAILABLE` (OFF injoignable), `RATE_LIMITED`.

| Domaine | Routes |
|---|---|
| Santé | `GET /api/health` → `HealthResponse` `{ok, version, aiEnabled, exerciseImages}` (vivacité, HEALTHCHECK Docker, indépendante de la base et du disque) · phase 16 : `GET /api/health/ready` (publique) → `ReadinessResponse` `{ok, status, checks: {database, migrations, disk, backup, replication}}`, 200 si aucune vérification n'est en échec sinon 503, `cache-control: no-store`, calcul mis en cache 10 s ; **états seulement** (aucun chemin, taille, date ni version) ; les détails ne sont visibles que dans `GET /api/superadmin/health` (`docs/SUPERVISION.md`) |
| Profil | `GET /api/profile` · `PUT /api/profile` · `POST /api/profile/preview` (calcule les objectifs sans enregistrer) |
| Corps | `GET/POST /api/weights` · `DELETE /api/weights/:id` · `GET/POST /api/measurements` · `DELETE /api/measurements/:id` |
| Aliments | `GET /api/foods/search?q=&limit=` (local FTS + OFF en ligne, fusionnés, cache local) · `GET /api/foods/recent` · `GET /api/foods/favorites` · `GET /api/foods/barcode/:code` · `GET /api/foods/:id` · `POST /api/foods` · `PUT /api/foods/:id` · `DELETE /api/foods/:id` · `POST /api/foods/:id/favorite` |
| Journal | `GET /api/diary/:date` → `DiaryDay` (entrées par repas, eau, totaux, objectifs) · `POST /api/diary/entries` · `POST /api/diary/entries/batch` · `PUT /api/diary/entries/:id` · `DELETE /api/diary/entries/:id` · `POST /api/diary/water {date, ml}` · `DELETE /api/diary/water/:id` · `GET /api/diary/summary?from=&to=` (totaux par jour) |
| Repas favoris | `GET/POST /api/meal-favorites` · `DELETE /api/meal-favorites/:id` · `POST /api/meal-favorites/:id/log {date, meal}` |
| Recettes | `GET/POST /api/recipes` · `GET/PUT/DELETE /api/recipes/:id` |
| IA | `POST /api/ai/analyze-photo` (multipart `photo`, JPEG/PNG/WebP, compressée côté client (~1,5 Mo), limite serveur 4 Mo) → `PhotoAnalysis` · `POST /api/ai/generate-program` → `ProgramDraft` (phase 10 : `POST /api/exercises/:id/translate` supprimée) |
| Exercices | `GET /api/exercises?q=&muscle=&equipment=` · `GET /api/exercises/:id` · `POST /api/exercises` (perso) · `GET /api/exercises/:id/last` (séries de la dernière séance) · `GET /api/exercises/:id/progress` (historique + records) · `GET /api/exercises/meta` (listes muscles/matériel) |
| Modèles | `GET/POST /api/templates` · `PUT/DELETE /api/templates/:id` |
| Programmes | `GET /api/programs` · `GET /api/programs/:id` · `POST /api/programs` · `PUT /api/programs/:id` · `DELETE /api/programs/:id` · `POST /api/programs/:id/activate` |
| Séances | `GET /api/workouts?limit=&before=` · `GET /api/workouts/active` · `GET /api/workouts/:id` · `PUT /api/workouts/:id` (upsert complet idempotent : séance + séries, utilisé pour la synchro hors ligne) · `POST /api/workouts/:id/finish` · `DELETE /api/workouts/:id` · `GET /api/records` |
| Push | `GET /api/push/vapid-key` · `POST /api/push/subscribe` · `POST /api/push/unsubscribe` · `POST /api/push/test` · `POST /api/push/rest-timer {seconds, exercise}` · `DELETE /api/push/rest-timer` |
| Rappels | `GET/POST /api/reminders` · `PUT/DELETE /api/reminders/:id` |
| Comptes (phase 7, voir `docs/SECURITE.md`) | `POST /api/auth/login` · `POST /api/auth/login/totp` · `POST /api/auth/passkey/login/options` · `POST /api/auth/passkey/login/verify` · `POST /api/auth/logout` · `GET /api/auth/me` · `POST /api/auth/reauth` (mot de passe + code) · `POST /api/auth/reauth/passkey/options` · `POST /api/auth/reauth/passkey/verify` |
| Invitations / réinitialisation (publiques) | `GET /api/invitations/:token` · `POST /api/invitations/accept` · `GET /api/reset/:token` · `POST /api/reset/accept` |
| Lancement public (phase 10, publiques) | `GET /api/public/config` → `PublicConfig` · `POST /api/auth/signup` → 201 `MeResponse` · `POST /api/auth/email/verify` → `EmailVerifyResponse` · `POST /api/auth/email/resend` (session) → 204 · `POST /api/auth/password/forgot` → 204 · `POST /api/auth/password/reset` → `{status:'password_reset'}` |
| Mon compte | `GET/PUT /api/account` · `POST /api/account/password` · `POST /api/account/totp/setup` · `POST /api/account/totp/enable` · `DELETE /api/account/totp` · `GET /api/account/passkeys` · `POST /api/account/passkeys/options` · `POST /api/account/passkeys/verify` · `PATCH/DELETE /api/account/passkeys/:id` · `POST /api/account/recovery-codes` · `GET /api/account/sessions` · `DELETE /api/account/sessions/:id` · `DELETE /api/account/sessions` (toutes les autres) · `GET /api/account/audit` · `GET /api/account/export` · `DELETE /api/account` · phase 10 : `POST /api/account/consent` · `PUT /api/account/email` |
| Administration | `GET /api/admin/users` · `PATCH /api/admin/users/:id` · `POST /api/admin/users/:id/reset` · `DELETE /api/admin/users/:id` · `GET/POST /api/admin/invitations` · `DELETE /api/admin/invitations/:id` · `GET /api/admin/audit` (admin et superadmin, 2FA obligatoire) |
| Super admin (phase 10, rôle `superadmin` + 2FA + réauthentification, 404 pour les autres) | `GET/PUT /api/superadmin/settings` · `GET /api/superadmin/stats` · `GET /api/superadmin/health` · `GET /api/superadmin/users?q=&status=&role=&supporter=&before=&limit=` · `POST /api/superadmin/users/:id/supporter` (compatibilité : crée un don manuel sans montant ; `months: 0` annule) · `GET /api/superadmin/donations?status=&unlinked=&user=&before=&limit=` · `GET /api/superadmin/donations/stats` · `POST /api/superadmin/users/:id/donations` · `POST /api/superadmin/donations/:id/cancel` · `PUT /api/superadmin/donations/:id/user/:userId` (phase 15) · `POST /api/superadmin/users/:id/reset-email` · `GET/POST /api/superadmin/invite-codes` · `DELETE /api/superadmin/invite-codes/:id` |
| Batch cooking (phase 9, voir `docs/BATCH_COOKING.md`, sans IA) | `GET/POST /api/batch/plans` · `GET/DELETE /api/batch/plans/:id` · `POST /api/batch/plans/:id/recipes/:recipeId/replace` · `PATCH /api/batch/plans/:id/shopping/:key` · `GET /api/batch/slots?date=` · `POST /api/batch/slots/:slotId/log|skip` · `GET/POST /api/batch/library` · `DELETE /api/batch/library/:id` · `GET/PUT /api/batch/kitchen` (phase 10 : `GET /api/batch/image/:recipeId` supprimée, `image_url` = URL d'origine) |
| Soutien (phase 15, `docs/DONS.md`) | `GET /api/support` → `SupportOverview` (statut, historique de SES dons, coûts du mois agrégés) · `POST /api/support/stripe-link` → `StripeLinkResponse` (lien personnel à référence opaque, 24 h ; 20/h) · `POST /api/webhooks/stripe` (**public**, authentifié par la signature Stripe, exempté de l'en-tête anti-CSRF ; 404 sans `STRIPE_WEBHOOK_SECRET`) |
| Tableau de bord | `GET /api/dashboard?date=` → `Dashboard` (phase 18 : `targets` = objectifs du jour, `training_day` = musculation ou cardio faits/en cours, ou séance prévue (`TRAINING_DAY_SOURCES`), `day_plan` = type retenu, `cardio` = cardio du jour et énergie estimée) |
| Cardio (phase 18, docs/CARDIO.md) | `GET /api/cardio?activity=&limit=&before=` → `CardioSession[]` · `GET /api/cardio/stats?activity=&weeks=` → `CardioStats` · `GET/PUT/DELETE /api/cardio/:id` (PUT idempotent, renvoie `new_records`) |
| Jours d'entraînement / de repos (phase 18) | `GET/PUT /api/cycling` → `CyclingResponse` (réglage + plan calculé) · `GET /api/cycling/days?from=&to=` (92 jours au plus) → `DayPlan[]` · `PUT /api/cycling/day {date, type: training\|rest\|auto}` → `DayPlan` ; aucune route à identifiant |
| Nutrition + (phase 19) | `POST /api/diary/copy {from_date, from_meal?, to_date, to_meal?}` (repas ou journée, J+7 au plus, idempotente) · `GET /api/diary/:date/shortcuts` (« Comme hier », habituel) · `GET /api/foods/dishes?q=` (plats Ciqual + base suisse) · `GET /api/review/week?start=` → `WeeklyReview` · `GET/PUT /api/review/settings` · `GET/POST /api/fasts` (201 créé, 200 rejeu du même `client_id`) · `PUT/DELETE /api/fasts/:id` · `POST /api/fasts/:id/end` · `GET /api/photo-memory` · `POST /api/photo-memory/learn` · `DELETE /api/photo-memory/:id` · `DELETE /api/photo-memory` ; l'analyse photo applique la mémoire |
| Social, partage coach, courses (phase 22, `docs/SOCIAL.md`) | `GET/PUT /api/social/profile` · `POST /api/social/search` (pseudo exact) · `GET /api/social/friends` · demandes, blocages, `GET /api/social/people/:publicId` · groupes `/api/social/groups[/:id]` · défis `/api/social/challenges[/:id]` · partages `/api/shares[/:id]` (créer, révoquer, consultations, accepter, arrêter) · lecture coach `GET /api/shared/:id[/training|nutrition|weight|measurements]` (GET seulement) · `GET /api/motivation` · `/api/shopping/items[/:id]`, `POST /api/shopping/clear`, `POST /api/shopping/from-recipe` |
| Bien-être (phase 21, docs/DONNEES.md) | `GET/PUT /api/wellbeing/settings` → `WellbeingSettings` · `GET /api/wellbeing?from=&to=` → `WellbeingDay[]` · `PUT /api/wellbeing/day {date, …mesures}` (null efface) · `GET /api/blood-pressure?from=&to=` · `POST /api/blood-pressure` → 201 · `DELETE /api/blood-pressure/:id` |
| Rapport et données (phase 21) | `GET /api/report?from=&to=&sections=` → `HealthReport` (731 jours au plus) · `GET /api/data/export?domain=&from=&to=&sep=` (CSV, réauthentification) · `POST /api/data/import/preview` → `ImportPreview` · `POST /api/data/import` → `ImportResult` (5 Mo, 20 000 lignes, 30/h) |
| Raccourcis iPhone (phase 21, SECURITE.md § 6) | session : `GET/POST /api/shortcut-tokens` (création : réauthentification, jeton affiché une fois) · `DELETE /api/shortcut-tokens/:id` · **jeton `Authorization: Bearer` uniquement** : `POST /api/shortcuts/water` · `/weight` · `/steps` · `/wellbeing` → `ShortcutResult` |
| Médias | `GET /media/exercises/<id>/<n>.jpg` (servi depuis `DATA_DIR/exercises`) |

Les types exacts (requêtes/réponses) sont dans `shared/types.ts` — **source de vérité** du contrat front/back.

## 7. Calculs (shared/)

- **BMR Mifflin-St Jeor** : homme `10·kg + 6,25·cm − 5·âge + 5`, femme `… − 161`.
- **TDEE** = BMR × facteur (sédentaire 1,2 · léger 1,375 · modéré 1,55 · actif 1,725 · très actif 1,9).
- **Objectif** : perte → TDEE − (rythme kg/sem × 7700 / 7), plancher max(BMR×1,0 ; 1200 femme / 1500 homme) ; maintien → TDEE ; prise → TDEE + (rythme × 7700 / 7), rythme plafonné à 0,5 kg/sem. Arrondi à 10 kcal.
- **Macros** : protéines 2,0 g/kg (perte), 1,8 (maintien), 1,8 (prise) ; lipides 25 % des kcal (min 0,6 g/kg) ; glucides = reste. Fibres 14 g / 1000 kcal. Eau 35 ml/kg (arrondi 250 ml).
- **Jours d'entraînement / de repos** (`shared/cycling.ts`, phase 18) : écart D (préréglage 20 % de l'objectif B, ou saisi), N jours d'entraînement : repos = B − N·D/7, entraînement = repos + D (moyenne hebdomadaire = B) ; écart réduit pour garder repos ≥ max(1200 kcal, 75 % B), glucides ≥ min(50 g, base), lipides ≥ 50 % ; l'écart porte sur les glucides (défaut) ou glucides + lipides au prorata ; protéines, fibres, eau inchangées.
- **Cardio** (`shared/cardio.ts`, phase 18) : allure s/km ou s/mi, vitesse km/h ou mph, MET (table de vitesse ou effort ressenti, Compendium of Physical Activities), énergie ≈ MET × kg × h (estimation), records (distance, durée, meilleure allure moyenne sur ≥ 1/5/10 km), semaines.
- **Coach doux** (`suggestGentle`, `shared/coach.ts`) : exercices sans charge ou au temps, progression en répétitions (+1) ou en durée (+5 s), jamais en charge (docs/SENIORS.md).
- **1RM Epley** : `charge × (1 + reps/30)` (reps = 1 → charge). Volume = Σ reps × charge (séries d'échauffement exclues).

## 8. Écrans (mobile d'abord, navigation basse à 5 onglets)

1. **Aujourd'hui** (tableau de bord) : anneau calories restantes (gros chiffre), barres macros, eau (+250 ml / +500 ml en un tap), raccourci séance du jour du programme actif, poids récent.
2. **Journal** : sélecteur de date, 4 repas, total par repas, bouton « + » par repas → feuille d'ajout (Rechercher · Scanner · Photo IA · Manuel · Favoris/Recettes). Détails micronutriments du jour.
3. **Entraînement** : démarrer une séance (vide, modèle, jour du programme actif), séance en cours (plein écran, gros boutons, séries pré-remplies avec la dernière fois, minuteur de repos), programmes (tout faits, IA, perso), modèles, bibliothèque d'exercices, historique.
4. **Progrès** : poids (graphique + saisie), mensurations, records personnels, progression par exercice, historique nutrition (7/30 jours).
5. **Profil** : profil & objectifs (recalcul / mode manuel), notifications & rappels, recettes & favoris, à propos (attributions des sources), déconnexion.

Phase 21 (`docs/DONNEES.md`) : onglet *Progrès › Bien-être* (saisie rapide, tension, courbes, moyennes, repères sourcés), carte « Bien-être » facultative sur *Aujourd'hui*, réglages dans *Préférences*, *Profil › Rapport* (`/profil/rapport`) puis feuille imprimable `/rapport` (hors coquille), *Profil › Mes données* (`/profil/donnees` : export CSV, import avec aperçu), *Profil › Raccourcis iPhone* (`/profil/raccourcis` : jetons et guide pas à pas).
Pages hors onglets : Connexion, Onboarding (assistant en 4 étapes au premier lancement).
Phase 10 : `/inscription` (libre ou sur code), `/inscription/e-mail`, `/verifier-email#jeton`, `/mot-de-passe-oublie`, `/reinitialiser#jeton` (lien e-mail ; le lien admin reste `/reinitialisation#jeton`), `/legal/:page` (publiques), écran de consentement bloquant, `/soutenir`, `/superadmin` (tableau de bord + Configuration, réglages, utilisateurs, codes d'invitation, audit).

Design : thème sombre (`#0B0D10` fond, `#151920` cartes), accent **vert-lime `#C6FF3D`** (énergie, sport), secondaires : protéines `#4FC3F7`, glucides `#FFB74D`, lipides `#F06292`, eau `#29B6F6`. Typo système (`-apple-system`, chiffres `tabular-nums`). Cibles tactiles ≥ 48 px, actions principales en bas de l'écran (pouce), `safe-area-inset` respectées.

## 9. Hors ligne & PWA

- Service worker (`web/src/sw.ts`, Workbox via `injectManifest`) : précache de l'app shell, stratégie *network-first* pour `/api/exercises*` et `/media/*` (cache), *network-only* pour le reste de l'API. Gère `push` et `notificationclick`.
- **Séance en cours** : état complet stocké dans IndexedDB (`idb-keyval`) à chaque modification ; synchronisation `PUT /api/workouts/:id` (débounce 1 s, file de rejeu si hors ligne, au retour du réseau `online` et au démarrage). Les identifiants (UUID) sont générés par le client → idempotent.
- Le minuteur de repos est calculé à partir d'un horodatage de fin (pas d'un compteur) → survit au rechargement. Son via Web Audio (débloqué au premier tap) + notification push programmée côté serveur (`POST /api/push/rest-timer`), annulée si l'utilisateur passe à la série suivante.
- Bandeau « Hors ligne » global ; les mutations échouées affichent un message clair.

## 10. Sources de données externes

| Donnée | Source | Licence | Intégration |
|---|---|---|---|
| Aliments génériques | Base de données suisse des valeurs nutritives V 7.1 (OSAV) | Gratuit, usage commercial permis, **mention de la source obligatoire** | Convertie en JSON (`server/src/seed/swiss-foods.json`, `scripts/convert-swiss-foods.py`) et importée au 1er démarrage. Phase 14 : noms, synonymes et catégories en **4 langues** depuis les 4 fichiers officiels (naehrwertdaten.ch/{fr,de,it,en}/downloads, version 2026/07), téléchargés une fois au développement (aucun téléchargement en production) ; 1246/1246 aliments traduits. Mention dans « À propos ». |
| Produits emballés | Open Food Facts (API v2) | ODbL (données) | Requêtes en ligne depuis le backend, résultat mis en cache dans `foods` (source `off`). Phase 14 : `lc` (produit) et `langs` (recherche) = langue de l'utilisateur, noms `product_name_{fr,de,it,en}` conservés dans `foods.i18n` (repli : `product_name`). Mention dans « À propos ». |
| Plats composés (phase 19) | Table Ciqual 2025, ANSES (version 2025-11-03, DOI 10.57745/RDMHWY) | Licence ouverte Etalab 2.0, **mention de la source** | `scripts/convert-ciqual.py` → `server/src/seed/ciqual-foods.json` (519 plats et pâtisseries, noms FR/EN ; DE/IT : repli sur le français), importé au démarrage (source `ciqual`, version dans `meta`). Mention dans « À propos ». |
| Portions types (phase 19) | menuCH, Bulletin nutritionnel suisse 2021 (OSAV) | Publication officielle, citée | Règles rédigées à la main dans `server/src/seed/portions-menuch.json` (médianes par occasion de consommation), appliquées seulement aux plats désignés sans ambiguïté |
| Exercices | free-exercise-db (yuhonas) | Unlicense (domaine public) | Métadonnées JSON embarquées (`server/src/seed/exercises.json`) ; noms traduits en français (`exercises-fr.json`), allemand (`exercises-de.json`) et italien (`exercises-it.json`, phase 14, 876/876, traduction rédigée à la main) ; étiquettes en 4 langues (`exercise-labels.json`) ; images téléchargées en tâche de fond au 1er démarrage vers `DATA_DIR/exercises` |

## 11. Intégration Claude (Anthropic)

- SDK officiel `@anthropic-ai/sdk`, modèle par fonction (phase 10) : `CLAUDE_MODEL_PHOTO` (défaut `claude-haiku-5-5`, sans repli serveur) et `CLAUDE_MODEL_PROGRAM` (défaut `claude-sonnet-5-5`, repli serveur). Quotas par palier, budget mensuel global et capacité par utilisateur (`MeResponse.ai_features`) : voir `docs/SECURITE.md` §4.
- Sorties structurées (`output_config.format` JSON Schema) → JSON validé par zod.
- Photo : compressée côté client (côté max 1280 px, JPEG qualité 0,8, ≤ 1,5 Mo), envoyée en base64. Réponse : liste d'aliments `{name, quantity_g, kcal, protein_g, carbs_g, fat_g, fiber_g, sugars_g, salt_g}` (valeurs **pour 100 g**) + `confidence` + `notes`, corrigeable avant enregistrement.
- Erreurs : `RateLimitError` / crédit épuisé → `AI_QUOTA` ; aucun aliment → `AI_UNRECOGNIZED` ; clé absente → `AI_DISABLED` (fonctions IA masquées dans l'UI).
- Tests : le client Claude est injecté (`buildApp({ claude })`) et **toujours simulé** dans les tests.

## 12. Phases

| Phase | Branche | Contenu |
|---|---|---|
| 1 | `phase/1-fondations` | squelette server/web/shared, auth, migrations, PWA de base, design system, Dockerfile, compose, CI/GHCR, README d'installation |
| 2 | `phase/2-profil` | onboarding, calcul des besoins, profil, poids & mensurations + graphiques |
| 3 | `phase/3-nutrition` | aliments (base suisse, OFF, recherche, code-barres, manuel), journal, eau, favoris, recettes, photo IA, tableau de bord |
| 4 | `phase/4-entrainement` | exercices + images, séance en cours hors ligne, modèles, programmes tout faits et IA, minuteur, records, progression |
| 5 | `phase/5-notifications` | Web Push, VAPID, rappels planifiés, push de fin de repos |
| 10 | `phase/10-ouverture` | ouverture au public : inscription libre / codes d'invitation, e-mails Resend, Turnstile, consentement, super admin, quotas IA par palier et budget, batch par import (voir `docs/LANCEMENT_PUBLIC.md`) |
| 15 | `phase/15-dons-auto` | dons : table `donations`, statut « Soutien » calculé, webhook Stripe signé, saisie manuelle TWINT/PayPal, « Mon soutien », transparence des coûts (voir `docs/DONS.md`) |
| 9 | `phase/9-batch-cooking` | plans de batch cooking à partir de vraies recettes (JSON-LD), liste des courses, placard |
| 19 | `phase/19-nutrition-plus-dev` | copie de repas / journée et raccourcis, bilan hebdomadaire, jeûne intermittent, plats Ciqual + portions menuCH, mémoire des corrections photo |
| 6 | `phase/6-finitions` | E2E complets, robustesse, docs finales |
| 21 | `phase/21-sante-donnees-dev` | bien-être (sommeil, pas, énergie, humeur, FC, tension), rapport imprimable, export CSV, import CSV/JSON/MyFitnessPal/Apple Santé, Raccourcis iPhone (voir `docs/DONNEES.md`) |
| 22 | `phase/22-social-accessibilite-dev` | pseudo, amis, blocage, groupes, défis, partage en lecture seule avec un coach (journal des consultations), régularité et badges, saisie vocale analysée sans IA, liste de courses imprimable, visite guidée, barre basse en icônes à 200 % (migration 022, `docs/SOCIAL.md`) |
