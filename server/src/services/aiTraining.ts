/**
 * IA appliquée à l'entraînement : génération de programmes et traduction des consignes d'exercices.
 * Même style d'appel que l'analyse photo (beta.messages.create, repli serveur, sorties structurées + zod).
 */
import type { BetaMessage } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { z } from 'zod';
import type { ExerciseLevel, ProgramDraft, ProgramDay, TemplateExercise } from '../../../shared/types';
import { all, type Db } from '../db/index';
import { AppError } from '../errors';
import type { ClaudeClient } from '../types';
import { aiDisabled, FALLBACK_BETA, logUsage, mapClaudeError } from './claude';
import { exerciseLabels } from './exerciseLabels';
import { displayName, EXERCISE_VISIBLE, existingExerciseIds, parseStringArray, type ExerciseRow } from './exercises';
import type { ProfileForAi } from './aiProfile';
import type { ProgramGenerateParsed } from './trainingSchemas';

export interface AiDeps {
  claude: ClaudeClient | null;
  db: Db;
  /** Utilisateur pour qui l'appel est fait (journal ai_usage, exercices visibles). */
  userId: number;
  model: string;
  now: () => Date;
}

const MAX_TOKENS = 16000;
const REQUEST_TIMEOUT_MS = 180_000;

async function callClaude(
  deps: AiDeps,
  kind: string,
  system: string,
  user: string,
  schema: object,
): Promise<unknown> {
  if (!deps.claude) throw aiDisabled();
  let msg: BetaMessage;
  try {
    msg = await deps.claude.beta.messages.create(
      {
        model: deps.model,
        max_tokens: MAX_TOKENS,
        betas: [FALLBACK_BETA],
        fallbacks: 'default',
        system,
        output_config: { effort: 'medium', format: { type: 'json_schema', schema: schema as Record<string, unknown> } },
        messages: [{ role: 'user', content: user }],
      },
      { timeout: REQUEST_TIMEOUT_MS, maxRetries: 1 },
    );
  } catch (err) {
    throw mapClaudeError(err);
  }
  logUsage(deps.db, deps.userId, kind, msg, deps.now().toISOString());
  if (msg.stop_reason === 'refusal') {
    throw new AppError(422, 'AI_ERROR', 'L’IA n’a pas pu traiter cette demande. Reformulez vos remarques et réessayez.');
  }
  if (msg.stop_reason === 'max_tokens') {
    throw new AppError(502, 'AI_ERROR', 'La réponse de l’IA est incomplète. Réessayez.');
  }
  const text = msg.content
    .filter((b): b is Extract<typeof b, { type: 'text' }> => b.type === 'text')
    .map((b) => b.text)
    .join('');
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new AppError(502, 'AI_ERROR', 'Réponse de l’IA illisible. Réessayez.');
  }
}

// ───────────── Génération de programme ─────────────

const LEVEL_ORDER: Record<ExerciseLevel, number> = { beginner: 0, intermediate: 1, expert: 2 };

const EQUIPMENT_SETS: Record<ProgramGenerateParsed['equipment'], ReadonlySet<string | null> | null> = {
  full_gym: null, // tout le matériel
  home_dumbbells: new Set<string | null>(['dumbbell', 'body only', 'bands', 'kettlebells', null]),
  bodyweight: new Set<string | null>(['body only', null]),
};

const EQUIPMENT_TEXT: Record<ProgramGenerateParsed['equipment'], string> = {
  full_gym: 'salle de musculation complète (barres, haltères, poulies, machines)',
  home_dumbbells: 'à la maison avec haltères, kettlebells et élastiques',
  bodyweight: 'au poids du corps uniquement, sans matériel',
};
const LEVEL_TEXT: Record<ExerciseLevel, string> = { beginner: 'débutant', intermediate: 'intermédiaire', expert: 'avancé' };
const GOAL_TEXT = {
  strength: 'force',
  hypertrophy: 'prise de muscle (hypertrophie)',
  fat_loss: 'perte de gras en conservant le muscle',
  general: 'forme générale',
} as const;

export interface AllowedExercise {
  id: string;
  name: string;
  muscles: string;
  equipment: string;
}

/** Exercices proposables au modèle : hors étirements et cardio, matériel compatible, niveau ≤ demandé. */
export function allowedExercises(
  db: Db,
  userId: number,
  equipment: ProgramGenerateParsed['equipment'],
  level: ExerciseLevel,
): AllowedExercise[] {
  const labels = exerciseLabels();
  const set = EQUIPMENT_SETS[equipment];
  // Catalogue + exercices personnalisés de l'utilisateur.
  const rows = all<ExerciseRow>(
    db,
    `SELECT * FROM exercises WHERE ${EXERCISE_VISIBLE} AND COALESCE(category, '') NOT IN ('stretching', 'cardio')
      ORDER BY sort_name, id`,
    userId,
  );
  return rows
    .filter((r) => (set ? set.has(r.equipment) : true))
    .filter((r) => LEVEL_ORDER[(r.level ?? 'beginner') as ExerciseLevel] <= LEVEL_ORDER[level])
    .map((r) => ({
      id: r.id,
      name: displayName(r),
      muscles: parseStringArray(r.primary_muscles)
        .map((m) => labels.muscles[m] ?? m)
        .join(', '),
      equipment: r.equipment ? (labels.equipment[r.equipment] ?? r.equipment) : 'aucun',
    }));
}

