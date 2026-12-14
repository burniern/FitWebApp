/**
 * Lecture en flux du fichier `export.xml` d'Apple Santé (phase 21, docs/DONNEES.md), sans dépendance et sans
 * analyseur XML générique : seuls les attributs des éléments `<Record …>` sont lus, morceau par morceau, en mémoire
 * bornée. Fait dans le navigateur : le fichier ne quitte jamais l'appareil, seules les valeurs agrégées par jour
 * sont envoyées au serveur (import JSON, validé et borné par zod).
 *
 * Sécurité (XML) :
 * - aucune entité n'est jamais développée ni résolue : seules les 5 entités prédéfinies (&amp; &lt; &gt; &quot;
 *   &apos;) et les références numériques sont décodées ; toute autre référence (« &xxe; ») rejette le fichier ;
 * - une déclaration `<!ENTITY …>` dans le DOCTYPE rejette le fichier (attaques « milliard de rires », XXE) ; le
 *   DOCTYPE d'Apple (déclarations ELEMENT / ATTLIST) est ignoré sans être interprété ; aucune ressource externe ;
 * - balise de plus de 64 Kio, texte hors balise de plus de 1 Mio d'un seul tenant → fichier rejeté.
 *
 * Mesures retenues (le reste est ignoré) :
 * - poids `HKQuantityTypeIdentifierBodyMass` (kg ou lb → kg) : dernière valeur du jour ;
 * - pas `HKQuantityTypeIdentifierStepCount` : somme par jour **et par source**, puis la source la plus élevée
 *   (l'iPhone et l'Apple Watch comptent les mêmes pas : les additionner doublerait le total) ;
 * - fréquence cardiaque au repos `HKQuantityTypeIdentifierRestingHeartRate` : moyenne du jour ;
 * - tension `HKQuantityTypeIdentifierBloodPressureSystolic` / `…Diastolic` appariées par instant de mesure ;
 * - sommeil `HKCategoryTypeIdentifierSleepAnalysis` (phases « endormi » seulement, pas « au lit » ni « éveillé ») :
 *   durée par nuit attribuée au jour du réveil, par source puis la source la plus élevée, 24 h au plus.
 * Le jour est la date locale écrite par Apple (« 2026-12-01 07:30:00 +0100 » → 2026-12-01).
 */

export const APPLE_MAX_TAG = 64 * 1024;
export const APPLE_MAX_TEXT = 1024 * 1024;

export type AppleHealthErrorCode = 'entities' | 'malformed' | 'not_health';

export class AppleHealthError extends Error {
  constructor(readonly code: AppleHealthErrorCode) {
    super(`Apple Santé : ${code}`);
    this.name = 'AppleHealthError';
  }
}

export interface AppleHealthData {
  weights: Array<{ date: string; weight_kg: number }>;
  wellbeing: Array<{ date: string; steps: number | null; sleep_min: number | null; resting_hr: number | null }>;
  blood_pressure: Array<{ measured_at: string; systolic: number; diastolic: number }>;
  /** Nombre d'éléments `Record` lus (tous types confondus). */
  records: number;
}

export interface AppleHealthOptions {
  /** Ne garder que les mesures à partir de ce jour (« AAAA-MM-JJ ») inclus. */
  from?: string | null;
}

const PREDEFINED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** Décode les références d'entités d'une valeur d'attribut ; toute entité non prédéfinie rejette le fichier. */
export function decodeXmlText(s: string): string {
  if (!s.includes('&')) return s;
  return s.replace(/&([^;&\s]{0,32});?/g, (whole, name: string) => {
    if (!whole.endsWith(';')) throw new AppleHealthError('malformed');
    if (name in PREDEFINED) return PREDEFINED[name]!;
    const num = /^#(?:x([0-9a-f]{1,6})|([0-9]{1,7}))$/i.exec(name);
    if (num) {
      const code = num[1] ? parseInt(num[1], 16) : Number(num[2]);
      if (code > 0x10ffff || code === 0) throw new AppleHealthError('malformed');
      return String.fromCodePoint(code);
    }
    throw new AppleHealthError('entities');
  });
}

/** Attributs d'une balise ouvrante (« <Record a="1" b='2'/> »). */
export function parseAttributes(tag: string): Map<string, string> {
  const out = new Map<string, string>();
  const re = /([A-Za-z_:][\w:.-]*)\s*=\s*("([^"]*)"|'([^']*)')/g;
  for (const m of tag.matchAll(re)) out.set(m[1]!, decodeXmlText(m[3] ?? m[4] ?? ''));
  return out;
}

