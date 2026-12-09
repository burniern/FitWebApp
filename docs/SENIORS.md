# Programmes doux (seniors, phase 18)

Quatre programmes tout faits, doux et sans charge, pour les personnes âgées ou qui reprennent une activité, avec un
catalogue d'exercices maison. Aucun conseil médical : l'application rappelle « En cas de doute, demandez l'avis de
votre médecin » et invite à arrêter en cas de douleur, de vertige ou d'essoufflement inhabituel.

## Sources et principes

Les programmes sont **inspirés** de principes publiés ; aucun contenu (texte, image, déroulé) n'est copié. Les noms,
consignes et consignes de sécurité des exercices sont rédigés pour FitWebApp.

- **Programme Otago** (Otago Exercise Programme, Campbell, Robertson et al., Université d'Otago, Nouvelle-Zélande,
  1997-2003 ; ACC, *Otago Exercise Programme to prevent falls in older adults*, 2003) : renforcement des jambes
  (assis-debout, montées sur la pointe des pieds, jambe sur le côté), exercices d'équilibre progressifs (position
  pieds en ligne, tenue sur une jambe, marche talon-pointe), avec un appui à portée de main, 3 fois par semaine, et
  une marche régulière. Méta-analyses : Thomas S. et al., *Age and Ageing* 39(6), 2010 ; Sherrington C. et al.,
  *Cochrane Database of Systematic Reviews* 2019, CD012424 (l'exercice réduit le taux de chutes d'environ 23 %).
- **OMS, Lignes directrices sur l'activité physique et la sédentarité (2020)** : pour les 65 ans et plus,
  150 à 300 minutes d'activité modérée par semaine, renforcement musculaire au moins 2 jours par semaine et activité
  « multicomposante » axée sur l'équilibre au moins 3 jours par semaine ; « un peu, c'est mieux que rien ».
- **Bureau de prévention des accidents (BPA) et Ligue suisse contre le rhumatisme** : principes de prévention des
  chutes à domicile (entraînement de la force et de l'équilibre, chaise stable ou plan de travail pour se tenir,
  progression lente, chaussures fermées). Seuls les principes généraux sont repris.

## Catalogue maison

19 exercices au préfixe `FWA_` (identifiants stables, `server/src/seed/houseExercises.ts`), sans images, avec nom,
consignes et **consignes de sécurité** en français, allemand (Suisse : « Sie », sans « ß »), italien (« Lei ») et anglais
(britannique). Ils sont marqués `loadable: false` (jamais de charge) ; les exercices tenus sont au temps
(`measure: 'time'`).

| Identifiant | Exercice | Mesure |
| --- | --- | --- |
| `FWA_Sit_To_Stand` | Assis-debout sur une chaise | répétitions |
| `FWA_Calf_Raise_Chair` | Montée sur la pointe des pieds (appui chaise) | répétitions |
| `FWA_Toe_Raise_Chair` | Relevé de l'avant des pieds (appui chaise) | répétitions |
| `FWA_Side_Leg_Raise_Chair` | Jambe tendue sur le côté (appui chaise) | répétitions |
| `FWA_Knee_Extension_Seated` | Extension du genou assis | répétitions |
| `FWA_Wall_Pushup` | Pompes contre un mur | répétitions |
| `FWA_Seated_Arm_Raise` | Élévation des bras assis | répétitions |
| `FWA_Shoulder_Rolls` | Cercles des épaules | répétitions |
| `FWA_Neck_Turns` | Rotation douce de la tête | répétitions |
| `FWA_Seated_Trunk_Rotation` | Rotation du buste assis | répétitions |
| `FWA_Ankle_Circles` | Cercles des chevilles | répétitions |
| `FWA_Heel_Toe_Walk` | Marche talon-pointe | répétitions (pas) |
| `FWA_Weight_Shift` | Transfert du poids d'un pied à l'autre | répétitions |
| `FWA_Side_Step` | Marche latérale | répétitions |
| `FWA_Single_Leg_Stand` | Tenue sur une jambe (appui chaise) | durée |
| `FWA_Tandem_Stance` | Position talon-pointe (pieds en ligne) | durée |
| `FWA_Seated_March` | Marche sur place assis | durée |
| `FWA_Seated_Hamstring_Stretch` | Étirement de l'arrière de la cuisse, assis | durée |
| `FWA_Calf_Stretch_Wall` | Étirement du mollet contre un mur | durée |

## Programmes

| Programme | Rythme | Contenu |
| --- | --- | --- |
| Équilibre et prévention des chutes | 3×/semaine, 2 séances (A/B) | Jambes (assis-debout, pointes, jambe sur le côté, extension du genou) et équilibre (tenue sur une jambe, pieds en ligne, marche talon-pointe, transfert du poids, pas chassés) ; suggestion d'une marche 2×/semaine |
| Mobilité douce | 3×/semaine (voire chaque jour), 1 séance | Cou, épaules, bras, buste, chevilles, étirements tenus, principalement assis |
| Force douce, sur chaise | 2×/semaine, 1 séance | Échauffement assis, assis-debout, extension du genou, bras, pompes contre un mur, pointes, étirement |
| Remise en forme 60+ | 3×/semaine, 2 séances (A/B) | Force et équilibre ; mobilité et endurance légère |

Ils sont marqués `gentle: true` (`Program.gentle`). Dans Entraînement › Programmes, ils forment le groupe
« Programmes doux » ; **en mode grand confort**, ce groupe passe en tête et est mis en avant (fond, bordure, texte
« Conseillés en mode grand confort »). La page du programme et la séance affichent le rappel de prudence ; la fiche de
chaque exercice affiche ses consignes de sécurité.

## Séance et coach

- **Exercices au temps** : consignes « 10-30 s », « 1-2 min ». Chaque série a une durée cible (`target_duration_s`) et
  une durée tenue (`duration_s`), sans charge ni répétitions. Un **minuteur par série** compte à rebours la plus
  longue des durées saisie et visée, émet un bip à la fin (pas de vibration sur iOS), enregistre la durée et valide la
  série ; « Arrêter » enregistre le temps réellement tenu. Boutons −/+ de 5 s. Même chose en mode salle.
- **Exercices sans charge** : le champ de charge, le choix du matériel et le chargement des disques sont masqués.
- **Coach** (`suggestGentle`, `shared/coach.ts`) : **ne progresse jamais la charge**. Première fois : le bas de la
  fourchette. Ensuite +1 répétition, ou +5 s, sur la première série sous le haut de la fourchette ; objectif atteint
  partout : « même objectif » (ajouter une série si c'est confortable) ; séance difficile (sous le bas de la
  fourchette) : même objectif, sans forcer. Le bilan de fin de séance compte les progrès en répétitions ou en
  secondes.
- Rien ne dépend de l'IA ; les exercices doux ne sont jamais jugés « risqués » pour le mode grand confort.
