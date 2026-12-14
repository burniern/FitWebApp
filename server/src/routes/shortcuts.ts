/**
 * Raccourcis iPhone (phase 21, docs/SECURITE.md §6 et docs/DONNEES.md).
 *
 * 1. Gestion des jetons (session) : GET/POST /api/shortcut-tokens, DELETE /api/shortcut-tokens/:id.
 *    Création avec réauthentification récente ; le jeton en clair n'est renvoyé qu'une fois.
 * 2. Actions des Raccourcis : POST /api/shortcuts/{water,weight,steps,wellbeing}, authentifiées **uniquement** par
 *    l'en-tête `Authorization: Bearer fwa_…` :
 *    - routes publiques pour le plugin de session (PUBLIC_ROUTES) et exemptées du contrôle anti-CSRF
 *      (CSRF_EXEMPT_ROUTES, motifs exacts) : l'app Raccourcis n'envoie ni cookie ni en-tête anti-CSRF ; un cookie de
 *      session éventuel est ignoré (jamais lu ici), un jeton n'est accepté sur aucune autre route ;
 *    - écriture seule : la réponse ne contient que l'écho de la valeur reçue, jamais une donnée lue en base ;
 *    - le `user_id` est celui du jeton ; portée manquante → 403 ; jeton absent, invalide, révoqué, expiré → 401 ;
 *    - limitation : 30 requêtes / 10 min par jeton, 20 échecs / 15 min par IP ; corps ≤ 4 Kio ;
 *    - journal d'audit : création, révocation, chaque utilisation (portée seulement, aucune valeur de santé).
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { ShortcutResult, ShortcutScope, ShortcutToken, ShortcutTokenCreated } from '../../../shared/types';
import { SHORTCUT_EXPIRY_DAYS, SHORTCUT_SCOPES } from '../../../shared/types';
import { AppError } from '../errors';
import { requireRecentReauth, userIdOf } from '../plugins/auth';
import { audit } from '../services/audit';
import { addDaysIso, idParamSchema, isoDateSchema, localDate } from '../services/dates';
import { ipPrefix } from '../services/emailAddress';
import { intlLocale, t, type MessageKey } from '../services/i18n';
import { SlidingWindowLimiter } from '../services/memoryLimiter';
import { getPreferences } from '../services/preferences';
import { upsertWeight } from '../services/profile';
import { rateLimitedError } from '../services/rateLimit';
import { authenticateShortcutToken, createShortcutToken, listShortcutTokens, markTokenUsed, revokeShortcutToken } from '../services/shortcutTokens';
import { run } from '../db/index';
import {
  DIASTOLIC_BELOW_SYSTOLIC,
  diastolicSchema,
  pulseSchema,
  restingHrSchema,
  scaleSchema,
  sleepMinSchema,
  stepsSchema,
  systolicSchema,
  upsertBloodPressure,
  upsertWellbeingDay,
} from '../services/wellbeing';

/** Routes appelées par l'app Raccourcis (motifs exacts, publics pour la session, exemptés du contrôle CSRF). */
export const SHORTCUT_ROUTES = ['/api/shortcuts/water', '/api/shortcuts/weight', '/api/shortcuts/steps', '/api/shortcuts/wellbeing'] as const;
export const SHORTCUT_BODY_LIMIT = 4 * 1024;
export const TOKEN_REQUESTS_PER_WINDOW = 30;
export const TOKEN_WINDOW_MS = 10 * 60_000;
export const IP_FAILURES_PER_WINDOW = 20;
export const IP_FAILURE_WINDOW_MS = 15 * 60_000;

const KG_PER_LB = 0.45359237;
const ML_PER_FL_OZ = 29.5735295625;

const tokenInputSchema = z
  .object({
    name: z
      .string({ error: 'Nom du jeton obligatoire.' })
      .trim()
      .min(1, 'Nom du jeton obligatoire.')
      .max(40, 'Nom du jeton : 40 caractères au maximum.')
      .refine((s) => !/[<>\p{Cc}\p{Cf}]/u.test(s), 'Nom du jeton : caractères < > et caractères de contrôle interdits.'),
    scopes: z
      .array(z.enum(SHORTCUT_SCOPES, { error: 'Autorisation inconnue.' }), { error: 'Autorisations attendues.' })
      .min(1, 'Choisissez au moins une autorisation.')
      .max(SHORTCUT_SCOPES.length),
    expires_days: z
      .number({ error: 'Durée de validité invalide.' })
      .refine((n) => (SHORTCUT_EXPIRY_DAYS as readonly number[]).includes(n), 'Durée de validité invalide.'),
  })
  .strict();

const finite = (label: string) => z.number({ error: `${label} : nombre attendu.` }).refine(Number.isFinite, `${label} : nombre attendu.`);

