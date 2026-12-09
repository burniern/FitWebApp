/**
 * Catalogue maison (phase 18, docs/SENIORS.md) : exercices doux absents de free-exercise-db (équilibre, prévention
 * des chutes, mobilité, renforcement sur chaise). Identifiants stables préfixés `FWA_` ; noms, consignes et consignes
 * de sécurité rédigés pour l'application en français, allemand de Suisse (« Sie », sans « ß »), italien (« Lei ») et
 * anglais britannique ; aucune image (pictogramme générique côté client). Exercices sans charge (`loadable: false`) :
 * le coach ne propose jamais de progression en charge, seulement en répétitions ou en durée.
 *
 * Inspirés des principes publics des programmes de prévention des chutes (Otago Exercise Programme, recommandations
 * de l'OMS 2020 sur l'activité physique des 65 ans et plus, Ligue suisse contre le rhumatisme / BPA « équilibre en
 * marche ») sans en reprendre le texte : formulations originales.
 */
import type { AppLocale, ExerciseLevel, ExerciseMeasure } from '../../../shared/types';
import { HOME_EXERCISES, STRETCH_EXERCISES } from './homeExercises';

export interface HouseTexts {
  name: string;
  instructions: string[];
  safety: string[];
}

export interface HouseExercise {
  id: string;
  measure: ExerciseMeasure;
  /** Phase 20 : niveau (défaut « beginner », exercices doux). */
  level?: ExerciseLevel;
  category: 'strength' | 'stretching' | 'cardio';
  equipment: 'other' | 'body only';
  force: 'push' | 'pull' | 'static' | null;
  mechanic: 'compound' | 'isolation' | null;
  primary_muscles: string[];
  secondary_muscles: string[];
  texts: Readonly<Record<AppLocale, HouseTexts>>;
}

/* Consignes de sécurité communes. */
const CHAIR: Record<AppLocale, string> = {
  fr: 'Gardez une chaise stable ou un plan de travail à portée de main.',
  de: 'Halten Sie einen stabilen Stuhl oder eine Arbeitsfläche in Reichweite.',
  it: 'Tenga una sedia stabile o un piano di lavoro a portata di mano.',
  en: 'Keep a sturdy chair or a worktop within reach.',
};
const STOP: Record<AppLocale, string> = {
  fr: 'Arrêtez en cas de vertige, de douleur ou d’essoufflement inhabituel.',
  de: 'Hören Sie bei Schwindel, Schmerzen oder ungewöhnlicher Atemnot sofort auf.',
  it: 'Si fermi in caso di capogiri, dolore o fiato corto insolito.',
  en: 'Stop if you feel dizzy, have any pain or are unusually out of breath.',
};
const SEAT: Record<AppLocale, string> = {
  fr: 'Utilisez une chaise stable sans roulettes, de préférence calée contre un mur.',
  de: 'Verwenden Sie einen stabilen Stuhl ohne Rollen, am besten an eine Wand gestellt.',
  it: 'Usi una sedia stabile senza rotelle, possibilmente appoggiata a una parete.',
  en: 'Use a sturdy chair without wheels, ideally placed against a wall.',
};
const GENTLE: Record<AppLocale, string> = {
  fr: 'Bougez lentement, sans à-coups et sans douleur.',
  de: 'Bewegen Sie sich langsam, ohne Ruck und ohne Schmerzen.',
  it: 'Si muova lentamente, senza scatti e senza dolore.',
  en: 'Move slowly, without jerking and without pain.',
};

type Lang = AppLocale;
const texts = (
  t: Record<Lang, { name: string; instructions: string[] }>,
  safety: ReadonlyArray<Record<Lang, string>>,
): Record<Lang, HouseTexts> => {
  const out = {} as Record<Lang, HouseTexts>;
  for (const l of ['fr', 'de', 'it', 'en'] as const) out[l] = { ...t[l], safety: safety.map((s) => s[l]) };
  return out;
};

