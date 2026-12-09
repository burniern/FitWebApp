import type { ExerciseGroup, ExerciseLevel, Program, ProgramGenerateRequest, TemplateExercise, TrainingGoal } from '@shared/types';
import { checkTemplateGroups } from '@shared/groups';
import { isApiError } from '../../../api/client';
import i18n from '../../../i18n';
import { volumeText } from '../../../lib/weight';

export const LEVELS: ExerciseLevel[] = ['beginner', 'intermediate', 'expert'];
export const GOALS: TrainingGoal[] = ['strength', 'hypertrophy', 'fat_loss', 'general'];
export const EQUIPMENTS: Array<ProgramGenerateRequest['equipment']> = ['full_gym', 'home_dumbbells', 'bodyweight'];

/** « Débutant », « Intermédiaire », « Avancé » (langue courante). */
export const levelLabel = (l: ExerciseLevel): string => i18n.t(`training:levels.${l}`);
/** « Force », « Hypertrophie »… */
export const goalLabel = (g: TrainingGoal): string => i18n.t(`training:goals.${g}`);
/** Matériel de la génération IA : « Salle complète »… */
export const equipmentLabel = (e: ProgramGenerateRequest['equipment']): string => i18n.t(`training:generate.equipment.${e}`);
/** Origine d'un programme : « Tout fait », « IA », « Perso ». */
export const sourceLabel = (s: Program['source']): string => i18n.t(`training:programs.source.${s}`);

/** « 1 min 30 », « 45 s », « 2 min ». */
export function formatRest(seconds: number): string {
  if (seconds < 60) return i18n.t('training:rest.seconds', { s: seconds });
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return s ? i18n.t('training:rest.minSec', { m, s: String(s).padStart(2, '0') }) : i18n.t('training:rest.minutes', { m });
}

/** « Superset A · 3 tours · repos 1 min 30 » (phase 20). */
export function formatGroup(g: ExerciseGroup): string {
  return i18n.t('training:group.meta', {
    kind: i18n.t(`training:group.kinds.${g.kind}`),
    key: g.key,
    rounds: i18n.t('training:group.roundsCount', { count: g.rounds }),
    rest: formatRest(g.rest_s),
  });
}

/** « 3 × 8-12 · repos 1 min 30 ». */
export function formatPrescription(e: TemplateExercise): string {
  return i18n.t('training:prescription', { sets: e.sets, reps: e.reps, rest: formatRest(e.rest_s) });
}

/** Volume « 12'340 kg » / « 27'205 lb » (sans décimale). */
export const formatVolume = (kg: number): string => volumeText(kg);

/** Message d'une erreur de génération IA (langue courante). */
export function aiErrorMessage(e: unknown): string {
  if (isApiError(e)) {
    switch (e.code) {
      case 'AI_DISABLED':
        return i18n.t('training:generate.errors.disabled');
      case 'AI_QUOTA':
        return i18n.t('training:generate.errors.quota');
      case 'AI_ERROR':
        return i18n.t('training:generate.errors.failed');
      case 'NETWORK':
        return i18n.t('training:generate.errors.network');
      case 'RATE_LIMITED':
        return i18n.t('training:generate.errors.rateLimited');
      default:
        return e.message;
    }
  }
  return i18n.t('training:generate.errors.unexpected');
}

/** Nouvel exercice ajouté à une liste : valeurs par défaut raisonnables. */
export function newTemplateExercise(exercise_id: string): TemplateExercise {
  return { exercise_id, sets: 3, reps: '8-12', rest_s: 90 };
}

/** Vérifie une liste d'exercices avant envoi, null si valide (message dans la langue courante). */
export function validateExercises(list: ReadonlyArray<TemplateExercise>, groups: ReadonlyArray<ExerciseGroup> = []): string | null {
  if (list.length === 0) return i18n.t('training:editor.errors.empty');
  if (checkTemplateGroups(list, groups)) return i18n.t('training:editor.errors.group');
  for (const e of list) {
    if (!Number.isInteger(e.sets) || e.sets < 1 || e.sets > 20) return i18n.t('training:editor.errors.sets');
    if (!e.reps.trim()) return i18n.t('training:editor.errors.repsMissing');
    if (e.reps.trim().length > 20) return i18n.t('training:editor.errors.repsLength');
    if (!Number.isInteger(e.rest_s) || e.rest_s < 0 || e.rest_s > 900) return i18n.t('training:editor.errors.rest');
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
