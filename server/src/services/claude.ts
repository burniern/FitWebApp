/**
 * Intégration Claude (Anthropic) : analyse de photos de repas.
 * SDK officiel, `client.beta.messages.create`, sorties structurées (`output_config.format` JSON Schema) validées
 * par zod. Le client est injecté (simulé dans les tests).
 *
 * Modèle par fonction (phase 10) : `CLAUDE_MODEL_PHOTO` (défaut Claude Haiku 5.5, économique) et
 * `CLAUDE_MODEL_PROGRAM` (défaut Claude Sonnet 5.5). Particularités (documentation de l'API, 2026-12) :
 * - Claude Haiku 5.5 : réflexion adaptative active par défaut (comptée dans `max_tokens`), `effort` de `low` à `max`
 *   (défaut `medium`), aucun paramètre d'échantillonnage ni préremplissage, refus possibles
 *   (`stop_reason: 'refusal'`) et **aucun repli serveur** : ni bêta ni `fallbacks` ne sont envoyés ;
 * - Claude Sonnet 5.5 (et Opus) : repli serveur en cas de refus (`betas: ['server-side-fallback-2026-07-01']`,
 *   `fallbacks: 'default'`), `effort` explicite (défaut de l'API : `high`, niveaux recalibrés).
 * Les blocs de contenu sont lus par type (une réponse peut commencer par des blocs `thinking`).
 */
import Anthropic from '@anthropic-ai/sdk';
import type { BetaMessage } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { z } from 'zod';
import type { PhotoAnalysis, PhotoAnalysisItem } from '../../../shared/types';
import { run, type Db } from '../db/index';
import { AppError } from '../errors';
import type { ClaudeClient } from '../types';

export type ImageMediaType = 'image/jpeg' | 'image/png' | 'image/webp';

export const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

/** Modèles sans repli serveur (Claude Haiku) : la requête ne doit porter ni la bêta ni `fallbacks`. */
export const hasServerFallback = (model: string): boolean => !/^claude-haiku/.test(model);

/** Paramètres de repli serveur adaptés au modèle. */
export function fallbackParams(model: string): { betas?: string[]; fallbacks?: 'default' } {
  return hasServerFallback(model) ? { betas: [FALLBACK_BETA], fallbacks: 'default' } : {};
}
const MAX_TOKENS = 16000;
const REQUEST_TIMEOUT_MS = 120_000;

export const aiDisabled = () =>
  new AppError(
    503,
    'AI_DISABLED',
    'Les fonctions IA sont désactivées : aucune clé API Anthropic n’est configurée (ANTHROPIC_API_KEY).',
  );

const PHOTO_SYSTEM_PROMPT = `Tu es un expert en nutrition et en diététique. On te montre la photo d'un repas ou d'un aliment.

Ta tâche :
1. Identifier chaque aliment visible séparément (ex. « Riz basmati cuit », « Blanc de poulet grillé », « Sauce au curry »). Ne regroupe pas des aliments distincts ; ne crée pas d'aliment qui n'est pas visible.
2. Estimer la masse réellement visible de chaque aliment, en grammes (portion présente sur la photo, pas une portion standard). Sers-toi des repères visuels (assiette, couverts, emballage, main) pour l'échelle.
3. Donner, pour chaque aliment, les valeurs nutritionnelles POUR 100 G, cohérentes avec les tables de composition de référence (Base de données suisse des valeurs nutritives, CIQUAL, USDA) et adaptées au mode de préparation visible (cru, cuit, frit, en sauce) : énergie en kcal, protéines, glucides, lipides, fibres, sucres, acides gras saturés et sel, en grammes.
4. Indiquer ta confiance pour chaque aliment : « high », « medium » ou « low ».

Règles :
- Noms des aliments et description en français, concis et précis.
- Système métrique uniquement (g, kcal).
- Les valeurs doivent être plausibles : kcal ≈ 4 × protéines + 4 × glucides + 9 × lipides (+ 2 × fibres) pour 100 g ; aucune valeur négative ; protéines + glucides + lipides + fibres ≤ 100 g.
- « description » : une phrase courte décrivant le plat.
- « notes » : incertitudes utiles (ingrédients cachés, huile de cuisson, taille estimée…), ou chaîne vide si rien à signaler.
- Si la photo ne contient aucun aliment ou boisson identifiable, renvoie une liste « items » vide et explique-le dans « notes ».`;

