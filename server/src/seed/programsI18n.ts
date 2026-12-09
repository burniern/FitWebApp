/**
 * Traductions des programmes tout faits (phase 14). Le français (`seed/programs.ts`) reste la définition de référence,
 * enregistrée en base ; les textes sont traduits à l'affichage selon la langue de l'utilisateur (`localizeBuiltin`,
 * services/programs.ts). Allemand de Suisse (« Sie », sans « ß »), italien (« Lei »), anglais britannique.
 * Un test vérifie que chaque programme, chaque séance et chaque note a sa traduction dans les trois langues.
 */
import type { AppLocale } from '../../../shared/types';

export interface ProgramTexts {
  name: string;
  description: string;
  /** Noms des séances, dans l'ordre de `days`. */
  days: string[];
}

type Lang = Exclude<AppLocale, 'fr'>;

export const BUILTIN_PROGRAM_TEXTS: Readonly<Record<string, Readonly<Record<Lang, ProgramTexts>>>> = {
  'fullbody-3': {
    de: {
      name: 'Ganzkörper 3×/Woche',
      description:
        'Programm für Anfänger: der ganze Körper in jeder Einheit, zwei Einheiten A und B im Wechsel (A-B-A, dann B-A-B), ' +
        '3 Einheiten pro Woche mit einem Ruhetag dazwischen. Erhöhen Sie das Gewicht, sobald alle Wiederholungen gelingen.',
      days: ['Einheit A – Kniebeuge und Bankdrücken', 'Einheit B – Rumänisches Kreuzheben und Ziehen'],
    },
    it: {
      name: 'Total body 3×/settimana',
      description:
        'Programma per principianti: tutto il corpo a ogni seduta, due sedute A e B alternate (A-B-A poi B-A-B), ' +
        '3 sedute a settimana con un giorno di riposo tra l’una e l’altra. Aumenti il carico appena riesce tutte le ripetizioni.',
      days: ['Seduta A – Squat e panca piana', 'Seduta B – Stacco rumeno e tirate'],
    },
    en: {
      name: 'Full body 3×/week',
      description:
        'Beginner programme: the whole body in every session, two sessions A and B in turn (A-B-A then B-A-B), ' +
        '3 sessions a week with a rest day in between. Increase the weight as soon as you complete all the reps.',
      days: ['Session A – Squat and bench press', 'Session B – Romanian deadlift and pulling'],
    },
  },
  'upper-lower-4': {
    de: {
      name: 'Oberkörper/Unterkörper 4×/Woche',
      description:
        'Programm für Fortgeschrittene mit 4 Einheiten: Oberkörper / Unterkörper, zweimal pro Woche. ' +
        'Die Einheiten A zielen auf Kraft (kurze Sätze, schwere Gewichte), die Einheiten B auf Muskelaufbau.',
      days: ['Oberkörper A – Kraft', 'Unterkörper A – Kraft', 'Oberkörper B – Muskelaufbau', 'Unterkörper B – Muskelaufbau'],
    },
    it: {
      name: 'Upper/Lower 4×/settimana',
      description:
        'Programma intermedio in 4 sedute: parte superiore / parte inferiore del corpo, due volte a settimana. ' +
        'Le sedute A puntano sulla forza (serie brevi, carichi pesanti), le sedute B sull’ipertrofia.',
      days: ['Parte superiore A – Forza', 'Parte inferiore A – Forza', 'Parte superiore B – Ipertrofia', 'Parte inferiore B – Ipertrofia'],
    },
    en: {
      name: 'Upper/Lower 4×/week',
      description:
        'Intermediate programme with 4 sessions: upper body / lower body, twice a week. ' +
        'The A sessions focus on strength (short sets, heavy weights), the B sessions on muscle growth.',
      days: ['Upper body A – Strength', 'Lower body A – Strength', 'Upper body B – Muscle growth', 'Lower body B – Muscle growth'],
    },
  },
  'ppl-6': {
    de: {
      name: 'Push/Pull/Legs 6×/Woche',
      description:
        'Programm für Fortgeschrittene: Drücken (Brust, Schultern, Trizeps), Ziehen (Rücken, Bizeps) und Beine. ' +
        'Der Zyklus aus 3 Einheiten wird zweimal pro Woche absolviert; auch mit 3 Einheiten pro Woche möglich (einmal der Zyklus).',
      days: ['Push – Drücken', 'Pull – Ziehen', 'Legs – Beine'],
    },
    it: {
      name: 'Push/Pull/Legs 6×/settimana',
      description:
        'Programma intermedio: spinta (petto, spalle, tricipiti), trazione (schiena, bicipiti) e gambe. ' +
        'Il ciclo di 3 sedute si ripete due volte a settimana; possibile anche con 3 sedute a settimana (una volta il ciclo).',
      days: ['Push – Spinta', 'Pull – Trazione', 'Legs – Gambe'],
    },
    en: {
      name: 'Push/Pull/Legs 6×/week',
      description:
        'Intermediate programme: push (chest, shoulders, triceps), pull (back, biceps) and legs. ' +
        'The 3-session cycle is done twice a week; it also works with 3 sessions a week (the cycle once).',
      days: ['Push', 'Pull', 'Legs'],
    },
  },
  'home-dumbbells-3': {
    de: {
      name: 'Ganzkörper zu Hause mit Kurzhanteln',
      description:
        'Programm für Anfänger zu Hause mit einem Paar Kurzhanteln (und einer Matte): der ganze Körper, zwei Einheiten A und B ' +
        'im Wechsel, 3-mal pro Woche. Wählen Sie ein Gewicht, bei dem 1 bis 2 Wiederholungen in Reserve bleiben.',
      days: ['Einheit A', 'Einheit B'],
    },
    it: {
      name: 'Total body a casa con manubri',
      description:
        'Programma per principianti a casa con un paio di manubri (e un tappetino): tutto il corpo, due sedute A e B ' +
        'alternate, 3 volte a settimana. Scelga un carico che lasci 1 o 2 ripetizioni di riserva.',
      days: ['Seduta A', 'Seduta B'],
    },
    en: {
      name: 'Full body at home with dumbbells',
      description:
        'Beginner programme at home with a pair of dumbbells (and a mat): the whole body, two sessions A and B ' +
        'in turn, 3 times a week. Choose a weight that leaves 1 to 2 reps in reserve.',
      days: ['Session A', 'Session B'],
    },
  },
  'senior-balance': {
    de: {
      name: 'Gleichgewicht und Sturzprävention',
      description:
        'Sanftes Programm nach anerkannten Grundsätzen der Sturzprävention (Otago-Programm, Empfehlungen der WHO): ' +
        'Kräftigung der Beine und Gleichgewichtsübungen, 3-mal pro Woche, mit langsamer Steigerung. Halten Sie immer einen ' +
        'stabilen Stuhl oder eine Arbeitsfläche in Reichweite. Wenn möglich, gehen Sie zusätzlich zweimal pro Woche 20 bis ' +
        '30 Minuten spazieren. Fragen Sie im Zweifelsfall Ihre Ärztin oder Ihren Arzt.',
      days: ['Einheit A – Gleichgewicht und Beine', 'Einheit B – Gehen und Stabilität'],
    },
    it: {
      name: 'Equilibrio e prevenzione delle cadute',
      description:
        'Programma dolce ispirato ai principi riconosciuti di prevenzione delle cadute (programma Otago, raccomandazioni ' +
        'dell’OMS): rafforzamento delle gambe ed esercizi di equilibrio, 3 volte a settimana, con una progressione lenta. ' +
        'Tenga sempre una sedia stabile o un piano di lavoro a portata di mano. Se possibile, aggiunga una camminata di 20–30 ' +
        'minuti due volte a settimana. In caso di dubbio, chieda il parere del Suo medico.',
      days: ['Seduta A – Equilibrio e gambe', 'Seduta B – Camminata e stabilità'],
    },
    en: {
      name: 'Balance and falls prevention',
      description:
        'Gentle programme based on recognised falls-prevention principles (Otago programme, WHO recommendations): leg ' +
        'strengthening and balance exercises, 3 times a week, progressing slowly. Always keep a sturdy chair or a worktop ' +
        'within reach. If you can, add a 20 to 30-minute walk twice a week. If in doubt, ask your doctor.',
      days: ['Session A – Balance and legs', 'Session B – Walking and stability'],
    },
  },
  'senior-mobility': {
    de: {
      name: 'Sanfte Beweglichkeit',
      description:
        'Langsame Bewegungen, um Nacken, Schultern, Rücken, Hüften und Fussgelenke beweglich zu halten, vor allem im Sitzen. ' +
        'Eine kurze Einheit für 3-mal pro Woche oder sogar täglich. Bewegen Sie sich ohne Ruck und ohne Schmerzen. ' +
        'Fragen Sie im Zweifelsfall Ihre Ärztin oder Ihren Arzt.',
      days: ['Beweglichkeit von Kopf bis Fuss'],
    },
    it: {
      name: 'Mobilità dolce',
      description:
        'Movimenti lenti per mantenere sciolti collo, spalle, schiena, fianchi e caviglie, soprattutto da seduti. Una seduta ' +
        'breve da fare 3 volte a settimana, o anche ogni giorno. Si muova senza scatti e senza dolore. In caso di dubbio, ' +
        'chieda il parere del Suo medico.',
      days: ['Mobilità dalla testa ai piedi'],
    },
    en: {
      name: 'Gentle mobility',
      description:
        'Slow movements to keep your neck, shoulders, back, hips and ankles supple, mostly while seated. A short session ' +
        'to do 3 times a week, or even every day. Move without jerking and without pain. If in doubt, ask your doctor.',
      days: ['Mobility from head to toe'],
    },
  },
  'senior-chair-strength': {
    de: {
      name: 'Sanfte Kraft mit dem Stuhl',
      description:
        'Kräftigung von Beinen, Armen und Oberkörper mit einem einfachen Stuhl und einer Wand, 2-mal pro Woche. Die ' +
        'Wiederholungen steigen nach und nach, ohne Gewichte. Fragen Sie im Zweifelsfall Ihre Ärztin oder Ihren Arzt.',
      days: ['Einheit mit dem Stuhl'],
    },
    it: {
      name: 'Forza dolce con la sedia',
      description:
        'Rafforzamento di gambe, braccia e parte superiore del corpo con una semplice sedia e un muro, 2 volte a settimana. ' +
        'Le ripetizioni aumentano poco a poco, senza pesi. In caso di dubbio, chieda il parere del Suo medico.',
      days: ['Seduta con la sedia'],
    },
    en: {
      name: 'Gentle chair strength',
      description:
        'Strengthening for the legs, arms and upper body with just a chair and a wall, twice a week. The reps go up little ' +
        'by little, without weights. If in doubt, ask your doctor.',
      days: ['Chair session'],
    },
  },
  'senior-fit-60': {
    de: {
      name: 'Fit ab 60',
      description:
        'Schrittweiser Wiedereinstieg für Menschen ab 60: eine Einheit für Kraft und Gleichgewicht, eine für Beweglichkeit ' +
        'und Ausdauer, 3 Einheiten pro Woche im Wechsel. Gehen Sie zusätzlich 2- bis 3-mal pro Woche 20 bis 30 Minuten ' +
        'spazieren (unter Cardio eintragen). Fragen Sie im Zweifelsfall Ihre Ärztin oder Ihren Arzt.',
      days: ['Einheit A – Kraft und Gleichgewicht', 'Einheit B – Beweglichkeit und Ausdauer'],
    },
    it: {
      name: 'In forma dopo i 60',
      description:
        'Ripresa graduale per chi ha 60 anni e più: una seduta di forza ed equilibrio e una di mobilità e resistenza, ' +
        '3 sedute a settimana alternate. Aggiunga 2 o 3 camminate di 20–30 minuti a settimana (da registrare in Cardio). ' +
        'In caso di dubbio, chieda il parere del Suo medico.',
      days: ['Seduta A – Forza ed equilibrio', 'Seduta B – Mobilità e resistenza'],
    },
    en: {
      name: 'Fitness 60+',
      description:
        'A gradual return to exercise for people aged 60 and over: one strength and balance session and one mobility and ' +
        'endurance session, 3 sessions a week in turn. Add 2 or 3 walks of 20 to 30 minutes a week (log them in Cardio). ' +
        'If in doubt, ask your doctor.',
      days: ['Session A – Strength and balance', 'Session B – Mobility and endurance'],
    },
  },
  // Phase 20 — à la maison, sans matériel.
  'home-beginner': {
    de: {
      name: 'Zuhause für Anfänger, ohne Geräte',
      description:
        'Für den Einstieg zu Hause mit dem eigenen Körpergewicht: der ganze Körper in jeder Einheit, zwei Einheiten A und B ' +
        'im Wechsel, 3-mal pro Woche mit einem Ruhetag dazwischen. Wenn Sie überall das obere Ende des Bereichs erreichen, ' +
        'wählen Sie die schwierigere Variante (Liegestütze auf den Knien → Liegestütze) oder das Programm für Fortgeschrittene.',
      days: ['Einheit A – Kniebeuge und schräge Liegestütze', 'Einheit B – Ausfallschritte und Liegestütze auf den Knien'],
    },
    it: {
      name: 'Casa principianti, senza attrezzi',
      description:
        'Per iniziare a casa a corpo libero: tutto il corpo a ogni seduta, due sedute A e B alternate, 3 volte a settimana ' +
        'con un giorno di riposo tra l’una e l’altra. Quando raggiunge ovunque il massimo dell’intervallo, passi alla variante ' +
        'più difficile (piegamenti sulle ginocchia → piegamenti) o al programma intermedio.',
      days: ['Seduta A – Squat e piegamenti inclinati', 'Seduta B – Affondi e piegamenti sulle ginocchia'],
    },
    en: {
      name: 'Home beginner, no equipment',
      description:
        'A bodyweight start at home: the whole body in every session, two sessions A and B in turn, 3 times a week with a ' +
        'rest day in between. When you reach the top of the range everywhere, move to the harder version (kneeling press-ups ' +
        '→ press-ups) or to the intermediate programme.',
      days: ['Session A – Squat and incline press-ups', 'Session B – Lunges and kneeling press-ups'],
    },
  },
  'home-supersets': {
    de: {
      name: 'Zuhause für Fortgeschrittene, in Supersätzen',
      description:
        'Körpergewicht in Supersätzen: zwei Übungen ohne Pause hintereinander (A1, dann A2), Pause nach der zweiten, ' +
        '3 Einheiten pro Woche im Wechsel. Die Supersätze kombinieren verschiedene Muskeln, um Zeit zu sparen, ohne an ' +
        'Qualität zu verlieren.',
      days: ['Einheit A – Liegestütze und Ausfallschritte', 'Einheit B – Kniebeugen und Dips'],
    },
    it: {
      name: 'Casa intermedio, in superserie',
      description:
        'Corpo libero in superserie: due esercizi in sequenza senza pausa (A1 poi A2), riposo dopo il secondo, 3 sedute a ' +
        'settimana alternate. Le superserie abbinano muscoli diversi per risparmiare tempo senza perdere qualità.',
      days: ['Seduta A – Piegamenti e affondi', 'Seduta B – Squat e dip'],
    },
    en: {
      name: 'Home intermediate, in supersets',
      description:
        'Bodyweight in supersets: two exercises back to back without a break (A1 then A2), rest after the second, ' +
        '3 sessions a week in turn. The supersets pair different muscles to save time without losing quality.',
      days: ['Session A – Press-ups and lunges', 'Session B – Squats and dips'],
    },
  },
  'home-circuit': {
    de: {
      name: 'Zirkeltraining zu Hause für Geübte',
      description:
        'Für bereits trainierte Personen: ein Ganzkörperzirkel (alle Übungen hintereinander, Pause am Ende der Runde) und ' +
        'eine Krafteinheit mit dem Körpergewicht in Supersätzen, 3-mal pro Woche im Wechsel. Achten Sie auf eine saubere ' +
        'Technik; machen Sie lieber weniger Runden, als die Bewegungen zu vernachlässigen.',
      days: ['Einheit A – Ganzkörperzirkel', 'Einheit B – Kraft mit dem Körpergewicht'],
    },
    it: {
      name: 'Circuito a casa avanzato',
      description:
        'Per chi è già allenato: un circuito total body (tutti gli esercizi in sequenza, riposo a fine giro) e una seduta ' +
        'di forza a corpo libero in superserie, 3 volte a settimana alternate. Mantenga una tecnica pulita; riduca i giri ' +
        'piuttosto che eseguire male i movimenti.',
      days: ['Seduta A – Circuito total body', 'Seduta B – Forza a corpo libero'],
    },
    en: {
      name: 'Advanced home circuit',
      description:
        'For people who already train: a full-body circuit (all the exercises back to back, rest at the end of each round) ' +
        'and a bodyweight strength session in supersets, 3 times a week in turn. Keep your technique clean; cut rounds ' +
        'rather than rushing the movements.',
      days: ['Session A – Full-body circuit', 'Session B – Bodyweight strength'],
    },
  },
};

