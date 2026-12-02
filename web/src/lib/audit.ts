import type { AuditEntry, AuditEvent, AuthMethod, UserRole } from '@shared/types';

/** Libellés français des événements du journal de sécurité (exhaustif : vérifié par le compilateur). */
export const AUDIT_LABELS: Record<AuditEvent, string> = {
  login_success: 'Connexion réussie',
  login_failure: 'Échec de connexion',
  logout: 'Déconnexion',
  password_changed: 'Mot de passe modifié',
  totp_enabled: 'Application d’authentification activée',
  totp_disabled: 'Application d’authentification désactivée',
  passkey_added: 'Passkey ajoutée',
  passkey_removed: 'Passkey supprimée',
  recovery_codes_regenerated: 'Codes de secours régénérés',
  recovery_code_used: 'Code de secours utilisé',
  session_revoked: 'Session révoquée',
  invitation_created: 'Invitation créée',
  invitation_revoked: 'Invitation révoquée',
  invitation_accepted: 'Invitation acceptée',
  user_disabled: 'Compte désactivé',
  user_enabled: 'Compte réactivé',
  user_role_changed: 'Rôle modifié',
  user_reset: 'Réinitialisation du compte',
  user_deleted: 'Compte supprimé',
  ai_limit_changed: 'Quota IA modifié',
  ai_quota_exceeded: 'Quota IA atteint',
  access_denied: 'Accès refusé (Cloudflare Access)',
  account_exported: 'Données exportées',
  signup: 'Inscription',
  signup_rejected: 'Inscription refusée',
  email_verified: 'Adresse e-mail vérifiée',
  email_change_requested: 'Changement d’adresse e-mail demandé',
  email_changed: 'Adresse e-mail modifiée',
  password_reset_requested: 'Réinitialisation du mot de passe demandée',
  consent_accepted: 'Conditions acceptées',
  supporter_changed: 'Statut « Soutien » modifié',
  platform_settings_changed: 'Réglages de la plateforme modifiés',
  invite_code_created: 'Code d’invitation créé',
  invite_code_revoked: 'Code d’invitation supprimé',
  account_purged: 'Compte non vérifié supprimé',
};

export const AUDIT_EVENTS = Object.keys(AUDIT_LABELS) as AuditEvent[];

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

export const AUTH_METHOD_LABELS: Record<AuthMethod, string> = {
  passkey: 'Passkey',
  password_totp: 'Mot de passe + code',
  password_recovery: 'Mot de passe + code de secours',
  invitation: 'Invitation',
  reset: 'Réinitialisation',
  password: 'Mot de passe',
  signup: 'Inscription',
};

export const ROLE_LABELS: Record<UserRole, string> = {
  superadmin: 'Super administrateur',
  admin: 'Administrateur',
  user: 'Utilisateur',
};

/** Rôles soumis à la double authentification obligatoire (docs/LANCEMENT_PUBLIC.md). */
export const isAdminRole = (role: UserRole | null | undefined): boolean => role === 'admin' || role === 'superadmin';

const DETAIL_LABELS: Record<string, string> = {
  method: 'Méthode',
  reason: 'Motif',
  role: 'Rôle',
  from: 'Avant',
  to: 'Après',
  name: 'Nom',
  limit: 'Limite',
  remove_2fa: '2FA retirée',
  email: 'E-mail',
  target: 'Compte',
  count: 'Nombre',
  invitation: 'Invitation n°',
  hours: 'Durée (h)',
  via: 'Origine',
  claims: 'Reprise du compte initial',
  sessions_revoked: 'Sessions fermées',
  step: 'Étape',
  changed: 'Modifié',
  by: 'Par',
  months: 'Mois',
  until: 'Jusqu’au',
  version: 'Version',
  uses: 'Utilisations',
  days: 'Durée (jours)',
  // Phase 10
  mode: 'Mode d’inscription',
  invite: 'Code d’invitation',
  passkey_only: 'Passkey seule',
  signup_mode: 'Mode d’inscription',
  ai_enabled: 'IA activée',
  ai_free_enabled: 'IA gratuite activée',
  budget_chf: 'Budget IA (CHF)',
  feature: 'Fonction',
  verified: 'Vérifiée',
};

/** Valeurs textuelles envoyées par le serveur (identifiants techniques) → libellés français. */
const SIGNUP_MODE_LABELS: Record<string, string> = { open: 'libre', invite_only: 'sur invitation' };
const VALUE_LABELS: Record<string, Record<string, string>> = {
  method: { password: 'Mot de passe', reauth: 'Confirmation d’identité' },
  reason: {
    missing: 'jeton Access absent',
    invalid: 'jeton Access invalide',
    email_mismatch: 'e-mail Access différent',
    email_taken: 'adresse déjà utilisée',
    username_taken: 'nom d’utilisateur déjà pris',
    unique: 'compte déjà existant',
    email_unverified: 'adresse jamais vérifiée',
  },
  via: { cli: 'ligne de commande', email: 'e-mail' },
  mode: SIGNUP_MODE_LABELS,
  signup_mode: SIGNUP_MODE_LABELS,
  feature: { photo: 'analyse photo', program: 'programme IA' },
  step: { created: 'lien créé', accepted: 'lien utilisé' },
  changed: { password: 'mot de passe', none: 'aucun changement', aucun: 'aucun changement' },
  by: { self: 'l’utilisateur', admin: 'un administrateur' },
  to: { active: 'actif', disabled: 'désactivé', pending: 'en attente' },
};

/** Réglages de la plateforme (événement `platform_settings_changed`). */
const SETTING_LABELS: Record<string, string> = {
  signup_mode: 'mode d’inscription',
  ai_enabled: 'IA',
  ai_free_enabled: 'IA gratuite',
  ai_monthly_budget_chf: 'budget IA',
  quotas: 'quotas IA',
  donation_links: 'liens de dons',
};

function detailValue(key: string, v: string | number | boolean | null): string {
  if (v === null) return '—';
  if (typeof v === 'boolean') return v ? 'oui' : 'non';
  if (typeof v === 'number') return key === 'invitation' || key === 'invite' ? String(v) : new Intl.NumberFormat('fr-CH').format(v);
  if (key === 'method' && v in AUTH_METHOD_LABELS) return AUTH_METHOD_LABELS[v as AuthMethod];
  if (key === 'until' && /^\d{4}-\d{2}-\d{2}T/.test(v)) {
    const d = new Date(v);
    if (!Number.isNaN(d.getTime())) return new Intl.DateTimeFormat('fr-CH', { dateStyle: 'long' }).format(d);
  }
  // Réglages modifiés : liste de clés techniques (« signup_mode,quotas »).
  if (key === 'changed' && v.includes(',')) return v.split(',').map((k) => SETTING_LABELS[k] ?? k).join(', ');
  if (key === 'changed' && v in SETTING_LABELS) return SETTING_LABELS[v]!;
  if ((key === 'role' || key === 'from' || key === 'to') && v in ROLE_LABELS) return ROLE_LABELS[v as UserRole];
  return VALUE_LABELS[key]?.[v] ?? v;
}

/** Détails lisibles (texte brut, jamais interprété comme HTML). */
export function auditDetails(entry: Pick<AuditEntry, 'details'>): string {
  return Object.entries(entry.details ?? {})
    .map(([k, v]) => `${DETAIL_LABELS[k] ?? k} : ${detailValue(k, v)}`)
    .join(' · ');
}

export const auditLabel = (event: string): string =>
  (AUDIT_LABELS as Record<string, string | undefined>)[event] ?? event;
