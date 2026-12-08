/**
 * Batch cooking : file de génération en mémoire (une tâche à la fois par utilisateur), orchestration
 * recherche → lecture → analyse → choix → plan, remplacement d'une recette, DTO du contrat.
 * Aucune IA, aucun service payant (docs/BATCH_COOKING.md).
 */
import { randomInt } from 'node:crypto';
import type {
  Aisle,
  Appliance,
  BatchMealSlot,
  BatchPlan,
  BatchPlanRequest,
  BatchPlanStatus,
  BatchPlanSummary,
  KitchenSettings,
  Macros,
  ShoppingItem,
} from '../../../shared/types';
import { AISLES } from '../../../shared/types';
import { all, get, run, transaction, type Db } from '../db/index';
import { AppError } from '../errors';
import type { PushSender } from '../types';
import type { MealGroup } from './batchData';
import {
  buildQueries,
  copyToMyRecipes,
  externalImageUrl,
  loadRecipePage,
  parsePer100,
  rowToBatchRecipe,
  rowToCandidate,
  SEARCH_CACHE_MS,
  upsertLibraryRecipe,
  type LibraryRow,
} from './batchLibrary';
import {
  buildShopping,
  distribute,
  groupOfMeal,
  mealTargets,
  portionWarnings,
  prng,
  recipeScales,
  recipeWarnings,
  rejectReason,
  selectRecipes,
  sessionSteps,
  type Candidate,
  type MealTargets,
} from './batchPlanner';
import { batchWarningText, parseBatchWarning } from './batchWarnings';
import { localDate } from './dates';
import { t } from './i18n';
import { getPreferences, mealShares, userTimeZone } from './preferences';
import { siteOfHost } from './netGuard';
import { baseTargets } from './profile';
import { sendToUser } from './push';
import { FetchRefusedError, type RecipeFetcher } from './recipeFetcher';
import { enabledAdapters, type SearchAdapter } from './recipeSources/index';

export const DEFAULT_APPLIANCES: Appliance[] = ['oven', 'hob', 'microwave', 'blender'];
export const DEFAULT_AISLE_ORDER: Aisle[] = AISLES.map((a) => a.key);
const RUNNING: BatchPlanStatus[] = ['queued', 'searching', 'fetching', 'computing'];
export const INTERRUPTED_MESSAGE = 'Interrompue, relancez la génération.';
/** Pages de recettes lues au plus par génération (politesse envers les sites). */
export const MAX_PAGES_PER_RUN = 30;
/** Liens retenus par page de résultats. */
const LINKS_PER_SEARCH = 6;
/** Candidats acceptables visés par recette à choisir. */
const CANDIDATES_PER_RECIPE = 4;

// ───────────── Préférences « Ma cuisine » ─────────────

export function getKitchen(db: Db, userId: number): KitchenSettings {
  const row = get<{ appliances: string; aisle_order: string }>(
    db,
    'SELECT appliances, aisle_order FROM kitchen_settings WHERE user_id = ?',
    userId,
  );
  if (!row) return { appliances: [...DEFAULT_APPLIANCES], aisle_order: [...DEFAULT_AISLE_ORDER] };
  const parse = <T>(s: string, d: T[]): T[] => {
    try {
      const v = JSON.parse(s) as unknown;
      return Array.isArray(v) ? (v as T[]) : d;
    } catch {
      return d;
    }
  };
  const order = parse<Aisle>(row.aisle_order, DEFAULT_AISLE_ORDER);
  return {
    appliances: parse<Appliance>(row.appliances, DEFAULT_APPLIANCES),
    aisle_order: order.length === AISLES.length ? order : [...DEFAULT_AISLE_ORDER],
  };
}

export function saveKitchen(db: Db, userId: number, k: KitchenSettings, nowIso: string): KitchenSettings {
  run(
    db,
    `INSERT INTO kitchen_settings (user_id, appliances, aisle_order, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET appliances = excluded.appliances, aisle_order = excluded.aisle_order,
       updated_at = excluded.updated_at`,
    userId,
    JSON.stringify(k.appliances),
    JSON.stringify(k.aisle_order),
    nowIso,
  );
  return getKitchen(db, userId);
}

// ───────────── Lignes et DTO ─────────────

interface PlanRow {
  id: number;
  user_id: number;
  status: BatchPlanStatus;
  progress: number;
  message: string | null;
  request: string;
  seed: number;
  targets_per_meal: string;
  warnings: string;
  sources_used: string;
  session_steps: string;
  candidates: string;
  created_at: string;
  updated_at: string;
}

interface SlotRow {
  id: number;
  date: string;
  meal: BatchMealSlot['meal'];
  batch_recipe_id: number;
  portion_g: number;
  nutrition: string;
  status: BatchMealSlot['status'];
  logged_entry_id: number | null;
  title: string;
  image_source_url: string | null;
  source_site: string;
}

