/**
 * Import de données (phase 21, docs/DONNEES.md) : CSV FitWebApp (poids, mensurations, journal, bien-être, tension),
 * JSON (format `fitwebapp-import`, export du compte `fitwebapp-export`, données Apple Santé préparées dans le
 * navigateur) et CSV « Nutrition » de MyFitnessPal.
 *
 * Déroulé : lecture (limites de taille et de lignes) → normalisation ligne par ligne (bornes identiques aux routes de
 * saisie, erreurs par ligne avec clé traduisible) → détection des doublons (en base et dans le fichier) → aperçu, ou
 * écriture de toutes les lignes valides dans **une seule transaction**. Tout est filtré par l'utilisateur de la
 * session ; aucune colonne `user_id` n'est jamais lue du fichier.
 */
import { parseFlexibleDate, parseInstant, parseLocaleNumber, localDateOf, quickEntryFromTotals, round } from '../../../shared/health';
import type {
  ImportKind,
  ImportKindCount,
  ImportLineError,
  ImportMode,
  ImportPreview,
  ImportResult,
  ImportSource,
  MealKey,
  WellbeingField,
} from '../../../shared/types';
import { IMPORT_KINDS, WELLBEING_FIELDS } from '../../../shared/types';
import { get, run, transaction, type Db } from '../db/index';
import { CsvError, parseCsv } from './csv';
import { insertEntry } from './diary';
import { isUserMealKey } from './preferences';
import { upsertWeight } from './profile';
import { BOUNDS, upsertBloodPressure, upsertWellbeingDay } from './wellbeing';

export const IMPORT_MAX_BYTES = 5 * 1024 * 1024;
export const IMPORT_MAX_ROWS = 20_000;
const MAX_ERRORS = 200;
const SAMPLE_SIZE = 20;
const MIN_DATE = '1990-01-01';

type Value = string | number | null;
type Raw = Record<string, Value>;

interface WeightRow { kind: 'weights'; date: string; weight_kg: number; note: string | null }
const MEASURE_KEYS = ['waist_cm', 'hips_cm', 'chest_cm', 'arm_cm', 'thigh_cm', 'neck_cm', 'body_fat_pct'] as const;
type MeasureKey = (typeof MEASURE_KEYS)[number];
interface MeasurementRow { kind: 'measurements'; date: string; values: Partial<Record<MeasureKey, number>> }
interface DiaryRow { kind: 'diary'; date: string; meal: MealKey; name: string; quantity_g: number | null; kcal: number; protein_g: number; carbs_g: number; fat_g: number }
interface WellbeingRow { kind: 'wellbeing'; date: string; values: Partial<Record<WellbeingField, number>> }
interface BpRow { kind: 'blood_pressure'; measured_at: string; date: string; systolic: number; diastolic: number; pulse: number | null; note: string | null }
type Row = (WeightRow | MeasurementRow | DiaryRow | WellbeingRow | BpRow) & { line: number };

/** Erreur d'une ligne : clé `health:import.errors.<key>` côté client, texte français pour le journal. */
const FR_ERRORS: Record<string, string> = {
  tooLarge: 'Fichier trop volumineux (5 Mo au maximum).',
  tooManyLines: 'Trop de lignes (20 000 au maximum).',
  lineTooLong: 'Ligne trop longue.',
  quote: 'Guillemet non fermé.',
  empty: 'Fichier vide.',
  json: 'JSON illisible.',
  format: 'Format de fichier non reconnu.',
  kind: 'Type de données à importer manquant ou inconnu.',
  columns: 'Colonne obligatoire absente : {column}.',
  required: '{field} : valeur obligatoire.',
  date: '{field} : date illisible (AAAA-MM-JJ ou JJ.MM.AAAA).',
  future: '{field} : date dans le futur.',
  tooOld: '{field} : date trop ancienne.',
  number: '{field} : nombre illisible.',
  range: '{field} : valeur hors limites ({min} à {max}).',
  meal: 'Repas inconnu : {value}.',
  diastolic: 'La tension diastolique doit être inférieure à la systolique.',
  noValue: 'Aucune mesure sur cette ligne.',
  energy: 'Valeurs nutritionnelles hors limites pour cette quantité.',
  text: '{field} : texte trop long ou caractères interdits.',
};

