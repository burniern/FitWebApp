/**
 * Capacité IA par utilisateur et par fonction (phase 10, docs/LANCEMENT_PUBLIC.md) :
 * - fonctions `photo` (analyse d'un repas) et `program` (génération de programme) ;
 * - palier `supporter` si `users.supporter_until > maintenant`, sinon `free` ; quota et période par palier dans les
 *   réglages plateforme (défauts : gratuit photo 3/semaine, programme 1/mois ; soutien photo 5/jour, programme 4/mois) ;
 * - plafond quotidien de sécurité toutes fonctions confondues : `users.ai_daily_limit` (surcharge admin), sinon
 *   `AI_DAILY_LIMIT` ;
 * - budget mensuel global en CHF calculé depuis `ai_usage` (jetons × prix du modèle × taux USD→CHF) : au-delà du
 *   budget, l'IA gratuite est coupée ; à 120 % du budget, toute l'IA est coupée ;
 * - coupures manuelles `ai_enabled` (tout) et `ai_free_enabled` (palier gratuit) ;
 * - e-mail renseigné mais non vérifié → indisponible (`email_unverified`), seulement si les e-mails sont activés
 *   (RESEND_API_KEY) ; en mode « e-mails désactivés », les comptes sont considérés comme vérifiés. Les comptes
 *   historiques sans e-mail (créés sur invitation) gardent l'accès.
 * Périodes en heure locale de l'utilisateur (fuseau de ses préférences, `config.tz` à défaut) : jour, semaine
 * (lundi), mois civil ; le budget global (tous comptes) suit `config.tz`. Les appels réussis sont comptés dans
 * `ai_usage` (kind = fonction) ; les appels en cours sont comptés en mémoire (requêtes simultanées).
 */
import type { AiFeature, AiFeatureStatus, AiTier, PlatformSettings } from '../../../shared/types';
import type { Config } from '../config';
import { all, get, type Db } from '../db/index';
import { AppError } from '../errors';
import type { AppDeps } from '../types';
import { audit } from './audit';
import { localDate } from './dates';
import { intlLocale } from './i18n';
import { emailsEnabled } from './mailer';
import { AI_FEATURES, getSettings } from './platformSettings';
import { getPreferences, userTimeZone } from './preferences';

type Period = 'day' | 'week' | 'month';

// ───────────── Périodes (fuseau donné : celui de l'utilisateur, ou `config.tz` pour le budget global) ─────────────

/** Décalage (ms) de l'heure locale du fuseau par rapport à UTC à l'instant `ts`. */
function tzOffsetMs(ts: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(ts));
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second'));
  return asUtc - Math.floor(ts / 1000) * 1000;
}

/** Instant UTC du minuit local du jour (y, m 1..12, d) — jours hors bornes normalisés par Date.UTC. */
export function zonedMidnight(y: number, m: number, d: number, timeZone: string): Date {
  const t = Date.UTC(y, m - 1, d);
  const first = t - tzOffsetMs(t, timeZone);
  return new Date(t - tzOffsetMs(first, timeZone));
}

