# Avancement

## Fait
- **Phase 1 — Fondations** (fusionnée) : squelette server/web/shared, authentification par mot de passe (session 180 jours, limitation des tentatives), schéma SQLite complet + migrations, PWA (manifest, icônes iOS, service worker), design system sombre, Dockerfile multi-arch, docker-compose (app + Watchtower), CI GitHub Actions (tests, E2E Playwright iPhone, build et push GHCR), README d'installation, sauvegarde quotidienne de la base.

- **Phase 2 — Profil & objectifs** (fusionnée) : onboarding en 4 étapes, calcul Mifflin-St Jeor + activité + objectif, macros, objectifs automatiques (suivent la dernière pesée) ou manuels, pesées et mensurations avec graphiques (tendance 7 jours), écran À propos (sources).

- **Phase 3 — Nutrition** (fusionnée) : base suisse (1246 aliments) importée au démarrage, Open Food Facts (code-barres, recherche, cache local), recherche plein texte sans accents, journal par repas, eau, saisie manuelle et ajout rapide, scan ZXing, analyse photo par Claude (corrigeable), repas favoris, recettes par portion, micronutriments, tableau de bord du jour, historique nutrition.

- **Phase 4 — Entraînement** (fusionnée) : 876 exercices free-exercise-db (noms en français, images téléchargées sur le NAS au 1er démarrage, consignes traduites à la demande par Claude), recherche classée, séance en cours hors ligne (IndexedDB + synchro idempotente), reprise des charges de la dernière fois, minuteur de repos avec son et push, modèles, 4 programmes tout faits, programmes générés par Claude et modifiables, records (charge max, 1RM Epley, volume), progression par exercice, historique. Correctif de sécurité : contournement de l'authentification par chemin encodé (`/%61pi/...`) corrigé.

- **Phase 5 — Notifications** (fusionnée) : Web Push (clés VAPID auto-générées), activation guidée sur iPhone (PWA installée), notification de fin de repos planifiée par le serveur, rappels configurables (repas, eau, séances, personnalisés) au fuseau Europe/Zurich, contenus utiles (kcal restantes, eau bue, prochaine séance).

## En cours
- Phase 6 — Finitions

## Reste à faire
- (voir phase 6)

## Limites connues
- La limitation des connexions est en mémoire (remise à zéro au redémarrage).