class LineError extends Error {
  constructor(
    readonly key: string,
    readonly params: Record<string, string | number> = {},
  ) {
    super(key);
  }
}

const fail = (key: string, params: Record<string, string | number> = {}): never => {
  throw new LineError(key, params);
};

function errorOf(line: number, kind: ImportKind | null, e: LineError): ImportLineError {
  const text = (FR_ERRORS[e.key] ?? e.key).replace(/\{(\w+)\}/g, (m, n: string) => (n in e.params ? String(e.params[n]) : m));
  return { line, kind, key: e.key, message: text, ...(Object.keys(e.params).length ? { params: e.params } : {}) };
}

export class ImportFileError extends Error {
  constructor(readonly error: ImportLineError) {
    super(error.message);
  }
}

// ───────────── Normalisation d'une valeur ─────────────

interface Ctx {
  db: Db;
  userId: number;
  tz: string;
  today: string;
}

const isBlank = (v: Value | undefined): boolean => v === null || v === undefined || (typeof v === 'string' && v.trim() === '');

function numberOf(raw: Raw, field: string, min: number, max: number, opts: { int?: boolean; required?: boolean } = {}): number | null {
  const v = raw[field];
  if (isBlank(v)) return opts.required ? fail('required', { field }) : null;
  const n = typeof v === 'number' ? v : parseLocaleNumber(String(v));
  if (n === null || !Number.isFinite(n)) return fail('number', { field });
  const value = opts.int ? Math.round(n) : round(n, 3);
  if (value < min || value > max) fail('range', { field, min, max });
  return value;
}

function dateOf(ctx: Ctx, raw: Raw, field = 'date'): string {
  const v = raw[field];
  if (isBlank(v)) return fail('required', { field });
  const d = parseFlexibleDate(String(v));
  if (!d) return fail('date', { field });
  if (d > ctx.today) fail('future', { field });
  if (d < MIN_DATE) fail('tooOld', { field });
  return d;
}

function textOf(raw: Raw, field: string, max: number): string | null {
  const v = raw[field];
  if (isBlank(v)) return null;
  const s = String(v).trim();
  if (s.length > max || /[<>\p{Cc}\p{Cf}]/u.test(s)) fail('text', { field });
  return s;
}

// ───────────── Normalisation d'une ligne, par type ─────────────

function weightRow(ctx: Ctx, raw: Raw): WeightRow {
  const date = dateOf(ctx, raw);
  let kg = numberOf(raw, 'weight_kg', 30, 300);
  if (kg === null) {
    // 66,2 à 661 lb : 30 à 300 kg après conversion (bornes de la saisie en kg).
    const lb = numberOf(raw, 'weight_lb', 66.2, 661);
    if (lb === null) fail('required', { field: 'weight_kg' });
    kg = Math.min(300, round(lb! * 0.45359237, 2));
  }
  return { kind: 'weights', date, weight_kg: kg, note: textOf(raw, 'note', 200) };
}

function measurementRow(ctx: Ctx, raw: Raw): MeasurementRow {
  const date = dateOf(ctx, raw);
  const values: MeasurementRow['values'] = {};
  for (const k of MEASURE_KEYS) {
    const n = k === 'body_fat_pct' ? numberOf(raw, k, 2, 70) : numberOf(raw, k, 10, 300);
    if (n !== null) values[k] = n;
  }
  if (Object.keys(values).length === 0) fail('noValue');
  return { kind: 'measurements', date, values };
}

const MFP_MEALS: Record<string, MealKey> = { breakfast: 'breakfast', lunch: 'lunch', dinner: 'dinner', snack: 'snack', snacks: 'snack' };

