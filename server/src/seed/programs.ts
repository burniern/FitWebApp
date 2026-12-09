/**
 * Programmes tout faits (source 'builtin'), importés au démarrage et mis à jour si leur définition change.
 * Exercices choisis parmi les identifiants réels de exercises.json (vérifiés par test).
 * Repères : polyarticulaires 3-4 × 5-8, repos 120-180 s ; isolation 3 × 10-15, repos 60-90 s.
 */
import type { ExerciseGroup, ProgramInput, TemplateExercise } from '../../../shared/types';

export interface BuiltinProgram extends ProgramInput {
  key: string;
  description: string;
  /** Phase 18 : programme doux (seniors), mis en avant en mode grand confort. */
  gentle?: boolean;
  /** Phase 20 : programme à la maison, sans matériel (poids du corps). */
  home?: boolean;
}

const ex = (exercise_id: string, sets: number, reps: string, rest_s: number, notes?: string): TemplateExercise =>
  notes ? { exercise_id, sets, reps, rest_s, notes } : { exercise_id, sets, reps, rest_s };
/** Membre d'un superset / circuit (phase 20) : séries = tours du groupe, repos géré par le groupe. */
const gx = (group: string, exercise_id: string, rounds: number, reps: string, notes?: string): TemplateExercise => ({
  ...ex(exercise_id, rounds, reps, 0, notes),
  group,
});
const superset = (key: string, rounds: number, rest_s: number): ExerciseGroup => ({ key, kind: 'superset', rounds, rest_s });
const circuit = (key: string, rounds: number, rest_s: number): ExerciseGroup => ({ key, kind: 'circuit', rounds, rest_s });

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
  // ───────────── Programmes doux (seniors, phase 18, docs/SENIORS.md) ─────────────
  // Exercices du catalogue maison (`seed/houseExercises.ts`), sans charge ; durées « 10-30 s » pour les exercices au
  // temps. Progression par le coach en répétitions ou en durée uniquement.
  {
    key: 'senior-balance',
    gentle: true,
    name: 'Équilibre et prévention des chutes',
    description:
      'Programme doux inspiré des principes reconnus de prévention des chutes (programme Otago, recommandations de l’OMS) : ' +
      'renforcement des jambes et exercices d’équilibre, 3 fois par semaine, en progressant lentement. Gardez toujours une ' +
      'chaise stable ou un plan de travail à portée de main. Si possible, ajoutez une marche de 20 à 30 minutes deux fois ' +
      'par semaine. En cas de doute, demandez l’avis de votre médecin.',
    days_per_week: 3,
    level: 'beginner',
    goal: 'general',
    days: [
      {
        name: 'Séance A — Équilibre et jambes',
        exercises: [
          ex('FWA_Sit_To_Stand', 2, '8-12', 60),
          ex('FWA_Calf_Raise_Chair', 2, '10-15', 45),
          ex('FWA_Side_Leg_Raise_Chair', 2, '8-12', 45, 'Par jambe.'),
          ex('FWA_Single_Leg_Stand', 2, '10-30 s', 30, 'Par jambe.'),
          ex('FWA_Tandem_Stance', 2, '10-30 s', 30),
          ex('FWA_Heel_Toe_Walk', 2, '10', 45),
        ],
      },
      {
        name: 'Séance B — Marche et stabilité',
        exercises: [
          ex('FWA_Knee_Extension_Seated', 2, '8-12', 45, 'Par jambe.'),
          ex('FWA_Toe_Raise_Chair', 2, '10-15', 45),
          ex('FWA_Weight_Shift', 2, '10', 30),
          ex('FWA_Side_Step', 2, '10', 45),
          ex('FWA_Single_Leg_Stand', 2, '10-30 s', 30, 'Par jambe.'),
          ex('FWA_Sit_To_Stand', 2, '8-12', 60),
        ],
      },
    ],
  },
  {
    key: 'senior-mobility',
    gentle: true,
    name: 'Mobilité douce',
    description:
      'Mouvements lents pour garder de la souplesse dans le cou, les épaules, le dos, les hanches et les chevilles, ' +
      'principalement assis. Une séance courte à faire 3 fois par semaine, voire chaque jour. Bougez sans à-coups et ' +
      'sans douleur. En cas de doute, demandez l’avis de votre médecin.',
    days_per_week: 3,
    level: 'beginner',
    goal: 'general',
    days: [
      {
        name: 'Mobilité de la tête aux pieds',
        exercises: [
          ex('FWA_Neck_Turns', 1, '6-10', 20),
          ex('FWA_Shoulder_Rolls', 2, '8-10', 20),
          ex('FWA_Seated_Arm_Raise', 2, '8-12', 30),
          ex('FWA_Seated_Trunk_Rotation', 2, '6-10', 30, 'Par côté.'),
          ex('FWA_Ankle_Circles', 2, '8-10', 20, 'Par pied, dans chaque sens.'),
          ex('FWA_Seated_Hamstring_Stretch', 2, '20-30 s', 20, 'Par jambe.'),
          ex('FWA_Calf_Stretch_Wall', 2, '20-30 s', 20, 'Par jambe.'),
        ],
      },
    ],
  },
  {
    key: 'senior-chair-strength',
    gentle: true,
    name: 'Force douce, sur chaise',
    description:
      'Renforcement des jambes, des bras et du haut du corps avec une simple chaise et un mur, 2 fois par semaine. ' +
      'Les répétitions augmentent petit à petit, sans charge. En cas de doute, demandez l’avis de votre médecin.',
    days_per_week: 2,
    level: 'beginner',
    goal: 'general',
    days: [
      {
        name: 'Séance sur chaise',
        exercises: [
          ex('FWA_Seated_March', 1, '30-60 s', 30, 'Pour s’échauffer, à un rythme tranquille.'),
          ex('FWA_Sit_To_Stand', 3, '8-12', 60),
          ex('FWA_Knee_Extension_Seated', 2, '10-15', 45, 'Par jambe.'),
          ex('FWA_Seated_Arm_Raise', 2, '10-15', 45),
          ex('FWA_Wall_Pushup', 2, '8-12', 60),
          ex('FWA_Calf_Raise_Chair', 2, '10-15', 45),
          ex('FWA_Seated_Hamstring_Stretch', 1, '20-30 s', 20, 'Par jambe.'),
        ],
      },
    ],
  },
  {
    key: 'senior-fit-60',
    gentle: true,
    name: 'Remise en forme 60+',
    description:
      'Reprise progressive pour les 60 ans et plus : une séance de force et d’équilibre, une séance de mobilité et ' +
      'd’endurance, 3 séances par semaine en alternance. Ajoutez 2 à 3 marches de 20 à 30 minutes par semaine ' +
      '(à noter dans Cardio). En cas de doute, demandez l’avis de votre médecin.',
    days_per_week: 3,
    level: 'beginner',
    goal: 'general',
    days: [
      {
        name: 'Séance A — Force et équilibre',
        exercises: [
          ex('FWA_Seated_March', 1, '1-2 min', 30, 'Pour s’échauffer, à un rythme tranquille.'),
          ex('FWA_Sit_To_Stand', 3, '10-15', 60),
          ex('FWA_Wall_Pushup', 3, '10-15', 60),
          ex('FWA_Side_Leg_Raise_Chair', 2, '10-15', 45, 'Par jambe.'),
          ex('FWA_Calf_Raise_Chair', 2, '12-15', 45),
          ex('FWA_Single_Leg_Stand', 2, '15-30 s', 30, 'Par jambe.'),
          ex('FWA_Calf_Stretch_Wall', 1, '20-30 s', 20, 'Par jambe.'),
        ],
      },
      {
        name: 'Séance B — Mobilité et endurance',
        exercises: [
          ex('FWA_Shoulder_Rolls', 1, '10', 20),
          ex('FWA_Heel_Toe_Walk', 2, '10', 45),
          ex('FWA_Side_Step', 2, '10-15', 45),
          ex('FWA_Knee_Extension_Seated', 2, '12-15', 45, 'Par jambe.'),
          ex('FWA_Seated_Arm_Raise', 2, '12-15', 45),
          ex('FWA_Seated_Trunk_Rotation', 2, '8-10', 30, 'Par côté.'),
          ex('FWA_Seated_Hamstring_Stretch', 1, '20-30 s', 20, 'Par jambe.'),
        ],
      },
    ],
  },
  // ───────────── Phase 20 : à la maison, sans matériel (docs/ENTRAINEMENT.md) ─────────────
  {
    key: 'home-beginner',
    home: true,
    name: 'Maison débutant, sans matériel',
    description:
      'Pour commencer chez soi avec le poids du corps : tout le corps à chaque séance, deux séances A et B en alternance, ' +
      '3 fois par semaine avec un jour de repos entre deux. Quand le haut de la fourchette est atteint partout, passez à la ' +
      'variante plus difficile (pompes sur les genoux → pompes) ou au programme intermédiaire.',
    days_per_week: 3,
    level: 'beginner',
    goal: 'general',
    days: [
      {
        name: 'Séance A — Squat et pompes inclinées',
        exercises: [
          ex('FWA_Jumping_Jack', 1, '30-60 s', 30, 'Pour s’échauffer, à un rythme tranquille.'),
          ex('FWA_Bodyweight_Squat', 3, '10-15', 60),
          ex('FWA_Incline_Pushup', 3, '8-12', 60),
          ex('FWA_Glute_Bridge', 3, '12-15', 60),
          ex('FWA_Bird_Dog', 2, '6-10', 45, 'Par côté.'),
          ex('FWA_Forearm_Plank', 3, '20-30 s', 45),
        ],
      },
      {
        name: 'Séance B — Fentes et pompes sur les genoux',
        exercises: [
          ex('FWA_Jumping_Jack', 1, '30-60 s', 30, 'Pour s’échauffer, à un rythme tranquille.'),
          ex('FWA_Reverse_Lunge', 3, '8-10', 60, 'Par jambe.'),
          ex('FWA_Knee_Pushup', 3, '6-12', 60),
          ex('FWA_Superman', 3, '8-12', 45),
          ex('FWA_Wall_Sit', 2, '20-40 s', 60),
          ex('FWA_Dead_Bug', 2, '6-10', 45, 'Par côté.'),
        ],
      },
    ],
  },
  {
    key: 'home-supersets',
    home: true,
    name: 'Maison intermédiaire, en supersets',
    description:
      'Poids du corps en supersets : deux exercices enchaînés sans pause (A1 puis A2), repos après le second, 3 séances ' +
      'par semaine en alternance. Les supersets associent des muscles différents pour gagner du temps sans perdre en qualité.',
    days_per_week: 3,
    level: 'intermediate',
    goal: 'hypertrophy',
    days: [
      {
        name: 'Séance A — Pompes et fentes',
        groups: [superset('A', 3, 90), superset('B', 3, 75), superset('C', 2, 60)],
        exercises: [
          ex('FWA_Jumping_Jack', 1, '45-60 s', 30, 'Pour s’échauffer, à un rythme tranquille.'),
          gx('A', 'FWA_Pushup', 3, '8-15'),
          gx('A', 'FWA_Reverse_Lunge', 3, '10-12', 'Par jambe.'),
          gx('B', 'FWA_Pike_Pushup', 3, '6-10'),
          gx('B', 'FWA_Single_Leg_Glute_Bridge', 3, '10-12', 'Par jambe.'),
          gx('C', 'FWA_Side_Plank', 2, '20-40 s', 'Par côté.'),
          gx('C', 'FWA_Prone_Y_Raise', 2, '10-12'),
        ],
      },
      {
        name: 'Séance B — Squats et dips',
        groups: [superset('A', 3, 75)],
        exercises: [
          ex('FWA_Jumping_Jack', 1, '45-60 s', 30, 'Pour s’échauffer, à un rythme tranquille.'),
          ex('FWA_Bodyweight_Squat', 3, '15-20', 60),
          gx('A', 'FWA_Chair_Dip', 3, '8-12'),
          gx('A', 'FWA_Superman', 3, '10-12'),
          ex('FWA_Step_Up', 3, '10-12', 60, 'Par jambe.'),
          ex('FWA_Forearm_Plank', 3, '30-45 s', 45),
        ],
      },
    ],
  },
  {
    key: 'home-circuit',
    home: true,
    name: 'Circuit maison confirmé',
    description:
      'Pour les personnes déjà entraînées : un circuit corps entier (tous les exercices enchaînés, repos à la fin du tour) ' +
      'et une séance de force au poids du corps en supersets, 3 fois par semaine en alternance. Gardez une technique propre ; ' +
      'réduisez les tours plutôt que de bâcler les mouvements.',
    days_per_week: 3,
    level: 'expert',
    goal: 'fat_loss',
    days: [
      {
        name: 'Séance A — Circuit corps entier',
        groups: [circuit('A', 4, 120)],
        exercises: [
          ex('FWA_Jumping_Jack', 1, '60 s', 30, 'Pour s’échauffer, à un rythme tranquille.'),
          gx('A', 'FWA_Burpee', 4, '8-12'),
          gx('A', 'FWA_Split_Squat_Chair', 4, '8-12', 'Par jambe.'),
          gx('A', 'FWA_Diamond_Pushup', 4, '8-15'),
          gx('A', 'FWA_Single_Leg_Glute_Bridge', 4, '10-15', 'Par jambe.'),
          gx('A', 'FWA_Mountain_Climber', 4, '30-40 s'),
          ex('FWA_Side_Plank', 2, '30-45 s', 45, 'Par côté.'),
        ],
      },
      {
        name: 'Séance B — Force au poids du corps',
        groups: [superset('A', 4, 90), superset('B', 3, 75), circuit('C', 3, 60)],
        exercises: [
          ex('FWA_Jumping_Jack', 1, '60 s', 30, 'Pour s’échauffer, à un rythme tranquille.'),
          gx('A', 'FWA_Pike_Pushup', 4, '8-12'),
          gx('A', 'FWA_Split_Squat_Chair', 4, '8-12', 'Par jambe.'),
          gx('B', 'FWA_Pushup', 3, '12-20'),
          gx('B', 'FWA_Superman', 3, '12-15'),
          gx('C', 'FWA_Mountain_Climber', 3, '30-40 s'),
          gx('C', 'FWA_Forearm_Plank', 3, '45-60 s'),
          gx('C', 'FWA_Dead_Bug', 3, '10-12', 'Par côté.'),
        ],
      },
    ],
  },
];
