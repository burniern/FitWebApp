# Santé et données (phase 21)

Ce document décrit le suivi du bien-être, le rapport imprimable, l'export CSV, l'import (CSV, JSON, MyFitnessPal, Apple Santé) et les Raccourcis iPhone. La sécurité des jetons est décrite dans `docs/SECURITE.md` § 6 ; les décisions sont dans `docs/DECISIONS.md` (2026-12-09).

**Suivi personnel uniquement.** L'application n'établit aucun diagnostic et ne donne aucun conseil médical. Elle affiche au plus un repère public neutre et sourcé (voir § 7), toujours suivi de « parlez-en à votre médecin ».

## 1. Bien-être en saisie rapide

| Mesure | Stockage | Saisie | Fréquence |
|---|---|---|---|
| Sommeil (durée) | `wellbeing_days.sleep_min` (0–1440 min) | heures + minutes | une valeur par jour (jour du réveil) |
| Qualité du sommeil, énergie, humeur | `sleep_quality`, `energy`, `mood` (1–5) | 5 gros boutons (≥ 64 px), second appui = effacer | une valeur par jour |
| Pas | `steps` (0–150 000) | nombre | une valeur par jour |
| Fréquence cardiaque au repos | `resting_hr` (25–220 bpm) | nombre | une valeur par jour |
| Tension artérielle | table `blood_pressure` : `systolic` 60–260, `diastolic` 30–160 (< systolique), `pulse` facultatif, `measured_at` UTC à la minute | date, heure, sys/dia/pouls | **plusieurs par jour** |

Réglages (*Profil › Préférences › Bien-être*, table `wellbeing_settings`, défauts sans ligne en base) :

- suivi du bien-être : **activé** ;
- tension et fréquence cardiaque : **désactivées** (données plus sensibles, à activer explicitement) ;
- carte sur « Aujourd'hui » : **désactivée** (écran sobre par défaut).

Masquer le suivi cache l'onglet *Progrès › Bien-être*, la carte et les sections du rapport, sans rien effacer.

## 2. Rapport imprimable

*Profil › Rapport* : période (30, 90, 180 ou 365 jours, ou dates libres, 731 jours au plus) et sections au choix (poids, mensurations, nutrition, entraînement, cardio, bien-être, tension). La page `/rapport` est une feuille blanche à gros caractères dans la langue et les unités de l'utilisateur. Le bouton « Imprimer / Enregistrer en PDF » appelle `window.print()`. Les règles `@media print` (A4, marges 14 mm) masquent la barre d'outils et évitent de couper les sections.

**Aucune donnée ne sort de l'instance** : il n'y a pas de génération de PDF côté serveur ni de service tiers. C'est le navigateur qui produit le PDF.

## 3. Export CSV par domaine

*Profil › Mes données › Exporter* : `GET /api/data/export?domain=&from=&to=&sep=`. Domaines : `diary`, `weights`, `measurements`, `workouts`, `cardio`, `wellbeing`, `blood_pressure`.

