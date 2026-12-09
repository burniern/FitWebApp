/** Schémas zod des entrées d'entraînement (modèles, programmes, séances, minuteur). Messages en français. */
import { z } from 'zod';
import { checkTemplateGroups, type GroupIssue } from '../../../shared/groups';
import { GROUP_MAX_ROUNDS } from '../../../shared/types';

export const exerciseIdSchema = z
  .string({ error: 'Identifiant d’exercice obligatoire.' })
  .trim()
  .regex(/^[A-Za-z0-9_-]{1,120}$/, 'Identifiant d’exercice invalide.');

export const levelSchema = z.enum(['beginner', 'intermediate', 'expert'], {
  error: 'Niveau invalide (beginner, intermediate ou expert).',
});
export const goalSchema = z.enum(['strength', 'hypertrophy', 'fat_loss', 'general'], {
  error: 'Objectif invalide (strength, hypertrophy, fat_loss ou general).',
});

const optionalNotes = z
  .string()
  .trim()
  .max(300, 'Remarque trop longue (300 caractères au maximum).')
  .optional()
  .transform((v) => (v ? v : undefined));

export const templateExerciseSchema = z
  .object({
    exercise_id: exerciseIdSchema,
    sets: z.number({ error: 'Nombre de séries invalide.' }).int('Nombre de séries entier attendu.').min(1, 'Au moins 1 série.').max(20, '20 séries au maximum.'),
    reps: z
      .string({ error: 'Répétitions obligatoires (ex. « 8-12 »).' })
      .trim()
      .min(1, 'Répétitions obligatoires (ex. « 8-12 »).')
      .max(20, 'Répétitions : 20 caractères au maximum.'),
    rest_s: z.number({ error: 'Repos invalide.' }).int('Repos en secondes entières.').min(0, 'Repos : minimum 0 s.').max(900, 'Repos : 900 s au maximum.'),
    notes: optionalNotes,
    // Phase 20 : superset / circuit (lettre du groupe déclaré dans `groups`).
    group: z
      .string({ error: 'Groupe invalide.' })
      .regex(/^[A-Z]$/, 'Groupe invalide (une lettre majuscule A à Z).')
      .nullable()
      .optional(),
  })
  .transform(({ notes, group, ...rest }) => ({ ...rest, ...(notes ? { notes } : {}), ...(group ? { group } : {}) }));

/** Groupe d'exercices (superset / circuit, phase 20). */
export const exerciseGroupSchema = z.strictObject({
  key: z.string({ error: 'Groupe invalide.' }).regex(/^[A-Z]$/, 'Groupe invalide (une lettre majuscule A à Z).'),
  kind: z.enum(['superset', 'circuit'], { error: 'Type de groupe invalide (superset ou circuit).' }),
  rounds: z
    .number({ error: 'Nombre de tours invalide.' })
    .int('Nombre de tours entier attendu.')
    .min(1, 'Au moins 1 tour.')
    .max(GROUP_MAX_ROUNDS, `${GROUP_MAX_ROUNDS} tours au maximum.`),
  rest_s: z.number({ error: 'Repos invalide.' }).int('Repos en secondes entières.').min(0, 'Repos : minimum 0 s.').max(900, 'Repos : 900 s au maximum.'),
});
const groupsSchema = z.array(exerciseGroupSchema, { error: 'Liste des groupes invalide.' }).max(26, '26 groupes au maximum.').optional().default([]);

const GROUP_MESSAGES: Record<GroupIssue['code'], string> = {
  duplicate_key: 'Deux groupes portent la même lettre.',
  unknown_group: 'Un exercice appartient à un groupe inconnu.',
  not_contiguous: 'Les exercices d’un groupe doivent se suivre.',
  too_few: 'Un superset ou un circuit compte au moins 2 exercices.',
  too_many: 'Un superset ou un circuit compte 12 exercices au maximum.',
};

/** Contrôle des groupes d'une liste d'exercices (modèle, jour de programme). */
function refineGroups(v: { exercises: ReadonlyArray<{ group?: string }>; groups: ReadonlyArray<{ key: string }> }, ctx: z.RefinementCtx): void {
  const issue = checkTemplateGroups(v.exercises, v.groups);
  if (issue) ctx.addIssue({ code: 'custom', path: issue.code === 'unknown_group' ? ['exercises', issue.index, 'group'] : ['groups'], message: GROUP_MESSAGES[issue.code] });
}