function mealOf(ctx: Ctx, raw: Raw): MealKey {
  const v = String(raw.meal ?? '').trim();
  if (v === '') return fail('required', { field: 'meal' });
  const std = MFP_MEALS[v.toLowerCase()];
  if (std) return std;
  if (isUserMealKey(ctx.db, ctx.userId, v)) return v;
  return fail('meal', { value: v.slice(0, 30) });
}

function diaryRow(ctx: Ctx, raw: Raw, defaultName: string | null): DiaryRow {
  const date = dateOf(ctx, raw);
  const meal = mealOf(ctx, raw);
  const name = textOf(raw, 'name', 200) ?? defaultName ?? fail('required', { field: 'name' });
  const quantity = numberOf(raw, 'quantity_g', 0.1, 5000);
  const kcal = numberOf(raw, 'kcal', 0, 10_000, { required: true })!;
  const protein_g = numberOf(raw, 'protein_g', 0, 2000) ?? 0;
  const carbs_g = numberOf(raw, 'carbs_g', 0, 2000) ?? 0;
  const fat_g = numberOf(raw, 'fat_g', 0, 2000) ?? 0;
  const row: DiaryRow = { kind: 'diary', date, meal, name, quantity_g: quantity, kcal, protein_g, carbs_g, fat_g };
  if (diaryValues(row) === null) fail('energy');
  return row;
}

function wellbeingRow(ctx: Ctx, raw: Raw): WellbeingRow {
  const date = dateOf(ctx, raw);
  const values: WellbeingRow['values'] = {};
  const set = (f: WellbeingField, n: number | null) => {
    if (n !== null) values[f] = n;
  };
  const sleepH = numberOf(raw, 'sleep_hours', 0, 24);
  set('sleep_min', sleepH !== null ? Math.round(sleepH * 60) : numberOf(raw, 'sleep_min', BOUNDS.sleep_min.min, BOUNDS.sleep_min.max, { int: true }));
  set('sleep_quality', numberOf(raw, 'sleep_quality', 1, 5, { int: true }));
  set('steps', numberOf(raw, 'steps', BOUNDS.steps.min, BOUNDS.steps.max, { int: true }));
  set('energy', numberOf(raw, 'energy', 1, 5, { int: true }));
  set('mood', numberOf(raw, 'mood', 1, 5, { int: true }));
  set('resting_hr', numberOf(raw, 'resting_hr', BOUNDS.resting_hr.min, BOUNDS.resting_hr.max, { int: true }));
  if (Object.keys(values).length === 0) fail('noValue');
  return { kind: 'wellbeing', date, values };
}

function bpRow(ctx: Ctx, raw: Raw): BpRow {
  let at: string | null = null;
  if (!isBlank(raw.measured_at)) {
    at = parseInstant(String(raw.measured_at), ctx.tz);
    if (!at) fail('date', { field: 'measured_at' });
  } else {
    const date = dateOf(ctx, raw);
    const time = isBlank(raw.time) ? '08:00' : String(raw.time).trim();
    at = parseInstant(`${date} ${time}`, ctx.tz) ?? fail('date', { field: 'time' });
  }
  const measured_at = at!;
  const date = localDateOf(measured_at, ctx.tz);
  if (date > ctx.today) fail('future', { field: 'measured_at' });
  if (date < MIN_DATE) fail('tooOld', { field: 'measured_at' });
  const systolic = numberOf(raw, 'systolic', BOUNDS.systolic.min, BOUNDS.systolic.max, { int: true, required: true })!;
  const diastolic = numberOf(raw, 'diastolic', BOUNDS.diastolic.min, BOUNDS.diastolic.max, { int: true, required: true })!;
  if (diastolic >= systolic) fail('diastolic');
  const pulse = numberOf(raw, 'pulse', BOUNDS.pulse.min, BOUNDS.pulse.max, { int: true });
  return { kind: 'blood_pressure', measured_at, date, systolic, diastolic, pulse, note: textOf(raw, 'note', 200) };
}

function normalize(ctx: Ctx, kind: ImportKind, raw: Raw, defaultName: string | null = null): Omit<Row, 'line'> {
  switch (kind) {
    case 'weights':
      return weightRow(ctx, raw);
    case 'measurements':
      return measurementRow(ctx, raw);
    case 'diary':
      return diaryRow(ctx, raw, defaultName);
    case 'wellbeing':
      return wellbeingRow(ctx, raw);
    case 'blood_pressure':
      return bpRow(ctx, raw);
  }
}