/** Notes d'exercices des programmes tout faits : texte français → traductions. */
export const BUILTIN_NOTE_TEXTS: Readonly<Record<string, Readonly<Record<Lang, string>>>> = {
  'Gainage : dos plat, abdominaux et fessiers serrés.': {
    de: 'Rumpfspannung: Rücken gerade, Bauch und Gesäss angespannt.',
    it: 'Core: schiena dritta, addominali e glutei contratti.',
    en: 'Core: flat back, abs and glutes tight.',
  },
  'Avec assistance (élastique) ou lest selon votre niveau.': {
    de: 'Je nach Niveau mit Unterstützung (Band) oder Zusatzgewicht.',
    it: 'Con assistenza (elastico) o zavorra secondo il Suo livello.',
    en: 'With assistance (band) or added weight, depending on your level.',
  },
  '8 répétitions par jambe.': { de: '8 Wiederholungen pro Bein.', it: '8 ripetizioni per gamba.', en: '8 reps per leg.' },
  '8 répétitions par bras.': { de: '8 Wiederholungen pro Arm.', it: '8 ripetizioni per braccio.', en: '8 reps per arm.' },
  'Sur les genoux si nécessaire.': { de: 'Bei Bedarf auf den Knien.', it: 'Sulle ginocchia se necessario.', en: 'On your knees if needed.' },
  '10 répétitions par côté.': { de: '10 Wiederholungen pro Seite.', it: '10 ripetizioni per lato.', en: '10 reps per side.' },
  // Phase 18 — programmes doux.
  'Par jambe.': { de: 'Pro Bein.', it: 'Per gamba.', en: 'Per leg.' },
  'Par côté.': { de: 'Pro Seite.', it: 'Per lato.', en: 'Per side.' },
  'Par pied, dans chaque sens.': { de: 'Pro Fuss, in beide Richtungen.', it: 'Per piede, in entrambi i sensi.', en: 'Per foot, in each direction.' },
  'Pour s’échauffer, à un rythme tranquille.': { de: 'Zum Aufwärmen, in ruhigem Tempo.', it: 'Per riscaldarsi, a ritmo tranquillo.', en: 'To warm up, at an easy pace.' },
};
