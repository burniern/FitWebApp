# Coach de musculation — surcharge progressive et matériel réel (phase 11)

Demande du propriétaire (2026-12-02) : sauvegarder ses charges pour chaque entraînement et avoir **un coach** qui fait progresser les charges, en pouvant **demander une séance** ou **faire la sienne**, avec une **gestion des poids réellement disponibles** (machines, haltères, barre).

Choix du propriétaire (questions interactives) :
- Méthode : **double progression** par défaut.
- « Demander une séance » : **coach gratuit, sans IA**, illimité (règles déterministes).
- Matériel : **profils de salle** (plusieurs lieux), **haltères** (liste de poids ou haltères réglables), **barre + disques**, **machines** (pas et maximum par machine).
- Stagnation : **juste signaler** (avec conseils), sans modifier les charges automatiquement.

Principe transverse : **100 % gratuit, sans IA**, explicable (chaque suggestion indique pourquoi), l'utilisateur garde toujours la main (il peut modifier toute charge proposée).

## 1. Sauvegarde des charges

- Chaque série terminée est enregistrée avec la **charge ET le nombre de répétitions réellement faites** (plus la cible proposée par le coach et la mention échauffement). La saisie des répétitions est rapide : la cible est pré-remplie, boutons −/+ d'une répétition, validation d'un tap. L'historique affiche « charge × répétitions » série par série (ex. 60 kg × 12, 12, 10). En plus : **lieu** de la séance et **équipement** utilisé par exercice (ex. « Presse à cuisses — machine Technogym du lieu Salle »), pour que l'historique et les suggestions soient **par exercice ET par équipement** (une presse ≠ une autre).
- Fiche exercice : historique par lieu/équipement, meilleure série, charge de travail actuelle, prochaine cible.

## 2. Double progression

Pour chaque exercice d'une séance : **fourchette de répétitions** `[min, max]` (ex. 8–12 ; issue du programme/modèle, sinon de l'objectif : force 4–6, hypertrophie 8–12, endurance 12–15, seniors/reprise 10–15) et **nombre de séries de travail**.