const waterSchema = z.union([
  z.object({ ml: finite('Eau').min(1, 'Eau : minimum 1 ml.').max(3000, 'Eau : maximum 3000 ml par ajout.') }).strict(),
  z.object({ fl_oz: finite('Eau').min(0.1, 'Eau : minimum 0,1 fl oz.').max(100, 'Eau : maximum 100 fl oz par ajout.') }).strict(),
], { error: 'Indiquez « ml » ou « fl_oz ».' });

const weightSchema = z.union([
  z.object({ kg: finite('Poids').min(30, 'Poids : minimum 30 kg.').max(300, 'Poids : maximum 300 kg.') }).strict(),
  // 66,2 lb = 30,03 kg : mêmes bornes que la saisie en kg (30 à 300 kg) après conversion.
  z.object({ lb: finite('Poids').min(66.2, 'Poids : minimum 66,2 lb.').max(661, 'Poids : maximum 661 lb.') }).strict(),
], { error: 'Indiquez « kg » ou « lb ».' });

/** Jour visé : aujourd'hui par défaut, au plus 7 jours en arrière (fuseau du compte). */
const dateField = (today: string) =>
  isoDateSchema
    .refine((d) => d <= today, 'La date ne peut pas être dans le futur.')
    .refine((d) => d >= addDaysIso(today, -7), 'Date trop ancienne (7 jours au maximum).')
    .optional();

/** Nombre entier envoyé par Raccourcis (« 8234.0 » arrive parfois en décimal) : arrondi. */
const rounded = <T extends z.ZodNumber>(schema: T) => z.preprocess((v) => (typeof v === 'number' ? Math.round(v) : v), schema);

interface ShortcutContext {
  userId: number;
  tokenId: number;
  locale: string;
  region: string;
  unitSystem: 'metric' | 'imperial';
  tz: string;
  today: string;
}