interface CandidatePool {
  ranked: Array<{ id: number; group: MealGroup; score: number }>;
  excluded: number[];
}

const json = <T>(s: string, d: T): T => {
  try {
    return JSON.parse(s) as T;
  } catch {
    return d;
  }
};

function planTitles(db: Db, userId: number, planId: number): string[] {
  return all<{ title: string }>(
    db,
    `SELECT l.title FROM batch_plan_recipes p JOIN batch_library l ON l.id = p.batch_recipe_id AND l.user_id = p.user_id
      WHERE p.plan_id = ? AND p.user_id = ? ORDER BY p.position`,
    planId,
    userId,
  ).map((r) => r.title);
}

function toSummary(db: Db, r: PlanRow): BatchPlanSummary {
  return {
    id: r.id,
    status: r.status,
    progress: r.progress,
    message: r.message,
    request: json<BatchPlanRequest>(r.request, {} as BatchPlanRequest),
    created_at: r.created_at,
    recipe_titles: planTitles(db, r.user_id, r.id),
  };
}

const SLOT_SELECT = `SELECT s.id, s.date, s.meal, s.batch_recipe_id, s.portion_g, s.nutrition, s.status, s.logged_entry_id,
    l.title, l.image_source_url, l.source_site
  FROM batch_slots s JOIN batch_library l ON l.id = s.batch_recipe_id AND l.user_id = s.user_id`;
const SLOT_ORDER = `ORDER BY s.date, CASE s.meal WHEN 'breakfast' THEN 0 WHEN 'lunch' THEN 1 WHEN 'dinner' THEN 2 ELSE 3 END, s.id`;

function toSlot(r: SlotRow): BatchMealSlot {
  return {
    id: r.id,
    date: r.date,
    meal: r.meal,
    batch_recipe_id: r.batch_recipe_id,
    recipe_title: r.title,
    image_url: externalImageUrl(r),
    portion_g: r.portion_g,
    nutrition: parsePer100(r.nutrition),
    status: r.status,
    logged_entry_id: r.logged_entry_id,
  };
}

export function getPlanRow(db: Db, userId: number, id: number): PlanRow | undefined {
  return get<PlanRow>(db, 'SELECT * FROM batch_plans WHERE id = ? AND user_id = ?', id, userId);
}

export function listPlans(db: Db, userId: number): BatchPlanSummary[] {
  return all<PlanRow>(db, 'SELECT * FROM batch_plans WHERE user_id = ? ORDER BY created_at DESC, id DESC', userId).map((r) =>
    toSummary(db, r),
  );
}

export function getSlot(db: Db, userId: number, id: number): BatchMealSlot | undefined {
  const r = get<SlotRow>(db, `${SLOT_SELECT} WHERE s.id = ? AND s.user_id = ?`, id, userId);
  return r ? toSlot(r) : undefined;
}

/**
 * Créneaux d'une date (plans terminés uniquement). Plusieurs plans peuvent couvrir le même jour (plan regénéré) :
 * pour un même repas, seul le créneau « prévu » du plan le plus récent est proposé (les repas déjà notés ou
 * ignorés restent visibles), sinon le journal afficherait plusieurs plats « Prévu » pour un seul repas.
 */
export function slotsForDate(db: Db, userId: number, date: string): BatchMealSlot[] {
  return all<SlotRow>(
    db,
    `${SLOT_SELECT} JOIN batch_plans p ON p.id = s.plan_id AND p.user_id = s.user_id
      WHERE s.user_id = ? AND s.date = ? AND p.status = 'done'
        AND (s.status <> 'planned' OR NOT EXISTS (
          SELECT 1 FROM batch_slots s2 JOIN batch_plans p2 ON p2.id = s2.plan_id AND p2.user_id = s2.user_id
           WHERE s2.user_id = s.user_id AND s2.date = s.date AND s2.meal = s.meal AND p2.status = 'done' AND s2.plan_id > s.plan_id))
      ${SLOT_ORDER}`,
    userId,
    date,
  ).map(toSlot);
}