export const templateInputSchema = z.object({
  name: z.string({ error: 'Nom obligatoire.' }).trim().min(1, 'Nom obligatoire.').max(100, 'Nom trop long (100 caractères au maximum).'),
  notes: z
    .string()
    .trim()
    .max(2000, 'Notes trop longues (2000 caractères au maximum).')
    .nullable()
    .optional()
    .transform((v) => (v ? v : null)),
  exercises: z
    .array(templateExerciseSchema, { error: 'Liste d’exercices obligatoire.' })
    .min(1, 'Ajoutez au moins un exercice.')
    .max(40, '40 exercices au maximum.'),
  groups: groupsSchema,
}).superRefine(refineGroups);

export const programDaySchema = z.object({
  name: z.string({ error: 'Nom du jour obligatoire.' }).trim().min(1, 'Nom du jour obligatoire.').max(100, 'Nom du jour trop long.'),
  exercises: z
    .array(templateExerciseSchema, { error: 'Liste d’exercices obligatoire.' })
    .min(1, 'Chaque jour doit contenir au moins un exercice.')
    .max(30, '30 exercices par jour au maximum.'),
  groups: groupsSchema,
}).superRefine(refineGroups);

export const programInputSchema = z.object({
  name: z.string({ error: 'Nom obligatoire.' }).trim().min(1, 'Nom obligatoire.').max(100, 'Nom trop long (100 caractères au maximum).'),
  description: z
    .string()
    .trim()
    .max(2000, 'Description trop longue (2000 caractères au maximum).')
    .optional()
    .default(''),
  days_per_week: z
    .number({ error: 'Nombre de séances par semaine invalide.' })
    .int('Nombre de séances par semaine entier attendu.')
    .min(1, 'Au moins 1 séance par semaine.')
    .max(7, '7 séances par semaine au maximum.'),
  level: levelSchema,
  goal: goalSchema,
  days: z.array(programDaySchema, { error: 'Liste des jours obligatoire.' }).min(1, 'Au moins un jour.').max(7, '7 jours au maximum.'),
  // Brouillon IA renvoyé tel quel : `source` ('ai' | 'custom') accepté, `rationale` ignoré.
  source: z.enum(['ai', 'custom'], { error: 'Source invalide (ai ou custom).' }).optional().default('custom'),
  rationale: z.string().optional(),
});
export type ProgramInputParsed = z.infer<typeof programInputSchema>;

export const programGenerateSchema = z.object({
  days_per_week: z.number({ error: 'Nombre de séances invalide.' }).int('Nombre entier attendu.').min(2, 'Au moins 2 séances par semaine.').max(6, '6 séances par semaine au maximum.'),
  session_minutes: z.number({ error: 'Durée invalide.' }).int('Durée entière attendue.').min(30, 'Durée : 30 min au minimum.').max(120, 'Durée : 120 min au maximum.'),
  level: levelSchema,
  goal: goalSchema,
  equipment: z.enum(['full_gym', 'home_dumbbells', 'bodyweight'], {
    error: 'Matériel invalide (full_gym, home_dumbbells ou bodyweight).',
  }),
  notes: z
    .string()
    .trim()
    .max(1000, 'Remarques trop longues (1000 caractères au maximum).')
    .optional()
    .transform((v) => (v ? v : undefined)),
});
export type ProgramGenerateParsed = z.infer<typeof programGenerateSchema>;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const uuidSchema = z.string({ error: 'Identifiant obligatoire.' }).regex(UUID_RE, 'Identifiant invalide (UUID attendu).');
export const uuidParamSchema = z.object({ id: uuidSchema.transform((v) => v.toLowerCase()) });

/** Horodatage ISO 8601 (avec Z ou décalage), normalisé en UTC (`…Z`) pour un tri textuel fiable. */
export const dateTimeSchema = z.iso
  .datetime({ offset: true, error: 'Horodatage invalide (ISO 8601 attendu).' })
  .transform((v) => new Date(v).toISOString());

