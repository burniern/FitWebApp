# Avancement

## Fait
- **Phase 1 — Fondations** (fusionnée) : squelette server/web/shared, authentification par mot de passe (session 180 jours, limitation des tentatives), schéma SQLite complet + migrations, PWA (manifest, icônes iOS, service worker), design system sombre, Dockerfile multi-arch, docker-compose (app + Watchtower), CI GitHub Actions (tests, E2E Playwright iPhone, build et push GHCR), README d'installation, sauvegarde quotidienne de la base.

- **Phase 2 — Profil & objectifs** (fusionnée) : onboarding en 4 étapes, calcul Mifflin-St Jeor + activité + objectif, macros, objectifs automatiques (suivent la dernière pesée) ou manuels, pesées et mensurations avec graphiques (tendance 7 jours), écran À propos (sources).

- **Phase 3 — Nutrition** (fusionnée) : base suisse (1246 aliments) importée au démarrage, Open Food Facts (code-barres, recherche, cache local), recherche plein texte sans accents, journal par repas, eau, saisie manuelle et ajout rapide, scan ZXing, analyse photo par Claude (corrigeable), repas favoris, recettes par portion, micronutriments, tableau de bord du jour, historique nutrition.

## En cours
- Phase 4 — Entraînement (relecture)
- Phase 5 — Notifications

## Reste à faire
- Phase 6 — Finitions

## Limites connues
- La limitation des connexions est en mémoire (remise à zéro au redémarrage).