export function getPlan(db: Db, userId: number, id: number): BatchPlan | undefined {
  const r = getPlanRow(db, userId, id);
  if (!r) return undefined;
  const slots = all<SlotRow>(db, `${SLOT_SELECT} WHERE s.plan_id = ? AND s.user_id = ? ${SLOT_ORDER}`, id, userId).map(toSlot);
  const ids = new Set<number>([
    ...all<{ batch_recipe_id: number }>(
      db,
      'SELECT batch_recipe_id FROM batch_plan_recipes WHERE plan_id = ? AND user_id = ? ORDER BY position',
      id,
      userId,
    ).map((x) => x.batch_recipe_id),
    ...slots.map((s) => s.batch_recipe_id),
  ]);
  const recipes = [...ids]
    .map((rid) => get<LibraryRow>(db, 'SELECT * FROM batch_library WHERE id = ? AND user_id = ?', rid, userId))
    .filter((x): x is LibraryRow => x !== undefined)
    .map(rowToBatchRecipe);
  const shopping = all<{
    key: string;
    label: string;
    quantity: number | null;
    unit: string | null;
    aisle: Aisle;
    checked: number;
    from_recipes: string;
  }>(db, 'SELECT * FROM batch_shopping WHERE plan_id = ? AND user_id = ? ORDER BY position, key', id, userId).map(
    (s): ShoppingItem => ({
      key: s.key,
      label: s.label,
      quantity: s.quantity,
      unit: s.unit,
      aisle: s.aisle,
      checked: s.checked === 1,
      from_recipes: json<number[]>(s.from_recipes, []),
    }),
  );
  // Tri selon l'ordre des rayons actuel de l'utilisateur.
  const order = getKitchen(db, userId).aisle_order;
  shopping.sort((a, b) => order.indexOf(a.aisle) - order.indexOf(b.aisle) || a.label.localeCompare(b.label, 'fr'));
  const warnings = json<string[]>(r.warnings, []).filter((w): w is string => typeof w === 'string');
  return {
    ...toSummary(db, r),
    recipes,
    slots,
    shopping,
    session_steps: json(r.session_steps, []),
    targets_per_meal: json(r.targets_per_meal, {}),
    warnings,
    warning_codes: warnings.map(parseBatchWarning),
    sources_used: json(r.sources_used, []),
  };
}

// ───────────── Service ─────────────

export interface BatchServiceDeps {
  db: Db;
  fetcher: RecipeFetcher;
  push: PushSender | null;
  now: () => Date;
  tz: string;
  dailyLimit: number;
  /**
   * Recherche automatique sur les sites (adaptateurs). Phase 10 : désactivée par défaut (BATCH_AUTO_SEARCH=false) ;
   * la génération n'utilise alors que la bibliothèque personnelle (recettes importées par lien).
   */
  autoSearch?: boolean;
  log?: (msg: string, extra?: Record<string, unknown>) => void;
  /** Graine des plans (aléatoire cryptographique par défaut ; fixe dans les tests). */
  seed?: () => number;
}

interface SourceStatus {
  site: string;
  ok: boolean;
  message: string | null;
}

export class BatchService {
  private readonly chains = new Map<number, Promise<void>>();
  private readonly pending = new Set<Promise<void>>();
  private closed = false;

  constructor(private readonly deps: BatchServiceDeps) {}

  /** Tâches interrompues par un redémarrage : marquées en échec. */
  recoverInterrupted(): number {
    const { db, now } = this.deps;
    return run(
      db,
      `UPDATE batch_plans SET status = 'failed', message = ?, updated_at = ? WHERE status IN (${RUNNING.map(() => '?').join(', ')})`,
      INTERRUPTED_MESSAGE,
      now().toISOString(),
      ...RUNNING,
    ).changes;
  }

  /** Attend la fin de toutes les tâches en cours (tests, arrêt). */
  async whenIdle(): Promise<void> {
    while (this.pending.size > 0) await Promise.allSettled([...this.pending]);
  }

  close(): void {
    this.closed = true;
  }

  /** Fuseau du compte (préférences), `deps.tz` à défaut. */
  private tzOf(userId: number): string {
    return userTimeZone(this.deps.db, userId, this.deps.tz);
  }

  usedToday(userId: number): number {
    const { db, now } = this.deps;
    const tz = this.tzOf(userId);
    const today = localDate(now(), tz);
    const since = new Date(now().getTime() - 48 * 3600 * 1000).toISOString();
    return all<{ created_at: string }>(db, 'SELECT created_at FROM batch_usage WHERE user_id = ? AND created_at >= ?', userId, since).filter(
      (r) => localDate(new Date(r.created_at), tz) === today,
    ).length;
  }

  private checkLimit(userId: number): void {
    const limit = this.deps.dailyLimit;
    if (this.usedToday(userId) >= limit) {
      throw new AppError(
        429,
        'RATE_LIMITED',
        `Limite quotidienne de générations de batch cooking atteinte (${limit} par jour). Réessayez demain.`,
        undefined,
        { key: 'batch_daily_limit', params: { limit } },
      );
    }
  }

  private schedule(userId: number, task: () => Promise<void>): void {
    const prev = this.chains.get(userId) ?? Promise.resolve();
    const next = prev.then(() => (this.closed ? undefined : task())).catch((err: unknown) => {
      this.deps.log?.('Tâche de batch cooking en échec', { err: String(err) });
    });
    this.chains.set(userId, next);
    this.pending.add(next);
    void next.finally(() => {
      this.pending.delete(next);
      if (this.chains.get(userId) === next) this.chains.delete(userId);
    });
  }