export const workoutSetSchema = z.object({
  id: uuidSchema.transform((v) => v.toLowerCase()),
  exercise_id: exerciseIdSchema,
  exercise_order: z.number({ error: 'Ordre invalide.' }).int('Ordre entier attendu.').min(0, 'Ordre invalide.').max(1000, 'Ordre invalide.'),
  set_index: z.number({ error: 'Numéro de série invalide.' }).int('Numéro de série entier attendu.').min(0, 'Numéro de série invalide.').max(1000, 'Numéro de série invalide.'),
  reps: z.number({ error: 'Répétitions invalides.' }).int('Répétitions : nombre entier attendu.').min(0, 'Répétitions : minimum 0.').max(1000, 'Répétitions : 1000 au maximum.').nullable(),
  weight_kg: z.number({ error: 'Charge invalide.' }).min(0, 'Charge : minimum 0 kg.').max(1000, 'Charge : 1000 kg au maximum.').nullable(),
  rest_s: z.number({ error: 'Repos invalide.' }).int('Repos en secondes entières.').min(0, 'Repos invalide.').max(3600, 'Repos : 3600 s au maximum.').nullable().optional().default(null),
  done: z.boolean({ error: 'Série faite : booléen attendu.' }),
  is_warmup: z.boolean({ error: 'Échauffement : booléen attendu.' }).optional().default(false),
  completed_at: dateTimeSchema.nullable().optional().default(null),
  // Phase 11 (coach) : équipement utilisé (à l'utilisateur, sinon 404) et cible proposée.
  equipment_id: z.number({ error: 'Équipement invalide.' }).int('Équipement invalide.').positive('Équipement invalide.').nullable().optional().default(null),
  target_reps: z.number({ error: 'Cible de répétitions invalide.' }).int('Cible de répétitions : nombre entier attendu.').min(0, 'Cible de répétitions invalide.').max(1000, 'Cible de répétitions : 1000 au maximum.').nullable().optional().default(null),
  target_weight_kg: z.number({ error: 'Charge cible invalide.' }).min(0, 'Charge cible : minimum 0 kg.').max(1000, 'Charge cible : 1000 kg au maximum.').nullable().optional().default(null),
  // Phase 18 : exercices au temps (durée tenue et durée cible, secondes).
  duration_s: z.number({ error: 'Durée invalide.' }).int('Durée en secondes entières.').min(0, 'Durée invalide.').max(3600, 'Durée : 3600 s au maximum.').nullable().optional().default(null),
  target_duration_s: z.number({ error: 'Durée cible invalide.' }).int('Durée cible en secondes entières.').min(0, 'Durée cible invalide.').max(3600, 'Durée cible : 3600 s au maximum.').nullable().optional().default(null),
  // Phase 20 : superset / circuit de la série (lettre déclarée dans `groups` de la séance).
  group_key: z.string({ error: 'Groupe invalide.' }).regex(/^[A-Z]$/, 'Groupe invalide (une lettre majuscule A à Z).').nullable().optional().default(null),
});

export const workoutUpsertSchema = z
  .object({
    id: uuidSchema.transform((v) => v.toLowerCase()).optional(),
    name: z.string({ error: 'Nom de séance obligatoire.' }).trim().min(1, 'Nom de séance obligatoire.').max(100, 'Nom trop long (100 caractères au maximum).'),
    status: z.enum(['active', 'done'], { error: 'Statut invalide (active ou done).' }),
    started_at: dateTimeSchema,
    ended_at: dateTimeSchema.nullable().optional().default(null),
    template_id: z.number().int().positive().nullable().optional().default(null),
    program_id: z.number().int().positive().nullable().optional().default(null),
    program_day_index: z.number().int().min(0).max(50).nullable().optional().default(null),
    location_id: z.number({ error: 'Lieu invalide.' }).int('Lieu invalide.').positive('Lieu invalide.').nullable().optional().default(null),
    notes: z
      .string()
      .trim()
      .max(2000, 'Notes trop longues (2000 caractères au maximum).')
      .nullable()
      .optional()
      .transform((v) => (v ? v : null)),
    sets: z.array(workoutSetSchema, { error: 'Liste des séries obligatoire.' }).max(500, '500 séries au maximum.'),
    groups: groupsSchema,
  })
  .superRefine((w, ctx) => {
    const keys = new Set<string>();
    w.groups.forEach((g, i) => {
      if (keys.has(g.key)) ctx.addIssue({ code: 'custom', path: ['groups', i, 'key'], message: GROUP_MESSAGES.duplicate_key });
      keys.add(g.key);
    });
    w.sets.forEach((s, i) => {
      if (s.group_key !== null && !keys.has(s.group_key)) {
        ctx.addIssue({ code: 'custom', path: ['sets', i, 'group_key'], message: GROUP_MESSAGES.unknown_group });
      }
    });
    const seen = new Set<string>();
    w.sets.forEach((s, i) => {
      if (seen.has(s.id)) ctx.addIssue({ code: 'custom', path: ['sets', i, 'id'], message: 'Série en double.' });
      seen.add(s.id);
    });
    if (w.ended_at && Date.parse(w.ended_at) < Date.parse(w.started_at)) {
      ctx.addIssue({ code: 'custom', path: ['ended_at'], message: 'La fin de séance précède son début.' });
    }
  });
export type WorkoutUpsertParsed = z.infer<typeof workoutUpsertSchema>;

export const restTimerSchema = z.object({
  seconds: z.number({ error: 'Durée obligatoire.' }).int('Durée en secondes entières.').min(10, 'Durée : 10 s au minimum.').max(900, 'Durée : 900 s au maximum.'),
  exercise_name: z
    .string()
    .trim()
    .max(200, 'Nom d’exercice trop long.')
    .optional()
    .transform((v) => (v ? v : undefined)),
});