/** Valeurs d'une entrée de journal (quantité réelle, sinon « ajout rapide » équivalent) ; null si hors bornes. */
function diaryValues(r: DiaryRow): { quantity_g: number; per100: { kcal: number; protein_g: number; carbs_g: number; fat_g: number; fiber_g: null; sugars_g: null; sat_fat_g: null; salt_g: null }; origin: 'manual' | 'quick' } | null {
  if (r.quantity_g !== null) {
    const per = (v: number) => round((v * 100) / r.quantity_g!, 4);
    const per100 = { kcal: per(r.kcal), protein_g: per(r.protein_g), carbs_g: per(r.carbs_g), fat_g: per(r.fat_g), fiber_g: null, sugars_g: null, sat_fat_g: null, salt_g: null };
    if (per100.kcal > 1000 || per100.protein_g > 100 || per100.carbs_g > 100 || per100.fat_g > 100) return null;
    return { quantity_g: r.quantity_g, per100, origin: 'manual' };
  }
  const q = quickEntryFromTotals(r);
  return q ? { quantity_g: q.quantity_g, per100: { ...q.per100, fiber_g: null, sugars_g: null, sat_fat_g: null, salt_g: null }, origin: 'quick' } : null;
}

// ───────────── En-têtes CSV ─────────────

/** Alias d'en-têtes acceptés (minuscules, sans accents) → nom de colonne interne. */
const ALIASES: Record<string, string> = {
  day: 'date', jour: 'date', datum: 'date', data: 'date',
  weight: 'weight_kg', kg: 'weight_kg', poids: 'weight_kg', gewicht: 'weight_kg', peso: 'weight_kg', 'poids_kg': 'weight_kg',
  lb: 'weight_lb', lbs: 'weight_lb',
  notes: 'note', comment: 'note',
  repas: 'meal', calories: 'kcal', energy_kcal: 'kcal',
  steps_count: 'steps', pas: 'steps', schritte: 'steps', passi: 'steps',
  datetime: 'measured_at', 'date_time': 'measured_at', heure: 'time',
  sys: 'systolic', dia: 'diastolic', heart_rate: 'pulse', bpm: 'pulse',
};

export function normalizeHeader(h: string): string {
  const key = h
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[\s-]+/g, '_')
    .replace(/[()]/g, '');
  return ALIASES[key] ?? key;
}

const REQUIRED: Record<ImportKind, string[][]> = {
  weights: [['date'], ['weight_kg', 'weight_lb']],
  measurements: [['date']],
  diary: [['date'], ['meal'], ['kcal']],
  wellbeing: [['date']],
  blood_pressure: [['measured_at', 'date'], ['systolic'], ['diastolic']],
};

/** Colonnes MyFitnessPal (export « Nutrition Summary », en anglais) → colonnes internes. */
const MFP_COLUMNS: Record<string, string> = {
  date: 'date',
  meal: 'meal',
  calories: 'kcal',
  'fat (g)': 'fat_g',
  'carbohydrates (g)': 'carbs_g',
  'protein (g)': 'protein_g',
};

// ───────────── Lecture du fichier ─────────────

export interface ParsedImport {
  rows: Row[];
  errors: ImportLineError[];
  errorCount: number;
  separator: ImportPreview['separator'];
}

function fileError(key: string, params: Record<string, string | number> = {}): ImportFileError {
  return new ImportFileError(errorOf(0, null, new LineError(key, params)));
}

function csvFailure(e: unknown): never {
  if (e instanceof CsvError) {
    const key = { too_many_lines: 'tooManyLines', line_too_long: 'lineTooLong', unterminated_quote: 'quote', empty: 'empty' }[e.code];
    throw new ImportFileError(errorOf(e.line, null, new LineError(key)));
  }
  throw e;
}