/** Indice du « > » qui ferme une balise ouverte en `start`, hors valeurs entre guillemets ; -1 si incomplet. */
function tagEnd(buf: string, start: number): number {
  let quote: string | null = null;
  for (let i = start; i < buf.length; i++) {
    const c = buf[i]!;
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '>') return i;
  }
  return -1;
}

/** Fin du DOCTYPE (sous-ensemble interne « [ … ] » compris) ; -1 si incomplet. Rejette les déclarations d'entités. */
function doctypeEnd(buf: string, start: number): number {
  let quote: string | null = null;
  let depth = 0;
  for (let i = start; i < buf.length; i++) {
    const c = buf[i]!;
    if (quote) {
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") quote = c;
    else if (c === '[') depth++;
    else if (c === ']') depth--;
    else if (c === '<' && buf.startsWith('<!ENTITY', i)) throw new AppleHealthError('entities');
    else if (c === '>' && depth <= 0) return i;
  }
  return -1;
}

const ASLEEP = new Set([
  'HKCategoryValueSleepAnalysisAsleep',
  'HKCategoryValueSleepAnalysisAsleepUnspecified',
  'HKCategoryValueSleepAnalysisAsleepCore',
  'HKCategoryValueSleepAnalysisAsleepDeep',
  'HKCategoryValueSleepAnalysisAsleepREM',
]);

const KG_PER_LB = 0.45359237;

/** Date locale écrite par Apple (« 2026-12-01 07:30:00 +0100 ») ; null si illisible. */
const dayOf = (s: string | undefined): string | null => (s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null);

/** Instant Apple → millisecondes UTC. */
function msOf(s: string | undefined): number | null {
  const m = s ? /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)\s*([+-]\d{2}):?(\d{2})$/.exec(s) : null;
  if (!m) return null;
  const t = Date.parse(`${m[1]}T${m[2]!.length === 5 ? `${m[2]}:00` : m[2]}${m[3]}:${m[4]}`);
  return Number.isFinite(t) ? t : null;
}

/**
 * Analyseur incrémental : `push(morceau)` autant de fois que nécessaire, puis `finish()`. La mémoire utilisée ne
 * dépend que de la taille d'une balise et du nombre de jours, pas de la taille du fichier.
 */
export class AppleHealthParser {
  private buf = '';
  private sawRoot = false;
  private done = false;
  private records = 0;
  private readonly from: string | null;
  private readonly weights = new Map<string, { at: number; kg: number }>();
  private readonly steps = new Map<string, Map<string, number>>();
  private readonly sleep = new Map<string, Map<string, number>>();
  private readonly hr = new Map<string, { sum: number; n: number }>();
  private readonly bp = new Map<string, { sys?: number; dia?: number }>();

  constructor(options: AppleHealthOptions = {}) {
    this.from = options.from ?? null;
  }

  push(chunk: string): void {
    if (this.done) return;
    this.buf += chunk;
    let i = 0;
    const buf = this.buf;
    for (;;) {
      const lt = buf.indexOf('<', i);
      if (lt === -1) {
        if (buf.length - i > APPLE_MAX_TEXT) throw new AppleHealthError('malformed');
        i = buf.length;
        break;
      }
      if (lt - i > APPLE_MAX_TEXT) throw new AppleHealthError('malformed');
      if (buf.startsWith('<!--', lt)) {
        const end = buf.indexOf('-->', lt + 4);
        if (end === -1) {
          i = lt;
          break;
        }
        i = end + 3;
        continue;
      }
      if (buf.startsWith('<![CDATA[', lt)) {
        const end = buf.indexOf(']]>', lt);
        if (end === -1) {
          i = lt;
          break;
        }
        i = end + 3;
        continue;
      }
      if (buf.startsWith('<!', lt)) {
        if (buf.length - lt < 9) {
          i = lt;
          break;
        }
        if (buf.startsWith('<!ENTITY', lt)) throw new AppleHealthError('entities');
        const end = buf.startsWith('<!DOCTYPE', lt) ? doctypeEnd(buf, lt + 9) : tagEnd(buf, lt);
        if (end === -1) {
          if (buf.length - lt > APPLE_MAX_TEXT) throw new AppleHealthError('malformed');
          i = lt;
          break;
        }
        i = end + 1;
        continue;
      }
      const end = tagEnd(buf, lt + 1);
      if (end === -1) {
        if (buf.length - lt > APPLE_MAX_TAG) throw new AppleHealthError('malformed');
        i = lt;
        break;
      }
      if (end - lt > APPLE_MAX_TAG) throw new AppleHealthError('malformed');
      this.tag(buf.slice(lt, end + 1));
      i = end + 1;
    }
    this.buf = buf.slice(i);
  }