  private setStatus(userId: number, planId: number, status: BatchPlanStatus, progress: number, message: string | null): boolean {
    const { db, now } = this.deps;
    return (
      run(
        db,
        'UPDATE batch_plans SET status = ?, progress = ?, message = ?, updated_at = ? WHERE id = ? AND user_id = ?',
        status,
        Math.max(0, Math.min(100, Math.round(progress))),
        message,
        now().toISOString(),
        planId,
        userId,
      ).changes > 0
    );
  }

  /** Crée un plan (202) et lance sa génération. */
  createPlan(userId: number, req: BatchPlanRequest): BatchPlanSummary {
    const { db, now } = this.deps;
    this.checkLimit(userId);
    const nowIso = now().toISOString();
    const seed = this.deps.seed?.() ?? randomInt(1, 2 ** 31 - 1);
    const id = transaction(db, () => {
      run(db, "INSERT INTO batch_usage (user_id, kind, created_at) VALUES (?, 'plan', ?)", userId, nowIso);
      return run(
        db,
        `INSERT INTO batch_plans (user_id, status, progress, message, request, seed, created_at, updated_at)
         VALUES (?, 'queued', 0, 'En attente…', ?, ?, ?, ?)`,
        userId,
        JSON.stringify(req),
        seed,
        nowIso,
        nowIso,
      ).lastInsertRowid;
    });
    this.schedule(userId, () => this.runPlan(userId, id));
    return toSummary(db, getPlanRow(db, userId, id)!);
  }

  /** Remplace une recette du plan (202). */
  replaceRecipe(userId: number, planId: number, recipeId: number): BatchPlanSummary {
    const { db, now } = this.deps;
    const plan = getPlanRow(db, userId, planId);
    if (!plan) throw new AppError(404, 'NOT_FOUND', 'Plan introuvable.');
    const inPlan = get(db, 'SELECT 1 AS x FROM batch_plan_recipes WHERE plan_id = ? AND user_id = ? AND batch_recipe_id = ?', planId, userId, recipeId);
    if (!inPlan) throw new AppError(404, 'NOT_FOUND', 'Recette introuvable dans ce plan.');
    if (plan.status !== 'done') throw new AppError(409, 'CONFLICT', 'Le plan est en cours de génération : réessayez dans un instant.');
    this.checkLimit(userId);
    const nowIso = now().toISOString();
    transaction(db, () => {
      run(db, "INSERT INTO batch_usage (user_id, kind, created_at) VALUES (?, 'replace', ?)", userId, nowIso);
      this.setStatus(userId, planId, 'computing', 10, 'Recherche d’une autre recette…');
    });
    this.schedule(userId, () => this.runReplace(userId, planId, recipeId));
    return toSummary(db, getPlanRow(db, userId, planId)!);
  }

  // ── Recherche et lecture ──

  private async searchSite(adapter: SearchAdapter, query: string): Promise<string[]> {
    const { db, now, fetcher } = this.deps;
    const cached = get<{ urls: string; fetched_at: string }>(
      db,
      'SELECT urls, fetched_at FROM recipe_search_cache WHERE site = ? AND query = ?',
      adapter.site,
      query,
    );
    if (cached && now().getTime() - Date.parse(cached.fetched_at) < SEARCH_CACHE_MS) return json<string[]>(cached.urls, []);
    const page = await fetcher.fetchPage(adapter.searchUrl(query));
    const urls = adapter.parse(page.html, page.finalUrl).filter((u) => siteOfHost(new URL(u).hostname, fetcher.sites) === adapter.site);
    run(
      db,
      `INSERT INTO recipe_search_cache (site, query, urls, fetched_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(site, query) DO UPDATE SET urls = excluded.urls, fetched_at = excluded.fetched_at`,
      adapter.site,
      query,
      JSON.stringify(urls),
      now().toISOString(),
    );
    return urls;
  }

