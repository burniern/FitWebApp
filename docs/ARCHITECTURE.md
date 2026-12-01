# Architecture — FitWebApp

> Depuis la phase 7, l'application est **multi-utilisateurs** (invitation) et exposée sur Internet par Cloudflare Tunnel + Access. La sécurité est spécifiée dans `docs/SECURITE.md` (normatif).

Application web progressive (PWA) mono-utilisateur de suivi **fitness + nutrition**, hébergée sur un NAS Synology (Docker), utilisée sur iPhone via Tailscale (HTTPS).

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
| Frontend | React 18 + TypeScript + Vite 6, `react-router-dom` 6, `@tanstack/react-query` 5, Tailwind CSS 3.4, `vite-plugin-pwa` (stratégie `injectManifest`, service worker maison), `recharts` (graphiques), `@zxing/browser` (codes-barres), `idb-keyval` (stockage local hors ligne) |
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
| `APP_PASSWORD` | oui | — | mot de passe de connexion |
| `ANTHROPIC_API_KEY` | non | — | active les fonctions IA (photo, programmes, traduction) |
| `CLAUDE_MODEL` | non | `claude-opus-5-5` | modèle Claude |
| `PORT` | non | `3000` | |
| `DATA_DIR` | non | `/data` | base SQLite + images |
| `TZ` | non | `Europe/Zurich` | fuseau des rappels |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | non | générées et stockées en base | Web Push |
| `VAPID_SUBJECT` | non | `mailto:admin@example.invalid` | |
| `EXERCISE_IMAGES_URL` | non | dépôt free-exercise-db (raw GitHub) | source des images |
| `OFF_USER_AGENT` | non | `FitWebApp/1.0 (self-hosted)` | User-Agent Open Food Facts |
| `OFF_BASE_URL` | non | `https://world.openfoodfacts.org` | API produit Open Food Facts (tests / miroir) |
| `OFF_SEARCH_URL` | non | `https://search.openfoodfacts.org/search` | recherche Open Food Facts (tests / miroir) |
| `COOKIE_SECURE` | non | `auto` | `auto` = selon `X-Forwarded-Proto` |

## 5. Modèle de données (SQLite)

Conventions : dates `TEXT` ISO (`YYYY-MM-DD` pour les jours, ISO 8601 UTC pour les horodatages), masses en **g** / **kg**, volumes en **ml**, énergie en **kcal**, longueurs en **cm**. Nutriments d'un aliment exprimés **pour 100 g**. Migrations SQL numérotées dans `server/src/db/migrations/NNN_nom.sql`, appliquées au démarrage (table `schema_migrations`).

```sql
meta(key TEXT PK, value TEXT)                       -- secrets générés, état des imports
auth_sessions(id TEXT PK /*sha256 du jeton*/, created_at, expires_at, last_seen_at, user_agent)

profile(id INTEGER PK CHECK(id=1), sex TEXT /*male|female*/, birth_date TEXT, height_cm REAL, weight_kg REAL /*repli si aucune pesée*/,
        activity_level TEXT /*sedentary|light|moderate|active|very_active*/,
        goal TEXT /*lose|maintain|gain*/, weekly_rate_kg REAL /*0.25..1*/,
        targets_mode TEXT /*auto|manual*/, kcal_target REAL, protein_g REAL, carbs_g REAL, fat_g REAL,
        fiber_g REAL, water_ml REAL, onboarded INTEGER, updated_at TEXT)
weights(id INTEGER PK, date TEXT UNIQUE, weight_kg REAL, note TEXT)
measurements(id INTEGER PK, date TEXT UNIQUE, waist_cm, hips_cm, chest_cm, arm_cm, thigh_cm, neck_cm, body_fat_pct REAL)

foods(id INTEGER PK, source TEXT /*swiss|off|custom|recipe|ai*/, source_id TEXT, barcode TEXT,
      name TEXT, brand TEXT, category TEXT, serving_g REAL, serving_label TEXT,
      kcal, protein_g, carbs_g, fat_g, fiber_g, sugars_g, sat_fat_g, salt_g REAL,  -- /100 g
      micros TEXT /*JSON {cle: valeur pour 100 g}, voir shared/types.ts MICRONUTRIENTS*/,
      favorite INTEGER DEFAULT 0, use_count INTEGER DEFAULT 0, last_used_at TEXT,
      created_at, updated_at, UNIQUE(source, source_id))
foods_fts(name, brand, category)  -- FTS5, tokenize 'unicode61 remove_diacritics 2', content=foods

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

exercises(id TEXT PK /*slug free-exercise-db ou custom-xxx*/, name_en, name_fr TEXT,
      category, level, force, mechanic, equipment TEXT,
      primary_muscles TEXT /*JSON*/, secondary_muscles TEXT /*JSON*/,
      instructions_en TEXT /*JSON string[]*/, instructions_fr TEXT NULL,
      images TEXT /*JSON chemins relatifs*/, custom INTEGER DEFAULT 0)
exercises_fts(name_fr, name_en, muscles)

programs(id INTEGER PK, name, description, source TEXT /*builtin|ai|custom*/, builtin_key TEXT UNIQUE,
         days_per_week INTEGER, level TEXT, goal TEXT, days TEXT /*JSON ProgramDay[]*/,
         active INTEGER DEFAULT 0, next_day_index INTEGER DEFAULT 0, created_at, updated_at)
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
ai_usage(id INTEGER PK, kind TEXT, model TEXT, input_tokens, output_tokens, created_at)
```

