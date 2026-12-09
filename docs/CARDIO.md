# Cardio (phase 18)

Saisie des activités d'endurance, énergie estimée, records et progression. Code : `shared/cardio.ts` (calculs purs,
testés), `server/src/services/cardio.ts` et `routes/cardio.ts`, `web/src/lib/cardio.ts` (affichage, file hors ligne,
chronomètre), `web/src/pages/training/cardio/`.

## Activités et champs

| Clé | Activité | Rythme affiché | Dénivelé proposé |
| --- | --- | --- | --- |
| `run` | Course à pied | allure min/km ou min/mi | oui |
| `walk` | Marche | allure | oui |
| `hike` | Randonnée | allure | oui |
| `ride_outdoor` | Vélo (extérieur) | vitesse km/h ou mph | oui |
| `ride_indoor` | Home trainer | vitesse | non |
| `swim` | Natation | allure /100 m ou /100 yd | non |
| `row` | Rameur | allure | non |
| `elliptical` | Vélo elliptique | allure | non |
| `other` | Autre activité | allure | non |

- **Saisie rapide** : activité, durée (h / min / s) et distance (facultative). « Plus d'options » déplie la date et
  l'heure (saisie après coup), le dénivelé positif, la fréquence cardiaque moyenne (30–250 bpm), l'effort ressenti
  (RPE 1 à 10) et les remarques (1000 caractères au plus).
- **Stockage métrique** : distance en mètres (arrondie à 0,1 m ; 0 → absente), dénivelé en mètres, durée en secondes
  (1 s à 24 h). La distance et le dénivelé sont saisis et affichés dans l'unité de l'utilisateur (`UnitInput`,
  quantités `distance` km ↔ mi et `elevation` m ↔ ft de `web/src/lib/units.ts`) : 5 mi → 8046,7 m.
- **Date** : la date locale de la séance est calculée par le serveur à partir de `started_at` et du fuseau des
  préférences.

## Chronomètre

Un chronomètre simple (démarrer, pause, reprendre, terminer, annuler) est enregistré dans `localStorage`
(`cardio-stopwatch` : début, temps cumulé, période en cours). Il ne dépend d'aucun minuteur en arrière-plan : le temps
écoulé est recalculé à partir des horodatages, donc il survit au rechargement, à la fermeture de l'application et à la
perte du réseau. « Terminer » ouvre la saisie pré-remplie (`/entrainement/cardio/nouveau?chrono=1`). Il est effacé à la
déconnexion.

## Hors ligne et synchronisation

Chaque séance a un identifiant UUID généré par le client. L'enregistrement passe par une file IndexedDB
(`cardio-sync-queue`, dernière action par séance) puis `PUT /api/cardio/:id`, **idempotent** (upsert) : un renvoi après
une coupure ne crée pas de doublon. La file est rejouée au retour du réseau et au retour au premier plan. Une erreur
définitive (validation) abandonne la saisie avec un message ; une suppression déjà faite (404) est ignorée.

## Énergie estimée (MET)

`kcal ≈ MET × poids (kg) × durée (h)` (1 MET ≈ 1 kcal/kg/h), avec la dernière pesée connue à la date de la séance.
Sans pesée, l'énergie n'est pas calculée. C'est une **estimation** (souvent ±20 % ou plus selon la personne, le
terrain, la technique) : elle est toujours affichée précédée de « ≈ » et du mot « estimation ».

Choix du MET (`metFor`, arrondi à 0,1) :

1. **Course, marche, vélo extérieur avec une distance** : vitesse moyenne, dernier palier atteint dans la table de
   vitesse ci-dessous.
2. **Sinon** (pas de distance, home trainer, natation, rameur, elliptique, randonnée, autre) : intensité déduite de
   l'effort ressenti — RPE 1–3 légère, 4–6 modérée (aussi sans RPE), 7–8 soutenue, 9–10 très soutenue. Randonnée et
   marche sans vitesse : un dénivelé ≥ 60 m par km fait passer à l'intensité supérieure.

### Tables de vitesse

Valeurs du Compendium (rubriques « running », « walking », « bicycling »), vitesses converties des mph en km/h :

| Course (km/h → MET) | Marche (km/h → MET) | Vélo extérieur (km/h → MET) |
| --- | --- | --- |
| < 8,0 → 6,0 | < 3,2 → 2,0 | < 16,1 → 4,0 |
| 8,0 → 8,3 | 3,2 → 2,8 | 16,1 → 6,8 |
| 8,4 → 9,0 | 4,0 → 3,0 | 19,3 → 8,0 |
| 9,7 → 9,8 | 4,8 → 3,5 | 22,5 → 10,0 |
| 10,8 → 10,5 | 5,6 → 4,3 | 25,7 → 12,0 |
| 11,3 → 11,0 | 6,4 → 5,0 | 32,2 → 15,8 |
| 12,1 → 11,5 | 7,2 → 7,0 | |
| 12,9 → 11,8 | 8,0 → 8,3 | |
| 13,8 → 12,3 | | |
| 14,5 → 12,8 | | |
| 16,1 → 14,5 | | |
| 17,7 → 16,0 | | |
| 19,3 → 19,0 | | |
| 20,9 → 19,8 | | |
| 22,5 → 23,0 | | |