export function parseImport(db: Db, userId: number, req: { source: ImportSource; kind?: ImportKind | undefined; content: string }, tz: string, today: string): ParsedImport {
  if (Buffer.byteLength(req.content, 'utf8') > IMPORT_MAX_BYTES) throw fileError('tooLarge');
  const ctx: Ctx = { db, userId, tz, today };
  const rows: Row[] = [];
  const errors: ImportLineError[] = [];
  let errorCount = 0;
  const add = (kind: ImportKind, line: number, raw: Raw, defaultName: string | null = null) => {
    try {
      rows.push({ ...normalize(ctx, kind, raw, defaultName), line } as Row);
    } catch (e) {
      if (!(e instanceof LineError)) throw e;
      errorCount++;
      if (errors.length < MAX_ERRORS) errors.push(errorOf(line, kind, e));
    }
  };

  if (req.source === 'json') {
    const items = jsonItems(req.content);
    for (const it of items) add(it.kind, it.line, it.raw);
    return { rows, errors, errorCount, separator: null };
  }

  let csv;
  try {
    csv = parseCsv(req.content, { maxLines: IMPORT_MAX_ROWS });
  } catch (e) {
    csvFailure(e);
  }
  const [head, ...body] = csv!.rows;
  if (req.source === 'mfp') {
    const columns = head!.cells.map((h) => MFP_COLUMNS[h.trim().toLowerCase()] ?? null);
    for (const c of ['date', 'meal', 'kcal']) if (!columns.includes(c)) throw fileError('columns', { column: c === 'kcal' ? 'Calories' : c[0]!.toUpperCase() + c.slice(1) });
    // Plusieurs lignes du même repas le même jour : additionnées (une entrée par repas et par jour).
    const merged = new Map<string, { line: number; raw: Raw }>();
    for (const r of body) {
      const raw: Raw = {};
      columns.forEach((c, i) => {
        if (c) raw[c] = r.cells[i] ?? null;
      });
      const key = `${parseFlexibleDate(String(raw.date ?? '')) ?? `?${r.line}`}|${String(raw.meal ?? '').trim().toLowerCase()}`;
      const prev = merged.get(key);
      if (!prev) {
        merged.set(key, { line: r.line, raw });
        continue;
      }
      for (const f of ['kcal', 'protein_g', 'carbs_g', 'fat_g']) {
        const a = parseLocaleNumber(String(prev.raw[f] ?? '0')) ?? 0;
        const b = parseLocaleNumber(String(raw[f] ?? '0')) ?? 0;
        prev.raw[f] = round(a + b, 2);
      }
    }
    for (const { line, raw } of merged.values()) add('diary', line, raw, 'MyFitnessPal');
    return { rows, errors, errorCount, separator: csv!.separator };
  }

  const kind = req.kind;
  if (!kind || !(IMPORT_KINDS as readonly string[]).includes(kind)) throw fileError('kind');
  const columns = head!.cells.map(normalizeHeader);
  for (const alternatives of REQUIRED[kind]) {
    if (!alternatives.some((c) => columns.includes(c))) throw fileError('columns', { column: alternatives[0]! });
  }
  for (const r of body) {
    const raw: Raw = {};
    columns.forEach((c, i) => {
      if (c && !(c in raw)) raw[c] = r.cells[i] ?? null;
    });
    add(kind, r.line, raw);
  }
  return { rows, errors, errorCount, separator: csv!.separator };
}