const nutrientProps = {
  kcal: { type: 'number', description: 'Énergie en kcal pour 100 g' },
  protein_g: { type: 'number', description: 'Protéines en g pour 100 g' },
  carbs_g: { type: 'number', description: 'Glucides en g pour 100 g' },
  fat_g: { type: 'number', description: 'Lipides en g pour 100 g' },
  fiber_g: { type: 'number', description: 'Fibres en g pour 100 g' },
  sugars_g: { type: 'number', description: 'Sucres en g pour 100 g' },
  sat_fat_g: { type: 'number', description: 'Acides gras saturés en g pour 100 g' },
  salt_g: { type: 'number', description: 'Sel en g pour 100 g' },
} as const;

/** JSON Schema de la réponse (sorties structurées). */
export const PHOTO_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['description', 'notes', 'items'],
  properties: {
    description: { type: 'string', description: 'Description courte du plat, en français' },
    notes: { type: 'string', description: 'Remarques et incertitudes, en français (chaîne vide si aucune)' },
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'quantity_g', 'confidence', ...Object.keys(nutrientProps)],
        properties: {
          name: { type: 'string', description: 'Nom de l’aliment en français' },
          quantity_g: { type: 'number', description: 'Masse visible estimée, en grammes' },
          confidence: { type: 'string', enum: ['low', 'medium', 'high'] },
          ...nutrientProps,
        },
      },
    },
  },
} as const;

const num = z.number().refine(Number.isFinite);
const aiResponseSchema = z.object({
  description: z.string(),
  notes: z.string().nullable().optional(),
  items: z.array(
    z.object({
      name: z.string().trim().min(1),
      quantity_g: num,
      confidence: z.enum(['low', 'medium', 'high']).catch('medium'),
      kcal: num,
      protein_g: num,
      carbs_g: num,
      fat_g: num,
      fiber_g: num.nullable().optional(),
      sugars_g: num.nullable().optional(),
      sat_fat_g: num.nullable().optional(),
      salt_g: num.nullable().optional(),
    }),
  ),
});

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const r1 = (n: number) => Math.round(n * 10) / 10;
const g100 = (v: number) => r1(clamp(v, 0, 100));
const g100n = (v: number | null | undefined) => (v === null || v === undefined ? null : g100(v));

/** Normalise la réponse validée (bornes, arrondis) en PhotoAnalysis. */
function toAnalysis(data: z.infer<typeof aiResponseSchema>): PhotoAnalysis {
  const items: PhotoAnalysisItem[] = data.items.map((it) => ({
    name: it.name.slice(0, 200),
    quantity_g: Math.round(clamp(it.quantity_g, 1, 5000)),
    confidence: it.confidence,
    per100: {
      kcal: Math.round(clamp(it.kcal, 0, 1000)),
      protein_g: g100(it.protein_g),
      carbs_g: g100(it.carbs_g),
      fat_g: g100(it.fat_g),
      fiber_g: g100n(it.fiber_g),
      sugars_g: g100n(it.sugars_g),
      sat_fat_g: g100n(it.sat_fat_g),
      salt_g: g100n(it.salt_g),
    },
  }));
  const notes = data.notes?.trim();
  return { items, description: data.description.trim(), notes: notes ? notes : null };
}

/** Convertit une erreur du SDK en erreur applicative (codes AI_*). */
export function mapClaudeError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  const quota = () =>
    new AppError(402, 'AI_QUOTA', 'Quota ou crédit API épuisé : rechargez le crédit de votre compte Anthropic.');
  // 402 billing_error, ou plafond de dépenses mensuel (429 enforced_spend_limit_reached, non réessayable).
  if (err instanceof Anthropic.PaymentRequiredError) return quota();
  if (err instanceof Anthropic.APIError && (err.type === 'billing_error' || err.errorCode === 'enforced_spend_limit_reached')) {
    return quota();
  }
  if (err instanceof Anthropic.RateLimitError) {
    return new AppError(429, 'AI_QUOTA', 'Limite d’utilisation de l’API Claude atteinte. Réessayez dans quelques minutes.');
  }
  // Ancien format : crédit insuffisant signalé en 400 invalid_request_error (« Your credit balance is too low… »).
  if (err instanceof Anthropic.BadRequestError && /credit balance|billing/i.test(err.message)) return quota();
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    return new AppError(503, 'AI_ERROR', 'Clé API Anthropic refusée : vérifiez ANTHROPIC_API_KEY.');
  }
  if (err instanceof Anthropic.APIConnectionError || err instanceof Anthropic.InternalServerError) {
    return new AppError(503, 'AI_ERROR', 'Le service d’analyse IA est momentanément indisponible. Réessayez plus tard.');
  }
  if (err instanceof Anthropic.APIError && typeof err.status === 'number' && (err.status >= 500 || err.status === 529)) {
    return new AppError(503, 'AI_ERROR', 'Le service d’analyse IA est momentanément indisponible. Réessayez plus tard.');
  }
  return new AppError(502, 'AI_ERROR', 'L’analyse IA a échoué. Réessayez ou saisissez le repas manuellement.');
}