export async function shortcutRoutes(app: FastifyInstance): Promise<void> {
  const { db } = app.deps;
  const perToken = new SlidingWindowLimiter(TOKEN_REQUESTS_PER_WINDOW, TOKEN_WINDOW_MS);
  const ipFailures = new SlidingWindowLimiter(IP_FAILURES_PER_WINDOW, IP_FAILURE_WINDOW_MS);
  const nowIso = () => app.deps.now().toISOString();

  // ───────── Gestion des jetons (session) ─────────

  app.get('/api/shortcut-tokens', async (request): Promise<ShortcutToken[]> => listShortcutTokens(db, userIdOf(request), app.deps.now()));

  app.post('/api/shortcut-tokens', async (request, reply) => {
    requireRecentReauth(app, request);
    const input = tokenInputSchema.parse(request.body ?? {});
    const userId = userIdOf(request);
    const created: ShortcutTokenCreated = createShortcutToken(
      db,
      userId,
      { name: input.name, scopes: input.scopes, expiresDays: input.expires_days },
      app.deps.now(),
    );
    audit(db, app.deps.now(), {
      event: 'shortcut_token_created',
      userId,
      ip: request.clientIp,
      details: { name: input.name, scopes: input.scopes.join(' '), days: input.expires_days, id: created.item.id },
    });
    return reply.status(201).send(created);
  });

  app.delete('/api/shortcut-tokens/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const userId = userIdOf(request);
    const { item, changed } = revokeShortcutToken(db, userId, id, nowIso());
    if (changed) audit(db, app.deps.now(), { event: 'shortcut_token_revoked', userId, ip: request.clientIp, details: { name: item.name, id } });
    return reply.status(204).send();
  });

  // ───────── Actions des Raccourcis (jeton uniquement) ─────────

  /** Authentifie la requête par son jeton et vérifie la portée ; renvoie le contexte du compte du jeton. */
  function authorize(request: FastifyRequest, scope: ShortcutScope): ShortcutContext {
    const now = app.deps.now();
    const ipKey = `ip:${ipPrefix(request.clientIp)}`;
    const header = request.headers.authorization;
    const m = typeof header === 'string' ? /^Bearer\s+(\S+)\s*$/i.exec(header) : null;
    const auth = m ? authenticateShortcutToken(db, m[1]!, now, app.deps.config.legalVersion) : null;
    if (!auth) {
      const wait = ipFailures.hit(ipKey, now.getTime());
      if (wait > 0) throw rateLimitedError(wait);
      throw new AppError(401, 'UNAUTHORIZED', 'Jeton de raccourci absent, invalide, expiré ou révoqué.');
    }
    const wait = perToken.hit(`t:${auth.tokenId}`, now.getTime());
    if (wait > 0) throw rateLimitedError(wait);
    if (!auth.scopes.includes(scope)) {
      audit(db, now, { event: 'shortcut_used', userId: auth.userId, ip: request.clientIp, details: { scope, allowed: false, id: auth.tokenId } });
      throw new AppError(403, 'FORBIDDEN', 'Ce jeton n’a pas l’autorisation nécessaire pour cette action.');
    }
    const prefs = getPreferences(db, auth.userId, app.deps.config.tz);
    markTokenUsed(db, auth.tokenId, now.toISOString());
    audit(db, now, { event: 'shortcut_used', userId: auth.userId, ip: request.clientIp, details: { scope, allowed: true, id: auth.tokenId } });
    return {
      userId: auth.userId,
      tokenId: auth.tokenId,
      locale: prefs.locale,
      region: prefs.region,
      unitSystem: prefs.unit_system,
      tz: prefs.timezone,
      today: localDate(now, prefs.timezone),
    };
  }

  const reply200 = (c: ShortcutContext, key: MessageKey, params: Record<string, string | number>): ShortcutResult => ({
    ok: true,
    message: t(c.locale, key, params),
  });
  const num = (c: ShortcutContext, n: number, digits = 1) =>
    new Intl.NumberFormat(intlLocale(c.locale, c.region), { maximumFractionDigits: digits }).format(n);
  const day = (c: ShortcutContext, date: string) =>
    new Intl.DateTimeFormat(intlLocale(c.locale, c.region), { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(
      new Date(`${date}T00:00:00Z`),
    );

  const opts = { bodyLimit: SHORTCUT_BODY_LIMIT };

  app.post('/api/shortcuts/water', opts, async (request): Promise<ShortcutResult> => {
    const c = authorize(request, 'water:write');
    const input = waterSchema.parse(request.body ?? {});
    const ml = 'ml' in input ? input.ml : Math.round(input.fl_oz * ML_PER_FL_OZ);
    run(db, 'INSERT INTO water_entries (user_id, date, ml, created_at) VALUES (?, ?, ?, ?)', c.userId, c.today, ml, nowIso());
    const amount = 'fl_oz' in input ? `${num(c, input.fl_oz)} fl oz` : `${num(c, ml, 0)} ml`;
    return reply200(c, 'shortcut.water', { amount });
  });

  app.post('/api/shortcuts/weight', opts, async (request): Promise<ShortcutResult> => {
    const c = authorize(request, 'weight:write');
    const input = weightSchema.parse(request.body ?? {});
    const kg = 'kg' in input ? input.kg : input.lb * KG_PER_LB;
    upsertWeight(db, c.userId, c.today, Math.round(kg * 100) / 100);
    const amount = 'lb' in input ? `${num(c, input.lb)} lb` : `${num(c, input.kg)} kg`;
    return reply200(c, 'shortcut.weight', { amount });
  });

  app.post('/api/shortcuts/steps', opts, async (request): Promise<ShortcutResult> => {
    const c = authorize(request, 'steps:write');
    const input = z.object({ steps: rounded(stepsSchema), date: dateField(c.today) }).strict().parse(request.body ?? {});
    const date = input.date ?? c.today;
    upsertWellbeingDay(db, c.userId, date, { steps: input.steps }, nowIso());
    return reply200(c, 'shortcut.steps', { amount: num(c, input.steps, 0), date: day(c, date) });
  });

  app.post('/api/shortcuts/wellbeing', opts, async (request): Promise<ShortcutResult> => {
    const c = authorize(request, 'wellbeing:write');
    const input = z
      .object({
        date: dateField(c.today),
        sleep_min: rounded(sleepMinSchema).optional(),
        sleep_quality: scaleSchema('Qualité du sommeil').optional(),
        energy: scaleSchema('Énergie').optional(),
        mood: scaleSchema('Humeur').optional(),
        resting_hr: rounded(restingHrSchema).optional(),
        systolic: rounded(systolicSchema).optional(),
        diastolic: rounded(diastolicSchema).optional(),
        pulse: rounded(pulseSchema).optional(),
      })
      .strict()
      .refine((v) => (v.systolic === undefined) === (v.diastolic === undefined), {
        message: 'Indiquez la tension systolique et diastolique ensemble.',
      })
      .refine((v) => v.systolic === undefined || v.diastolic === undefined || v.diastolic < v.systolic, {
        message: DIASTOLIC_BELOW_SYSTOLIC,
      })
      .refine((v) => Object.keys(v).some((k) => k !== 'date' && k !== 'pulse'), { message: 'Aucune mesure fournie.' })
      .parse(request.body ?? {});
    const date = input.date ?? c.today;
    const { sleep_min, sleep_quality, energy, mood, resting_hr } = input;
    const patch = Object.fromEntries(
      Object.entries({ sleep_min, sleep_quality, energy, mood, resting_hr }).filter(([, v]) => v !== undefined),
    );
    if (Object.keys(patch).length > 0) upsertWellbeingDay(db, c.userId, date, patch, nowIso());
    if (input.systolic !== undefined && input.diastolic !== undefined) {
      const at = new Date(Math.floor(app.deps.now().getTime() / 60_000) * 60_000).toISOString();
      upsertBloodPressure(
        db,
        c.userId,
        { measured_at: at, date: c.today, systolic: input.systolic, diastolic: input.diastolic, pulse: input.pulse ?? null, note: null },
        nowIso(),
      );
    }
    return reply200(c, 'shortcut.wellbeing', { date: day(c, date) });
  });
}

