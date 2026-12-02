# Batch cooking — plats équilibrés à partir de vraies recettes (phase 9)

Demande de l'utilisateur (2026-12-02) : générer un plan de **batch cooking** équilibré **selon son régime** (objectifs kcal/macros du profil), avec **recettes**, **liste des courses**, etc. — **de vraies recettes trouvées, pas des approximations de l'IA**.

## 1. Principe : l'IA cherche et choisit, le serveur vérifie et calcule

| Étape | Qui | Garantie |
|---|---|---|
| 1. Recherche de recettes candidates | Claude, outil serveur `web_search` limité aux **sites autorisés** | Seulement des URL réelles de sites de recettes |
| 2. Récupération de la recette | **Le backend** télécharge la page lui-même et lit les données structurées **schema.org `Recipe` (JSON-LD)** publiées par le site | Ingrédients, quantités, étapes, portions, temps **exactement tels que publiés**. Page sans `Recipe` JSON-LD valide → recette **rejetée** (jamais reconstituée par l'IA) |
| 3. Vérification | Backend | La recette récupérée correspond bien à l'URL finale (après redirections, sur un domaine autorisé) ; le titre stocké est celui de la page |
| 4. Correspondance des ingrédients | Analyseur déterministe (quantité, unité, nom) + base suisse (FTS) ; Claude n'intervient que pour choisir **parmi les candidats proposés par le serveur** et pour les ingrédients sans unité métrique | Valeurs nutritives **calculées** depuis la base suisse (ou OFF) × grammes ; chaque ingrédient indique sa source et si le poids est **estimé** (ex. « 1 oignon » → 100 g, table embarquée) |
| 5. Équilibrage | Backend (calcul) | Taille de portion ajustée à l'objectif du repas (kcal), écart de protéines affiché ; recettes trop éloignées du profil écartées |
| 6. Organisation de la session | Claude (suggestion, marquée comme telle) | Ordre de préparation proposé à partir des étapes réelles ; jamais de modification des recettes |

Comparaison de contrôle : si le site publie `nutrition` (JSON-LD), elle est affichée à côté du calcul ; un écart > 25 % est signalé.

## 2. Paramètres d'une génération (réglables à chaque fois)

- Jours couverts : 2 à 7 (défaut 5) ; repas couverts : déjeuner, dîner (défaut), petit-déjeuner, collation.
- Nombre de recettes différentes : 2 à 5 (défaut 3) ; temps actif total maximum (défaut 2 h 30) ; matériel (four, plaques, cuiseur à riz…) facultatif.
- Régime / contraintes : végétarien, végétalien, sans gluten, sans lactose, sans porc, exclusions libres (allergies, aliments détestés), envies libres (« plats mijotés », « cuisine asiatique »).
- Portions : celles de l'utilisateur suivent ses objectifs ; **convives supplémentaires** (0 à 6 adultes) ajoutés aux quantités de courses.
- Conservation : recettes adaptées au batch cooking (4 jours au réfrigérateur, ou congélation indiquée).

Objectif par repas = objectif quotidien × part du repas (petit-déjeuner 25 %, déjeuner 35 %, dîner 30 %, collation 10 %, renormalisé selon les repas couverts restants hors plan).

## 3. Liste des courses

- Agrégation des ingrédients mis à l'échelle de toutes les recettes, **unités métriques uniquement** (g, kg, ml, l ; cl/dl convertis ; cuillères converties en ml/g ; pièces gardées en pièces avec leur poids estimé), fusion des doublons (même aliment de la base).
- Regroupement par **rayon** (fruits & légumes, viandes & poissons, crèmerie & œufs, épicerie, conserves, surgelés, épices & condiments, boulangerie, autres) — catégorie déduite de la base suisse, sinon par l'IA.
- **Placard** : liste personnelle d'ingrédients toujours disponibles (sel, poivre, huile d'olive…) exclus automatiquement (affichés à part, « à vérifier »).
- Cases à cocher persistantes, bouton **Partager** (texte via `navigator.share`, pour Rappels/Notes/WhatsApp) et copie.

## 4. Intégration avec le reste de l'app

- Plan en calendrier : quel plat, quel jour, quel repas, taille de portion (g), kcal et macros par portion.
- « Ajouter au journal » en un tap depuis le plan (portion exacte, valeurs calculées).
- Chaque recette retenue est enregistrée dans **Mes recettes** (avec lien source, site, ingrédients tels que publiés et correspondance base suisse) et réutilisable.
- Remplacer une recette du plan (nouvelle recherche ciblée) ; régénérer la liste des courses.
- Historique des plans.

## 5. Contraintes techniques et sécurité

- **Génération asynchrone** (1 à 3 min) : tâche en arrière-plan avec état (`queued`, `searching`, `fetching`, `matching`, `done`, `failed`), progression affichée, notification push à la fin.
- **Récupération des pages (SSRF)** : uniquement `https`, uniquement les domaines de `RECIPE_SITES` (et leurs sous-domaines `www.`), redirections suivies seulement vers des domaines autorisés, résolution DNS refusant les IP privées/locales, taille max 3 Mo, délai 10 s, `User-Agent` identifiable, respect de `robots.txt` (mis en cache), au plus 1 requête/s par site, cache des pages (7 jours).
- Le contenu des pages est une **donnée non fiable** : jamais interprété comme instruction ; le texte envoyé à Claude est réduit au JSON-LD utile ; tout texte affiché est rendu comme texte (pas de HTML).
- `RECIPE_SITES` par défaut : `fooby.ch`, `bettybossi.ch`, `swissmilk.ch`, `marmiton.org`, `cuisineaz.com`, `ricardocuisine.com`, `750g.com`, `cuisine-libre.org` ; modifiable dans `.env`.
- Coût : chaque génération consomme des recherches web (facturées par Anthropic) et des appels Claude → quota dédié `BATCH_DAILY_LIMIT` (défaut 3 générations/jour/utilisateur) en plus du quota IA ; journal `ai_usage`.
- Droit d'auteur : les recettes sont stockées pour un usage privé, avec **mention de la source et lien** toujours affichés ; aucune republication.
- Isolation : toutes les nouvelles tables portent `user_id` et entrent dans la matrice IDOR.
- Tests : Claude, recherche web et pages des sites **toujours simulés** (fixtures HTML avec JSON-LD réels anonymisés), y compris pages sans JSON-LD, JSON-LD malformé, redirection hors domaine, IP privée, page géante, injection de prompt dans les ingrédients.