  /**
   * Recherche (adaptateurs) puis lecture des pages : renvoie les ids de bibliothèque trouvés par groupe.
   * `onProgress` reçoit une fraction 0..1 de la lecture.
   */
  private async gather(
    userId: number,
    req: BatchPlanRequest,
    groups: Array<{ group: MealGroup; need: number }>,
    rand: () => number,
    sources: Map<string, SourceStatus>,
    onPhase: (phase: 'fetching', fraction: number) => void,
    excluded: ReadonlySet<number>,
  ): Promise<Map<MealGroup, number[]>> {
    const { db, fetcher, now } = this.deps;
    const adapters = this.deps.autoSearch ? enabledAdapters(fetcher.sites) : [];
    const vegetarian = req.diet.includes('vegetarian') || req.diet.includes('vegan');
    // 1. Recherches : chaque site en parallèle, requêtes en série (1 requête/s par site).
    const links: Array<{ url: string; group: MealGroup; site: string }> = [];
    await Promise.all(
      adapters.map(async (adapter) => {
        const status: SourceStatus = { site: adapter.site, ok: false, message: null };
        sources.set(adapter.site, status);
        let found = 0;
        for (const { group, need } of groups) {
          const queries = buildQueries(group, req.wishes, vegetarian, rand, group === 'main' ? Math.min(4, 1 + need) : 2);
          for (const q of queries) {
            try {
              const urls = await this.searchSite(adapter, q);
              status.ok = true;
              found += urls.length;
              for (const url of urls.slice(0, LINKS_PER_SEARCH)) links.push({ url, group, site: adapter.site });
            } catch (err) {
              status.message = err instanceof FetchRefusedError ? err.message : 'Recherche impossible.';
              if (err instanceof FetchRefusedError && ['network', 'timeout', 'dns'].includes(err.reason)) break;
            }
          }
        }
        if (status.ok) status.message = `${found} lien(s) de recettes trouvé(s).`;
      }),
    );
    // 2. Lecture des pages : liens entrelacés (groupes, sites), dédoublonnés, plafonnés.
    const seen = new Set<string>();
    const queue: typeof links = [];
    const byKey = new Map<string, typeof links>();
    for (const l of links) {
      if (seen.has(l.url)) continue;
      seen.add(l.url);
      const k = `${l.group}|${l.site}`;
      byKey.set(k, [...(byKey.get(k) ?? []), l]);
    }
    const lists = [...byKey.values()];
    for (let i = 0; queue.length < MAX_PAGES_PER_RUN && lists.some((l) => l.length > i); i++) {
      for (const l of lists) if (l[i] && queue.length < MAX_PAGES_PER_RUN) queue.push(l[i]!);
    }
    const found = new Map<MealGroup, number[]>();
    const acceptable = new Map<MealGroup, number>();
    const needOf = new Map(groups.map((g) => [g.group, g.need * CANDIDATES_PER_RECIPE]));
    let done = 0;
    const bySite = new Map<string, typeof queue>();
    for (const l of queue) bySite.set(l.site, [...(bySite.get(l.site) ?? []), l]);
    await Promise.all(
      [...bySite.values()].map(async (list) => {
        for (const l of list) {
          if ((acceptable.get(l.group) ?? 0) >= (needOf.get(l.group) ?? 0)) {
            done++;
            continue;
          }
          try {
            const existing = get<LibraryRow>(db, 'SELECT * FROM batch_library WHERE user_id = ? AND source_url = ?', userId, l.url);
            let id: number | null = existing?.id ?? null;
            if (id === null) {
              const page = await loadRecipePage(db, fetcher, l.url, now());
              if (page.recipe) {
                id = transaction(db, () =>
                  upsertLibraryRecipe(db, userId, 'search', l.group, page.finalUrl, l.site, page.recipe!, now().toISOString()),
                );
              }
            }
            if (id !== null && !excluded.has(id)) {
              found.set(l.group, [...new Set([...(found.get(l.group) ?? []), id])]);
              const row = get<LibraryRow>(db, 'SELECT * FROM batch_library WHERE id = ? AND user_id = ?', id, userId)!;
              if (rejectReason(req, rowToCandidate(row)) === null) acceptable.set(l.group, (acceptable.get(l.group) ?? 0) + 1);
            }
          } catch (err) {
            this.deps.log?.('Lecture de recette impossible', { url: l.url, err: String(err) });
          }
          done++;
          onPhase('fetching', done / Math.max(1, queue.length));
        }
      }),
    );
    return found;
  }

  private candidatesFor(userId: number, req: BatchPlanRequest, found: Map<MealGroup, number[]>): Candidate[] {
    const { db } = this.deps;
    const rows = new Map<number, Candidate>();
    for (const [group, ids] of found) {
      for (const id of ids) {
        const row = get<LibraryRow>(db, 'SELECT * FROM batch_library WHERE id = ? AND user_id = ?', id, userId);
        if (row) rows.set(id, { ...rowToCandidate(row), group });
      }
    }
    // Sans recherche automatique (phase 10), la bibliothèque personnelle est la seule source.
    if (req.use_library || !this.deps.autoSearch) {
      for (const row of all<LibraryRow>(db, "SELECT * FROM batch_library WHERE user_id = ? AND origin = 'import'", userId)) {
        if (!rows.has(row.id)) rows.set(row.id, rowToCandidate(row));
      }
    }
    return [...rows.values()];
  }

  /** Filtre les candidats ; résume les rejets en avertissement. */
  private filter(req: BatchPlanRequest, all: Candidate[]): { ok: Candidate[]; warning: string | null } {
    const reasons = new Map<string, number>();
    const ok: Candidate[] = [];
    for (const c of all) {
      const r = rejectReason(req, c);
      if (r === null) ok.push(c);
      else {
        const key = r.replace(/\s*\(.*\)$/, '').replace(/ : .*$/, '');
        reasons.set(key, (reasons.get(key) ?? 0) + 1);
      }
    }
    const rejected = [...reasons.values()].reduce((s, n) => s + n, 0);
    const warning = rejected
      ? batchWarningText('rejected', { count: rejected, reasons: [...reasons.entries()].map(([k, n]) => `${k} (${n})`).join(', ') })
      : null;
    return { ok, warning };
  }

