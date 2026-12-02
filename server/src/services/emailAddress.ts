/**
 * Adresses e-mail (phase 10) : normalisation (minuscules, sans espaces), forme canonique pour l'unicité
 * (« +étiquette » retirée ; chez Gmail, points retirés et googlemail.com → gmail.com), domaines jetables refusés
 * (liste embarquée `seed/disposable-domains.txt`).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { SEED_DIR } from '../paths';

/** « Jean.Dupont+fit@GMail.com » → « jean.dupont+fit@gmail.com ». */
export function normalizeEmail(raw: string): string {
  return raw.replace(/\s+/g, '').toLowerCase();
}

const GMAIL = new Set(['gmail.com', 'googlemail.com']);

/** Forme canonique (unicité) : « jean.dupont+fit@googlemail.com » → « jeandupont@gmail.com ». */
export function canonicalEmail(raw: string): string {
  const email = normalizeEmail(raw);
  const at = email.lastIndexOf('@');
  if (at <= 0) return email;
  let local = email.slice(0, at);
  let domain = email.slice(at + 1);
  const plus = local.indexOf('+');
  if (plus > 0) local = local.slice(0, plus);
  if (GMAIL.has(domain)) {
    local = local.replaceAll('.', '');
    domain = 'gmail.com';
  }
  return `${local}@${domain}`;
}

/** Adresse plausible : une seule « @ », partie locale ≤ 64, domaine DNS avec point, 254 caractères au plus. */
const EMAIL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export const emailSchema = z
  .string({ error: 'Adresse e-mail obligatoire.' })
  .max(320, 'Adresse e-mail trop longue.')
  .transform(normalizeEmail)
  .refine((v) => v.length <= 254 && EMAIL_RE.test(v) && !v.includes('..'), 'Adresse e-mail invalide.');

export const DISPOSABLE_DOMAINS_FILE = join(SEED_DIR, 'disposable-domains.txt');
let disposable: Set<string> | null = null;

export function disposableDomains(): Set<string> {
  if (!disposable) {
    disposable = new Set(
      readFileSync(DISPOSABLE_DOMAINS_FILE, 'utf8')
        .split('\n')
        .map((l) => l.trim().toLowerCase())
        .filter((l) => l && !l.startsWith('#')),
    );
  }
  return disposable;
}

/** Vrai si le domaine de l'adresse (ou l'un de ses domaines parents) est un service d'adresses jetables. */
export function isDisposableEmail(email: string): boolean {
  const domain = normalizeEmail(email).split('@').pop() ?? '';
  const parts = domain.split('.');
  const list = disposableDomains();
  for (let i = 0; i < parts.length - 1; i++) {
    if (list.has(parts.slice(i).join('.'))) return true;
  }
  return false;
}

/**
 * Préfixe réseau d'une IP pour la limitation : IPv4 complète, IPv6 ramenée à son /64. Une IPv4 mappée
 * (« ::ffff:192.0.2.1 » ou « ::ffff:c000:201 ») est ramenée à l'IPv4 (sinon toutes les IPv4 partageraient le même
 * /64 « 0:0:0:0 ») ; l'identifiant de zone (« %eth0 ») est ignoré.
 */
export function ipPrefix(raw: string): string {
  const ip = raw.trim().toLowerCase().replace(/%.*$/, '');
  if (!ip.includes(':')) return ip;
  const dotted = /^(?:::|(?:0{1,4}:){5})ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(ip);
  if (dotted) return dotted[1]!;
  const hex = /^(?:::|(?:0{1,4}:){5})ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(ip);
  if (hex) {
    const a = parseInt(hex[1]!, 16);
    const b = parseInt(hex[2]!, 16);
    return `${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`;
  }
  // Développe « :: » puis garde les 4 premiers groupes.
  const [head = '', tail = ''] = ip.split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const groups = ip.includes('::') ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h;
  return `${groups
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, ''))
    .join(':')}::/64`;
}