### Table par intensité

| Activité | Légère | Modérée | Soutenue | Très soutenue | Rubrique du Compendium |
| --- | --- | --- | --- | --- | --- |
| Course | 7,0 | 8,0 | 11,0 | 12,8 | running (jogging, vitesses courantes) |
| Vélo extérieur | 5,8 | 7,5 | 10,0 | 12,0 | bicycling (loisir, effort léger à vigoureux) |
| Home trainer | 4,8 | 6,8 | 8,8 | 11,0 | stationary bicycling (effort très léger à vigoureux) |
| Marche | 2,8 | 3,5 | 5,0 | 6,3 | walking (lente, modérée, rapide, très rapide) |
| Randonnée | 5,3 | 6,0 | 7,8 | 7,8 | hiking (cross-country ; avec sac / montée) |
| Natation | 5,8 | 7,0 | 9,8 | 10,0 | swimming (crawl lent à rapide, loisir) |
| Rameur | 4,8 | 7,0 | 8,5 | 12,0 | rowing, stationary (effort léger à très vigoureux) |
| Elliptique | 4,0 | 5,0 | 6,5 | 7,5 | elliptical trainer (effort léger à vigoureux) |
| Autre | 3,0 | 4,5 | 7,0 | 8,0 | valeurs génériques d'activité légère à vigoureuse |

### Sources

- Ainsworth B. E. et al., « 2011 Compendium of Physical Activities: a second update of codes and MET values »,
  *Medicine & Science in Sports & Exercise*, 43(8), 2011, p. 1575-1581.
- Herrmann S. D. et al., « 2024 Adult Compendium of Physical Activities: A third update of the energy costs of human
  activities », *Journal of Sport and Health Science*, 13(1), 2024, p. 6-12 ; site
  pacompendium.com (tables par rubrique).

Les valeurs ont été arrondies et regroupées par paliers ; aucune table du Compendium n'est reproduite telle quelle.
Le MET « adulte » surestime souvent la dépense chez les personnes âgées ou très entraînées : raison de plus pour ne
présenter qu'une estimation.

## Objectif calorique : jamais modifié automatiquement

L'énergie estimée est affichée (Aujourd'hui, Cardio, historique) mais **n'est pas ajoutée à l'objectif** par défaut
(docs/DECISIONS.md, 2026-12-09). Une préférence explicite, désactivée par défaut — Profil › Préférences, « Ajouter
l'activité à l'objectif du jour » (`activity_to_target`) — ajoute l'énergie estimée du jour à l'objectif **affiché**
sur Aujourd'hui, en ligne séparée (« + X kcal d'activité »). Les objectifs stockés et ceux des autres écrans restent
inchangés.

## Records et progression

- Par activité : distance la plus longue, durée la plus longue ; pour la course, la marche et la randonnée, meilleure
  allure **moyenne** d'une séance d'au moins 1 / 5 / 10 km (une séance ne porte que des totaux : ce n'est pas un segment
  chronométré). À égalité, la séance la plus ancienne garde le record.
- À l'enregistrement, la réponse du `PUT` indique les records battus (`new_records`), comparés aux séances antérieures
  ou simultanées de la même activité ; l'application l'annonce (« Nouveau record : … ! »).
- `GET /api/cardio/stats?activity=&weeks=` : résumé par semaine (lundi → dimanche, dates locales, semaines vides
  comprises), records, points de progression (distance, durée, allure). Écrans : Entraînement › Cardio (semaine,
  graphique, records, historique filtrable) et Progrès › Cardio.
- Le cardio apparaît aussi dans l'historique d'entraînement (mêlé aux séances de musculation, par date), sur Aujourd'hui
  (carte d'entraînement : activités du jour et énergie estimée) et fait d'un jour un **jour d'entraînement**
  (`cardioSessionSource` dans `TRAINING_DAY_SOURCES`, `server/src/services/trainingDay.ts`).

## API

| Route | Rôle |
| --- | --- |
| `GET /api/cardio?activity=&limit=&before=` | Liste (récentes d'abord, 50 par défaut, 200 au plus) |
| `GET /api/cardio/stats?activity=&weeks=` | Semaines (1 à 104, 12 par défaut), records, progression |
| `GET /api/cardio/:id` | Une séance (404 si elle appartient à un autre utilisateur) |
| `PUT /api/cardio/:id` | Création ou modification idempotente ; renvoie la séance et `new_records` |
| `DELETE /api/cardio/:id` | Suppression (204) |

Toutes les requêtes sont filtrées par `user_id` de la session ; les routes à identifiant sont dans la matrice IDOR.
L'export du compte contient `cardio_sessions` ; la suppression du compte les efface (cascade).