  private tag(tag: string): void {
    if (tag.startsWith('<?') || tag.startsWith('</')) return;
    if (!this.sawRoot) {
      if (!/^<HealthData[\s>/]/.test(tag)) throw new AppleHealthError('not_health');
      this.sawRoot = true;
      return;
    }
    if (!tag.startsWith('<Record ')) return;
    this.records++;
    const a = parseAttributes(tag);
    const type = a.get('type');
    const start = a.get('startDate');
    const end = a.get('endDate');
    const day = dayOf(start);
    if (!type || !day) return;
    const value = Number(a.get('value'));
    const source = a.get('sourceName') ?? '';
    switch (type) {
      case 'HKQuantityTypeIdentifierBodyMass': {
        if (!this.keep(day) || !Number.isFinite(value)) return;
        const unit = (a.get('unit') ?? 'kg').toLowerCase();
        const kg = unit === 'lb' ? value * KG_PER_LB : unit === 'g' ? value / 1000 : unit === 'kg' ? value : NaN;
        const at = msOf(start) ?? 0;
        const prev = this.weights.get(day);
        if (Number.isFinite(kg) && (!prev || at >= prev.at)) this.weights.set(day, { at, kg });
        return;
      }
      case 'HKQuantityTypeIdentifierStepCount': {
        if (!this.keep(day) || !Number.isFinite(value) || value < 0) return;
        const bySource = this.steps.get(day) ?? new Map<string, number>();
        bySource.set(source, (bySource.get(source) ?? 0) + value);
        this.steps.set(day, bySource);
        return;
      }
      case 'HKQuantityTypeIdentifierRestingHeartRate': {
        if (!this.keep(day) || !Number.isFinite(value)) return;
        const h = this.hr.get(day) ?? { sum: 0, n: 0 };
        h.sum += value;
        h.n++;
        this.hr.set(day, h);
        return;
      }
      case 'HKQuantityTypeIdentifierBloodPressureSystolic':
      case 'HKQuantityTypeIdentifierBloodPressureDiastolic': {
        if (!this.keep(day) || !Number.isFinite(value)) return;
        const at = msOf(start);
        if (at === null) return;
        const key = new Date(Math.floor(at / 60_000) * 60_000).toISOString();
        const reading = this.bp.get(key) ?? {};
        if (type.endsWith('Systolic')) reading.sys = value;
        else reading.dia = value;
        this.bp.set(key, reading);
        return;
      }
      case 'HKCategoryTypeIdentifierSleepAnalysis': {
        const wake = dayOf(end);
        const a0 = msOf(start);
        const a1 = msOf(end);
        if (!wake || !this.keep(wake) || a0 === null || a1 === null || a1 <= a0) return;
        if (!ASLEEP.has(a.get('value') ?? '')) return;
        const bySource = this.sleep.get(wake) ?? new Map<string, number>();
        bySource.set(source, (bySource.get(source) ?? 0) + (a1 - a0) / 60_000);
        this.sleep.set(wake, bySource);
        return;
      }
      default:
    }
  }

  private keep(day: string): boolean {
    return this.from === null || day >= this.from;
  }

  finish(): AppleHealthData {
    this.done = true;
    if (!this.sawRoot) throw new AppleHealthError('not_health');
    const maxOf = (m: Map<string, number>) => Math.max(...m.values());
    const days = new Set([...this.steps.keys(), ...this.sleep.keys(), ...this.hr.keys()]);
    const wellbeing = [...days].sort().map((date) => {
      const steps = this.steps.get(date);
      const sleep = this.sleep.get(date);
      const hr = this.hr.get(date);
      return {
        date,
        steps: steps ? Math.min(150_000, Math.round(maxOf(steps))) : null,
        sleep_min: sleep ? Math.min(1440, Math.round(maxOf(sleep))) : null,
        resting_hr: hr ? Math.round(hr.sum / hr.n) : null,
      };
    });
    const blood_pressure = [...this.bp.entries()]
      .filter((e): e is [string, { sys: number; dia: number }] => e[1].sys !== undefined && e[1].dia !== undefined)
      .map(([measured_at, r]) => ({ measured_at, systolic: Math.round(r.sys), diastolic: Math.round(r.dia) }))
      .sort((x, y) => x.measured_at.localeCompare(y.measured_at));
    const weights = [...this.weights.entries()]
      .map(([date, w]) => ({ date, weight_kg: Math.round(w.kg * 100) / 100 }))
      .sort((x, y) => x.date.localeCompare(y.date));
    return { weights, wellbeing, blood_pressure, records: this.records };
  }
}

/** Analyse complète d'un texte (tests, petits fichiers). */
export function parseAppleHealthXml(xml: string, options: AppleHealthOptions = {}): AppleHealthData {
  const p = new AppleHealthParser(options);
  p.push(xml);
  return p.finish();
}
