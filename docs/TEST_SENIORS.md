# Test avec des seniors (60 à 80 ans) — protocole

Phase 16. Les tests automatiques (matrice E2E, axe-core, zoom 200 %, clavier) vérifient beaucoup de choses, mais pas
l'essentiel : **une personne de 75 ans arrive-t-elle à noter son repas sans aide ?** Ce document explique comment le
vérifier avec de vraies personnes. Il est écrit pour être utilisé par n'importe qui (un proche, un bénévole), sans
formation en ergonomie.

Durée : **45 minutes par personne** environ. Prévoir 5 à 8 personnes : au-delà, on retrouve surtout les mêmes
problèmes.

---

## 1. Recrutement

**Qui ?** 5 à 8 personnes de **60 à 80 ans**, en variant :

| Critère | À viser |
|---|---|
| Âge | au moins 2 personnes de plus de 70 ans |
| Aisance avec le smartphone | des « à l'aise » (messages, photos, paiements) ET des « débutants » (appels, photos seulement) |
| Vue | au moins 1 personne qui porte des lunettes de lecture ou règle le texte en grand sur son téléphone |
| Mains | si possible 1 personne avec tremblements, arthrose ou raideur des doigts |
| Langue | au moins 1 personne germanophone ou italophone (l'application existe en FR, DE, IT, EN) |
| Téléphone | idéalement **leur propre iPhone** (réglages habituels, taille du texte, lunettes) ; sinon un iPhone de test |

**À éviter** : les personnes qui ont participé à la conception de l'application, ou qui la connaissent déjà.

**Comment les trouver ?** Entourage (en évitant les très proches, qui n'osent pas critiquer), club de gym ou de
marche, association de retraités, Pro Senectute, université des seniors. Une petite attention pour les remercier
(bon d'achat, boîte de chocolats) est appréciée.

**Message type** :

> « Nous testons une application gratuite pour suivre ses repas et son activité physique. Nous cherchons des
> personnes de 60 à 80 ans pour l'essayer pendant 45 minutes. Ce n'est pas vous qu'on teste, c'est l'application :
> il n'y a pas de bonne ou de mauvaise réponse. Vos remarques nous aideront à la rendre plus simple. »

---

## 2. Préparation

- **Serveur de test** dédié (jamais le serveur réel des utilisateurs), avec l'inscription ouverte
  (`SIGNUP_MODE=open` ou un code d'invitation à usages) ; aucune donnée personnelle réelle n'est nécessaire.
- Un **aliment avec code-barres** à portée de main (paquet de pâtes, yogourt, biscuits).
- Une **balance** n'est pas nécessaire : la personne invente un poids si elle préfère.
- Une feuille d'observation imprimée par personne (section 5) et le questionnaire SUS (section 6).
- Un endroit calme et bien éclairé, une table, un verre d'eau.
- Si la personne utilise son propre iPhone : ajouter l'application à l'écran d'accueil **avant** la séance (ou
  inclure cette étape dans la tâche 1), et prévoir de supprimer le compte de test à la fin.

**Rôles** : un **animateur** (parle, donne les tâches) et si possible un **observateur** (prend des notes, ne parle
pas). Seul, l'animateur peut aussi noter, mais c'est plus difficile.

---

## 3. Consentement

Avant de commencer, lire (ou faire lire) ce texte et faire signer :

> **Formulaire de consentement — test de l'application FitWebApp**
>
> - Je participe volontairement à un test de l'application FitWebApp, d'une durée d'environ 45 minutes.
> - Je peux arrêter à tout moment, sans donner de raison.
> - Ce n'est pas moi qui suis évalué(e), c'est l'application.
> - Des notes sont prises pendant le test. Elles ne contiennent ni mon nom ni mes coordonnées : je suis désigné(e)
>   par un numéro (P1, P2…).
> - J'accepte / je n'accepte pas (rayer la mention inutile) qu'on **filme l'écran** (jamais mon visage).
>   Les vidéos sont supprimées au plus tard 3 mois après le test.
> - Les données saisies dans l'application pendant le test (poids, repas) sont fictives ou supprimées à la fin.
> - Les résultats sont utilisés uniquement pour améliorer l'application.
>
> Date : ……… Signature : ………

Garder les formulaires signés à part des feuilles d'observation (qui ne portent que P1, P2…).

---

## 4. Déroulement (45 minutes)

1. **Accueil (5 min)** — remercier, rappeler que c'est l'application qui est testée. Demander :
   âge (tranche), utilisation du téléphone au quotidien, réglage de la taille du texte, lunettes.
2. **Consigne « à voix haute »** — « Pendant que vous faites les tâches, dites ce que vous pensez, ce que vous
   cherchez, ce qui vous surprend. Si vous êtes bloqué(e), dites-le. Je ne pourrai pas vous aider tout de suite,
   c'est normal : ça nous montre ce qu'il faut améliorer. »
3. **Les tâches (25–30 min)** — section 4.1, une à la fois, sur une petite carte imprimée en gros caractères.
4. **Questionnaire SUS (5 min)** — section 6.
5. **Discussion (5 min)** — « Qu'est-ce qui vous a plu ? Qu'est-ce qui vous a agacé ? L'utiliseriez-vous ? »

**Règles pour l'animateur** :

- Ne pas montrer, ne pas pointer l'écran, ne pas dire « c'est en bas à droite ».
- Si la personne demande « je fais comment ? », répondre « Qu'est-ce que vous essaieriez ? ».
- **Aide** seulement après 3 minutes de blocage ou si la personne est en difficulté (fatigue, énervement). Noter
  alors la tâche comme « réussie avec aide » ou « échec ».
- Rester neutre : pas de « bravo » ni de « non, pas là ».

### 4.1 Les tâches

Chaque tâche a un **critère de réussite** observable. Temps indicatif = temps au-delà duquel on note « lent ».

| N° | Tâche (texte de la carte) | Réussite si… | Temps indicatif |
|---|---|---|---|
| 1 | « Créez votre compte dans l'application. » | le compte est créé et l'écran « Aujourd'hui » s'affiche (profil rempli : âge, taille, poids, objectif) | 6 min |
| 2 | « Vous avez mangé une pomme ce matin. Notez-la dans l'application. » | une pomme apparaît dans le **petit-déjeuner** du jour, avec une quantité plausible | 3 min |
| 3 | « Voici un paquet. Ajoutez-le à votre dîner (repas de midi) en scannant son code-barres. » | l'aliment scanné apparaît dans le dîner. Si le scan échoue : la personne trouve la **saisie manuelle du code** ou la recherche (alternative sans caméra) | 4 min |
| 4 | « Vous venez de vous peser : 72,5 kg. Notez votre poids. » | la pesée de 72,5 kg apparaît (écran Aujourd'hui ou Progrès) | 2 min |
| 5 | « Mettez l'application en **grand confort** (texte et boutons plus grands). » | le mode grand confort est activé (Profil → Préférences) | 3 min |
| 6 | « Faites une petite séance : 2 séries de squats (ou un autre exercice), 10 répétitions, sans charge ou 5 kg. » — en grand confort | la séance est terminée et apparaît dans l'historique, avec 2 séries cochées | 6 min |
| 7 | « Vous voulez qu'on vous rappelle de vous peser le lundi matin. Activez ce rappel. » | un rappel (personnalisé, « Me peser ») est enregistré pour le lundi matin dans Profil → Notifications et rappels (et les notifications autorisées si l'application est installée sur l'écran d'accueil) | 4 min |
| 8 | « Mettez l'application en allemand, puis remettez-la en français. » **ou** « Mettez le texte plus grand. » (au choix selon la personne) | la langue change puis revient ; ou la taille du texte augmente (grand confort ou taille du texte de l'iPhone) | 3 min |

Si le temps manque, garder dans l'ordre : 2, 4, 6, 1, 3, 5, 7, 8.

---

## 5. Grille d'observation

Une feuille par personne. Cocher et noter **ce que la personne fait et dit**, pas ce qu'on en pense.

**Participant : P__ — Âge : ___ — Aisance téléphone : à l'aise / moyen / débutant — Texte agrandi sur son
iPhone : oui / non — Lunettes : oui / non — Langue : ___**

| Tâche | Résultat | Temps | Hésitations, erreurs, phrases dites |
|---|---|---|---|
| 1 Inscription | ☐ seul ☐ avec aide ☐ échec | __ min | |
| 2 Pomme | ☐ seul ☐ avec aide ☐ échec | __ min | |
| 3 Code-barres | ☐ seul ☐ avec aide ☐ échec | __ min | |
| 4 Pesée | ☐ seul ☐ avec aide ☐ échec | __ min | |
| 5 Grand confort | ☐ seul ☐ avec aide ☐ échec | __ min | |
| 6 Séance | ☐ seul ☐ avec aide ☐ échec | __ min | |
| 7 Rappel | ☐ seul ☐ avec aide ☐ échec | __ min | |
| 8 Langue / texte | ☐ seul ☐ avec aide ☐ échec | __ min | |

**À surveiller pendant toutes les tâches** (cocher dès que ça arrive, noter l'écran) :

- ☐ Touche à côté d'un bouton (mauvais bouton ou rien ne se passe) — écran : ______
- ☐ Plisse les yeux, approche le téléphone, cherche ses lunettes — écran : ______
- ☐ Ne trouve pas un bouton qui est pourtant visible — lequel : ______
- ☐ Ne comprend pas un mot ou une abréviation (ex. « kcal », « RPE », « macro ») — lequel : ______
- ☐ Fait défiler sans trouver, se perd, revient à l'accueil — où : ______
- ☐ Ferme une fenêtre par erreur, perd sa saisie — où : ______
- ☐ Appuie longtemps ou deux fois (attend une réaction) — où : ______
- ☐ Clavier qui cache un champ ou un bouton — où : ______
- ☐ Inquiétude sur les données personnelles, le prix, l'IA — quoi : ______
- ☐ Fatigue, agacement — à quel moment : ______

**Citations marquantes** (mot pour mot) : ………

---

## 6. Questionnaire SUS (System Usability Scale)

À remplir par la personne seule, **juste après les tâches**, sans réfléchir longtemps. Lire les phrases à voix haute
si besoin. Pour chaque phrase, entourer un chiffre de **1 (pas du tout d'accord)** à **5 (tout à fait d'accord)**.

| N° | Phrase | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|---|
| 1 | Je pense que j'aimerais utiliser cette application souvent. | ○ | ○ | ○ | ○ | ○ |
| 2 | J'ai trouvé l'application inutilement compliquée. | ○ | ○ | ○ | ○ | ○ |
| 3 | J'ai trouvé l'application facile à utiliser. | ○ | ○ | ○ | ○ | ○ |
| 4 | Je pense que j'aurais besoin de l'aide d'une personne pour utiliser cette application. | ○ | ○ | ○ | ○ | ○ |
| 5 | J'ai trouvé que les différentes fonctions allaient bien ensemble. | ○ | ○ | ○ | ○ | ○ |
| 6 | J'ai trouvé qu'il y avait trop de choses incohérentes dans l'application. | ○ | ○ | ○ | ○ | ○ |
| 7 | Je pense que la plupart des gens apprendraient très vite à utiliser cette application. | ○ | ○ | ○ | ○ | ○ |
| 8 | J'ai trouvé l'application très pénible à utiliser. | ○ | ○ | ○ | ○ | ○ |
| 9 | Je me suis senti(e) en confiance en utilisant l'application. | ○ | ○ | ○ | ○ | ○ |
| 10 | J'ai dû apprendre beaucoup de choses avant de pouvoir utiliser l'application. | ○ | ○ | ○ | ○ | ○ |

**Calcul du score (sur 100)** :

- phrases **impaires** (1, 3, 5, 7, 9) : réponse **− 1** ;
- phrases **paires** (2, 4, 6, 8, 10) : **5 −** réponse ;
- additionner les 10 résultats et multiplier par **2,5**.

**Lecture** : moins de 50 = problématique ; 50 à 68 = moyen, à améliorer ; 68 = moyenne habituelle ; plus de 80 =
très bon. **Objectif pour FitWebApp : moyenne ≥ 75 et aucune personne sous 50.**

(Versions officielles en allemand, italien et anglais disponibles pour les participants non francophones.)

---

## 7. Après les tests : analyser et remonter les résultats

1. **Le jour même**, recopier pour chaque personne : résultats des tâches, temps, score SUS, citations.
2. **Tableau de synthèse** (une ligne par tâche) :

   | Tâche | Réussites seules | Avec aide | Échecs | Temps médian | Problèmes vus |
   |---|---|---|---|---|---|
   | 2 Pomme | 6/7 | 1/7 | 0/7 | 1 min 40 | P3 et P5 ne trouvent pas « Petit-déjeuner » … |

3. **Lister les problèmes** et donner à chacun une gravité :
   - **Bloquant** : la personne n'a pas pu finir la tâche sans aide ;
   - **Majeur** : elle a fini, mais avec beaucoup d'hésitation ou une erreur ;
   - **Mineur** : gêne passagère, remarque.

   Un problème vu chez **2 personnes ou plus** est prioritaire, même s'il paraît petit.
4. **Remonter** : une *issue* GitHub par problème, avec l'étiquette `test-seniors` et la gravité
   (`bloquant`, `majeur`, `mineur`), contenant :
   - la tâche et l'écran concernés ;
   - ce qui s'est passé (faits observés, citation éventuelle), le nombre de personnes touchées (ex. « 3/7 ») ;
   - une capture d'écran **sans donnée personnelle** ;
   - le profil des personnes touchées (âge, aisance, réglages : « texte agrandi », « grand confort »), sans nom.
5. **Un résumé** dans `docs/PROGRESS.md` : date, nombre de participants, SUS moyen (et minimum), taux de réussite par
   tâche, les 5 problèmes principaux et le lien vers les issues.
6. **Après correction**, refaire le test avec 3 nouvelles personnes sur les tâches qui posaient problème.

**Confidentialité** : ne jamais mettre de nom, d'adresse, de photo de visage ni de données de santé réelles dans les
issues ou le dépôt. Détruire les vidéos d'écran au plus tard 3 mois après le test.
