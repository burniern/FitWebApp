/**
 * CSV (phase 21, docs/DONNEES.md) : lecture tolérante (RFC 4180, BOM, CRLF, séparateur `;`, `,` ou tabulation
 * détecté sur l'en-tête) et écriture sûre pour les tableurs.
 *
 * Injection de formules (OWASP « CSV injection ») : à l'export, toute cellule **texte** commençant par `=`, `+`,
 * `-`, `@`, une tabulation ou un retour chariot est préfixée d'une apostrophe `'` (Excel, LibreOffice et Numbers
 * l'affichent alors comme du texte). Les nombres sont écrits comme des nombres (un poids négatif n'existe pas,
 * mais « -5 » resterait un nombre et non une formule).
 */

export type CsvSeparator = ';' | ',' | '\t';

export class CsvError extends Error {
  constructor(
    readonly code: 'too_many_lines' | 'line_too_long' | 'unterminated_quote' | 'empty',
    readonly line: number,
  ) {
    super(`CSV : ${code} (ligne ${line})`);
    this.name = 'CsvError';
  }
}

export interface CsvParseOptions {
  maxLines?: number;
  maxLineLength?: number;
}

export interface ParsedCsv {
  separator: CsvSeparator;
  /** Lignes non vides : numéro de ligne du fichier (1 = première ligne) et cellules. */
  rows: Array<{ line: number; cells: string[] }>;
}

/** Séparateur le plus fréquent de la première ligne (hors guillemets) ; `;` à égalité (Excel en français / allemand). */
export function detectSeparator(firstLine: string): CsvSeparator {
  const counts: Record<CsvSeparator, number> = { ';': 0, ',': 0, '\t': 0 };
  let quoted = false;
  for (const c of firstLine) {
    if (c === '"') quoted = !quoted;
    else if (!quoted && (c === ';' || c === ',' || c === '\t')) counts[c]++;
  }
  if (counts['\t'] > counts[';'] && counts['\t'] > counts[',']) return '\t';
  return counts[','] > counts[';'] ? ',' : ';';
}

/** Lit un CSV complet. Les lignes vides sont ignorées. Lève CsvError au-delà des limites. */
export function parseCsv(text: string, opts: CsvParseOptions = {}): ParsedCsv {
  const maxLines = opts.maxLines ?? 20_000;
  const maxLineLength = opts.maxLineLength ?? 10_000;
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const firstEnd = src.search(/\r?\n/);
  const separator = detectSeparator(firstEnd === -1 ? src : src.slice(0, firstEnd));
  const rows: ParsedCsv['rows'] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let rowStart = 1;
  let rowLength = 0;
  const endRow = () => {
    cells.push(cell);
    if (cells.length > 1 || cells[0]!.trim() !== '') {
      rows.push({ line: rowStart, cells });
      if (rows.length > maxLines + 1) throw new CsvError('too_many_lines', rowStart);
    }
    cells = [];
    cell = '';
    rowLength = 0;
  };
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (++rowLength > maxLineLength) throw new CsvError('line_too_long', rowStart);
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else {
        if (c === '\n') line++;
        cell += c;
      }
      continue;
    }
    if (c === '"' && cell.trim() === '') {
      cell = '';
      quoted = true;
    } else if (c === separator) {
      cells.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      endRow();
      line++;
      rowStart = line;
    } else cell += c;
  }
  if (quoted) throw new CsvError('unterminated_quote', rowStart);
  if (cell !== '' || cells.length > 0) endRow();
  if (rows.length === 0) throw new CsvError('empty', 1);
  return { separator, rows };
}

// ───────────── Écriture ─────────────

export type CsvCell = string | number | null | undefined | boolean;

const FORMULA_START = /^[=+\-@\t\r]/;

/** Neutralise une cellule texte susceptible d'être interprétée comme une formule par un tableur. */
export function neutralizeFormula(s: string): string {
  return FORMULA_START.test(s) ? `'${s}` : s;
}

export interface CsvWriteOptions {
  separator: ';' | ',';
  /** Séparateur décimal des nombres (`,` avec `;`, `.` avec `,`). */
  decimal: ',' | '.';
}

function formatCell(v: CsvCell, o: CsvWriteOptions): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? '1' : '0';
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return '';
    const s = String(Math.round(v * 1000) / 1000);
    return o.decimal === ',' ? s.replace('.', ',') : s;
  }
  const safe = neutralizeFormula(v);
  return /["\r\n;,\t]/.test(safe) || safe !== safe.trim() ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** CSV complet (BOM UTF-8 pour Excel, fins de ligne CRLF). */
export function toCsv(header: readonly string[], rows: ReadonlyArray<ReadonlyArray<CsvCell>>, o: CsvWriteOptions): string {
  const lines = [header.map((h) => formatCell(h, o)).join(o.separator)];
  for (const r of rows) lines.push(r.map((c) => formatCell(c, o)).join(o.separator));
  return `﻿${lines.join('\r\n')}\r\n`;
}
