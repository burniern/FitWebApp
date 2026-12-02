# FitWebApp — consignes pour les agents

PWA de suivi **fitness + nutrition**, gratuite et ouverte au public (voir `docs/LANCEMENT_PUBLIC.md`), (inspirée de MyFitnessCoach et Foodvisor), auto-hébergée sur un NAS Synology (Docker), utilisée sur iPhone (écran d'accueil) via Tailscale en HTTPS.

**Lire d'abord** : `docs/LANCEMENT_PUBLIC.md` (normatif, phases 10+), `docs/SECURITE.md` (normatif depuis la phase 7 : multi-utilisateurs, isolation par `user_id`, Cloudflare Access), `docs/ARCHITECTURE.md` (pile, modèle de données, API, écrans, phases), `docs/DECISIONS.md`, `docs/PROGRESS.md`. Le contrat d'API est `shared/types.ts`.

## Règles non négociables

1. **Interface multilingue** (FR, DE, IT, EN) : aucun texte visible en dur — tout passe par l'i18n ; formats via `Intl` dans la locale de l'utilisateur. Le français reste la langue de référence.
2. **Stockage et calculs en métrique** (g, kg, ml, cm, kcal, °C) ; l'affichage suit la préférence de l'utilisateur (métrique par défaut, impérial au choix). Jamais de « cal » ambigu.
3. **Aucun secret dans le dépôt.** Les secrets viennent de `.env` sur le NAS (`.env.example` documente les variables). Ne jamais committer `.env`.
4. **Les appels à l'API Claude sont toujours simulés dans les tests** (client injecté dans `buildApp`). Aucun test ne doit appeler un service externe réel (Anthropic, Open Food Facts, GitHub) : utiliser des mocks / `fetch` injecté.
5. **Responsive à 100 %** (iPhone, tablette, PC), accessible de 20 à 80 ans (WCAG 2.2 AA, mode « grand confort », taille de texte du système), thèmes clair/sombre/auto, cibles ≥ 48 px, gros chiffres `tabular-nums`.
10. **Aucun parcours ne dépend de l'IA** : l'IA est un bonus soumis à quota ; toujours proposer l'alternative sans IA.
6. Safari iOS : pas de `BarcodeDetector` (utiliser `@zxing/browser`), pas de vibration (utiliser son + Web Push), Web Push seulement en PWA installée (iOS ≥ 16.4).
7. TypeScript strict partout, pas de `any` non justifié. Validation des entrées serveur avec zod.
8. **Isolation des données** : toute requête SQL sur des données personnelles est filtrée par `user_id` de la session ; ressource d'autrui → 404. Toute nouvelle route est couverte par la matrice de tests IDOR. Rôle et `user_id` ne sont jamais lus depuis le corps de la requête.
9. `main` doit toujours être déployable : chaque fusion déclenche un déploiement sur le NAS.

## Commandes

```bash
npm run install:all      # installe server/, web/, e2e/
npm run dev              # backend (3000) + frontend Vite (5173, proxy /api)
npm test                 # tests unitaires/intégration (shared + server + web)
npm run typecheck        # tsc --noEmit sur server et web
npm run build            # build web puis server
npm run e2e              # Playwright (format iPhone) contre le build
```

Tests backend : `cd server && npx vitest run`. Node 22+ requis (module `node:sqlite`).

## Conventions de code

- Backend : `buildApp(opts)` dans `server/src/app.ts` reçoit ses dépendances (db, config, claude, fetch, push) → testable avec `app.inject()`. Une route = un fichier `server/src/routes/<domaine>.ts` exportant un plugin Fastify. Logique métier dans `services/`. SQL brut via des petites fonctions de dépôt ; migrations SQL numérotées dans `server/src/db/migrations/`.
- Frontend : pages dans `web/src/pages`, composants dans `web/src/components`, appels API via `web/src/api/client.ts` (fetch typé + gestion 401 → redirection connexion) et hooks React Query. Tailwind avec les couleurs du thème définies dans `tailwind.config.ts`.
- Calculs partagés (nutrition, 1RM…) dans `shared/`, sans dépendance, testés.
- Messages de commit en français, à l'impératif, concis.

## Organisation

L'agent architecte (session principale) découpe, délègue aux sous-agents de `.claude/agents/` (backend, frontend, devops, testeur-relecteur), relit et intègre. Une branche par phase (`phase/N-nom`), fusion sur `main` uniquement si : build OK, tests verts, validation du testeur-relecteur. Toute décision importante → `docs/DECISIONS.md`. Avancement → `docs/PROGRESS.md`.