  // ── Génération ──

  private async runPlan(userId: number, planId: number): Promise<void> {
    const { db, now } = this.deps;
    const row = getPlanRow(db, userId, planId);
    if (!row) return;
    const req = json<BatchPlanRequest>(row.request, {} as BatchPlanRequest);
    try {
      this.setStatus(userId, planId, 'searching', 5, 'Recherche de recettes…');
      const rand = prng(row.seed);
      const groups = groupNeeds(req);
      const sources = new Map<string, SourceStatus>();
      const found = await this.gather(
        userId,
        req,
        groups,
        rand,
        sources,
        (_p, f) => {
          this.setStatus(userId, planId, 'fetching', 30 + 50 * f, 'Lecture des recettes…');
        },
        new Set(),
      );
      if (!getPlanRow(db, userId, planId)) return; // plan supprimé pendant la génération
      this.setStatus(userId, planId, 'computing', 85, 'Calcul de la nutrition et du plan…');
      const today = localDate(now(), this.tzOf(userId));
      // Parts des repas selon les préférences (noms de repas personnalisables, phase 12).
      const shares = mealShares(getPreferences(db, userId, this.deps.tz));
      // Objectifs de base = moyenne hebdomadaire : avec des objectifs différents les jours d'entraînement et de
      // repos (phase 18), les portions préparées à l'avance sont mangées des deux types de jours.
      const base = baseTargets(db, userId, today);
      const targets = mealTargets(base, req.meals, shares);
      const warnings: string[] = [];
      if (!base) {
        warnings.push(batchWarningText('default_targets'));
      }
      const candidates = this.candidatesFor(userId, req, found);
      const { ok, warning } = this.filter(req, candidates);
      if (warning) warnings.push(warning);
      const sel = selectRecipes(req, ok, targets, row.seed);
      warnings.push(...sel.warnings);
      const chosen = Object.values(sel.byGroup).flat();
      const sourcesUsed = [...sources.values()];
      if (chosen.length === 0) {
        run(
          db,
          'UPDATE batch_plans SET sources_used = ?, warnings = ?, targets_per_meal = ? WHERE id = ? AND user_id = ?',
          JSON.stringify(sourcesUsed),
          JSON.stringify(warnings),
          JSON.stringify(targets),
          planId,
          userId,
        );
        this.setStatus(
          userId,
          planId,
          'failed',
          100,
          'Aucune recette ne correspond à vos critères. Élargissez les paramètres ou importez des recettes par lien.',
        );
        await this.notify(userId, planId, false);
        return;
      }
      const pool: CandidatePool = { ranked: sel.ranked.filter((r) => ok.some((c) => c.id === r.id)), excluded: [] };
      transaction(db, () => {
        this.materialize(userId, planId, req, sel.byGroup, targets, warnings, pool);
        run(db, 'UPDATE batch_plans SET sources_used = ? WHERE id = ? AND user_id = ?', JSON.stringify(sourcesUsed), planId, userId);
        for (const c of chosen) copyToMyRecipes(db, userId, c.id, now().toISOString());
        this.setStatus(userId, planId, 'done', 100, 'Plan prêt.');
      });
      await this.notify(userId, planId, true);
    } catch (err) {
      this.deps.log?.('Génération de batch cooking en échec', { planId, err: String(err) });
      this.setStatus(userId, planId, 'failed', 100, 'La génération a échoué. Réessayez plus tard.');
      await this.notify(userId, planId, false);
    }
  }

