import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { ProfileInput, ProfilePreview, ProfileResponse } from '../../../shared/types';
import { ageFromBirthDate, computeTargets } from '../../../shared/nutrition';
import { transaction } from '../db/index';
import { userIdOf } from '../plugins/auth';
import { isoDateSchema, localDate } from '../services/dates';
import { userTimeZone } from '../services/preferences';
import { loadProfile, saveProfile } from '../services/profile';

export const MIN_AGE = 14;
export const MAX_AGE = 100;

const num = (label: string, min: number, max: number, unit: string) =>
  z
    .number({ error: `${label} : nombre attendu.` })
    .refine(Number.isFinite, `${label} : nombre attendu.`)
    .min(min, `${label} : minimum ${min} ${unit}.`)
    .max(max, `${label} : maximum ${max} ${unit}.`);

const targetsSchema = z.object(
  {
    kcal: num('Calories', 800, 6000, 'kcal'),
    protein_g: num('Protéines', 0, 500, 'g'),
    carbs_g: num('Glucides', 0, 1000, 'g'),
    fat_g: num('Lipides', 0, 400, 'g'),
    fiber_g: num('Fibres', 0, 150, 'g'),
    water_ml: num('Eau', 500, 8000, 'ml'),
  },
  { error: 'Objectifs invalides.' },
);

/** Champs communs du profil, validés par rapport à la date du jour `today` (âge 14–100 ans). */
function baseShape(today: string) {
  return {
    sex: z.enum(['male', 'female'], { error: 'Sexe invalide (homme ou femme).' }),
    birth_date: isoDateSchema.superRefine((d, ctx) => {
      if (d > today) {
        ctx.addIssue({ code: 'custom', message: 'La date de naissance ne peut pas être dans le futur.' });
        return;
      }
      const age = ageFromBirthDate(d, today);
      if (age < MIN_AGE || age > MAX_AGE) {
        ctx.addIssue({ code: 'custom', message: `L'âge doit être compris entre ${MIN_AGE} et ${MAX_AGE} ans.` });
      }
    }),
    height_cm: num('Taille', 100, 250, 'cm'),
    weight_kg: num('Poids', 30, 300, 'kg'),
    activity_level: z.enum(['sedentary', 'light', 'moderate', 'active', 'very_active'], {
      error: "Niveau d'activité invalide.",
    }),
    goal: z.enum(['lose', 'maintain', 'gain'], { error: 'Objectif invalide (perte, maintien ou prise).' }),
    weekly_rate_kg: z.number({ error: 'Rythme hebdomadaire : nombre attendu.' }).refine(Number.isFinite, 'Rythme invalide.'),
  };
}

/** Cohérence rythme / objectif : maintien → 0, perte 0,25–1 kg/sem, prise 0,1–0,5 kg/sem. */
function checkRate(v: { goal: string; weekly_rate_kg: number }, ctx: z.RefinementCtx): void {
  const r = v.weekly_rate_kg;
  const issue = (message: string) => ctx.addIssue({ code: 'custom', path: ['weekly_rate_kg'], message });
  if (v.goal === 'maintain' && r !== 0) issue('Pour un maintien, le rythme hebdomadaire doit être 0.');
  if (v.goal === 'lose' && (r < 0.25 || r > 1)) issue('Rythme de perte : entre 0,25 et 1 kg par semaine.');
  if (v.goal === 'gain' && (r < 0.1 || r > 0.5)) issue('Rythme de prise : entre 0,1 et 0,5 kg par semaine.');
}

export function profileInputSchema(today: string) {
  return z
    .object({
      ...baseShape(today),
      targets_mode: z.enum(['auto', 'manual'], { error: "Mode d'objectifs invalide (auto ou manuel)." }),
      targets: targetsSchema.optional(),
    })
    .superRefine((v, ctx) => {
      checkRate(v, ctx);
      if (v.targets_mode === 'manual' && !v.targets) {
        ctx.addIssue({ code: 'custom', path: ['targets'], message: 'Objectifs obligatoires en mode manuel.' });
      }
    });
}

export function profilePreviewSchema(today: string) {
  return z
    .object({ ...baseShape(today), targets_mode: z.enum(['auto', 'manual']).optional() })
    .superRefine(checkRate);
}

export async function profileRoutes(app: FastifyInstance): Promise<void> {
  /** Date du jour dans le fuseau de l'utilisateur. */
  const today = (request: FastifyRequest) => localDate(app.deps.now(), userTimeZone(app.deps.db, userIdOf(request), app.deps.config.tz));

  app.get('/api/profile', async (request): Promise<ProfileResponse> => ({
    profile: loadProfile(app.deps.db, userIdOf(request), today(request)),
  }));

  app.put('/api/profile', async (request): Promise<ProfileResponse> => {
    const day = today(request);
    const parsed = profileInputSchema(day).parse(request.body ?? {});
    const input: ProfileInput = { ...parsed, targets: parsed.targets_mode === 'manual' ? parsed.targets : undefined };
    const { db } = app.deps;
    const userId = userIdOf(request);
    transaction(db, () => saveProfile(db, userId, input, day, app.deps.now().toISOString()));
    return { profile: loadProfile(db, userId, day) };
  });

  app.post('/api/profile/preview', async (request): Promise<ProfilePreview> => {
    const day = today(request);
    const input = profilePreviewSchema(day).parse(request.body ?? {});
    return computeTargets(input, day);
  });
}