export const PROGRAM_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['name', 'description', 'rationale', 'days'],
  properties: {
    name: { type: 'string', description: 'Nom court du programme, en français' },
    description: { type: 'string', description: 'Description en 1 à 3 phrases, en français' },
    rationale: { type: 'string', description: 'Justification des choix (répartition, volume, progression), en français' },
    days: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'exercises'],
        properties: {
          name: { type: 'string', description: 'Nom du jour, ex. « Jour A — Haut du corps »' },
          exercises: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['exercise_id', 'sets', 'reps', 'rest_s', 'notes'],
              properties: {
                exercise_id: { type: 'string', description: 'Identifiant exact pris dans la liste fournie' },
                sets: { type: 'integer', description: 'Nombre de séries de travail' },
                reps: { type: 'string', description: 'Répétitions, ex. « 8-12 », « 5 » ou « 30 s »' },
                rest_s: { type: 'integer', description: 'Repos entre les séries, en secondes' },
                notes: { type: 'string', description: 'Consigne courte en français, ou chaîne vide' },
              },
            },
          },
        },
      },
    },
  },
} as const;

const aiProgramSchema = z.object({
  name: z.string().trim().min(1),
  description: z.string(),
  rationale: z.string(),
  days: z
    .array(
      z.object({
        name: z.string().trim().min(1),
        exercises: z.array(
          z.object({
            exercise_id: z.string().trim(),
            sets: z.number().refine(Number.isFinite),
            reps: z.string(),
            rest_s: z.number().refine(Number.isFinite),
            notes: z.string().nullable().optional(),
          }),
        ),
      }),
    )
    .min(1),
});

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

const PROGRAM_SYSTEM_PROMPT = `Tu es un préparateur physique diplômé. Tu conçois des programmes de musculation sûrs, efficaces et réalistes, adaptés au profil et à la demande de la personne.

Règles :
- Utilise UNIQUEMENT des exercices de la liste fournie, en recopiant exactement leur identifiant (colonne « id »).
- Produis exactement le nombre de jours demandé (un jour par séance hebdomadaire), chacun avec 4 à 8 exercices selon la durée de séance.
- Commence chaque séance par les exercices polyarticulaires, puis l'isolation. Équilibre poussée / tirage et haut / bas du corps sur la semaine ; évite de solliciter lourdement les mêmes muscles deux jours de suite.
- Repères : polyarticulaires 3-4 séries de 5-8 répétitions, repos 120-180 s ; isolation 3 séries de 10-15 répétitions, repos 60-90 s ; adapte à l'objectif (force : moins de répétitions et plus de repos ; perte de gras : repos plus courts).
- Le volume total doit tenir dans la durée de séance indiquée (échauffement compris).
- Respecte les contraintes et blessures signalées : en cas de doute, choisis une variante plus sûre.
- Tous les textes (nom, description, justification, noms des jours, consignes) en français, concis. Système métrique uniquement.`;

function ageFrom(birth: string, now: Date): number | null {
  const b = new Date(`${birth}T00:00:00Z`);
  if (Number.isNaN(b.getTime())) return null;
  let age = now.getUTCFullYear() - b.getUTCFullYear();
  const m = now.getUTCMonth() - b.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < b.getUTCDate())) age--;
  return age;
}

function profileText(p: ProfileForAi | null, now: Date): string {
  if (!p) return 'Profil : non renseigné.';
  const parts: string[] = [];
  if (p.sex) parts.push(`sexe : ${p.sex === 'male' ? 'homme' : 'femme'}`);
  const age = p.birth_date ? ageFrom(p.birth_date, now) : null;
  if (age !== null) parts.push(`âge : ${age} ans`);
  if (p.weight_kg) parts.push(`poids : ${Math.round(p.weight_kg * 10) / 10} kg`);
  if (p.height_cm) parts.push(`taille : ${Math.round(p.height_cm)} cm`);
  if (p.goal) {
    parts.push(
      `objectif nutritionnel : ${p.goal === 'lose' ? 'perte de poids' : p.goal === 'gain' ? 'prise de poids' : 'maintien du poids'}`,
    );
  }
  return parts.length ? `Profil : ${parts.join(', ')}.` : 'Profil : non renseigné.';
}