Règle (dernière séance comparable : même exercice, même équipement) :
1. Si **toutes** les séries de travail ont atteint `max` → **augmenter la charge** au **palier suivant réellement disponible** (voir §3) ; cible de répétitions = `min`.
2. Sinon → **garder la charge** ; cible = répétitions de la dernière fois **+1** sur la première série qui n'a pas atteint `max` (sans dépasser `max`).
3. Si une série est tombée **sous `min`** → garder la charge (signal « séance difficile », pas de baisse automatique).
4. Première fois : charge vide/proposée par l'utilisateur, ou estimation prudente pour les exercices au poids du corps ; le coach demande une **série test** et calibre ensuite.
5. Exercices au poids du corps : progression en répétitions puis variante plus difficile suggérée (lestage si l'utilisateur a des disques/ceinture).

Pré-remplissage de la séance : chaque série affiche la **charge cible** et la **cible de répétitions** du coach, avec une étiquette « +2,5 kg » / « +1 rép. » / « même charge » et l'explication (« Vous avez fait 3×12 la dernière fois → on monte à 62,5 kg »). L'utilisateur peut modifier.

**Stagnation** (choix : signaler seulement) : si la charge n'a pas augmenté et que le total de répétitions n'a pas progressé sur **3 séances comparables**, afficher « Stagnation » sur l'exercice avec des conseils (sommeil, nutrition — lien vers les objectifs protéines —, technique, variante, décharge manuelle possible). Aucune modification automatique.

## 3. Matériel et poids disponibles (profils de salle)

- **Lieux** : un ou plusieurs (« Salle », « Maison », « Hôtel »…), un lieu par défaut ; choisi au début de la séance (mémorisé).
- **Haltères** : soit une **liste de poids** (générateur : de 2 à 30 kg par 2 kg, plus ajouts manuels), soit **réglables** (poignée + disques).
- **Barres** : barre(s) avec leur poids (olympique 20 kg, femme 15 kg, EZ 10 kg…) et **disques** disponibles (poids × nombre de paires). Le coach calcule le **chargement par côté** (« 20 kg + de chaque côté : 15 + 2,5 ») et les charges atteignables.
- **Machines** : machines nommées (ou génériques par type : poulie, presse, pec deck…) avec **pas** (ex. 5 kg, 7 kg, 2,5 kg), **minimum**, **maximum**, et éventuellement un **poids d'appoint** (micro-plaque) ; association machine ↔ exercice(s).
- **Kettlebells**, **élastiques** (niveaux), **poids du corps** + lest.
- Le « palier suivant » d'un exercice = la plus petite charge disponible strictement supérieure, selon l'équipement utilisé (haltères : poids suivant de la liste ; barre : plus petite combinaison de disques réalisable ; machine : +pas). Si le saut est grand (> 10 % de la charge actuelle), le coach propose plutôt **+1 à +2 répétitions** au-delà de `max` (« saut de charge trop grand ») avant de monter.
- Sans profil configuré : pas par défaut (barre 2,5 kg, haltères 2 kg, machines 5 kg), avec une invitation à configurer son matériel.

## 4. « Demander une séance » au coach (gratuit, sans IA)

Entrées : programme actif (s'il existe : jour suivant de la rotation), sinon **objectif** du profil (force, hypertrophie, perte de gras, forme générale), **temps disponible** (20–120 min), **lieu** (matériel disponible), **niveau**, **muscles à éviter** (douleur), et l'historique (récupération).

Règles :
- **Récupération** : un groupe musculaire travaillé lourdement il y a moins de 48 h est évité (ou volume réduit) ; équilibre poussée/tirage/jambes sur la semaine.
- **Sélection** d'exercices compatibles avec le matériel du lieu (catalogue free-exercise-db filtré par équipement), polyarticulaires d'abord, puis isolation ; préférence pour les exercices déjà pratiqués (charges connues).
- **Volume** adapté au temps : nombre d'exercices et de séries, repos selon l'objectif ; échauffement proposé pour le premier exercice lourd.
- **Charges et répétitions cibles** calculées par la double progression (§2) et le matériel (§3).
- Résultat : séance prête à démarrer, modifiable (remplacer un exercice, retirer, ajouter), avec un court « pourquoi » par exercice. Option « Enregistrer comme modèle ».
- Seniors / mode grand confort : séance plus courte, machines et exercices stables privilégiés, fourchettes plus hautes, pas d'exercices à risque (ex. sauts, soulevés lourds) sauf choix explicite.

« Faire ma séance » : séance libre ou depuis un modèle/programme, avec les **mêmes suggestions de charge** du coach sur chaque exercice ajouté.

## 5. Interface

- Écran Entraînement : deux grands boutons **« Le coach me propose une séance »** et **« Je fais ma séance »** ; carte « Votre matériel » (lieu par défaut, lien vers la configuration).
- Séance en cours : par série, cible (charge × répétitions) + badge (+2,5 kg / +1 rép. / =), calculateur de disques pour la barre, sélecteur d'équipement (machine/haltères/barre) par exercice, indicateur de stagnation.
- **Profil › Mon matériel** : lieux, haltères, barres et disques, machines (avec association aux exercices).
- Récapitulatif de fin : progrès réalisés, prochaines cibles.

## 6. Données et contrat

Nouvelles tables personnelles (avec `user_id`, matrice IDOR) : `gym_locations`, `gym_equipment` (type, nom, réglages JSON : poids disponibles, pas, min, max, barre, disques), `exercise_equipment_link` (exercice ↔ équipement d'un lieu), `exercise_targets` (fourchette, méthode par exercice, dernière cible calculée), colonnes `workouts.location_id`, `workout_sets.equipment_id`. Logique pure (progression, paliers, chargement de barre, composition de séance) dans **`shared/coach.ts`** (sans dépendance, testée exhaustivement), utilisée côté serveur et côté client (fonctionne hors ligne pendant la séance).

Routes complémentaires (contrat dans `shared/types.ts`) : `GET /api/exercises/:id/history?equipment_id=&limit=&before=` (historique série par série, filtré par utilisateur, paginé par date) ; dans `GET /api/coach/suggestions`, `equipment_ids` accepte `0` (automatique) et `-1` (aucun équipement : pas par défaut). Le calcul des combinaisons de disques est borné (2048 charges par côté, 500 kg par côté, mémoïsé) contre les configurations exotiques.
