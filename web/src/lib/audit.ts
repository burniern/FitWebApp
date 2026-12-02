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
  ai_quota_exceeded: 'Quota IA quotidien atteint',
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
};

/** Valeurs textuelles envoyées par le serveur (identifiants techniques) → libellés français. */
const VALUE_LABELS: Record<string, Record<string, string>> = {
  method: { password: 'Mot de passe', reauth: 'Confirmation d’identité' },
  reason: { missing: 'jeton Access absent', invalid: 'jeton Access invalide', email_mismatch: 'e-mail Access différent' },
  via: { cli: 'ligne de commande' },
  step: { created: 'lien créé', accepted: 'lien utilisé' },
  changed: { password: 'mot de passe', none: 'aucun changement' },
  by: { self: 'l’utilisateur', admin: 'un administrateur' },
  to: { active: 'actif', disabled: 'désactivé', pending: 'en attente' },
};

function detailValue(key: string, v: string | number | boolean | null): string {
  if (v === null) return '—';
  if (typeof v === 'boolean') return v ? 'oui' : 'non';
  if (typeof v === 'number') return key === 'invitation' ? String(v) : new Intl.NumberFormat('fr-CH').format(v);
  if (key === 'method' && v in AUTH_METHOD_LABELS) return AUTH_METHOD_LABELS[v as AuthMethod];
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
