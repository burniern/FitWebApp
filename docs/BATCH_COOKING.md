# Batch cooking — plats équilibrés à partir de vraies recettes (phase 9)

Demande de l'utilisateur (2026-12-02) : générer un plan de **batch cooking** équilibré selon son régime (objectifs kcal/macros du profil), avec recettes et liste des courses — **de vraies recettes trouvées, pas des approximations**.

Choix de l'utilisateur (questions interactives du 2026-12-02) :
- **100 % gratuit, jamais d'IA** pour cette fonction : aucun appel à l'API Claude ni à un service payant.
- Sites : Fooby, Betty Bossi, Swissmilk, Marmiton, CuisineAZ, Ricardo, 750g (« Cuisine libre » retiré : cuisine-libre.org ne répond plus et cuisine-libre.fr est un autre site sans recettes structurées).
- Plan **entièrement paramétrable** à chaque génération.
- Portions : celles de l'utilisateur selon ses objectifs + convives en option.
- Liste des courses : à cocher par rayon, bouton Partager, **ordre des rayons personnalisable** (mémorisé).
- **Photos des plats affichées.**
- Repas prévus : affichés « prévus » dans le journal, **un tap pour confirmer**.
- **Appareils de cuisine renseignés dans l'app** (filtre des recettes).
- Aucune contrainte alimentaire par défaut (réglable à chaque plan).
- **Noms de repas suisses dans toute l'application** : Petit-déjeuner (matin) · Dîner (midi) · Souper (soir) · Collations. Les clés techniques (`breakfast`, `lunch`, `dinner`, `snack`) ne changent pas.

## 1. Principe : l'application cherche, lit, choisit et calcule — sans IA

| Étape | Méthode | Garantie |
|---|---|---|
| 1. Trouver des recettes | Le backend interroge les **pages de recherche publiques** des sites (une « source » par site, adaptateur dédié), **première page uniquement**, en respectant `robots.txt`, avec des requêtes construites à partir des paramètres (repas, envies, régime) et d'un vocabulaire embarqué de plats adaptés au batch cooking ; il extrait les liens de recettes | Sources réelles, aucune génération |
| 2. Lire la recette | Le backend télécharge chaque page et lit les données structurées **schema.org `Recipe` (JSON-LD)** | Ingrédients, quantités, étapes, portions, temps et image **exactement tels que publiés**. Pas de JSON-LD `Recipe` valide → recette ignorée |
| 3. Filtrer | Règles déterministes sur les **ingrédients et étapes réels** : régime (listes de mots-clés : viande, poisson, lactose, gluten, porc…), exclusions, temps total, **appareils requis** (four, micro-ondes, robot/Thermomix, mixeur, cuiseur, air fryer, autocuiseur… détectés dans les étapes) vs appareils de l'utilisateur, conservation (plats mijotés, gratins, salades composées… vocabulaire batch) | Explicable : la raison de chaque rejet est connue |
| 4. Nutrition | Analyseur d'ingrédients déterministe (quantité, unité, nom) + **base suisse** (FTS + table de synonymes embarquée) + table de **poids unitaires** embarquée | Valeurs **calculées** ; poids estimés et ingrédients non reliés signalés ; couverture nutritionnelle affichée |
| 5. Choisir et équilibrer | Score déterministe : adéquation kcal/protéines par portion à l'objectif du repas, couverture nutritionnelle, variété (ingrédient principal, type de plat), temps, conservation | Pas d'aléatoire non reproductible (graine enregistrée avec le plan) |
| 6. Organiser la session | Règles : cuissons longues et four d'abord, regroupement par appareil, découpes communes | Ordre proposé, recettes jamais modifiées |

Si le site publie `nutrition` (JSON-LD), elle est affichée en contrôle croisé ; un écart > 25 % est signalé.

**Import par lien** (gratuit) : l'utilisateur peut aussi coller l'adresse d'une recette de n'importe quel site autorisé ; elle rejoint sa **bibliothèque de recettes batch**, utilisée en priorité par le générateur (en plus de la recherche).

Robustesse : les adaptateurs de recherche dépendent du HTML des sites ; chaque adaptateur est testé sur une page de résultats enregistrée, et un adaptateur en panne est ignoré (les autres sources et la bibliothèque continuent de fonctionner). Les sites dont la recherche n'est pas exploitable sans JavaScript sont disponibles **par import de lien** uniquement (documenté dans l'app).

## 2. Paramètres d'une génération

