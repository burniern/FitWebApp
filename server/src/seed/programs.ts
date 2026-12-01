/**
 * Programmes tout faits (source 'builtin'), importés au démarrage et mis à jour si leur définition change.
 * Exercices choisis parmi les identifiants réels de exercises.json (vérifiés par test).
 * Repères : polyarticulaires 3-4 × 5-8, repos 120-180 s ; isolation 3 × 10-15, repos 60-90 s.
 */
import type { ProgramInput, TemplateExercise } from '../../../shared/types';

export interface BuiltinProgram extends ProgramInput {
  key: string;
  description: string;
}

const ex = (exercise_id: string, sets: number, reps: string, rest_s: number, notes?: string): TemplateExercise =>
  notes ? { exercise_id, sets, reps, rest_s, notes } : { exercise_id, sets, reps, rest_s };

export const BUILTIN_PROGRAMS: readonly BuiltinProgram[] = [
  {
    key: 'fullbody-3',
    name: 'Full body 3×/semaine',
    description:
      'Programme débutant : tout le corps à chaque séance, deux séances A et B en alternance (A-B-A puis B-A-B), ' +
      '3 séances par semaine avec un jour de repos entre deux. Augmentez la charge dès que toutes les répétitions sont réussies.',
    days_per_week: 3,
    level: 'beginner',
    goal: 'general',
    days: [
      {
        name: 'Séance A — Squat et développé couché',
        exercises: [
          ex('Barbell_Squat', 3, '6-8', 150),
          ex('Barbell_Bench_Press_-_Medium_Grip', 3, '6-8', 150),
          ex('Bent_Over_Barbell_Row', 3, '6-8', 120),
          ex('Dumbbell_Shoulder_Press', 3, '8', 120),
          ex('Lying_Leg_Curls', 3, '10-12', 75),
          ex('Plank', 3, '30 s', 60, 'Gainage : dos plat, abdominaux et fessiers serrés.'),
        ],
      },
      {
        name: 'Séance B — Soulevé de terre roumain et tirage',
        exercises: [
          ex('Romanian_Deadlift', 3, '6-8', 150),
          ex('Incline_Dumbbell_Press', 3, '8', 120),
          ex('Wide-Grip_Lat_Pulldown', 3, '8', 120),
          ex('Leg_Press', 3, '8', 150),
          ex('Side_Lateral_Raise', 3, '12-15', 60),
          ex('Dumbbell_Bicep_Curl', 3, '10-12', 60),
          ex('Triceps_Pushdown', 3, '10-12', 60),
        ],
      },
    ],
  },
  {
    key: 'upper-lower-4',
    name: 'Upper/Lower 4×/semaine',
    description:
      'Programme intermédiaire en 4 séances : haut du corps / bas du corps, deux fois par semaine. ' +
      'Les séances A sont orientées force (séries courtes, charges lourdes), les séances B hypertrophie.',
    days_per_week: 4,
    level: 'intermediate',
    goal: 'hypertrophy',
    days: [
      {
        name: 'Haut du corps A — Force',
        exercises: [
          ex('Barbell_Bench_Press_-_Medium_Grip', 4, '5-6', 180),
          ex('Bent_Over_Barbell_Row', 4, '6-8', 150),
          ex('Standing_Military_Press', 3, '6-8', 150),
          ex('Wide-Grip_Lat_Pulldown', 3, '8', 120),
          ex('EZ-Bar_Skullcrusher', 3, '10-12', 75),
          ex('Barbell_Curl', 3, '10-12', 75),
        ],
      },
      {
        name: 'Bas du corps A — Force',
        exercises: [
          ex('Barbell_Squat', 4, '5-6', 180),
          ex('Romanian_Deadlift', 3, '6-8', 150),
          ex('Leg_Press', 3, '8', 150),
          ex('Lying_Leg_Curls', 3, '10-12', 75),
          ex('Standing_Calf_Raises', 3, '12-15', 60),
          ex('Cable_Crunch', 3, '12-15', 60),
        ],
      },
      {
        name: 'Haut du corps B — Hypertrophie',
        exercises: [
          ex('Incline_Dumbbell_Press', 4, '6-8', 150),
          ex('Pullups', 4, '5-8', 150, 'Avec assistance (élastique) ou lest selon votre niveau.'),
          ex('Dumbbell_Shoulder_Press', 3, '8', 120),
          ex('Seated_Cable_Rows', 3, '8', 120),
          ex('Side_Lateral_Raise', 3, '12-15', 60),
          ex('Hammer_Curls', 3, '10-12', 60),
          ex('Triceps_Pushdown_-_Rope_Attachment', 3, '10-12', 60),
        ],
      },
      {
        name: 'Bas du corps B — Hypertrophie',
        exercises: [
          ex('Barbell_Deadlift', 4, '5', 180),
          ex('Barbell_Hip_Thrust', 3, '8', 120),
          ex('Dumbbell_Lunges', 3, '8', 120, '8 répétitions par jambe.'),
          ex('Leg_Extensions', 3, '12-15', 75),
          ex('Seated_Leg_Curl', 3, '12-15', 75),
          ex('Seated_Calf_Raise', 3, '12-15', 60),
        ],
      },
    ],
  },
  {
    key: 'ppl-6',
    name: 'Push/Pull/Legs 6×/semaine',
    description:
      'Programme intermédiaire : poussée (pectoraux, épaules, triceps), tirage (dos, biceps) et jambes. ' +
      'Le cycle de 3 séances est fait deux fois par semaine ; possible aussi à 3 séances par semaine (une fois le cycle).',
    days_per_week: 6,
    level: 'intermediate',
    goal: 'hypertrophy',
    days: [
      {
        name: 'Push — Poussée',
        exercises: [
          ex('Barbell_Bench_Press_-_Medium_Grip', 4, '6-8', 180),
          ex('Standing_Military_Press', 3, '6-8', 150),
          ex('Incline_Dumbbell_Press', 3, '8', 120),
          ex('Dips_-_Triceps_Version', 3, '8', 120),
          ex('Side_Lateral_Raise', 3, '12-15', 60),
          ex('Cable_Crossover', 3, '12-15', 60),
          ex('Triceps_Pushdown_-_Rope_Attachment', 3, '10-12', 60),
        ],
      },
      {
        name: 'Pull — Tirage',
        exercises: [
          ex('Barbell_Deadlift', 3, '5', 180),
          ex('Pullups', 4, '6-8', 150, 'Avec assistance (élastique) ou lest selon votre niveau.'),
          ex('Bent_Over_Barbell_Row', 3, '8', 120),
          ex('Face_Pull', 3, '12-15', 60),
          ex('Barbell_Curl', 3, '10-12', 75),
          ex('Hammer_Curls', 3, '10-12', 60),
        ],
      },
      {
        name: 'Legs — Jambes',
        exercises: [
          ex('Barbell_Squat', 4, '6-8', 180),
          ex('Romanian_Deadlift', 3, '8', 150),
          ex('Leg_Press', 3, '8', 150),
          ex('Lying_Leg_Curls', 3, '10-12', 75),
          ex('Leg_Extensions', 3, '12-15', 75),
          ex('Standing_Calf_Raises', 4, '12-15', 60),
        ],
      },
    ],
  },
  {
    key: 'home-dumbbells-3',
    name: 'Full body maison haltères',
    description:
      'Programme débutant à la maison avec une paire d’haltères (et un tapis) : tout le corps, deux séances A et B ' +
      'en alternance, 3 fois par semaine. Choisissez une charge qui laisse 1 à 2 répétitions en réserve.',
    days_per_week: 3,
    level: 'beginner',
    goal: 'general',
    days: [
      {
        name: 'Séance A',
        exercises: [
          ex('Dumbbell_Squat', 3, '8', 120),
          ex('Dumbbell_Floor_Press', 3, '8', 120),
          ex('One-Arm_Dumbbell_Row', 3, '8', 120, '8 répétitions par bras.'),
          ex('Dumbbell_Shoulder_Press', 3, '8', 120),
          ex('Dumbbell_Bicep_Curl', 3, '10-12', 60),
          ex('Plank', 3, '30 s', 60, 'Gainage : dos plat, abdominaux et fessiers serrés.'),
        ],
      },
      {
        name: 'Séance B',
        exercises: [
          ex('Stiff-Legged_Dumbbell_Deadlift', 3, '8', 120),
          ex('Split_Squat_with_Dumbbells', 3, '8', 120, '8 répétitions par jambe.'),
          ex('Pushups', 3, '8-12', 120, 'Sur les genoux si nécessaire.'),
          ex('Bent_Over_Two-Dumbbell_Row', 3, '8', 120),
          ex('Side_Lateral_Raise', 3, '12-15', 60),
          ex('Standing_Dumbbell_Triceps_Extension', 3, '10-12', 60),
          ex('Dead_Bug', 3, '10', 60, '10 répétitions par côté.'),
        ],
      },
    ],
  },
];