/** Éléments d'un JSON importé : `fitwebapp-import` (tableaux par type) ou `fitwebapp-export` (export du compte). */
function jsonItems(content: string): Array<{ kind: ImportKind; line: number; raw: Raw }> {
  let doc: unknown;
  try {
    doc = JSON.parse(content.charCodeAt(0) === 0xfeff ? content.slice(1) : content);
  } catch {
    throw fileError('json');
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw fileError('format');
  const d = doc as Record<string, unknown>;
  let sections: Partial<Record<ImportKind, unknown>>;
  if (d.format === 'fitwebapp-import') {
    sections = { weights: d.weights, measurements: d.measurements, diary: d.diary, wellbeing: d.wellbeing, blood_pressure: d.blood_pressure };
  } else if (d.format === 'fitwebapp-export' && d.data && typeof d.data === 'object') {
    const data = d.data as Record<string, unknown>;
    sections = { weights: data.weights, measurements: data.measurements, diary: data.diary_entries, wellbeing: data.wellbeing_days, blood_pressure: data.blood_pressure };
  } else throw fileError('format');
  const out: Array<{ kind: ImportKind; line: number; raw: Raw }> = [];
  for (const kind of IMPORT_KINDS) {
    const list = sections[kind];
    if (list === undefined || list === null) continue;
    if (!Array.isArray(list)) throw fileError('format');
    list.forEach((item, i) => {
      if (out.length >= IMPORT_MAX_ROWS) throw fileError('tooManyLines');
      const raw: Raw = {};
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        for (const [k, v] of Object.entries(item as Record<string, unknown>)) {
          // Seules les valeurs simples sont lues ; `user_id`, `id` et autres colonnes inconnues sont ignorés.
          if (typeof v === 'string' || typeof v === 'number' || v === null) raw[k] = typeof v === 'string' ? v.slice(0, 1000) : v;
        }
      }
      out.push({ kind, line: i + 1, raw });
    });
  }
  return out;
}

// ───────────── Doublons ─────────────

/** Clé d'unicité d'une ligne (doublons dans le fichier). */
function keyOf(r: Row): string {
  switch (r.kind) {
    case 'weights':
    case 'measurements':
    case 'wellbeing':
      return `${r.kind}|${r.date}`;
    case 'blood_pressure':
      return `${r.kind}|${r.measured_at}`;
    case 'diary':
      return `diary|${r.date}|${r.meal}|${r.name}|${Math.round(r.kcal)}`;
  }
}

/** Ligne déjà présente en base pour cet utilisateur. */
function existsInDb(db: Db, userId: number, r: Row): boolean {
  switch (r.kind) {
    case 'weights':
      return get(db, 'SELECT 1 AS x FROM weights WHERE user_id = ? AND date = ?', userId, r.date) !== undefined;
    case 'measurements':
      return get(db, 'SELECT 1 AS x FROM measurements WHERE user_id = ? AND date = ?', userId, r.date) !== undefined;
    case 'wellbeing': {
      const cur = get<Record<WellbeingField, number | null>>(db, `SELECT ${WELLBEING_FIELDS.join(', ')} FROM wellbeing_days WHERE user_id = ? AND date = ?`, userId, r.date);
      return cur !== undefined && Object.keys(r.values).some((f) => cur[f as WellbeingField] !== null);
    }
    case 'blood_pressure':
      return get(db, 'SELECT 1 AS x FROM blood_pressure WHERE user_id = ? AND measured_at = ?', userId, r.measured_at) !== undefined;
    case 'diary':
      return (
        get(
          db,
          'SELECT 1 AS x FROM diary_entries WHERE user_id = ? AND date = ? AND meal = ? AND name = ? AND ROUND(kcal) = ?',
          userId,
          r.date,
          r.meal,
          r.name,
          Math.round(r.kcal),
        ) !== undefined
      );
  }
}

interface Analyzed {
  row: Row;
  inFile: boolean; // doublon d'une ligne précédente du même fichier
  inDb: boolean;
}

function analyze(db: Db, userId: number, rows: Row[]): Analyzed[] {
  const seen = new Set<string>();
  return rows.map((row) => {
    const k = keyOf(row);
    const inFile = seen.has(k);
    seen.add(k);
    return { row, inFile, inDb: !inFile && existsInDb(db, userId, row) };
  });
}

function countsOf(items: Analyzed[]): ImportKindCount[] {
  return IMPORT_KINDS.map((kind) => {
    const of = items.filter((i) => i.row.kind === kind);
    const duplicates = of.filter((i) => i.inFile || i.inDb).length;
    return { kind, rows: of.length, new: of.length - duplicates, duplicates };
  }).filter((c) => c.rows > 0);
}