/** Exercices doux (phase 18, seniors). */
export const GENTLE_EXERCISES: readonly HouseExercise[] = [
  {
    id: 'FWA_Single_Leg_Stand',
    measure: 'time',
    category: 'strength',
    equipment: 'other',
    force: 'static',
    mechanic: 'compound',
    primary_muscles: ['glutes'],
    secondary_muscles: ['calves', 'abductors'],
    texts: texts(
      {
        fr: {
          name: 'Tenue sur une jambe (appui chaise)',
          instructions: [
            'Placez-vous debout derrière une chaise stable, les mains posées sur le dossier.',
            'Levez doucement un pied de quelques centimètres et tenez la position.',
            'Regardez droit devant vous et respirez calmement.',
            'Changez de jambe. Quand c’est facile, tenez-vous d’une seule main, puis d’un doigt.',
          ],
        },
        de: {
          name: 'Einbeinstand (mit Stuhl)',
          instructions: [
            'Stellen Sie sich hinter einen stabilen Stuhl und legen Sie die Hände auf die Lehne.',
            'Heben Sie langsam einen Fuss einige Zentimeter an und halten Sie die Position.',
            'Schauen Sie geradeaus und atmen Sie ruhig.',
            'Wechseln Sie das Bein. Wenn es leicht geht, halten Sie sich nur mit einer Hand fest, dann mit einem Finger.',
          ],
        },
        it: {
          name: 'Equilibrio su una gamba (con sedia)',
          instructions: [
            'Si metta in piedi dietro una sedia stabile, con le mani sullo schienale.',
            'Sollevi lentamente un piede di qualche centimetro e mantenga la posizione.',
            'Guardi davanti a sé e respiri con calma.',
            'Cambi gamba. Quando è facile, si tenga con una sola mano, poi con un dito.',
          ],
        },
        en: {
          name: 'Single-leg stand (chair support)',
          instructions: [
            'Stand behind a sturdy chair with your hands on the backrest.',
            'Slowly lift one foot a few centimetres off the floor and hold the position.',
            'Look straight ahead and breathe calmly.',
            'Change legs. When it feels easy, hold on with one hand, then with one finger.',
          ],
        },
      },
      [CHAIR, STOP],
    ),
  },
  {
    id: 'FWA_Tandem_Stance',
    measure: 'time',
    category: 'strength',
    equipment: 'other',
    force: 'static',
    mechanic: 'compound',
    primary_muscles: ['glutes'],
    secondary_muscles: ['calves', 'abdominals'],
    texts: texts(
      {
        fr: {
          name: 'Position talon-pointe (pieds en ligne)',
          instructions: [
            'Debout près d’un plan de travail, posez une main dessus.',
            'Placez un pied juste devant l’autre, le talon contre la pointe.',
            'Tenez la position, le regard droit devant vous.',
            'Inversez les pieds et recommencez.',
          ],
        },
        de: {
          name: 'Tandemstand (Füsse auf einer Linie)',
          instructions: [
            'Stellen Sie sich neben eine Arbeitsfläche und legen Sie eine Hand darauf.',
            'Setzen Sie einen Fuss direkt vor den anderen, die Ferse an der Fussspitze.',
            'Halten Sie die Position und schauen Sie geradeaus.',
            'Wechseln Sie die Füsse und beginnen Sie von vorne.',
          ],
        },
        it: {
          name: 'Posizione tallone-punta (piedi in linea)',
          instructions: [
            'In piedi accanto a un piano di lavoro, vi appoggi una mano.',
            'Metta un piede proprio davanti all’altro, il tallone contro la punta.',
            'Mantenga la posizione guardando davanti a sé.',
            'Inverta i piedi e ricominci.',
          ],
        },
        en: {
          name: 'Tandem stance (heel to toe)',
          instructions: [
            'Stand next to a worktop and rest one hand on it.',
            'Place one foot directly in front of the other, heel against toe.',
            'Hold the position, looking straight ahead.',
            'Swap feet and repeat.',
          ],
        },
      },
      [CHAIR, STOP],
    ),
  },
  {
    id: 'FWA_Heel_Toe_Walk',
    measure: 'reps',
    category: 'strength',
    equipment: 'body only',
    force: null,
    mechanic: 'compound',
    primary_muscles: ['glutes'],
    secondary_muscles: ['calves', 'quadriceps'],
    texts: texts(
      {
        fr: {
          name: 'Marche talon-pointe',
          instructions: [
            'Placez-vous le long d’un plan de travail ou d’un mur, une main posée dessus si besoin.',
            'Avancez en posant le talon juste devant la pointe de l’autre pied.',
            'Faites environ 10 pas en regardant devant vous, puis faites demi-tour lentement.',
            'Chaque pas compte pour une répétition.',
          ],
        },
        de: {
          name: 'Seiltänzergang (Ferse vor Spitze)',
          instructions: [
            'Stellen Sie sich entlang einer Arbeitsfläche oder einer Wand auf, bei Bedarf mit einer Hand daran.',
            'Gehen Sie vorwärts und setzen Sie die Ferse direkt vor die Spitze des anderen Fusses.',
            'Machen Sie etwa 10 Schritte mit Blick nach vorne und drehen Sie dann langsam um.',
            'Jeder Schritt zählt als eine Wiederholung.',
          ],
        },
        it: {
          name: 'Camminata tallone-punta',
          instructions: [
            'Si metta lungo un piano di lavoro o una parete, con una mano appoggiata se necessario.',
            'Avanzi posando il tallone proprio davanti alla punta dell’altro piede.',
            'Faccia circa 10 passi guardando davanti a sé, poi si giri lentamente.',
            'Ogni passo conta come una ripetizione.',
          ],
        },
        en: {
          name: 'Heel-to-toe walk',
          instructions: [
            'Stand alongside a worktop or a wall, with one hand on it if needed.',
            'Walk forwards, placing your heel just in front of the toes of the other foot.',
            'Take about 10 steps looking ahead, then turn round slowly.',
            'Each step counts as one rep.',
          ],
        },
      },
      [CHAIR, STOP],
    ),
  },
  {
    id: 'FWA_Sit_To_Stand',
    measure: 'reps',
    category: 'strength',
    equipment: 'other',
    force: 'push',
    mechanic: 'compound',
    primary_muscles: ['quadriceps', 'glutes'],
    secondary_muscles: ['hamstrings'],
    texts: texts(
      {
        fr: {
          name: 'Assis-debout sur une chaise',
          instructions: [
            'Asseyez-vous au bord de la chaise, les pieds à plat, écartés de la largeur des hanches.',
            'Penchez-vous légèrement en avant et levez-vous en poussant sur les jambes.',
            'Tenez-vous bien droit un instant, puis rasseyez-vous lentement.',
            'Au début, aidez-vous des mains sur les accoudoirs ; avec le temps, croisez les bras sur la poitrine.',
          ],
        },
        de: {
          name: 'Aufstehen vom Stuhl',
          instructions: [
            'Setzen Sie sich an den Rand des Stuhls, die Füsse flach und hüftbreit auseinander.',
            'Lehnen Sie sich leicht nach vorne und stehen Sie auf, indem Sie mit den Beinen drücken.',
            'Stehen Sie einen Moment aufrecht und setzen Sie sich dann langsam wieder hin.',
            'Helfen Sie am Anfang mit den Händen auf den Armlehnen nach; mit der Zeit kreuzen Sie die Arme vor der Brust.',
          ],
        },
        it: {
          name: 'Alzarsi dalla sedia',
          instructions: [
            'Si sieda sul bordo della sedia, con i piedi ben appoggiati e alla larghezza dei fianchi.',
            'Si inclini leggermente in avanti e si alzi spingendo con le gambe.',
            'Resti dritto un istante, poi si rimetta seduto lentamente.',
            'All’inizio si aiuti con le mani sui braccioli; col tempo incroci le braccia sul petto.',
          ],
        },
        en: {
          name: 'Sit-to-stand from a chair',
          instructions: [
            'Sit on the edge of the chair with your feet flat and hip-width apart.',
            'Lean forward slightly and stand up by pushing through your legs.',
            'Stand tall for a moment, then sit back down slowly.',
            'At first, use your hands on the armrests; over time, cross your arms over your chest.',
          ],
        },
      },
      [SEAT, STOP],
    ),
  },
  {
    id: 'FWA_Calf_Raise_Chair',
    measure: 'reps',
    category: 'strength',
    equipment: 'other',
    force: 'push',
    mechanic: 'isolation',
    primary_muscles: ['calves'],
    secondary_muscles: [],
    texts: texts(
      {
        fr: {
          name: 'Montée sur la pointe des pieds (appui chaise)',
          instructions: [
            'Debout derrière une chaise, les mains sur le dossier, les pieds écartés de la largeur des hanches.',
            'Montez lentement sur la pointe des pieds.',
            'Tenez une seconde, puis redescendez doucement.',
          ],
        },
        de: {
          name: 'Zehenstand (mit Stuhl)',
          instructions: [
            'Stellen Sie sich hinter einen Stuhl, die Hände auf der Lehne, die Füsse hüftbreit auseinander.',
            'Gehen Sie langsam auf die Zehenspitzen.',
            'Halten Sie eine Sekunde und senken Sie die Fersen dann sanft ab.',
          ],
        },
        it: {
          name: 'Sollevamento sulle punte (con sedia)',
          instructions: [
            'In piedi dietro una sedia, le mani sullo schienale, i piedi alla larghezza dei fianchi.',
            'Salga lentamente sulle punte dei piedi.',
            'Mantenga un secondo, poi scenda dolcemente.',
          ],
        },
        en: {
          name: 'Calf raise (chair support)',
          instructions: [
            'Stand behind a chair with your hands on the backrest and your feet hip-width apart.',
            'Slowly rise up onto your toes.',
            'Hold for a second, then lower your heels gently.',
          ],
        },
      },
      [CHAIR, STOP],
    ),
  },
  {
    id: 'FWA_Toe_Raise_Chair',
    measure: 'reps',
    category: 'strength',
    equipment: 'other',
    force: 'pull',
    mechanic: 'isolation',
    primary_muscles: ['calves'],
    secondary_muscles: [],
    texts: texts(
      {
        fr: {
          name: 'Relevé de l’avant des pieds (appui chaise)',
          instructions: [
            'Debout derrière une chaise, les mains sur le dossier.',
            'Restez sur les talons et levez l’avant des pieds.',
            'Redescendez lentement.',
          ],
        },
        de: {
          name: 'Vorfüsse anheben (mit Stuhl)',
          instructions: [
            'Stellen Sie sich hinter einen Stuhl, die Hände auf der Lehne.',
            'Bleiben Sie auf den Fersen und heben Sie die Vorfüsse an.',
            'Senken Sie sie langsam wieder ab.',
          ],
        },
        it: {
          name: 'Sollevamento degli avampiedi (con sedia)',
          instructions: [
            'In piedi dietro una sedia, le mani sullo schienale.',
            'Resti sui talloni e sollevi la parte anteriore dei piedi.',
            'Scenda lentamente.',
          ],
        },
        en: {
          name: 'Toe raise (chair support)',
          instructions: [
            'Stand behind a chair with your hands on the backrest.',
            'Stay on your heels and lift the front of your feet.',
            'Lower them slowly.',
          ],
        },
      },
      [CHAIR, STOP],
    ),
  },
  {
    id: 'FWA_Side_Leg_Raise_Chair',
    measure: 'reps',
    category: 'strength',
    equipment: 'other',
    force: 'push',
    mechanic: 'isolation',
    primary_muscles: ['abductors'],
    secondary_muscles: ['glutes'],
    texts: texts(
      {
        fr: {
          name: 'Jambe tendue sur le côté (appui chaise)',
          instructions: [
            'Debout derrière une chaise, les mains sur le dossier, le dos droit.',
            'Écartez lentement une jambe sur le côté, la pointe du pied tournée vers l’avant.',
            'Ramenez-la doucement. Faites toutes les répétitions, puis changez de côté.',
          ],
        },
        de: {
          name: 'Bein seitlich anheben (mit Stuhl)',
          instructions: [
            'Stellen Sie sich hinter einen Stuhl, die Hände auf der Lehne, der Rücken gerade.',
            'Heben Sie ein Bein langsam zur Seite, die Fussspitze zeigt nach vorne.',
            'Führen Sie es sanft zurück. Machen Sie alle Wiederholungen und wechseln Sie dann die Seite.',
          ],
        },
        it: {
          name: 'Gamba tesa di lato (con sedia)',
          instructions: [
            'In piedi dietro una sedia, le mani sullo schienale, la schiena dritta.',
            'Allarghi lentamente una gamba di lato, con la punta del piede rivolta in avanti.',
            'La riporti dolcemente. Faccia tutte le ripetizioni, poi cambi lato.',
          ],
        },
        en: {
          name: 'Side leg raise (chair support)',
          instructions: [
            'Stand behind a chair with your hands on the backrest and your back straight.',
            'Slowly lift one leg out to the side, toes pointing forwards.',
            'Bring it back gently. Do all the reps, then change sides.',
          ],
        },
      },
      [CHAIR, STOP],
    ),
  },
  {
    id: 'FWA_Knee_Extension_Seated',
    measure: 'reps',
    category: 'strength',
    equipment: 'other',
    force: 'push',
    mechanic: 'isolation',
    primary_muscles: ['quadriceps'],
    secondary_muscles: [],
    texts: texts(
      {
        fr: {
          name: 'Extension du genou assis',
          instructions: [
            'Asseyez-vous au fond de la chaise, le dos contre le dossier.',
            'Tendez lentement une jambe devant vous, presque droite, sans bloquer le genou.',
            'Tenez une seconde, puis reposez le pied doucement. Changez de jambe.',
          ],
        },
        de: {
          name: 'Knie strecken im Sitzen',
          instructions: [
            'Setzen Sie sich ganz nach hinten auf den Stuhl, den Rücken an der Lehne.',
            'Strecken Sie ein Bein langsam nach vorne, fast gerade, ohne das Knie durchzudrücken.',
            'Halten Sie eine Sekunde und stellen Sie den Fuss sanft wieder ab. Wechseln Sie das Bein.',
          ],
        },
        it: {
          name: 'Estensione del ginocchio da seduti',
          instructions: [
            'Si sieda in fondo alla sedia, con la schiena contro lo schienale.',
            'Distenda lentamente una gamba in avanti, quasi dritta, senza bloccare il ginocchio.',
            'Mantenga un secondo, poi riappoggi il piede dolcemente. Cambi gamba.',
          ],
        },
        en: {
          name: 'Seated knee extension',
          instructions: [
            'Sit right back in the chair with your back against the backrest.',
            'Slowly straighten one leg in front of you, almost fully, without locking the knee.',
            'Hold for a second, then lower your foot gently. Change legs.',
          ],
        },
      },
      [SEAT, STOP],
    ),
  },
  {
    id: 'FWA_Seated_March',
    measure: 'time',
    category: 'cardio',
    equipment: 'other',
    force: 'pull',
    mechanic: 'compound',
    primary_muscles: ['quadriceps'],
    secondary_muscles: ['abdominals'],
    texts: texts(
      {
        fr: {
          name: 'Marche sur place assis',
          instructions: [
            'Asseyez-vous bien droit au bord de la chaise, les mains sur les côtés du siège.',
            'Levez un genou puis l’autre, comme pour marcher.',
            'Gardez un rythme régulier et respirez normalement.',
          ],
        },
        de: {
          name: 'Marschieren im Sitzen',
          instructions: [
            'Setzen Sie sich aufrecht an den Rand des Stuhls, die Hände seitlich am Sitz.',
            'Heben Sie abwechselnd ein Knie und dann das andere, wie beim Gehen.',
            'Halten Sie einen gleichmässigen Rhythmus und atmen Sie normal.',
          ],
        },
        it: {
          name: 'Marcia da seduti',
          instructions: [
            'Si sieda ben dritto sul bordo della sedia, con le mani ai lati del sedile.',
            'Sollevi un ginocchio e poi l’altro, come per camminare.',
            'Mantenga un ritmo regolare e respiri normalmente.',
          ],
        },
        en: {
          name: 'Seated marching',
          instructions: [
            'Sit up straight on the edge of the chair with your hands on the sides of the seat.',
            'Lift one knee and then the other, as if walking.',
            'Keep a steady rhythm and breathe normally.',
          ],
        },
      },
      [SEAT, STOP],
    ),
  },
  {
    id: 'FWA_Wall_Pushup',
    measure: 'reps',
    category: 'strength',
    equipment: 'body only',
    force: 'push',
    mechanic: 'compound',
    primary_muscles: ['chest'],
    secondary_muscles: ['triceps', 'shoulders'],
    texts: texts(
      {
        fr: {
          name: 'Pompes contre un mur',
          instructions: [
            'Debout face à un mur, à un grand pas, posez les mains à plat sur le mur à hauteur des épaules.',
            'Pliez les coudes pour approcher la poitrine du mur, le corps bien droit.',
            'Repoussez doucement pour revenir.',
          ],
        },
        de: {
          name: 'Liegestütze an der Wand',
          instructions: [
            'Stellen Sie sich einen grossen Schritt vor eine Wand und legen Sie die Hände auf Schulterhöhe flach an die Wand.',
            'Beugen Sie die Ellbogen und bringen Sie die Brust zur Wand, der Körper bleibt gerade.',
            'Drücken Sie sich sanft zurück.',
          ],
        },
        it: {
          name: 'Piegamenti contro il muro',
          instructions: [
            'In piedi di fronte a un muro, a un passo lungo, appoggi le mani sul muro all’altezza delle spalle.',
            'Pieghi i gomiti per avvicinare il petto al muro, con il corpo ben dritto.',
            'Spinga dolcemente per tornare indietro.',
          ],
        },
        en: {
          name: 'Wall press-up',
          instructions: [
            'Stand a big step away from a wall and place your hands flat on it at shoulder height.',
            'Bend your elbows to bring your chest towards the wall, keeping your body straight.',
            'Push back gently to return.',
          ],
        },
      },
      [
        {
          fr: 'Portez des chaussures qui ne glissent pas.',
          de: 'Tragen Sie rutschfeste Schuhe.',
          it: 'Indossi scarpe che non scivolano.',
          en: 'Wear non-slip shoes.',
        },
        STOP,
      ],
    ),
  },
  {
    id: 'FWA_Seated_Arm_Raise',
    measure: 'reps',
    category: 'strength',
    equipment: 'other',
    force: 'push',
    mechanic: 'isolation',
    primary_muscles: ['shoulders'],
    secondary_muscles: ['traps'],
    texts: texts(
      {
        fr: {
          name: 'Élévation des bras assis',
          instructions: [
            'Asseyez-vous bien droit, les pieds à plat.',
            'Levez lentement les bras devant vous, puis au-dessus de la tête, aussi haut que c’est confortable.',
            'Redescendez doucement. Vous pouvez tenir une petite bouteille d’eau dans chaque main.',
          ],
        },
        de: {
          name: 'Arme heben im Sitzen',
          instructions: [
            'Setzen Sie sich aufrecht hin, die Füsse flach auf dem Boden.',
            'Heben Sie die Arme langsam nach vorne und dann über den Kopf, so hoch es angenehm ist.',
            'Senken Sie sie sanft ab. Sie können in jeder Hand eine kleine Wasserflasche halten.',
          ],
        },
        it: {
          name: 'Sollevamento delle braccia da seduti',
          instructions: [
            'Si sieda ben dritto, con i piedi appoggiati a terra.',
            'Sollevi lentamente le braccia davanti a sé, poi sopra la testa, fin dove è comodo.',
            'Le abbassi dolcemente. Può tenere una piccola bottiglia d’acqua in ogni mano.',
          ],
        },
        en: {
          name: 'Seated arm raise',
          instructions: [
            'Sit up straight with your feet flat on the floor.',
            'Slowly raise your arms in front of you, then above your head, as high as feels comfortable.',
            'Lower them gently. You can hold a small bottle of water in each hand.',
          ],
        },
      },
      [GENTLE, STOP],
    ),
  },
  {
    id: 'FWA_Shoulder_Rolls',
    measure: 'reps',
    category: 'stretching',
    equipment: 'body only',
    force: null,
    mechanic: 'isolation',
    primary_muscles: ['shoulders'],
    secondary_muscles: ['traps'],
    texts: texts(
      {
        fr: {
          name: 'Cercles des épaules',
          instructions: [
            'Assis ou debout, laissez les bras relâchés.',
            'Montez les épaules vers les oreilles, tirez-les vers l’arrière, puis relâchez-les vers le bas.',
            'Faites des cercles lents, puis changez de sens.',
          ],
        },
        de: {
          name: 'Schulterkreisen',
          instructions: [
            'Im Sitzen oder Stehen lassen Sie die Arme locker hängen.',
            'Ziehen Sie die Schultern zu den Ohren, nach hinten und lassen Sie sie dann nach unten sinken.',
            'Machen Sie langsame Kreise und wechseln Sie dann die Richtung.',
          ],
        },
        it: {
          name: 'Rotazioni delle spalle',
          instructions: [
            'Seduti o in piedi, lasci le braccia rilassate.',
            'Porti le spalle verso le orecchie, poi indietro, quindi le rilassi verso il basso.',
            'Faccia cerchi lenti, poi cambi direzione.',
          ],
        },
        en: {
          name: 'Shoulder rolls',
          instructions: [
            'Sitting or standing, let your arms hang loosely.',
            'Lift your shoulders towards your ears, draw them back, then let them drop down.',
            'Make slow circles, then change direction.',
          ],
        },
      },
      [GENTLE],
    ),
  },
  {
    id: 'FWA_Neck_Turns',
    measure: 'reps',
    category: 'stretching',
    equipment: 'body only',
    force: null,
    mechanic: 'isolation',
    primary_muscles: ['neck'],
    secondary_muscles: [],
    texts: texts(
      {
        fr: {
          name: 'Rotation douce de la tête',
          instructions: [
            'Asseyez-vous bien droit, les épaules relâchées.',
            'Tournez lentement la tête vers la droite, revenez au centre, puis tournez vers la gauche.',
            'Ne forcez pas : arrêtez le mouvement dès que vous sentez une tension.',
          ],
        },
        de: {
          name: 'Kopf sanft drehen',
          instructions: [
            'Setzen Sie sich aufrecht hin, die Schultern locker.',
            'Drehen Sie den Kopf langsam nach rechts, zurück zur Mitte und dann nach links.',
            'Nicht forcieren: Hören Sie auf, sobald Sie eine Spannung spüren.',
          ],
        },
        it: {
          name: 'Rotazione dolce della testa',
          instructions: [
            'Si sieda ben dritto, con le spalle rilassate.',
            'Giri lentamente la testa verso destra, torni al centro, poi giri verso sinistra.',
            'Non forzi: interrompa il movimento appena sente una tensione.',
          ],
        },
        en: {
          name: 'Gentle neck turns',
          instructions: [
            'Sit up straight with your shoulders relaxed.',
            'Slowly turn your head to the right, back to the centre, then to the left.',
            'Do not force it: stop as soon as you feel any tension.',
          ],
        },
      },
      [GENTLE, STOP],
    ),
  },
  {
    id: 'FWA_Seated_Trunk_Rotation',
    measure: 'reps',
    category: 'stretching',
    equipment: 'other',
    force: null,
    mechanic: 'isolation',
    primary_muscles: ['abdominals'],
    secondary_muscles: ['lower back'],
    texts: texts(
      {
        fr: {
          name: 'Rotation du buste assis',
          instructions: [
            'Asseyez-vous bien droit, les pieds à plat, les bras croisés sur la poitrine.',
            'Tournez lentement le buste vers un côté, sans bouger les hanches.',
            'Revenez au centre, puis tournez de l’autre côté.',
          ],
        },
        de: {
          name: 'Oberkörper drehen im Sitzen',
          instructions: [
            'Setzen Sie sich aufrecht hin, die Füsse flach, die Arme vor der Brust gekreuzt.',
            'Drehen Sie den Oberkörper langsam zu einer Seite, ohne die Hüften zu bewegen.',
            'Kehren Sie zur Mitte zurück und drehen Sie zur anderen Seite.',
          ],
        },
        it: {
          name: 'Rotazione del busto da seduti',
          instructions: [
            'Si sieda ben dritto, i piedi appoggiati, le braccia incrociate sul petto.',
            'Ruoti lentamente il busto da un lato, senza muovere i fianchi.',
            'Torni al centro, poi ruoti dall’altro lato.',
          ],
        },
        en: {
          name: 'Seated trunk rotation',
          instructions: [
            'Sit up straight with your feet flat and your arms crossed over your chest.',
            'Slowly turn your upper body to one side without moving your hips.',
            'Come back to the centre, then turn to the other side.',
          ],
        },
      },
      [GENTLE],
    ),
  },
  {
    id: 'FWA_Ankle_Circles',
    measure: 'reps',
    category: 'stretching',
    equipment: 'other',
    force: null,
    mechanic: 'isolation',
    primary_muscles: ['calves'],
    secondary_muscles: [],
    texts: texts(
      {
        fr: {
          name: 'Cercles des chevilles',
          instructions: [
            'Assis, soulevez légèrement un pied du sol.',
            'Dessinez des cercles lents avec la pointe du pied, dans un sens puis dans l’autre.',
            'Changez de pied.',
          ],
        },
        de: {
          name: 'Fusskreisen',
          instructions: [
            'Heben Sie im Sitzen einen Fuss leicht vom Boden ab.',
            'Zeichnen Sie mit der Fussspitze langsame Kreise, in die eine und dann in die andere Richtung.',
            'Wechseln Sie den Fuss.',
          ],
        },
        it: {
          name: 'Rotazioni delle caviglie',
          instructions: [
            'Da seduti, sollevi leggermente un piede da terra.',
            'Disegni cerchi lenti con la punta del piede, in un senso e poi nell’altro.',
            'Cambi piede.',
          ],
        },
        en: {
          name: 'Ankle circles',
          instructions: [
            'Sitting down, lift one foot slightly off the floor.',
            'Draw slow circles with your toes, one way and then the other.',
            'Change feet.',
          ],
        },
      },
      [GENTLE],
    ),
  },
  {
    id: 'FWA_Seated_Hamstring_Stretch',
    measure: 'time',
    category: 'stretching',
    equipment: 'other',
    force: 'static',
    mechanic: 'isolation',
    primary_muscles: ['hamstrings'],
    secondary_muscles: ['lower back'],
    texts: texts(
      {
        fr: {
          name: 'Étirement de l’arrière de la cuisse, assis',
          instructions: [
            'Asseyez-vous au bord de la chaise, une jambe tendue devant vous, le talon au sol.',
            'Le dos droit, penchez-vous légèrement en avant jusqu’à sentir un étirement doux.',
            'Tenez en respirant calmement, puis changez de jambe.',
          ],
        },
        de: {
          name: 'Dehnung der hinteren Oberschenkel im Sitzen',
          instructions: [
            'Setzen Sie sich an den Rand des Stuhls, ein Bein nach vorne gestreckt, die Ferse am Boden.',
            'Lehnen Sie sich mit geradem Rücken leicht nach vorne, bis Sie eine sanfte Dehnung spüren.',
            'Halten Sie die Position mit ruhigem Atem und wechseln Sie dann das Bein.',
          ],
        },
        it: {
          name: 'Allungamento posteriore della coscia da seduti',
          instructions: [
            'Si sieda sul bordo della sedia, una gamba tesa davanti a sé, il tallone a terra.',
            'Con la schiena dritta, si inclini leggermente in avanti fino a sentire un allungamento dolce.',
            'Mantenga respirando con calma, poi cambi gamba.',
          ],
        },
        en: {
          name: 'Seated hamstring stretch',
          instructions: [
            'Sit on the edge of the chair with one leg straight out in front, heel on the floor.',
            'Keeping your back straight, lean forward slightly until you feel a gentle stretch.',
            'Hold while breathing calmly, then change legs.',
          ],
        },
      },
      [SEAT, GENTLE],
    ),
  },
  {
    id: 'FWA_Calf_Stretch_Wall',
    measure: 'time',
    category: 'stretching',
    equipment: 'body only',
    force: 'static',
    mechanic: 'isolation',
    primary_muscles: ['calves'],
    secondary_muscles: [],
    texts: texts(
      {
        fr: {
          name: 'Étirement du mollet contre un mur',
          instructions: [
            'Face à un mur, posez les mains dessus à hauteur des épaules.',
            'Reculez une jambe, talon au sol et jambe tendue ; pliez légèrement le genou avant.',
            'Tenez en respirant calmement, puis changez de jambe.',
          ],
        },
        de: {
          name: 'Wadendehnung an der Wand',
          instructions: [
            'Stellen Sie sich vor eine Wand und legen Sie die Hände auf Schulterhöhe daran.',
            'Stellen Sie ein Bein nach hinten, die Ferse am Boden und das Bein gestreckt; beugen Sie das vordere Knie leicht.',
            'Halten Sie die Position mit ruhigem Atem und wechseln Sie dann das Bein.',
          ],
        },
        it: {
          name: 'Allungamento del polpaccio al muro',
          instructions: [
            'Di fronte a un muro, vi appoggi le mani all’altezza delle spalle.',
            'Porti indietro una gamba, il tallone a terra e la gamba tesa; pieghi leggermente il ginocchio davanti.',
            'Mantenga respirando con calma, poi cambi gamba.',
          ],
        },
        en: {
          name: 'Wall calf stretch',
          instructions: [
            'Face a wall and place your hands on it at shoulder height.',
            'Step one leg back, heel on the floor and leg straight; bend the front knee slightly.',
            'Hold while breathing calmly, then change legs.',
          ],
        },
      },
      [GENTLE],
    ),
  },
  {
    id: 'FWA_Weight_Shift',
    measure: 'reps',
    category: 'strength',
    equipment: 'other',
    force: null,
    mechanic: 'compound',
    primary_muscles: ['abductors'],
    secondary_muscles: ['glutes'],
    texts: texts(
      {
        fr: {
          name: 'Transfert du poids d’un pied à l’autre',
          instructions: [
            'Debout derrière une chaise, les mains sur le dossier, les pieds écartés.',
            'Portez lentement le poids du corps sur le pied droit, puis sur le pied gauche.',
            'Gardez le buste droit ; un aller-retour compte pour une répétition.',
          ],
        },
        de: {
          name: 'Gewicht von Fuss zu Fuss verlagern',
          instructions: [
            'Stellen Sie sich hinter einen Stuhl, die Hände auf der Lehne, die Füsse auseinander.',
            'Verlagern Sie das Körpergewicht langsam auf den rechten Fuss, dann auf den linken.',
            'Halten Sie den Oberkörper gerade; einmal hin und zurück zählt als eine Wiederholung.',
          ],
        },
        it: {
          name: 'Spostamento del peso da un piede all’altro',
          instructions: [
            'In piedi dietro una sedia, le mani sullo schienale, i piedi divaricati.',
            'Sposti lentamente il peso del corpo sul piede destro, poi sul sinistro.',
            'Tenga il busto dritto; un’andata e ritorno conta come una ripetizione.',
          ],
        },
        en: {
          name: 'Side-to-side weight shift',
          instructions: [
            'Stand behind a chair with your hands on the backrest and your feet apart.',
            'Slowly shift your body weight onto your right foot, then onto your left.',
            'Keep your upper body upright; there and back counts as one rep.',
          ],
        },
      },
      [CHAIR, STOP],
    ),
  },
  {
    id: 'FWA_Side_Step',
    measure: 'reps',
    category: 'strength',
    equipment: 'body only',
    force: null,
    mechanic: 'compound',
    primary_muscles: ['abductors'],
    secondary_muscles: ['glutes', 'quadriceps'],
    texts: texts(
      {
        fr: {
          name: 'Marche latérale',
          instructions: [
            'Placez-vous le long d’un plan de travail, une main posée dessus.',
            'Faites une dizaine de pas sur le côté, les pieds tournés vers l’avant, puis revenez.',
            'Chaque pas compte pour une répétition.',
          ],
        },
        de: {
          name: 'Seitwärtsgehen',
          instructions: [
            'Stellen Sie sich entlang einer Arbeitsfläche auf, eine Hand darauf.',
            'Machen Sie etwa zehn Schritte zur Seite, die Füsse nach vorne gerichtet, und gehen Sie dann zurück.',
            'Jeder Schritt zählt als eine Wiederholung.',
          ],
        },
        it: {
          name: 'Camminata laterale',
          instructions: [
            'Si metta lungo un piano di lavoro, con una mano appoggiata.',
            'Faccia una decina di passi di lato, con i piedi rivolti in avanti, poi torni indietro.',
            'Ogni passo conta come una ripetizione.',
          ],
        },
        en: {
          name: 'Side-stepping',
          instructions: [
            'Stand alongside a worktop with one hand on it.',
            'Take about ten steps sideways, feet pointing forwards, then come back.',
            'Each step counts as one rep.',
          ],
        },
      },
      [CHAIR, STOP],
    ),
  },
];

/** Catalogue maison complet : exercices doux (phase 18), poids du corps et étirements (phase 20, `homeExercises.ts`). */
export const HOUSE_EXERCISES: readonly HouseExercise[] = [...GENTLE_EXERCISES, ...HOME_EXERCISES, ...STRETCH_EXERCISES];