/** Début (inclus) et fin (exclue) de la période courante, en heure locale. */
export function periodBounds(now: Date, timeZone: string, period: Period): { start: Date; end: Date } {
  const [y, m, d] = localDate(now, timeZone).split('-').map(Number) as [number, number, number];
  if (period === 'day') return { start: zonedMidnight(y, m, d, timeZone), end: zonedMidnight(y, m, d + 1, timeZone) };
  if (period === 'week') {
    const monday = d - ((new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7);
    return { start: zonedMidnight(y, m, monday, timeZone), end: zonedMidnight(y, m, monday + 7, timeZone) };
  }
  return { start: zonedMidnight(y, m, 1, timeZone), end: zonedMidnight(y, m + 1, 1, timeZone) };
}

// ───────────── Compteurs ─────────────

export function aiDailyLimitFor(db: Db, userId: number, defaultLimit: number): number {
  const row = get<{ ai_daily_limit: number | null }>(db, 'SELECT ai_daily_limit FROM users WHERE id = ?', userId);
  return row?.ai_daily_limit ?? defaultLimit;
}

/** Appels IA enregistrés aujourd'hui (date locale) pour l'utilisateur, toutes fonctions confondues. */
export function aiUsedToday(db: Db, userId: number, now: Date, tz: string): number {
  const { start, end } = periodBounds(now, tz, 'day');
  return get<{ n: number }>(
    db,
    'SELECT COUNT(*) AS n FROM ai_usage WHERE user_id = ? AND created_at >= ? AND created_at < ?',
    userId,
    start.toISOString(),
    end.toISOString(),
  )!.n;
}

function usedInPeriod(db: Db, userId: number, feature: AiFeature, start: Date, end: Date): number {
  return get<{ n: number }>(
    db,
    'SELECT COUNT(*) AS n FROM ai_usage WHERE user_id = ? AND kind = ? AND created_at >= ? AND created_at < ?',
    userId,
    feature,
    start.toISOString(),
    end.toISOString(),
  )!.n;
}

/** Prix (USD par million de jetons) d'un modèle ; modèle inconnu : le plus élevé de la table (prudence). */
export function priceOf(config: Config, model: string): { input: number; output: number } {
  const exact = config.aiPrices[model];
  if (exact) return exact;
  const prefix = Object.keys(config.aiPrices)
    .filter((k) => model.startsWith(k))
    .sort((a, b) => b.length - a.length)[0];
  if (prefix) return config.aiPrices[prefix]!;
  const prices = Object.values(config.aiPrices);
  return {
    input: Math.max(0, ...prices.map((p) => p.input)),
    output: Math.max(0, ...prices.map((p) => p.output)),
  };
}

/** Coût de l'IA (CHF) du mois civil en cours, tous comptes confondus (comptes supprimés compris). */
export function aiMonthCostChf(db: Db, config: Config, now: Date): number {
  const { start, end } = periodBounds(now, config.tz, 'month');
  const rows = all<{ model: string; input: number; output: number }>(
    db,
    `SELECT model, SUM(input_tokens) AS input, SUM(output_tokens) AS output FROM ai_usage
      WHERE created_at >= ? AND created_at < ? GROUP BY model`,
    start.toISOString(),
    end.toISOString(),
  );
  const usd = rows.reduce((s, r) => {
    const p = priceOf(config, r.model);
    return s + (r.input * p.input + r.output * p.output) / 1_000_000;
  }, 0);
  return Math.round(usd * config.usdToChf * 10_000) / 10_000;
}

/** Appels du mois civil par fonction (statistiques agrégées). */
export function aiCallsThisMonth(db: Db, config: Config, now: Date): Record<AiFeature, number> {
  const { start, end } = periodBounds(now, config.tz, 'month');
  const out: Record<AiFeature, number> = { photo: 0, program: 0 };
  for (const r of all<{ kind: string; n: number }>(
    db,
    'SELECT kind, COUNT(*) AS n FROM ai_usage WHERE created_at >= ? AND created_at < ? GROUP BY kind',
    start.toISOString(),
    end.toISOString(),
  )) {
    if (r.kind === 'photo' || r.kind === 'program') out[r.kind] = r.n;
  }
  return out;
}

// ───────────── Statut par fonction ─────────────

interface AiUserRow {
  id: number;
  email: string | null;
  email_verified_at: string | null;
  supporter_until: string | null;
  ai_daily_limit: number | null;
}

export const isSupporter = (supporterUntil: string | null, now: Date): boolean =>
  supporterUntil !== null && Date.parse(supporterUntil) > now.getTime();

export interface AiStatusContext {
  db: Db;
  config: Config;
  /** Clé API configurée (client Claude présent). */
  configured: boolean;
  now: Date;
  settings: PlatformSettings;
  /** Coût du mois (calculé une fois pour plusieurs fonctions). */
  monthCostChf: number;
}

export function aiStatusContext(deps: AppDeps): AiStatusContext {
  const now = deps.now();
  return {
    db: deps.db,
    config: deps.config,
    configured: deps.claude !== null,
    now,
    settings: getSettings(deps.db, deps.config),
    monthCostChf: aiMonthCostChf(deps.db, deps.config, now),
  };
}

function userRow(db: Db, userId: number): AiUserRow {
  const u = get<AiUserRow>(db, 'SELECT id, email, email_verified_at, supporter_until, ai_daily_limit FROM users WHERE id = ?', userId);
  if (!u) throw new AppError(404, 'NOT_FOUND', 'Utilisateur introuvable.');
  return u;
}

/** Capacité de l'utilisateur pour une fonction (`pending` : appels en cours non encore enregistrés). */
export function featureStatus(ctx: AiStatusContext, userId: number, feature: AiFeature, pending = 0): AiFeatureStatus {
  return evaluate(ctx, userId, feature, pending).status;
}

/** Évaluation détaillée : `dailyCap` vrai si c'est le plafond quotidien toutes fonctions qui bloque. */
function evaluate(ctx: AiStatusContext, userId: number, feature: AiFeature, pending: number): { status: AiFeatureStatus; dailyCap: boolean } {
  const st = (status: AiFeatureStatus, dailyCap = false) => ({ status, dailyCap });
  const { db, config, now, settings } = ctx;
  const u = userRow(db, userId);
  const tier: AiTier = isSupporter(u.supporter_until, now) ? 'supporter' : 'free';
  const quota = settings.quotas[tier][feature];
  const tz = userTimeZone(db, userId, config.tz);
  const { start, end } = periodBounds(now, tz, quota.period);
  const used = usedInPeriod(db, u.id, feature, start, end);
  const status = (reason: AiFeatureStatus['reason']): AiFeatureStatus => ({
    available: reason === null,
    tier,
    used,
    limit: quota.limit,
    period: quota.period,
    resets_at: end.toISOString(),
    reason,
  });
  if (!ctx.configured) return st(status('not_configured'));
  if (!settings.ai_enabled || (tier === 'free' && !settings.ai_free_enabled)) return st(status('disabled'));
  if (emailsEnabled(config) && u.email !== null && u.email_verified_at === null) return st(status('email_unverified'));
  const budget = settings.ai_monthly_budget_chf;
  if (ctx.monthCostChf >= budget * 1.2 || (tier === 'free' && ctx.monthCostChf >= budget)) return st(status('budget'));
  if (used + pending >= quota.limit) return st(status('quota'));
  // Plafond quotidien de sécurité (surcharge admin `ai_daily_limit`, sinon AI_DAILY_LIMIT) : il devient la limite affichée.
  const dailyCap = u.ai_daily_limit ?? config.aiDailyLimit;
  const usedToday = aiUsedToday(db, u.id, now, tz);
  if (usedToday + pending >= dailyCap) {
    const day = periodBounds(now, tz, 'day');
    return st({ ...status('quota'), used: usedToday, limit: dailyCap, period: 'day', resets_at: day.end.toISOString() }, true);
  }
  return st(status(null));
}

export function aiFeatures(deps: AppDeps, userId: number): Record<AiFeature, AiFeatureStatus> {
  const ctx = aiStatusContext(deps);
  return Object.fromEntries(AI_FEATURES.map((f) => [f, featureStatus(ctx, userId, f)])) as Record<AiFeature, AiFeatureStatus>;
}

// ───────────── Exécution sous quota ─────────────

const FEATURE_LABEL: Record<AiFeature, string> = { photo: 'analyse(s) de photo', program: 'programme(s) généré(s)' };
const PERIOD_LABEL: Record<Period, string> = { day: 'jour', week: 'semaine', month: 'mois' };

/** Date et heure dans le fuseau et la langue de l'utilisateur. */
function formatDate(iso: string, tz: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { timeZone: tz, dateStyle: 'long', timeStyle: 'short' }).format(new Date(iso));
}