- Date de début ; nombre de **jours** (1 à 7).
- **Repas couverts** par jour : petit-déjeuner, dîner, souper, collation (n'importe quelle combinaison).
- Nombre de **recettes différentes** (1 à 6) ; option « même plat pour dîner et souper » autorisée ou non.
- Temps actif maximum de la session ; temps maximum par recette.
- Régime / contraintes (végétarien, végétalien, sans gluten, sans lactose, sans porc), exclusions libres, envies libres (mots-clés : « curry », « lentilles », « four »…).
- **Convives** supplémentaires (0 à 6 adultes) pour les quantités.
- Appareils : ceux du profil (modifiables pour ce plan).

Objectif par repas = objectif quotidien × part du repas (petit-déjeuner 25 %, dîner 35 %, souper 30 %, collation 10 %).

## 3. Liste des courses

- Agrégation des ingrédients mis à l'échelle de toutes les recettes, **unités métriques uniquement** (g, kg, ml, l ; cl/dl convertis ; cuillères converties ; pièces avec poids estimé), fusion des doublons.
- Rayons : fruits & légumes, viandes & poissons, crèmerie & œufs, boulangerie, épicerie, conserves, surgelés, épices & condiments, boissons, autres — catégorie déduite de la base suisse ou d'une table de mots-clés ; **ordre des rayons personnalisable** (glisser ou flèches), mémorisé par utilisateur.
- Cases à cocher persistantes (utilisables hors ligne en magasin), bouton **Partager** (texte), copier.

## 4. Intégration

- Plan en calendrier (jour → repas → plat, portion en g, kcal, protéines).
- **Journal** : les repas du plan apparaissent comme « Prévu » dans le journal du jour ; **un tap pour confirmer** (entrée créée avec la nutrition exacte de la portion), ou ignorer.
- Recettes retenues copiées dans **Mes recettes** (lien source, site, ingrédients publiés et correspondance base suisse).
- Remplacer une recette du plan ; historique des plans.
- **Profil › Ma cuisine** : appareils disponibles, ordre des rayons.

## 5. Sécurité et contraintes

- **Récupération des pages (SSRF)** : uniquement `https`, uniquement les domaines de `RECIPE_SITES` (+ `www.`), redirections re-vérifiées, résolution DNS refusant les IP privées/locales, taille max 3 Mo, délai 10 s, `User-Agent` identifiable, `robots.txt` respecté (cache 24 h), **au plus 1 requête/s par site**, cache des pages 7 jours, cache des recherches 24 h.
- **Photos** : servies par un **proxy d'images du backend** (`/api/batch/image/:id`) limité aux URL d'images présentes dans le JSON-LD des recettes stockées, mêmes protections SSRF, type vérifié par signature (JPEG/PNG/WebP/AVIF), taille max 2 Mo, mises en cache sur le NAS. La CSP reste `img-src 'self' data: blob:`.
- Le contenu des pages est une **donnée non fiable** : texte brut uniquement (balises supprimées, entités décodées), longueur bornée, jamais de HTML rendu.
- Limitation de politesse : `BATCH_DAILY_LIMIT` (défaut 10 générations/jour/utilisateur), coût nul.
- Droit d'auteur : usage privé, **source et lien toujours affichés**, aucune republication.
- Isolation : `user_id` sur toutes les nouvelles tables personnelles, matrice IDOR étendue ; caches de pages/images partagés (contenu public).
- Tests : réseau **toujours simulé** (pages de recherche et de recettes enregistrées en fixtures), y compris JSON-LD absent/malformé, redirection hors domaine, IP privée, page géante, image piégée.

## 6. Faisabilité vérifiée (2026-12-02)

| Site | Recherche automatique | Lecture des recettes | Utilisation |
|---|---|---|---|
| marmiton.org | oui (robots.txt l'autorise, 1re page) | JSON-LD | recherche + import par lien |
| swissmilk.ch | oui | microdonnées schema.org (pas de JSON-LD) | recherche + import par lien |
| bettybossi.ch | interdite par robots.txt | JSON-LD | import par lien |
| cuisineaz.com | interdite par robots.txt | JSON-LD | import par lien |
| 750g.com | interdite par robots.txt | JSON-LD | import par lien |
| ricardocuisine.com | résultats chargés en JavaScript | JSON-LD | import par lien |
| fooby.ch | non vérifiable depuis l'environnement de développement | — | import par lien (à confirmer) |

Les microdonnées schema.org sont lues en repli quand une page n'a pas de JSON-LD (nécessaire pour Swissmilk).