  private async runReplace(userId: number, planId: number, recipeId: number): Promise<void> {
    const { db, now } = this.deps;
    const row = getPlanRow(db, userId, planId);
    if (!row) return;
    const req = json<BatchPlanRequest>(row.request, {} as BatchPlanRequest);
    try {
      const pool = json<CandidatePool>(row.candidates, { ranked: [], excluded: [] });
      const current = all<{ batch_recipe_id: number; meal_group: MealGroup }>(
        db,
        'SELECT batch_recipe_id, meal_group FROM batch_plan_recipes WHERE plan_id = ? AND user_id = ? ORDER BY position',
        planId,
        userId,
      );
      const target = current.find((c) => c.batch_recipe_id === recipeId);
      if (!target) throw new Error('recette absente du plan');
      const excluded = new Set([...pool.excluded, recipeId, ...current.map((c) => c.batch_recipe_id)]);
      const load = (id: number): Candidate | null => {
        const r = get<LibraryRow>(db, 'SELECT * FROM batch_library WHERE id = ? AND user_id = ?', id, userId);
        return r ? { ...rowToCandidate(r), group: target.meal_group } : null;
      };
      let replacement: Candidate | null = null;
      for (const r of pool.ranked) {
        if (r.group !== target.meal_group || excluded.has(r.id)) continue;
        const c = load(r.id);
        if (c && rejectReason(req, c) === null) {
          replacement = c;
          break;
        }
      }
      if (!replacement) {
        // Réserve épuisée : nouvelle recherche (requêtes différentes grâce à une graine dérivée).
        this.setStatus(userId, planId, 'searching', 20, 'Recherche d’une autre recette…');
        const found = await this.gather(
          userId,
          req,
          [{ group: target.meal_group, need: 1 }],
          prng(row.seed + pool.excluded.length + 1),
          new Map(),
          (_p, f) => this.setStatus(userId, planId, 'fetching', 30 + 50 * f, 'Lecture des recettes…'),
          excluded,
        );
        const candidates = this.candidatesFor(userId, { ...req, use_library: req.use_library }, found).filter(
          (c) => c.group === target.meal_group && !excluded.has(c.id),
        );
        const { ok } = this.filter(req, candidates);
        const sel = selectRecipes({ ...req, recipe_count: 1, meals: req.meals.filter((m) => groupOfMeal(m) === target.meal_group), same_dish_lunch_dinner: true }, ok, json<MealTargets>(row.targets_per_meal, mealTargets(null, req.meals, mealShares(getPreferences(db, userId, this.deps.tz)))), row.seed + 1, excluded);
        replacement = sel.byGroup[target.meal_group][0] ?? null;
      }
      if (!replacement) {
        const plan = getPlanRow(db, userId, planId);
        const warnings = json<string[]>(plan?.warnings ?? '[]', []);
        const msg = batchWarningText('no_other_recipe', { group: target.meal_group });
        run(db, 'UPDATE batch_plans SET warnings = ? WHERE id = ? AND user_id = ?', JSON.stringify([...new Set([...warnings, msg])]), planId, userId);
        this.setStatus(userId, planId, 'done', 100, msg);
        return;
      }
      const targets = json<MealTargets>(row.targets_per_meal, {});
      const byGroup: Record<MealGroup, Candidate[]> = { breakfast: [], main: [], snack: [] };
      for (const c of current) {
        const cand = c.batch_recipe_id === recipeId ? replacement : load(c.batch_recipe_id);
        if (cand) byGroup[c.meal_group].push({ ...cand, group: c.meal_group });
      }
      const baseWarnings = json<string[]>(row.warnings, []).filter((w) => !w.includes('« ') && !w.startsWith('Aucune autre recette'));
      transaction(db, () => {
        this.materialize(userId, planId, req, byGroup, targets, baseWarnings, {
          ranked: pool.ranked,
          excluded: [...new Set([...pool.excluded, recipeId])],
        });
        copyToMyRecipes(db, userId, replacement!.id, now().toISOString());
        this.setStatus(userId, planId, 'done', 100, `Recette remplacée par « ${replacement!.title} ».`);
      });
    } catch (err) {
      this.deps.log?.('Remplacement de recette en échec', { planId, err: String(err) });
      this.setStatus(userId, planId, 'done', 100, 'Le remplacement a échoué. Réessayez plus tard.');
    }
  }