/**
 * Erreur correspondant à une capacité indisponible (messages en français ; date de renouvellement formatée dans
 * le fuseau `tz` et la locale `locale` de l'utilisateur).
 */
export function aiUnavailableError(s: AiFeatureStatus, feature: AiFeature, tz: string, dailyCap = false, locale = 'fr-CH'): AppError {
  const details = { reason: s.reason, resets_at: s.resets_at, tier: s.tier };
  switch (s.reason) {
    case 'not_configured':
      return new AppError(503, 'AI_DISABLED', 'Les fonctions IA sont désactivées : aucune clé API Anthropic n’est configurée (ANTHROPIC_API_KEY).', details);
    case 'disabled':
      return new AppError(503, 'AI_DISABLED', 'Les fonctions IA sont momentanément désactivées. Toutes les autres fonctions restent disponibles.', details);
    case 'email_unverified':
      return new AppError(403, 'AI_DISABLED', 'Confirmez d’abord votre adresse e-mail (lien reçu par e-mail) pour utiliser les fonctions IA.', details);
    case 'budget':
      return new AppError(
        429,
        'AI_QUOTA',
        'Le budget mensuel de l’IA est atteint : les fonctions IA reprendront le mois prochain. Toutes les autres fonctions restent disponibles.',
        details,
      );
    default:
      if (dailyCap) {
        return new AppError(429, 'AI_QUOTA', `Quota quotidien d’analyses IA atteint (${s.limit}/jour).`, details, {
          key: 'ai_daily_cap',
          params: { limit: s.limit },
        });
      }
      return new AppError(
        429,
        'AI_QUOTA',
        `Quota IA atteint (${s.limit} ${FEATURE_LABEL[feature]} par ${PERIOD_LABEL[s.period]}). Prochain renouvellement : ${formatDate(s.resets_at, tz, locale)}.`,
        details,
        { key: `ai_quota_${feature}_${s.period}`, params: { limit: s.limit, date: formatDate(s.resets_at, tz, locale) } },
      );
  }
}