/** Journalise un appel à Claude pour l'utilisateur (quotas par fonction, budget mensuel global). */
export function logUsage(db: Db, userId: number, kind: string, msg: BetaMessage, nowIso: string): void {
  run(
    db,
    'INSERT INTO ai_usage (user_id, kind, model, input_tokens, output_tokens, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    userId,
    kind,
    String(msg.model),
    msg.usage?.input_tokens ?? 0,
    msg.usage?.output_tokens ?? 0,
    nowIso,
  );
}

export interface AnalyzePhotoDeps {
  claude: ClaudeClient | null;
  db: Db;
  /** Utilisateur pour qui l'appel est fait (journal ai_usage). */
  userId: number;
  model: string;
  now: () => Date;
}

/** Analyse une photo de repas. Lève des AppError AI_* (désactivé, quota, non reconnu, erreur). */
export async function analyzeMealPhoto(
  deps: AnalyzePhotoDeps,
  image: Buffer,
  mediaType: ImageMediaType,
): Promise<PhotoAnalysis> {
  if (!deps.claude) throw aiDisabled();
  let msg: BetaMessage;
  try {
    msg = await deps.claude.beta.messages.create(
      {
        model: deps.model,
        max_tokens: MAX_TOKENS,
        ...fallbackParams(deps.model),
        system: PHOTO_SYSTEM_PROMPT,
        output_config: { effort: 'medium', format: { type: 'json_schema', schema: PHOTO_SCHEMA } },
        messages: [
          {
            role: 'user',
            content: [
              { type: 'image', source: { type: 'base64', media_type: mediaType, data: image.toString('base64') } },
              {
                type: 'text',
                text: 'Analyse ce repas : liste chaque aliment visible avec sa masse estimée et ses valeurs pour 100 g.',
              },
            ],
          },
        ],
      },
      { timeout: REQUEST_TIMEOUT_MS, maxRetries: 1 },
    );
  } catch (err) {
    throw mapClaudeError(err);
  }

  logUsage(deps.db, deps.userId, 'photo', msg, deps.now().toISOString());

  if (msg.stop_reason === 'refusal') {
    throw new AppError(
      422,
      'AI_UNRECOGNIZED',
      'Cette photo n’a pas pu être analysée. Essayez avec une autre photo de votre repas, ou saisissez-le manuellement.',
    );
  }
  if (msg.stop_reason === 'max_tokens') {
    throw new AppError(502, 'AI_ERROR', 'La réponse de l’IA est incomplète. Réessayez avec une photo plus simple.');
  }

  const text = msg.content
    .filter((b): b is Extract<typeof b, { type: 'text' }> => b.type === 'text')
    .map((b) => b.text)
    .join('');
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(text);
  } catch {
    throw new AppError(502, 'AI_ERROR', 'Réponse de l’IA illisible. Réessayez.');
  }
  const parsed = aiResponseSchema.safeParse(parsedJson);
  if (!parsed.success) throw new AppError(502, 'AI_ERROR', 'Réponse de l’IA invalide. Réessayez.');

  const analysis = toAnalysis(parsed.data);
  if (analysis.items.length === 0) {
    throw new AppError(
      422,
      'AI_UNRECOGNIZED',
      'Aucun aliment reconnu sur la photo. Cadrez le repas de plus près, avec un bon éclairage, ou saisissez-le manuellement.',
    );
  }
  return analysis;
}
