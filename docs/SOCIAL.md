# Social et accessibilité (phase 22)

Amis, groupes, défis, partage en lecture seule avec un coach ou un proche, régularité et badges, saisie vocale,
liste de courses imprimable, visite guidée, barre basse lisible avec un texte très agrandi. Règles de sécurité
détaillées : `docs/SECURITE.md` §6. Décisions datées : `docs/DECISIONS.md` (2026-12-11 à 2026-12-14).

## 1. Principes

- **Rien n'est visible par défaut** : un compte sans pseudo n'existe pas socialement ; aucun annuaire, aucune
  liste de suggestions, aucune recherche par préfixe.
- Un autre utilisateur n'est jamais désigné que par son **pseudo** et un **identifiant public opaque**
  (`public_id`, 128 bits aléatoires, base64url, 22 caractères). L'identifiant interne, le nom d'utilisateur et
  l'e-mail ne sont jamais exposés.
- Entre amis et dans un groupe : pseudo, avancement des défis, **séances terminées** (nom, date, durée ; cardio :
  activité, date, durée). **Jamais** : poids, repas, mensurations, bien-être, tension, charges, notes, distance.
- Données de santé : uniquement par un **partage explicite** (catégories choisies, lecture seule, révocable,
  expiration facultative, journal des consultations visible par le propriétaire).
- Aucun parcours ne dépend de l'IA ; la saisie vocale est analysée **sans IA**, par règles (`shared/voice.ts`).

## 2. Pseudo et recherche

- 3 à 24 caractères ASCII : lettres, chiffres, `.`, `_`, `-` (pas en tête, en fin ni doublés) ; mots réservés
  (`admin`, `support`, `fitwebapp`…) refusés ; **différent** du nom d'utilisateur, de l'e-mail et de sa partie
  locale (insensible à la casse) ; unique sans tenir compte de la casse ; 10 changements par jour.
- Recherche : `POST /api/social/search { pseudo }`, pseudo **exact** (casse ignorée). Réponse `{ result: null }`
  **identique** (même code, même corps, une seule requête SQL) pour un pseudo inconnu, invalide, non trouvable
  (`discoverable = false`), bloqué dans un sens ou l'autre, ou le sien. 30 recherches par heure et par compte
  (fenêtre glissante persistée en base, `social_rate`).

## 3. Amis, demandes, blocage

- Demande (`POST /api/social/requests`, 20 par jour) → acceptation ou refus. Demande croisée = amitié immédiate.
- Une demande **refusée** reste affichée « en attente » chez l'expéditeur (il n'apprend pas le refus) et aucune
  nouvelle demande n'est délivrée pendant **30 jours**, même après annulation.
- **Blocage silencieux** : la personne bloquée n'est pas informée ; ses demandes restent « en attente » chez elle
  et ne sont jamais délivrées (état `muted`, effacé au déblocage). Le blocage supprime l'amitié, les demandes, les
  invitations de groupe et de défi entre les deux comptes, et **met fin aux partages** dans les deux sens. Dans un
  groupe commun, les deux comptes ne se voient plus (liste des membres filtrée, profil → 404).
- Retirer un ami révoque les partages entre les deux comptes. 200 amis au plus.

## 4. Groupes et défis

- Groupe créé par un utilisateur (propriétaire), **20 personnes** au plus invitations comprises, invitations
  réservées aux amis du propriétaire ; quitter, retirer un membre, supprimer (propriétaire). Si le propriétaire
  part ou supprime son compte, le membre le plus ancien devient propriétaire (déclencheur SQL
  `social_owner_transfer`) ; sinon le groupe est supprimé.
- Défi : entre amis ou dans un groupe (20 participants), mesure **d'activité seulement** — séances, minutes de
  cardio, jours avec journal rempli, jours actifs — jamais le poids ; période de 92 jours au plus (début au plus
  7 jours dans le passé) ; objectif facultatif ; **classement désactivable** : sans classement, chaque participant
  ne voit que sa propre valeur (ni valeurs ni total des autres). Valeurs calculées à la lecture, dans le fuseau de
  chaque participant.

## 5. Partage avec un coach ou un proche

- Compte à compte, **entre amis seulement** ; un seul partage ouvert par paire ; catégories `training`,
  `nutrition`, `weight`, `measurements` ; expiration facultative (dernier jour inclus, fuseau du propriétaire,
  366 jours au plus).
- Le coach **accepte** l'invitation ; il ne peut **jamais écrire** : `/api/shared/:id/*` n'existe qu'en GET.
- Chaque requête de lecture vérifie : partage actif, non expiré, toujours amis, aucun blocage, catégorie accordée
  → sinon **404** (même effet qu'un identifiant inconnu). Une révocation prend effet à la requête suivante, même
  pendant une consultation.
- Chaque consultation est enregistrée (`share_views`, au plus une par catégorie et par minute) ; le journal est
  visible **par le propriétaire seulement**. Le journal d'audit ne garde que `share_created` / `share_revoked`
  (identifiant du partage et catégories), jamais l'autre compte ni les données.
- Le super admin n'a aucun accès aux contenus partagés ni aux consultations.

## 6. Régularité et badges

`GET /api/motivation` (calcul à la lecture, `shared/motivation.ts`) : jours actifs sur 7 et 28 jours, semaines
actives d'affilée (la semaine en cours sans activité ne casse pas la série), 11 badges cumulatifs (première
séance, 10/50/100 séances, premier cardio, 10 h de cardio, 7/30/100 jours de journal, 4/12 semaines actives).
Formulations positives, aucune « série perdue ». Préférence `badges` (activée par défaut) ; désactivée, rien
n'est calculé ni affiché. Carte dans Progrès › Bilan.

