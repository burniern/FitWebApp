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
};