  /**
   * Écrit le plan : recettes (échelle), créneaux (ceux déjà notés ou ignorés sont conservés), courses (coches
   * conservées par clé), session, objectifs, avertissements. À appeler dans une transaction.
   */
  private materialize(
    userId: number,
    planId: number,
    req: BatchPlanRequest,
    byGroup: Record<MealGroup, Candidate[]>,
    targets: MealTargets,
    baseWarnings: string[],
    pool: CandidatePool,
  ): void {
    const { db } = this.deps;
    const planned = distribute(req, byGroup, targets);
    const existing = all<{ id: number; date: string; meal: string; status: string }>(
      db,
      'SELECT id, date, meal, status FROM batch_slots WHERE plan_id = ? AND user_id = ?',
      planId,
      userId,
    );
    const kept = new Map(existing.filter((s) => s.status !== 'planned').map((s) => [`${s.date}|${s.meal}`, s]));
    run(db, "DELETE FROM batch_slots WHERE plan_id = ? AND user_id = ? AND status = 'planned'", planId, userId);
    const active = planned.filter((s) => !kept.has(`${s.date}|${s.meal}`));
    for (const s of active) {
      run(
        db,
        `INSERT INTO batch_slots (user_id, plan_id, date, meal, batch_recipe_id, portion_g, nutrition, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'planned')`,
        userId,
        planId,
        s.date,
        s.meal,
        s.recipe.id,
        s.portion_g,
        JSON.stringify(s.nutrition),
      );
    }
    // Échelle : portions restant à préparer (créneaux prévus) + convives.
    const scales = recipeScales(active, req.extra_people);
    run(db, 'DELETE FROM batch_plan_recipes WHERE plan_id = ? AND user_id = ?', planId, userId);
    let position = 0;
    const chosen: Candidate[] = [];
    for (const g of ['main', 'breakfast', 'snack'] as MealGroup[]) {
      for (const c of byGroup[g]) {
        chosen.push(c);
        run(
          db,
          `INSERT INTO batch_plan_recipes (plan_id, user_id, batch_recipe_id, meal_group, position, scale) VALUES (?, ?, ?, ?, ?, ?)`,
          planId,
          userId,
          c.id,
          g,
          position++,
          scales.get(c.id) ?? 0,
        );
      }
    }
    const checked = new Set(
      all<{ key: string }>(db, 'SELECT key FROM batch_shopping WHERE plan_id = ? AND user_id = ? AND checked = 1', planId, userId).map(
        (r) => r.key,
      ),
    );
    run(db, 'DELETE FROM batch_shopping WHERE plan_id = ? AND user_id = ?', planId, userId);
    const shopping = buildShopping(
      chosen.filter((c) => (scales.get(c.id) ?? 0) > 0).map((c) => ({ id: c.id, ingredients: c.ingredients, scale: scales.get(c.id)! })),
      getKitchen(db, userId).aisle_order,
    );
    shopping.forEach((it, i) =>
      run(
        db,
        `INSERT INTO batch_shopping (plan_id, user_id, key, label, quantity, unit, aisle, checked, from_recipes, position)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        planId,
        userId,
        it.key,
        it.label,
        it.quantity,
        it.unit,
        it.aisle,
        checked.has(it.key) ? 1 : 0,
        JSON.stringify(it.from_recipes),
        i,
      ),
    );
    const session = sessionSteps(
      chosen.filter((c) => (scales.get(c.id) ?? 0) > 0).map((c) => ({ id: c.id, steps: c.steps, appliances: c.appliances, cook_minutes: c.cook_minutes })),
    );
    const warnings = mergeEstimatedWeights([...baseWarnings, ...chosen.flatMap(recipeWarnings), ...portionWarnings(active, targets)]);
    run(
      db,
      `UPDATE batch_plans SET targets_per_meal = ?, warnings = ?, session_steps = ?, candidates = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`,
      JSON.stringify(targets),
      JSON.stringify([...new Set(warnings)]),
      JSON.stringify(session),
      JSON.stringify(pool),
      this.deps.now().toISOString(),
      planId,
      userId,
    );
  }

  private async notify(userId: number, planId: number, ok: boolean): Promise<void> {
    const { db, push } = this.deps;
    if (!push) return;
    const titles = planTitles(db, userId, planId);
    const lang = getPreferences(db, userId, this.deps.tz).locale;
    try {
      await sendToUser(
        db,
        push,
        userId,
        ok
          ? {
              title: t(lang, 'push.batch.ready.title'),
              body: t(lang, 'push.batch.ready.body', { count: titles.length, titles: titles.slice(0, 3).join(', ') }).slice(0, 180),
              tag: `batch-${planId}`,
              url: `/nutrition/batch/${planId}`,
            }
          : {
              title: t(lang, 'push.batch.failed.title'),
              body: t(lang, 'push.batch.failed.body'),
              tag: `batch-${planId}`,
              url: `/nutrition/batch/${planId}`,
            },
        undefined,
        this.deps.log,
      );
    } catch (err) {
      this.deps.log?.('Notification de batch cooking impossible', { err: String(err) });
    }
  }
}

const ESTIMATED = 'Poids estimés (pièces, cuillères) pour ';

/** « Poids estimés … pour « A » », « … pour « B » » → une seule ligne (avertissements plus lisibles sur iPhone). */
export function mergeEstimatedWeights(warnings: string[]): string[] {
  const titles = warnings.filter((w) => w.startsWith(ESTIMATED)).map((w) => w.slice(ESTIMATED.length).replace(/\.$/, ''));
  if (titles.length < 2) return warnings;
  const out: string[] = [];
  for (const w of warnings) {
    if (!w.startsWith(ESTIMATED)) out.push(w);
    else if (!out.some((x) => x.startsWith(ESTIMATED))) out.push(`${ESTIMATED}${titles.join(', ')}.`);
  }
  return out;
}

/** Groupes de repas couverts et nombre de recettes visé par groupe. */
function groupNeeds(req: BatchPlanRequest): Array<{ group: MealGroup; need: number }> {
  const groups = (['main', 'breakfast', 'snack'] as MealGroup[]).filter((g) => req.meals.some((m) => groupOfMeal(m) === g));
  const per = Math.max(1, Math.ceil(req.recipe_count / Math.max(1, groups.length)));
  return groups.map((g) => ({ group: g, need: g === 'main' ? Math.max(2, per) : 1 }));
}

/** Nutrition exacte d'un créneau (pour le journal). */
export function slotPer100(db: Db, userId: number, batchRecipeId: number): Macros | null {
  const r = get<{ per100: string }>(db, 'SELECT per100 FROM batch_library WHERE id = ? AND user_id = ?', batchRecipeId, userId);
  return r ? parsePer100(r.per100) : null;
}