## 7. Saisie vocale

- Préférence `voice_input` **désactivée par défaut** ; l'activer passe par un avertissement : la reconnaissance
  est faite par le navigateur (Web Speech API), l'audio part chez **Apple ou Google**, pas chez FitWebApp.
- Le champ texte fonctionne **toujours**, micro activé ou non (navigateur sans reconnaissance : message clair).
- `parseVoice(texte, langue, pays)` (FR, DE, IT, EN) : nombres en toutes lettres, unités g/kg/ml/cl/dl/l/oz/lb
  (converties en métrique), repas selon le pays (Suisse, Belgique, Canada : déjeuner = petit-déjeuner, dîner =
  midi, souper = soir), exercices « 3 séries de 10 pompes », « 3x12 », durées, charges « avec 40 kg ».
- Le résultat est **toujours confirmé** : aliment → recherche préremplie (`/journal/ajouter?q=…&quantite=…&repas=…`)
  où l'on choisit l'aliment et confirme la quantité ; exercice → bibliothèque préfiltrée. Rien n'est ajouté
  automatiquement.

## 8. Liste de courses imprimable

`/profil/courses` : saisie manuelle (libellé, quantité, unité métrique ou pièces), ajout des ingrédients d'une
recette personnelle (× portions), import de la liste du dernier plan de batch cooking ; articles identiques
fusionnés (même famille d'unité) ; coche immédiate ; « Imprimer » : feuille de style d'impression (fond blanc,
texte noir 16 pt, articles en ~3 rem, navigation masquée). 300 articles au plus.

## 9. Visite guidée et barre basse

- Visite en 5 étapes (Aujourd'hui, Journal, Entraînement, Progrès, Profil) ouverte **une fois** après l'accueil
  (préférence `tour_done`, mise à `true` pour les comptes existants par la migration 022), « Passer » à tout
  moment, Échap, focus piégé ; relançable depuis le Profil ; aucune animation propre (mouvement réduit respecté).
- Barre basse : si la taille de police racine atteint 24 px (texte du système ≥ 150 %), **icônes seules** (28 px)
  et libellés réservés aux lecteurs d'écran ; cibles ≥ 48 px, aucun débordement à 390 px (E2E à 200 %).

## 10. Données, export, suppression

Migration `022_social.sql` : `social_profiles`, `friend_requests`, `friendships`, `blocks`, `social_groups`,
`group_members`, `group_invites`, `challenges`, `challenge_participants`, `shares`, `share_views`,
`social_rate`, `shopping_items` ; colonnes `badges`, `voice_input`, `tour_done` de `user_preferences`.
Export du compte : section `social` (pseudo, amis, demandes, groupes, défis, partages par **pseudo seulement**,
sans identifiant ni donnée d'autrui) et liste de courses. Suppression du compte : cascade sur toutes ces tables,
retrait des groupes et défis, transfert de propriété.

## 11. API

| Méthode | Chemin | Rôle |
|---|---|---|
| GET/PUT | `/api/social/profile` | pseudo, trouvable, séances visibles |
| POST | `/api/social/search` | pseudo exact |
| GET | `/api/social/friends` | amis, demandes, bloqués |
| POST / DELETE | `/api/social/requests`, `/:id/accept`, `/:id/decline`, `/:id` | demandes |
| DELETE | `/api/social/friends/:publicId` | retirer un ami |
| POST / DELETE | `/api/social/blocks`, `/:publicId` | bloquer, débloquer |
| GET | `/api/social/people/:publicId` | activité visible d'un ami / membre |
| GET/POST/PATCH/DELETE | `/api/social/groups[/:id]`, `/:id/invites`, `/:id/leave`, `/:id/members/:publicId` | groupes |
| GET/POST | `/api/social/group-invites[/:id/accept|decline]` | invitations reçues |
| GET/POST/DELETE | `/api/social/challenges[/:id]`, `/:id/join`, `/:id/leave` | défis |
| GET/POST/PATCH/DELETE | `/api/shares[/:id]`, `/:id/revoke`, `/:id/views`, `/:id/accept|decline|end` | partages |
| GET | `/api/shared/:id`, `/training`, `/nutrition`, `/weight`, `/measurements` | lecture coach |
| GET | `/api/motivation` | régularité, badges |
| GET/POST/PATCH/DELETE | `/api/shopping/items[/:id]`, `POST /api/shopping/clear`, `POST /api/shopping/from-recipe` | liste de courses |

Toutes ces routes sont dans la matrice IDOR (`server/test/idor.test.ts`) ; tests dédiés : `server/test/social.test.ts`.