/** POST /api/ai/generate-program : brouillon de programme (non enregistré). */
export async function generateProgram(
  deps: AiDeps,
  req: ProgramGenerateParsed,
  profile: ProfileForAi | null,
): Promise<ProgramDraft> {
  if (!deps.claude) throw aiDisabled();
  const allowed = allowedExercises(deps.db, deps.userId, req.equipment, req.level);
  if (allowed.length === 0) {
    throw new AppError(503, 'AI_ERROR', 'La bibliothèque d’exercices est vide : redémarrez le serveur pour l’importer.');
  }
  const list = allowed.map((e) => `${e.id} | ${e.name} | ${e.muscles} | ${e.equipment}`).join('\n');
  const user = [
    profileText(profile, deps.now()),
    '',
    'Demande :',
    `- ${req.days_per_week} séances par semaine, ${req.session_minutes} minutes par séance ;`,
    `- niveau : ${LEVEL_TEXT[req.level]} ;`,
    `- objectif : ${GOAL_TEXT[req.goal]} ;`,
    `- matériel : ${EQUIPMENT_TEXT[req.equipment]} ;`,
    `- remarques : ${req.notes ?? 'aucune'}.`,
    '',
    `Le programme doit contenir exactement ${req.days_per_week} jours.`,
    '',
    'Exercices autorisés (id | nom | muscles principaux | matériel) :',
    list,
  ].join('\n');

  const json = await callClaude(deps, 'program', PROGRAM_SYSTEM_PROMPT, user, PROGRAM_SCHEMA);
  const parsed = aiProgramSchema.safeParse(json);
  if (!parsed.success) throw new AppError(502, 'AI_ERROR', 'Réponse de l’IA invalide. Réessayez.');
  const data = parsed.data;

  if (data.days.length < req.days_per_week) {
    throw new AppError(502, 'AI_ERROR', 'Le programme proposé par l’IA est incomplet. Réessayez.');
  }
  // Seuls les exercices proposés au modèle (existants, matériel et niveau compatibles) sont conservés.
  const ids = data.days.flatMap((d) => d.exercises.map((e) => e.exercise_id));
  const allowedIds = new Set(allowed.map((e) => e.id));
  const known = new Set([...existingExerciseIds(deps.db, deps.userId, [...new Set(ids)])].filter((id) => allowedIds.has(id)));

  const days: ProgramDay[] = data.days.slice(0, req.days_per_week).map((d) => {
    const exercises: TemplateExercise[] = d.exercises
      .filter((e) => known.has(e.exercise_id))
      .slice(0, 30)
      .map((e) => {
        const notes = e.notes?.trim();
        const reps = e.reps.trim().slice(0, 20) || '8-12';
        const base = {
          exercise_id: e.exercise_id,
          sets: Math.round(clamp(e.sets, 1, 10)),
          reps,
          rest_s: Math.round(clamp(e.rest_s, 0, 600)),
        };
        return notes ? { ...base, notes: notes.slice(0, 300) } : base;
      });
    return { name: d.name.slice(0, 100), exercises };
  });
  if (days.some((d) => d.exercises.length === 0)) {
    throw new AppError(502, 'AI_ERROR', 'Le programme proposé par l’IA contient un jour sans exercice valide. Réessayez.');
  }

  return {
    name: data.name.slice(0, 100),
    description: data.description.trim().slice(0, 2000),
    days_per_week: req.days_per_week,
    level: req.level,
    goal: req.goal,
    days,
    source: 'ai',
    rationale: data.rationale.trim(),
  };
}

// ───────────── Traduction des consignes ─────────────

export const TRANSLATION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['instructions'],
  properties: {
    instructions: {
      type: 'array',
      description: 'Consignes traduites en français, une entrée par consigne d’origine, dans le même ordre',
      items: { type: 'string' },
    },
  },
} as const;

const translationSchema = z.object({ instructions: z.array(z.string()) });

const TRANSLATION_SYSTEM_PROMPT = `Tu es traducteur spécialisé en musculation et en fitness. Traduis en français (registre clair, tutoiement évité, impératif ou infinitif cohérent) les consignes d'exécution d'un exercice.

Règles :
- Une consigne traduite par consigne d'origine, dans le même ordre ; ne fusionne pas, n'ajoute rien.
- Vocabulaire usuel des salles francophones (développé couché, soulevé de terre, poulie, prise pronation/supination, gainage…).
- Système métrique uniquement : convertis pouces, pieds et livres (1 inch ≈ 2,5 cm, 1 foot ≈ 30 cm, 1 lb ≈ 0,45 kg).`;

/** Traduit des consignes anglaises en français (renvoie autant de consignes, non vides). */
export async function translateInstructions(deps: AiDeps, exerciseName: string, instructions: string[]): Promise<string[]> {
  const user = `Exercice : ${exerciseName}\n\nConsignes (JSON) :\n${JSON.stringify(instructions)}`;
  const json = await callClaude(deps, 'translate', TRANSLATION_SYSTEM_PROMPT, user, TRANSLATION_SCHEMA);
  const parsed = translationSchema.safeParse(json);
  if (!parsed.success) throw new AppError(502, 'AI_ERROR', 'Réponse de l’IA invalide. Réessayez.');
  const out = parsed.data.instructions.map((s) => s.trim()).filter(Boolean);
  if (out.length === 0) throw new AppError(502, 'AI_ERROR', 'La traduction est vide. Réessayez.');
  return out;
}