/** Journal d'audit : un événement `ai_quota_exceeded` au plus par utilisateur et par jour (date locale). */
function auditQuotaExceeded(db: Db, now: Date, tz: string, userId: number, feature: AiFeature, limit: number): void {
  const last = get<{ at: string }>(
    db,
    "SELECT at FROM audit_log WHERE event = 'ai_quota_exceeded' AND user_id = ? ORDER BY id DESC LIMIT 1",
    userId,
  );
  if (last && localDate(new Date(last.at), tz) === localDate(now, tz)) return;
  audit(db, now, { event: 'ai_quota_exceeded', userId, details: { feature, limit } });
}

const inFlight = new WeakMap<Db, Map<number, number>>();

/** Lève l'erreur adaptée si la fonction est indisponible pour l'utilisateur (avant tout traitement coûteux). */
export function assertAiAvailable(deps: AppDeps, userId: number, feature: AiFeature): void {
  const pending = inFlight.get(deps.db)?.get(userId) ?? 0;
  const { status: s, dailyCap } = evaluate(aiStatusContext(deps), userId, feature, pending);
  if (s.available) return;
  const prefs = getPreferences(deps.db, userId, deps.config.tz);
  if (s.reason === 'quota') auditQuotaExceeded(deps.db, deps.now(), prefs.timezone, userId, feature, s.limit);
  // Messages d'erreur encore en français (phase 14) : date au format français dans le fuseau de l'utilisateur.
  throw aiUnavailableError(s, feature, prefs.timezone, dailyCap, intlLocale('fr', prefs.region));
}

/**
 * Exécute `fn` (qui appelle Claude) si la capacité le permet, sinon lève l'erreur adaptée (429 AI_QUOTA,
 * 503/403 AI_DISABLED). À appeler juste avant l'appel à Claude (après validation des entrées).
 */
export async function withAiQuota<T>(deps: AppDeps, userId: number, feature: AiFeature, fn: () => Promise<T>): Promise<T> {
  let byUser = inFlight.get(deps.db);
  if (!byUser) {
    byUser = new Map();
    inFlight.set(deps.db, byUser);
  }
  assertAiAvailable(deps, userId, feature);
  byUser.set(userId, (byUser.get(userId) ?? 0) + 1);
  try {
    return await fn();
  } finally {
    const n = (byUser.get(userId) ?? 1) - 1;
    if (n > 0) byUser.set(userId, n);
    else byUser.delete(userId);
  }
}