- Une réauthentification récente est requise (comme l'export du compte).
- Encodage UTF-8 avec BOM (pour Excel). Séparateur `;` par défaut (`,` pour l'anglais), au choix.
- Valeurs en métrique, avec des en-têtes stables en anglais (`date`, `weight_kg`, `sleep_min`…) : le fichier se réimporte tel quel.
- **Séances** (`workouts`) : une ligne par série ; la colonne `set_type` vaut `warmup` pour une série d'échauffement et `work` pour une série de travail, `group` donne la lettre du superset ou du circuit (phase 20). Comme le récapitulatif des séances, le rapport ne compte que les séries de travail faites (échauffements exclus).
- **Protection contre l'injection de formules** : toute cellule texte commençant par `=`, `+`, `-`, `@`, une tabulation ou un retour chariot est préfixée par `'`.

## 4. Import CSV / JSON

*Profil › Mes données › Importer*. Le déroulé est toujours le même : choix du fichier → **aperçu** (`POST /api/data/import/preview`) → confirmation (`POST /api/data/import`).

- **Aperçu** : lignes par type, nouvelles et doublons, 20 premières lignes, erreurs ligne par ligne (200 au plus, avec une clé traduite).
- **Écriture** : toutes les lignes valides sont écrites dans **une seule transaction**. Les lignes en erreur sont ignorées et signalées.

Limites : 5 Mo, 20 000 lignes, 30 imports par heure et par compte. Les dates futures et celles d'avant 1990 sont refusées.

**Doublons** :

- Un doublon à l'intérieur du fichier est ignoré : seule la première occurrence compte.
- Un doublon en base suit le mode choisi :
  - « Ignorer » (par défaut) : la ligne n'est pas importée. Pour le bien-être, seules les mesures encore vides sont complétées.
  - « Remplacer » : la valeur en base est remplacée.
- Le journal n'est **jamais** doublé : une entrée identique (même date, même repas, même nom, même kcal arrondie) est toujours ignorée.

Aucune colonne `user_id` ou `id` n'est lue : tout est rattaché au compte de la session.

### 4.1 Lecture tolérante

- **Séparateur** : `;` ou `,`, détecté automatiquement. Les guillemets `"` suivent la RFC 4180, et les BOM sont acceptés.
- **Nombres** : `72,5`, `72.5`, `1'234`, `1 234,5` et `1,234.5` sont tous acceptés. Une virgule seule, sans point, est lue comme une virgule décimale.
- **Dates** : ISO `2026-12-31` (une heure peut suivre), ou européennes `31.12.2026`, `31/12/2026`, `31-12-2026`. Une date avec `/` est **toujours lue jour d'abord** (`JJ/MM/AAAA`) : le format américain `MM/JJ/AAAA` n'est pas pris en charge ; il est refusé quand le jour dépasse 12, mais `03/04/2026` serait lu « 3 avril ». Vérifiez les dates dans l'aperçu ou préférez l'ISO.
- **Instants (tension)** : ISO 8601 avec fuseau, format Apple `2026-12-01 07:30:00 +0100`, ou date et heure locale sans fuseau (interprétée dans le fuseau du compte, changements d'heure compris).
- **En-têtes** : la casse, les accents, les espaces et les parenthèses sont ignorés. Alias acceptés :
  - `date` : `day`, `jour`, `datum`, `data`.
  - `weight_kg` : `weight`, `kg`, `poids`, `gewicht`, `peso`.
  - `weight_lb` : `lb`, `lbs` (converti en kg).
  - `note` : `notes`, `comment`.
  - `meal` : `repas`.
  - `kcal` : `calories`, `energy_kcal`.
  - `steps` : `pas`, `schritte`, `passi`.
  - `measured_at` : `datetime`.
  - `time` : `heure`.
  - `systolic` : `sys`.
  - `diastolic` : `dia`.
  - `pulse` : `heart_rate`, `bpm`.

### 4.2 Colonnes par type (CSV FitWebApp, un type par fichier)

| Type | Obligatoires | Facultatives | Bornes |
|---|---|---|---|
| `weights` | `date`, `weight_kg` ou `weight_lb` | `note` | 30–300 kg |
| `measurements` | `date` + au moins une mesure | `waist_cm`, `hips_cm`, `chest_cm`, `arm_cm`, `thigh_cm`, `neck_cm` (10–300), `body_fat_pct` (2–70) | |
| `diary` | `date`, `meal`, `kcal` | `name` (sinon le nom du repas), `quantity_g`, `protein_g`, `carbs_g`, `fat_g` | `meal` : `breakfast`, `lunch`, `dinner`, `snack` ou une prise personnalisée de l'utilisateur |
| `wellbeing` | `date` + au moins une mesure | `sleep_hours` ou `sleep_min`, `sleep_quality`, `steps`, `energy`, `mood`, `resting_hr` | voir § 1 |
| `blood_pressure` | `measured_at` (ou `date` + `time`, 08:00 par défaut), `systolic`, `diastolic` | `pulse`, `note` | voir § 1 |

Exemple (poids, Excel en français) :

```csv
date;weight_kg;note
01.12.2026;74,2;
02.12.2026;74,0;après vacances
```

### 4.3 JSON

Deux formats sont reconnus :

- l'**export du compte** (`"format": "fitwebapp-export"`) : ses tableaux `weights`, `measurements`, `diary_entries`, `wellbeing_days` et `blood_pressure` sont relus ;
- le format d'import (`"format": "fitwebapp-import"`), qui contient des tableaux par type avec les mêmes noms de colonnes que le CSV :

```json
{
  "format": "fitwebapp-import",
  "weights": [{ "date": "2026-12-01", "weight_kg": 74.2 }],
  "wellbeing": [{ "date": "2026-12-01", "sleep_min": 450, "steps": 8234, "mood": 4 }],
  "blood_pressure": [{ "measured_at": "2026-12-01T06:10:00Z", "systolic": 128, "diastolic": 82, "pulse": 64 }]
}
```

Seules les valeurs simples (texte, nombre, `null`) sont lues. Les autres champs sont ignorés.

### 4.4 MyFitnessPal (« Nutrition »)

MyFitnessPal propose, dans son export de données (*Paramètres › Exporter les données*, réservé à l'abonnement Premium à la date de rédaction), un fichier `Nutrition-Summary-….csv`. Format accepté :

| Colonne (en-tête **anglais**) | Usage |
|---|---|
| `Date` | jour (ISO, sinon européen) |
| `Meal` | `Breakfast`, `Lunch`, `Dinner`, `Snacks` (ou `Snack`) ; toute autre valeur → erreur de ligne |
| `Calories` | kcal (obligatoire) |
| `Fat (g)`, `Carbohydrates (g)`, `Protein (g)` | macronutriments (facultatifs, 0 si vides) |

Les autres colonnes (sodium, sucres, cholestérol…) sont ignorées. Les lignes d'un même jour et d'un même repas sont additionnées en **une** entrée « ajout rapide » nommée « MyFitnessPal ». La quantité est fictive : elle est calculée pour que les valeurs pour 100 g restent dans les bornes du serveur. Les exports localisés (en-têtes traduits) ne sont pas pris en charge.

## 5. Apple Santé

Sur l'iPhone, l'export se fait dans l'app Santé : *Photo de profil › Exporter toutes les données de santé*. On obtient un fichier `export.zip`, qu'on enregistre dans Fichiers.

- **Lecture dans le navigateur** : le ZIP (ZIP64 compris) ou `export.xml` est lu et décompressé en flux (`DecompressionStream`), puis analysé morceau par morceau. Le fichier n'est jamais chargé en entier en mémoire.
- **Ce qui part au serveur** : seulement les valeurs retenues, sous forme d'un document `fitwebapp-import` qui suit le même aperçu et les mêmes limites que les autres imports.
- **Tailles maximales** : 1 Gio pour le fichier choisi, 4 Gio de XML décompressé.
- **Option « à partir du »** : limite la période importée (12 mois proposés par défaut).

Types retenus, tous les autres étant ignorés :

| Type HealthKit | Règle |
|---|---|
| `HKQuantityTypeIdentifierBodyMass` | kg ou lb → kg ; dernière valeur du jour |
| `HKQuantityTypeIdentifierStepCount` | somme par jour **et par source**, puis la source la plus élevée (évite de compter deux fois iPhone + montre) |
| `HKQuantityTypeIdentifierRestingHeartRate` | moyenne du jour |
| `HKQuantityTypeIdentifierBloodPressureSystolic` / `Diastolic` | appariées par instant de mesure (à la minute) |
| `HKCategoryTypeIdentifierSleepAnalysis` | phases « endormi » seulement (`Asleep`, `AsleepCore/Deep/REM/Unspecified`), pas « au lit » ni « éveillé » ; attribuées au jour du réveil, la source la plus élevée par nuit |

**Sécurité XML** :

- Le DOCTYPE interne d'Apple (déclarations `ELEMENT` / `ATTLIST`) est accepté.
- **Toute déclaration `ENTITY`**, toute référence à une entité non prédéfinie et tout DOCTYPE externe font échouer l'import (`entities`). Cela couvre XXE et « billion laughs ».
- Seules les cinq entités XML prédéfinies et les références numériques sont décodées.
- Une balise démesurée fait échouer l'import (`malformed`).

## 6. Raccourcis iPhone

Les Raccourcis permettent d'envoyer une valeur en un geste (Siri, écran d'accueil, automatisation) **sans ouvrir l'app**. Ils utilisent un jeton d'accès personnel, jamais le cookie de session.

### 6.1 Créer un jeton

*Profil › Raccourcis iPhone* :

1. Nommez le jeton.
2. Choisissez les autorisations : eau, poids, pas, bien-être. Elles ne permettent jamais de lire des données.
3. Choisissez la durée de validité (30, 90, 180 ou 365 jours).
4. Confirmez votre identité.

Le jeton (`fwa_…`) **n'est affiché qu'une fois** : copiez-le aussitôt. La liste montre ensuite son début, sa date d'expiration et sa dernière utilisation, et permet de le révoquer. Changer ou réinitialiser le mot de passe **révoque tous les jetons** du compte : recréez-les ensuite.

### 6.2 Points d'accès

Toutes les requêtes sont des `POST`. Elles portent l'en-tête `Authorization: Bearer fwa_…` et un corps JSON de 4 Kio au plus.

| Chemin | Autorisation | Corps |
|---|---|---|
| `/api/shortcuts/water` | `water:write` | `{"ml": 250}` ou `{"fl_oz": 8}` (1–3000 ml) |
| `/api/shortcuts/weight` | `weight:write` | `{"kg": 74.2}` ou `{"lb": 163.6}` (30–300 kg), pesée du jour (remplace celle du jour) |
| `/api/shortcuts/steps` | `steps:write` | `{"steps": 8234}`, `date` facultative |
| `/api/shortcuts/wellbeing` | `wellbeing:write` | `sleep_min`, `sleep_quality`, `energy`, `mood`, `resting_hr`, `systolic` + `diastolic`, `pulse`, `date` facultative |

Pour les pas et le bien-être, `date` vaut aujourd'hui par défaut et remonte au plus 7 jours en arrière. Les nombres décimaux envoyés par Raccourcis (« 8234.0 ») sont arrondis.

La réponse `{"ok": true, "message": "…"}` est rédigée dans la langue et les unités du compte, prête à être affichée par l'action « Afficher le résultat ».

Codes d'erreur :

- `401` : jeton absent, invalide, expiré ou révoqué.
- `403` : autorisation manquante.
- `400` : valeur hors bornes.
- `429` : trop de requêtes.

### 6.3 Guide pas à pas (repris dans l'app, en 4 langues)

1. Ouvrez l'app **Raccourcis** et touchez **+**.
2. Ajoutez l'action **Obtenir le contenu de l'URL**.
3. Collez l'adresse indiquée dans l'app, par exemple `https://fit.mondomaine.ch/api/shortcuts/water`.
4. Touchez **Afficher plus**, puis réglez **Méthode** sur `POST`.
5. Dans **En-têtes**, ajoutez `Authorization` avec la valeur `Bearer ` suivie du jeton.
6. Dans **Corps de la requête**, choisissez **JSON** et ajoutez la clé indiquée (par exemple `ml`, de type Nombre, valeur `250`). Pour les pas, une action **Rechercher des échantillons de Santé** peut fournir la valeur.
7. Ajoutez **Afficher le résultat** pour voir la confirmation.
8. Nommez le raccourci (« J'ai bu un verre ») : Siri le lance à la voix. Une **automatisation personnelle** peut aussi l'exécuter chaque soir.

Si Cloudflare Access protège l'application, il faut une règle propre à `/api/shortcuts/*` : voir `docs/CHECKLIST_LANCEMENT.md` § 18.

## 7. Repères publics affichés (sources)

Les repères ne sont affichés que dans l'onglet *Progrès › Bien-être*, sous forme de note neutre suivie de « Ce suivi est personnel et ne pose aucun diagnostic. […] parlez-en à votre médecin. » Le rapport imprimé porte une mention neutre (« sans vérification ni interprétation médicale »), sans repère chiffré. Aucune valeur de l'utilisateur n'est qualifiée de « normale » ou d'« anormale ».

| Mesure | Repère | Source |
|---|---|---|
| Sommeil | 7 à 9 h par nuit pour les adultes de 18 à 64 ans (7 à 8 h dès 65 ans) | Hirshkowitz M. et al., *National Sleep Foundation's sleep time duration recommendations*, Sleep Health 1(1), 2015 |
| Activité / pas | au moins 150 min d'activité d'intensité modérée par semaine (il n'existe pas de seuil de pas officiel) | OMS, *Lignes directrices sur l'activité physique et la sédentarité*, 2020 |
| Tension artérielle | l'hypertension se définit à partir de 140/90 mmHg **mesurés plusieurs jours différents** ; une mesure isolée ne permet aucune conclusion | OMS, *Guideline for the pharmacological treatment of hypertension in adults*, 2021 |
| Fréquence cardiaque au repos | habituellement 60 à 100 bpm chez l'adulte ; plus basse chez les personnes entraînées | American Heart Association, *All About Heart Rate (Pulse)* |
