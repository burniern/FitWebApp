import type { ExerciseLevel, Program, ProgramGenerateRequest, TemplateExercise, TrainingGoal } from '@shared/types';
import { isApiError } from '../../../api/client';
import { formatNumber } from '../../../lib/format';

export const LEVEL_LABELS: Record<ExerciseLevel, string> = {
  beginner: 'Débutant',
  intermediate: 'Intermédiaire',
  expert: 'Avancé',
};

export const GOAL_LABELS: Record<TrainingGoal, string> = {
  strength: 'Force',
  hypertrophy: 'Hypertrophie',
  fat_loss: 'Perte de gras',
  general: 'Forme générale',
};

export const EQUIPMENT_LABELS: Record<ProgramGenerateRequest['equipment'], string> = {
  full_gym: 'Salle complète',
  home_dumbbells: 'Haltères à la maison',
  bodyweight: 'Poids du corps',
};

export const SOURCE_LABELS: Record<Program['source'], string> = {
  builtin: 'Tout fait',
  ai: 'IA',
  custom: 'Perso',
};

export const LEVELS = Object.keys(LEVEL_LABELS) as ExerciseLevel[];
export const GOALS = Object.keys(GOAL_LABELS) as TrainingGoal[];
export const EQUIPMENTS = Object.keys(EQUIPMENT_LABELS) as Array<ProgramGenerateRequest['equipment']>;

/** « 1 min 30 », « 45 s », « 2 min ». */
export function formatRest(seconds: number): string {
  if (seconds < 60) return `${seconds} s`;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return s ? `${m} min ${String(s).padStart(2, '0')}` : `${m} min`;
}

/** « 3 × 8-12 · repos 1 min 30 ». */
export function formatPrescription(e: TemplateExercise): string {
  return `${e.sets} × ${e.reps} · repos ${formatRest(e.rest_s)}`;
}

/** Volume « 12'340 kg » (sans décimale). */
export const formatVolume = (kg: number): string => `${formatNumber(kg, 0)} kg`;

/** Message français d'une erreur de génération IA. */
export function aiErrorMessage(e: unknown): string {
  if (isApiError(e)) {
    switch (e.code) {
      case 'AI_DISABLED':
        return 'L’IA n’est pas configurée sur ce serveur (clé API absente).';
      case 'AI_QUOTA':
        return 'Quota de l’IA atteint ou crédit épuisé. Réessayez plus tard.';
      case 'AI_ERROR':
        return 'L’IA n’a pas pu générer de programme. Réessayez dans un moment.';
      case 'NETWORK':
        return 'Pas de connexion réseau : la génération nécessite d’être en ligne.';
      case 'RATE_LIMITED':
        return 'Trop de demandes rapprochées. Patientez un peu avant de réessayer.';
      default:
        return e.message;
    }
  }
  return 'Une erreur inattendue est survenue.';
}

/** Nouvel exercice ajouté à une liste : valeurs par défaut raisonnables. */
export function newTemplateExercise(exercise_id: string): TemplateExercise {
  return { exercise_id, sets: 3, reps: '8-12', rest_s: 90 };
}

/** Vérifie une liste d'exercices avant envoi (messages français), null si valide. */
export function validateExercises(list: ReadonlyArray<TemplateExercise>): string | null {
  if (list.length === 0) return 'Ajoutez au moins un exercice.';
  for (const e of list) {
    if (!Number.isInteger(e.sets) || e.sets < 1 || e.sets > 20) return 'Séries : entre 1 et 20.';
    if (!e.reps.trim()) return 'Indiquez les répétitions (ex. « 8-12 »).';
    if (e.reps.trim().length > 20) return 'Répétitions : 20 caractères au maximum.';
    if (!Number.isInteger(e.rest_s) || e.rest_s < 0 || e.rest_s > 900) return 'Repos : entre 0 et 900 s.';
  }
  return null;
}

/** Nettoie une liste avant envoi (reps et notes rognées, notes vides retirées). */
export function cleanExercises(list: ReadonlyArray<TemplateExercise>): TemplateExercise[] {
  return list.map(({ notes, ...e }) => {
    const n = notes?.trim();
    return n ? { ...e, reps: e.reps.trim(), notes: n } : { ...e, reps: e.reps.trim() };
  });
}
