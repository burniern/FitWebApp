# Entraînement + (phase 20)

Séances maison au poids du corps, étirements après la séance, supersets et circuits, records au poids du corps et
échauffement calculé. Tout fonctionne **sans IA** et **hors ligne** comme le reste de la séance en cours.

## 1. Séances et programmes maison

- 22 exercices maison `FWA_*` (`server/src/seed/homeExercises.ts`) : pompes (inclinées, genoux, classiques, diamant,
  piquées), dips sur chaise, squat, fentes arrière, split squat, montées sur chaise, ponts fessiers, chaise au mur,
  gainages (ventral, latéral), dead bug, bird dog, superman, Y au sol, mountain climber, jumping jack, burpee.
  Textes **rédigés pour FitWebApp** (aucune copie), en FR / DE-CH (« Sie », sans « ß ») / IT (« Lei ») / EN-GB, avec
  une consigne de sécurité ; niveaux débutant → avancé ; `loadable = 0` (le coach ne propose jamais de charge),
  `measure = 'time'` pour les tenues et le cardio.
- 11 étirements `FWA_*_Stretch` (mêmes règles), utilisés par le bloc d'étirements.
- 3 programmes tout faits `home = 1` : « Maison débutant, sans matériel » (séries classiques), « Maison
  intermédiaire, en supersets », « Circuit maison confirmé » (circuit corps entier + supersets). Affichés dans le
  groupe « À la maison, sans matériel » de la liste des programmes ; duplicables et modifiables comme les autres.

## 2. Étirements après la séance

`shared/stretches.ts` : à partir des muscles principaux des séries de travail validées (`muscle → nombre de
séries`), on choisit un étirement par muscle non encore couvert, du plus au moins sollicité, **6 au plus**, tenue de
**30 s** (par côté pour les étirements unilatéraux). Le bloc est proposé sur le récapitulatif, **facultatif** (« Pas
cette fois »), avec un minuteur par étirement et par côté (bip, sans vibration iOS) et « Passer » à tout moment. Rien
n'est enregistré : simple guidage.

Source : ACSM, *ACSM's Guidelines for Exercise Testing and Prescription*, 11ᵉ éd. (2021) — étirements statiques de
10 à 30 s par muscle (30 à 60 s chez les personnes âgées), 2 à 4 répétitions, sans douleur. FitWebApp retient 30 s
une fois, adapté à un retour au calme.

## 3. Supersets et circuits

Modèle de données (`shared/types.ts`, `shared/groups.ts`) :

- `ExerciseGroup { key: 'A'…'Z', kind: 'superset' | 'circuit', rounds: 1…20, rest_s: 0…900 }`.
- Modèles et jours de programme : `TemplateExercise.group` + `groups[]` ; membres **consécutifs**, 2 à 12 par
  groupe ; séries de chaque membre = nombre de tours (normalisé côté serveur).
- Séance : `WorkoutSet.group_key` + `Workout.groups` (colonne JSON) — les séries réelles de chaque membre font foi.
  Après un déplacement / une suppression, les groupes sont réparés (`repairWorkoutGroups`) : un groupe non contigu ou
  réduit à un exercice disparaît.

Déroulé : un tour = une série de chaque membre (A1, A2, A3…) **sans repos**, puis le repos du groupe **après le
dernier exercice du tour** (`restAfterSet`). Les échauffements d'un membre passent avant ses tours
(`workoutSequence`). Le mode salle suit cet ordre (« A2 · Superset · Tour 2/3 », « Ensuite : … »). Superset et
circuit ne diffèrent que par le libellé et l'usage (2 exercices en général vs tout un circuit) : la logique est la
même.

Édition : « Grouper avec l'exercice suivant » (éditeur de modèles et de programmes, menu d'un exercice en séance),
« Réglages du groupe » (type, tours — modèles seulement —, repos), « Retirer du groupe ». Les groupes sont inclus
dans l'export du compte (colonnes `groups` et `group_key`) et dans « Enregistrer comme modèle ».

## 4. Records au poids du corps

Calculés à la lecture (aucune table) à partir des séries de travail validées :

- **max de répétitions** en une série : séries sans charge (`weight_kg` nul ou 0) avec répétitions ;
- **tenue la plus longue** : séries au temps (`duration_s`).

Ils apparaissent dans `GET /api/records`, la fiche exercice, Progrès › Records et le récapitulatif (`kind` `reps` /
`duration` de `FinishWorkoutResponse.records`, toast « Nouveau record »). Un record n'est « battu » que s'il existait
déjà une valeur précédente (pas de toast à la première séance). Les cases de charge ne s'affichent plus pour un
exercice jamais fait avec charge.

## 5. Échauffement calculé

`shared/warmup.ts` (`warmupPlan`), proposé en séance (« Échauffement calculé ») pour un exercice **chargé** dont la
première série de travail a une charge, sans échauffement saisi ni série de travail validée.

| Barre (barbell, barre EZ, barre configurée) | Autres charges (haltères, machine, poulie) |
|---|---|
| barre à vide × 10 | 40 % × 10 |
| 40 % × 5 | 60 % × 3 |
| 60 % × 3 | 80 % × 1 |
| 80 % × 1 | |

- Arrondi à la charge **réellement disponible** du matériel configuré (disques, haltères fixes, pas de la machine) ;
  sans matériel configuré : 2,5 kg (ou pas par défaut de l'équipement) en métrique, **5 lb** en impérial. Barre par
  défaut 20 kg / 45 lb selon l'unité. Stockage toujours en kg.
- Étapes ignorées si elles ne dépassent pas l'étape précédente, atteignent la charge de travail ou passent sous la
  barre ; aucun échauffement pour le poids du corps, les élastiques, une charge ≤ barre ou < 20 kg hors barre.
- Séries insérées en tête de l'exercice, **marquées échauffement** (`is_warmup`), repos 60 s : exclues du volume, des
  records, du nombre de séries (récapitulatif, historique) et du coach. Le coach (« séance proposée ») utilise
  désormais le même calcul.

Sources : rampe classique des méthodes d'entraînement en force (M. Rippetoe, *Starting Strength*, 3ᵉ éd., 2011 :
barre à vide puis paliers croissants à répétitions décroissantes) et principe de l'échauffement spécifique de la
NSCA (G. Haff, N. Triplett, *Essentials of Strength Training and Conditioning*, 4ᵉ éd., 2016, chap. 14 : séries
d'approche progressives de faible volume avant les séries lourdes). Les pourcentages exacts sont un choix de
FitWebApp, simple et prudent.
