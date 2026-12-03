import type { AuditEntry, AuditEvent, AuthMethod, UserRole } from '@shared/types';
import i18n from '../i18n';
import adminFr from '../locales/fr/admin.json';
import { getFormatLocale } from './format';

/**
 * Libellés du journal de sécurité, des méthodes de connexion et des rôles : traduits (espace `admin`).
 * Les objets ci-dessous sont des « vues » dont chaque propriété est lue dans la langue courante.
 */
function translatedRecord<K extends string>(keys: readonly K[], translate: (k: K) => string): Record<K, string> {
  const out = {} as Record<K, string>;
  for (const k of keys) Object.defineProperty(out, k, { enumerable: true, get: () => translate(k) });
  return out;
}

/** Événements connus (exhaustif : vérifié par le compilateur via le fichier français). */
const EVENT_KEYS = Object.keys(adminFr.audit.events) as AuditEvent[];
const _exhaustive: Record<AuditEvent, string> = adminFr.audit.events;
void _exhaustive;

export const AUDIT_LABELS: Record<AuditEvent, string> = translatedRecord(EVENT_KEYS, (e) => i18n.t(`admin:audit.events.${e}`));

export const AUDIT_EVENTS = EVENT_KEYS;

/** Événements affichés en rouge (à surveiller). */
export const AUDIT_WARNING: ReadonlySet<AuditEvent> = new Set<AuditEvent>([
  'login_failure',
  'access_denied',
  'ai_quota_exceeded',
  'user_disabled',
  'user_deleted',
  'recovery_code_used',
  'signup_rejected',
]);

const METHOD_KEYS = Object.keys(adminFr.audit.methods) as AuthMethod[];
const _methods: Record<AuthMethod, string> = adminFr.audit.methods;
void _methods;
export const AUTH_METHOD_LABELS: Record<AuthMethod, string> = translatedRecord(METHOD_KEYS, (m) => i18n.t(`admin:audit.methods.${m}`));

export const ROLE_LABELS: Record<UserRole, string> = translatedRecord<UserRole>(['superadmin', 'admin', 'user'], (r) =>
  i18n.t(`admin:roles.${r}`),
);

/** Rôles soumis à la double authentification obligatoire (docs/LANCEMENT_PUBLIC.md). */
export const isAdminRole = (role: UserRole | null | undefined): boolean => role === 'admin' || role === 'superadmin';

const has = (obj: object, k: string): boolean => Object.prototype.hasOwnProperty.call(obj, k);

function detailLabel(key: string): string {
  return has(adminFr.audit.details, key) ? i18n.t(`admin:audit.details.${key as keyof typeof adminFr.audit.details}`) : key;
}

function settingLabel(key: string): string {
  return has(adminFr.audit.settings, key) ? i18n.t(`admin:audit.settings.${key as keyof typeof adminFr.audit.settings}`) : key;
}

/** Valeurs textuelles envoyées par le serveur (identifiants techniques) → libellés traduits. */
function valueLabel(key: string, v: string): string | null {
  const group = (adminFr.audit.values as Record<string, Record<string, string>>)[key];
  if (!group || !has(group, v)) return null;
  return i18n.t(`admin:audit.values.${key}.${v}` as 'admin:audit.values.method.password');
}

function detailValue(key: string, v: string | number | boolean | null): string {
  if (v === null) return '—';
  if (typeof v === 'boolean') return v ? i18n.t('admin:audit.yes') : i18n.t('admin:audit.no');
  if (typeof v === 'number') return key === 'invitation' || key === 'invite' ? String(v) : new Intl.NumberFormat(getFormatLocale()).format(v);
  if (key === 'method' && has(adminFr.audit.methods, v)) return AUTH_METHOD_LABELS[v as AuthMethod];
  if (key === 'until' && /^\d{4}-\d{2}-\d{2}T/.test(v)) {
    const d = new Date(v);
    if (!Number.isNaN(d.getTime())) return new Intl.DateTimeFormat(getFormatLocale(), { dateStyle: 'long' }).format(d);
  }
  // Réglages modifiés : liste de clés techniques (« signup_mode,quotas »).
  if (key === 'changed' && v.includes(',')) return v.split(',').map(settingLabel).join(', ');
  if (key === 'changed' && has(adminFr.audit.settings, v)) return settingLabel(v);
  if ((key === 'role' || key === 'from' || key === 'to') && has(adminFr.roles, v)) return ROLE_LABELS[v as UserRole];
  return valueLabel(key, v) ?? v;
}

/** Détails lisibles (texte brut, jamais interprété comme HTML). */
export function auditDetails(entry: Pick<AuditEntry, 'details'>): string {
  return Object.entries(entry.details ?? {})
    .map(([k, v]) => i18n.t('admin:audit.detail', { label: detailLabel(k), value: detailValue(k, v) }))
    .join(' · ');
}

export const auditLabel = (event: string): string =>
  has(adminFr.audit.events, event) ? AUDIT_LABELS[event as AuditEvent] : event;