function sampleValues(r: Row): Record<string, Value> {
  switch (r.kind) {
    case 'weights':
      return { date: r.date, weight_kg: r.weight_kg, note: r.note };
    case 'measurements':
      return { date: r.date, ...r.values };
    case 'diary':
      return { date: r.date, meal: r.meal, name: r.name, quantity_g: r.quantity_g, kcal: r.kcal, protein_g: r.protein_g, carbs_g: r.carbs_g, fat_g: r.fat_g };
    case 'wellbeing':
      return { date: r.date, ...r.values };
    case 'blood_pressure':
      return { measured_at: r.measured_at, systolic: r.systolic, diastolic: r.diastolic, pulse: r.pulse, note: r.note };
  }
}

export function previewImport(db: Db, userId: number, parsed: ParsedImport): ImportPreview {
  const items = analyze(db, userId, parsed.rows);
  return {
    counts: countsOf(items),
    errors: parsed.errors,
    error_count: parsed.errorCount,
    sample: items.slice(0, SAMPLE_SIZE).map((i) => ({ kind: i.row.kind, line: i.row.line, values: sampleValues(i.row), duplicate: i.inFile || i.inDb })),
    separator: parsed.separator,
  };
}

// ───────────── Écriture ─────────────

/** Écrit les lignes valides dans une seule transaction (tout ou rien en cas d'erreur de la base). */
export function commitImport(db: Db, userId: number, parsed: ParsedImport, mode: ImportMode, nowIso: string): ImportResult {
  return transaction(db, () => {
    const items = analyze(db, userId, parsed.rows);
    let imported = 0;
    let replaced = 0;
    let skipped = 0;
    for (const { row: r, inFile, inDb } of items) {
      // Doublon dans le fichier : première occurrence seulement. Journal : une entrée identique n'est jamais doublée.
      if (inFile || (inDb && r.kind === 'diary')) {
        skipped++;
        continue;
      }
      if (inDb && mode === 'skip' && r.kind !== 'wellbeing') {
        skipped++;
        continue;
      }
      switch (r.kind) {
        case 'weights':
          upsertWeight(db, userId, r.date, r.weight_kg, r.note ?? undefined);
          break;
        case 'measurements': {
          const keys = Object.keys(r.values) as MeasureKey[];
          run(
            db,
            `INSERT INTO measurements (user_id, date, ${keys.join(', ')}) VALUES (?, ?, ${keys.map(() => '?').join(', ')})
             ON CONFLICT(user_id, date) DO UPDATE SET ${keys.map((k) => `${k} = excluded.${k}`).join(', ')}`,
            userId,
            r.date,
            ...keys.map((k) => r.values[k]!),
          );
          break;
        }
        case 'wellbeing': {
          let values = r.values;
          if (inDb && mode === 'skip') {
            // Conserver les mesures déjà saisies : ne compléter que les mesures vides.
            const cur = get<Record<WellbeingField, number | null>>(db, `SELECT ${WELLBEING_FIELDS.join(', ')} FROM wellbeing_days WHERE user_id = ? AND date = ?`, userId, r.date)!;
            values = Object.fromEntries(Object.entries(r.values).filter(([f]) => cur[f as WellbeingField] === null));
            if (Object.keys(values).length === 0) {
              skipped++;
              continue;
            }
          }
          upsertWellbeingDay(db, userId, r.date, values, nowIso);
          break;
        }
        case 'blood_pressure':
          upsertBloodPressure(db, userId, { measured_at: r.measured_at, date: r.date, systolic: r.systolic, diastolic: r.diastolic, pulse: r.pulse, note: r.note }, nowIso);
          break;
        case 'diary': {
          const v = diaryValues(r)!;
          insertEntry(db, userId, { date: r.date, meal: r.meal, food_id: null, name: r.name, quantity_g: v.quantity_g, per100: v.per100, origin: v.origin }, nowIso);
          break;
        }
      }
      if (inDb) replaced++;
      else imported++;
    }
    return { imported, replaced, skipped, errors: parsed.errorCount, counts: countsOf(items) };
  });
}