## 6. API REST

Préfixe `/api`, JSON, authentification par cookie `fw_session` (httpOnly, SameSite=Lax, Secure si HTTPS, 180 jours, prolongé à l'usage). Toutes les routes sauf `/api/health` et `/api/auth/login` exigent la session (401 sinon). Erreurs : `{ "error": { "code": "…", "message": "message en français" } }`.

Codes d'erreur notables : `UNAUTHORIZED`, `VALIDATION`, `NOT_FOUND`, `AI_DISABLED` (pas de clé), `AI_QUOTA` (429 Anthropic / crédit épuisé), `AI_UNRECOGNIZED` (photo sans aliment), `AI_ERROR`, `UPSTREAM_UNAVAILABLE` (OFF injoignable), `RATE_LIMITED`.

| Domaine | Routes |
|---|---|
| Santé | `GET /api/health` → `{ok, version, aiEnabled}` |
| Auth | `POST /api/auth/login {password}` · `POST /api/auth/logout` · `GET /api/auth/me` |
| Profil | `GET /api/profile` · `PUT /api/profile` · `POST /api/profile/preview` (calcule les objectifs sans enregistrer) |
| Corps | `GET/POST /api/weights` · `DELETE /api/weights/:id` · `GET/POST /api/measurements` · `DELETE /api/measurements/:id` |
| Aliments | `GET /api/foods/search?q=&limit=` (local FTS + OFF en ligne, fusionnés, cache local) · `GET /api/foods/recent` · `GET /api/foods/favorites` · `GET /api/foods/barcode/:code` · `GET /api/foods/:id` · `POST /api/foods` · `PUT /api/foods/:id` · `DELETE /api/foods/:id` · `POST /api/foods/:id/favorite` |
| Journal | `GET /api/diary/:date` → `DiaryDay` (entrées par repas, eau, totaux, objectifs) · `POST /api/diary/entries` · `POST /api/diary/entries/batch` · `PUT /api/diary/entries/:id` · `DELETE /api/diary/entries/:id` · `POST /api/diary/water {date, ml}` · `DELETE /api/diary/water/:id` · `GET /api/diary/summary?from=&to=` (totaux par jour) |
| Repas favoris | `GET/POST /api/meal-favorites` · `DELETE /api/meal-favorites/:id` · `POST /api/meal-favorites/:id/log {date, meal}` |
| Recettes | `GET/POST /api/recipes` · `GET/PUT/DELETE /api/recipes/:id` |
| IA | `POST /api/ai/analyze-photo` (multipart `photo`, JPEG/PNG/WebP, compressée côté client (~1,5 Mo), limite serveur 4 Mo) → `PhotoAnalysis` · `POST /api/ai/generate-program` → `ProgramDraft` · `POST /api/exercises/:id/translate` |
| Exercices | `GET /api/exercises?q=&muscle=&equipment=` · `GET /api/exercises/:id` · `POST /api/exercises` (perso) · `GET /api/exercises/:id/last` (séries de la dernière séance) · `GET /api/exercises/:id/progress` (historique + records) · `GET /api/exercises/meta` (listes muscles/matériel) |
| Modèles | `GET/POST /api/templates` · `PUT/DELETE /api/templates/:id` |
| Programmes | `GET /api/programs` · `GET /api/programs/:id` · `POST /api/programs` · `PUT /api/programs/:id` · `DELETE /api/programs/:id` · `POST /api/programs/:id/activate` |
| Séances | `GET /api/workouts?limit=&before=` · `GET /api/workouts/active` · `GET /api/workouts/:id` · `PUT /api/workouts/:id` (upsert complet idempotent : séance + séries, utilisé pour la synchro hors ligne) · `POST /api/workouts/:id/finish` · `DELETE /api/workouts/:id` · `GET /api/records` |
| Push | `GET /api/push/vapid-key` · `POST /api/push/subscribe` · `POST /api/push/unsubscribe` · `POST /api/push/test` · `POST /api/push/rest-timer {seconds, exercise}` · `DELETE /api/push/rest-timer` |
| Rappels | `GET/POST /api/reminders` · `PUT/DELETE /api/reminders/:id` |
| Comptes (phase 7, voir `docs/SECURITE.md`) | `POST /api/auth/login` · `POST /api/auth/login/totp` · `POST /api/auth/passkey/login/options` · `POST /api/auth/passkey/login/verify` · `POST /api/auth/logout` · `GET /api/auth/me` · `POST /api/auth/reauth` (mot de passe + code) · `POST /api/auth/reauth/passkey/options` · `POST /api/auth/reauth/passkey/verify` |
| Invitations / réinitialisation (publiques) | `GET /api/invitations/:token` · `POST /api/invitations/accept` · `GET /api/reset/:token` · `POST /api/reset/accept` |
| Mon compte | `GET/PUT /api/account` · `POST /api/account/password` · `POST /api/account/totp/setup` · `POST /api/account/totp/enable` · `DELETE /api/account/totp` · `GET /api/account/passkeys` · `POST /api/account/passkeys/options` · `POST /api/account/passkeys/verify` · `PATCH/DELETE /api/account/passkeys/:id` · `POST /api/account/recovery-codes` · `GET /api/account/sessions` · `DELETE /api/account/sessions/:id` · `DELETE /api/account/sessions` (toutes les autres) · `GET /api/account/audit` · `GET /api/account/export` · `DELETE /api/account` |
| Administration | `GET /api/admin/users` · `PATCH /api/admin/users/:id` · `POST /api/admin/users/:id/reset` · `DELETE /api/admin/users/:id` · `GET/POST /api/admin/invitations` · `DELETE /api/admin/invitations/:id` · `GET /api/admin/audit` |
| Tableau de bord | `GET /api/dashboard?date=` → `Dashboard` |
| Médias | `GET /media/exercises/<id>/<n>.jpg` (servi depuis `DATA_DIR/exercises`) |

Les types exacts (requêtes/réponses) sont dans `shared/types.ts` — **source de vérité** du contrat front/back.

## 7. Calculs (shared/)

- **BMR Mifflin-St Jeor** : homme `10·kg + 6,25·cm − 5·âge + 5`, femme `… − 161`.
- **TDEE** = BMR × facteur (sédentaire 1,2 · léger 1,375 · modéré 1,55 · actif 1,725 · très actif 1,9).
- **Objectif** : perte → TDEE − (rythme kg/sem × 7700 / 7), plancher max(BMR×1,0 ; 1200 femme / 1500 homme) ; maintien → TDEE ; prise → TDEE + (rythme × 7700 / 7), rythme plafonné à 0,5 kg/sem. Arrondi à 10 kcal.
- **Macros** : protéines 2,0 g/kg (perte), 1,8 (maintien), 1,8 (prise) ; lipides 25 % des kcal (min 0,6 g/kg) ; glucides = reste. Fibres 14 g / 1000 kcal. Eau 35 ml/kg (arrondi 250 ml).
- **1RM Epley** : `charge × (1 + reps/30)` (reps = 1 → charge). Volume = Σ reps × charge (séries d'échauffement exclues).

## 8. Écrans (mobile d'abord, navigation basse à 5 onglets)

1. **Aujourd'hui** (tableau de bord) : anneau calories restantes (gros chiffre), barres macros, eau (+250 ml / +500 ml en un tap), raccourci séance du jour du programme actif, poids récent.
2. **Journal** : sélecteur de date, 4 repas, total par repas, bouton « + » par repas → feuille d'ajout (Rechercher · Scanner · Photo IA · Manuel · Favoris/Recettes). Détails micronutriments du jour.
3. **Entraînement** : démarrer une séance (vide, modèle, jour du programme actif), séance en cours (plein écran, gros boutons, séries pré-remplies avec la dernière fois, minuteur de repos), programmes (tout faits, IA, perso), modèles, bibliothèque d'exercices, historique.
4. **Progrès** : poids (graphique + saisie), mensurations, records personnels, progression par exercice, historique nutrition (7/30 jours).
5. **Profil** : profil & objectifs (recalcul / mode manuel), notifications & rappels, recettes & favoris, à propos (attributions des sources), déconnexion.

Pages hors onglets : Connexion, Onboarding (assistant en 4 étapes au premier lancement).

Design : thème sombre (`#0B0D10` fond, `#151920` cartes), accent **vert-lime `#C6FF3D`** (énergie, sport), secondaires : protéines `#4FC3F7`, glucides `#FFB74D`, lipides `#F06292`, eau `#29B6F6`. Typo système (`-apple-system`, chiffres `tabular-nums`). Cibles tactiles ≥ 48 px, actions principales en bas de l'écran (pouce), `safe-area-inset` respectées.

## 9. Hors ligne & PWA

- Service worker (`web/src/sw.ts`, Workbox via `injectManifest`) : précache de l'app shell, stratégie *network-first* pour `/api/exercises*` et `/media/*` (cache), *network-only* pour le reste de l'API. Gère `push` et `notificationclick`.
- **Séance en cours** : état complet stocké dans IndexedDB (`idb-keyval`) à chaque modification ; synchronisation `PUT /api/workouts/:id` (débounce 1 s, file de rejeu si hors ligne, au retour du réseau `online` et au démarrage). Les identifiants (UUID) sont générés par le client → idempotent.
- Le minuteur de repos est calculé à partir d'un horodatage de fin (pas d'un compteur) → survit au rechargement. Son via Web Audio (débloqué au premier tap) + notification push programmée côté serveur (`POST /api/push/rest-timer`), annulée si l'utilisateur passe à la série suivante.
- Bandeau « Hors ligne » global ; les mutations échouées affichent un message clair.

## 10. Sources de données externes

| Donnée | Source | Licence | Intégration |
|---|---|---|---|
| Aliments génériques | Base de données suisse des valeurs nutritives V 7.1 (OSAV) | Gratuit, usage commercial permis, **mention de la source obligatoire** | Convertie en JSON (`server/src/seed/swiss-foods.json`) et importée au 1er démarrage. Mention dans « À propos ». |
| Produits emballés | Open Food Facts (API v2) | ODbL (données) | Requêtes en ligne depuis le backend, résultat mis en cache dans `foods` (source `off`). Mention dans « À propos ». |
| Exercices | free-exercise-db (yuhonas) | Unlicense (domaine public) | Métadonnées JSON embarquées (`server/src/seed/exercises.json`) ; noms traduits en français (`exercises-fr.json`) ; images téléchargées en tâche de fond au 1er démarrage vers `DATA_DIR/exercises` |

## 11. Intégration Claude (Anthropic)

- SDK officiel `@anthropic-ai/sdk`, modèle `claude-opus-5-5` (recommandé par la doc officielle, vision incluse), configurable par `CLAUDE_MODEL`.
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
| 6 | `phase/6-finitions` | E2E complets, robustesse, docs finales |
