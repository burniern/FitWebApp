/**
 * Contrat d'API FitWebApp — source de vérité partagée entre server/ et web/.
 * Unités : g, kg, ml, cm, kcal. Dates jour : 'YYYY-MM-DD'. Horodatages : ISO 8601 UTC.
 * Aucun import externe autorisé dans ce fichier.
 */

// ───────────────────────── Généralités ─────────────────────────

export type ISODate = string; // 'YYYY-MM-DD'
export type ISODateTime = string; // ISO 8601

export type ErrorCode =
  | 'UNAUTHORIZED'
  | 'VALIDATION'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'RATE_LIMITED'
  | 'AI_DISABLED'
  | 'AI_QUOTA'
  | 'AI_UNRECOGNIZED'
  | 'AI_ERROR'
  | 'UPSTREAM_UNAVAILABLE'
  | 'PUSH_DISABLED'
  | 'CSRF' // 403 : en-tête X-FW-Requested-With absent ou origine refusée
  | 'ACCESS_DENIED' // 403 : JWT Cloudflare Access absent/invalide ou e-mail non lié
  | 'REAUTH_REQUIRED' // 403 : action sensible, réauthentification récente requise
  | 'FORBIDDEN' // 403 : session restreinte (2FA à configurer)
  | 'CONSENT_REQUIRED' // 403 : CGU / consentement santé (legal_version courante) à accepter (phase 10)
  | 'INTERNAL';

/**
 * Réponse d'erreur. `code` : catégorie stable ; `message` : texte français de référence ; `key` (phase 14) : clé stable
 * du message (catalogue `server/src/services/errorMessages.ts`), traduite par le client dans l'espace de noms
 * `server` (`errors.<key>`) avec `params` (`{{nom}}`). Repli côté client : clé → code (`codes.<code>`, hors
 * français) → `message`.
 */
export interface ApiError {
  error: {
    code: ErrorCode;
    message: string;
    key?: string;
    params?: Record<string, string | number>;
    details?: unknown;
  };
}

export interface HealthResponse {
  ok: true;
  version: string;
  aiEnabled: boolean;
  exerciseImages: { total: number; downloaded: number; status: 'idle' | 'running' | 'done' | 'error' };
}

/**
 * GET /api/health/ready (public, sans authentification) : état de préparation pour la supervision (Uptime Kuma,
 * Healthchecks.io). 200 si aucune vérification n'est en échec, sinon 503. États seulement : aucun chemin, aucune
 * taille, aucune date (les détails sont réservés au super admin). Voir docs/SUPERVISION.md.
 * - database : base lisible ; migrations : toutes appliquées ; disk : espace libre du volume de données ;
 * - backup : copie locale quotidienne récente ; replication : Litestream (« disabled » s'il n'est pas utilisé).
 */
export type ReadinessCheckKey = 'database' | 'migrations' | 'disk' | 'backup' | 'replication';
export type ReadinessStatus = 'ok' | 'warn' | 'fail' | 'disabled';
export interface ReadinessResponse {
  ok: boolean;
  /** ok : tout va bien ; degraded : au moins un avertissement ; fail : au moins un échec. */
  status: 'ok' | 'degraded' | 'fail';
  checks: Record<ReadinessCheckKey, ReadinessStatus>;
}

// ───────────────────────── Auth ─────────────────────────

/* Voir docs/SECURITE.md. Toutes les routes non sûres exigent l'en-tête `X-FW-Requested-With: fitwebapp`. */

export type UserRole = 'superadmin' | 'admin' | 'user';
export type UserStatus = 'pending' | 'active' | 'disabled';
export type AuthMethod =
  | 'passkey'
  | 'password_totp'
  | 'password_recovery'
  | 'invitation'
  | 'reset'
  | 'password' // phase 10 : mot de passe seul (compte « user » sans 2FA, facultative)
  | 'signup'; // phase 10 : session ouverte par l'inscription

export interface AuthUser {
  id: number;
  username: string;
  display_name: string;
  role: UserRole;
  has_password: boolean;
  totp_enabled: boolean;
  passkey_count: number;
  recovery_codes_left: number;
  created_at: ISODateTime;
  email: string | null; // phase 10 : e-mail (obligatoire pour les comptes créés par inscription libre)
  email_verified: boolean;
  supporter_until: ISODateTime | null; // statut « Soutien » (remerciement discrétionnaire)
}

/** GET /api/auth/me (et réponse des connexions réussies). */
export interface MeResponse {
  authenticated: true;
  user: AuthUser;
  onboarded: boolean; // profil nutritionnel rempli
  /** Session restreinte : l'utilisateur doit d'abord configurer une 2FA (passkey ou TOTP). */
  needs_2fa_setup: boolean;
  /** Réauthentification valable jusqu'à (mode sensible), null si aucune. */
  reauth_until: ISODateTime | null;
  /** @deprecated remplacé par `ai_features` (phase 10) ; conservé pour compatibilité. */
  ai: { daily_limit: number; used_today: number; enabled: boolean };
  /** Capacité IA de CET utilisateur, par fonction (phase 10). Aucun parcours ne dépend de l'IA. */
  ai_features: Record<AiFeature, AiFeatureStatus>;
  /** L'utilisateur doit vérifier son e-mail (accès limité tant que non vérifié : voir LANCEMENT_PUBLIC.md). */
  needs_email_verification: boolean;
  /** Consentements requis manquants (version des documents acceptés). */
  needs_consent: boolean;
  /** Préférences d'affichage (phase 12). */
  preferences: UserPreferences;
}

/** POST /api/auth/login */
export interface LoginRequest {
  username: string;
  password: string;
}
/** Réponse : session ouverte, ou étape TOTP requise (ticket opaque, 5 min). */
export type LoginResponse = { status: 'ok'; me: MeResponse } | { status: 'totp_required'; ticket: string };
/** POST /api/auth/login/totp — `code` TOTP à 6 chiffres OU `recovery_code` (XXXX-XXXX). */
export interface LoginTotpRequest {
  ticket: string;
  code?: string;
  recovery_code?: string;
}

/* Passkeys : les options/réponses WebAuthn sont les JSON de @simplewebauthn (types opaques ici). */
export type WebAuthnJSON = Record<string, unknown>;
/** POST /api/auth/passkey/login/options → { options, flow } ; POST /api/auth/passkey/login/verify { flow, response } → MeResponse */
export interface PasskeyOptionsResponse {
  options: WebAuthnJSON;
  flow: string; // identifiant du défi à renvoyer
}
export interface PasskeyVerifyRequest {
  flow: string;
  response: WebAuthnJSON;
  name?: string; // à l'enregistrement : nom donné à la passkey (« iPhone de Nicolas »)
}

export interface PasskeyInfo {
  id: string;
  name: string;
  created_at: ISODateTime;
  last_used_at: ISODateTime | null;
  backed_up: boolean; // synchronisée (trousseau iCloud)
}

/** POST /api/account/totp/setup → secret + URI otpauth (QR généré côté client). */
export interface TotpSetupResponse {
  secret: string; // base32
  otpauth_uri: string;
}
/** POST /api/account/totp/enable { code } → { recovery_codes } si c'est la 1re 2FA. */
export interface RecoveryCodesResponse {
  recovery_codes: string[]; // affichés une seule fois
}

export interface SessionInfo {
  id: string; // identifiant public (pas le jeton)
  current: boolean;
  created_at: ISODateTime;
  last_seen_at: ISODateTime;
  ip: string | null;
  user_agent: string | null;
  auth_method: AuthMethod;
}

export type AuditEvent =
  | 'login_success'
  | 'login_failure'
  | 'logout'
  | 'password_changed'
  | 'totp_enabled'
  | 'totp_disabled'
  | 'passkey_added'
  | 'passkey_removed'
  | 'recovery_codes_regenerated'
  | 'recovery_code_used'
  | 'session_revoked'
  | 'invitation_created'
  | 'invitation_revoked'
  | 'invitation_accepted'
  | 'user_disabled'
  | 'user_enabled'
  | 'user_role_changed'
  | 'user_reset'
  | 'user_deleted'
  | 'ai_limit_changed'
  | 'ai_quota_exceeded'
  | 'access_denied'
  | 'account_exported'
  // Phase 10
  | 'signup'
  | 'signup_rejected' // e-mail ou nom déjà pris (anti-énumération), domaine jetable, limite
  | 'email_verified'
  | 'email_change_requested'
  | 'email_changed'
  | 'password_reset_requested'
  | 'consent_accepted'
  | 'supporter_changed'
  | 'platform_settings_changed'
  | 'invite_code_created'
  | 'invite_code_revoked'
  | 'account_purged' // compte jamais vérifié supprimé après 7 jours
  // Phase 15 (dons)
  | 'donation_recorded' // don enregistré (saisie manuelle ou webhook Stripe)
  | 'donation_linked' // don non rattaché rattaché à un compte par le super admin
  | 'donation_cancelled' // don annulé par le super admin (ne compte plus pour le statut)
  | 'donation_refunded' // remboursement Stripe reçu
  // Phase 22 (partage avec un coach / un proche ; jamais le nom du destinataire ni les données)
  | 'share_created'
  | 'share_revoked'
  // Phase 21 (santé et données)
  | 'shortcut_token_created' // jeton des Raccourcis iPhone créé
  | 'shortcut_token_revoked'
  | 'shortcut_used' // appel d'un Raccourci (portée, autorisé ou non ; jamais la valeur)
  | 'data_imported'; // import CSV / JSON / MyFitnessPal / Apple Santé

export interface AuditEntry {
  id: number;
  at: ISODateTime;
  event: AuditEvent;
  user_id: number | null; // compte concerné
  actor_id: number | null; // auteur (admin) si différent
  username: string | null;
  actor_username: string | null; // nom de l'auteur (null si aucun ou compte supprimé)
  ip: string | null;
  details: Record<string, string | number | boolean | null>;
}

/** GET /api/invitations/:token (public, appelé depuis la page d'invitation) */
export interface InvitationPreview {
  valid: boolean;
  role: UserRole;
  suggested_name: string | null;
  claims_existing_data: boolean; // invitation d'amorçage d'une installation existante
  expires_at: ISODateTime;
}
/** POST /api/invitations/accept */
export interface AcceptInvitationRequest {
  token: string;
  username: string;
  display_name: string;
  password?: string; // absent si l'utilisateur choisit une passkey seule
  locale?: string; // ex. 'fr-CH' (phase 12) : langue et pays initiaux du compte créé
  timezone?: string; // fuseau IANA du navigateur (phase 12), ignoré s'il est inconnu
  theme?: ThemePreference; // thème choisi avant l'acceptation (phase 13)
  comfort?: boolean; // mode « grand confort » choisi avant l'acceptation (phase 13)
}

/* ── Formes complémentaires (figées d'après l'interface, phase 7) ── */
/** POST /api/auth/reauth — mot de passe + (code TOTP ou code de secours) ; comptes sans TOTP : mot de passe seul refusé. → MeResponse */
export interface ReauthPasswordRequest {
  password: string;
  code?: string;
  recovery_code?: string;
}
/** POST /api/auth/reauth/passkey/verify : PasskeyVerifyRequest → MeResponse */
/** PUT /api/account { display_name } → AuthUser */
export interface AccountUpdate {
  display_name: string;
}
/** POST /api/account/password (réauth requise) — current_password exigé s'il en existe un ; révoque les autres sessions. → 204 */
export interface PasswordChangeRequest {
  current_password?: string;
  new_password: string;
}
/** PATCH /api/account/passkeys/:id { name } → PasskeyInfo */
export interface PasskeyRename {
  name: string;
}
/** POST /api/account/passkeys/verify → la passkey créée + codes de secours si c'était la 1re méthode 2FA. */
export interface PasskeyRegisteredResponse {
  passkey: PasskeyInfo;
  recovery_codes?: string[];
}
/** GET /api/reset/:token (public) */
export interface ResetPreview {
  valid: boolean;
  username?: string;
  display_name?: string;
  remove_2fa?: boolean;
  expires_at?: ISODateTime;
}
/**
 * POST /api/reset/accept { token, password? }
 * - lien avec retrait de la 2FA (`remove_2fa`) : `password` facultatif (passkey seule possible) → MeResponse
 *   (session restreinte : nouvelle 2FA à configurer) ;
 * - lien sans retrait de la 2FA : `password` **obligatoire**, sessions révoquées, **aucune session ouverte** →
 *   `{ status: 'password_reset' }` ; l'utilisateur se connecte ensuite normalement (mot de passe + 2FA existante).
 */
export interface ResetAcceptRequest {
  token: string;
  password?: string;
}
export type ResetAcceptResponse = MeResponse | { status: 'password_reset' };
/** GET /api/admin/audit?event=&user_id=&before=<id>&limit=50 → AuditEntry[] (récents d'abord). GET /api/account/audit idem pour soi. */
/** POST /api/invitations/accept → MeResponse (session restreinte : 2FA à configurer). DELETE /api/account : sans corps, réauth requise → 204. */

/* ── Administration (rôle admin + réauthentification récente) ── */
export interface AdminUser extends AuthUser {
  status: UserStatus;
  last_login_at: ISODateTime | null;
  ai_daily_limit: number | null; // null = valeur par défaut
  ai_used_today: number;
  access_email: string | null;
}
export interface CreateInvitationRequest {
  role: UserRole;
  suggested_name?: string | null;
  access_email?: string | null;
  expires_in_hours?: number; // 1..168, défaut 24
}
export interface InvitationInfo {
  id: number;
  role: UserRole;
  suggested_name: string | null;
  created_at: ISODateTime;
  expires_at: ISODateTime;
  used_at: ISODateTime | null;
  revoked: boolean;
  url?: string; // uniquement dans la réponse de création (jeton non conservé en clair)
}
export interface AdminUserUpdate {
  status?: 'active' | 'disabled';
  role?: UserRole;
  ai_daily_limit?: number | null;
  access_email?: string | null;
}
/** POST /api/admin/users/:id/reset { remove_2fa } → lien de réinitialisation à usage unique (24 h). */
export interface ResetLinkResponse {
  url: string;
  expires_at: ISODateTime;
}

// ───────────────────────── Profil ─────────────────────────

export type Sex = 'male' | 'female';
export type ActivityLevel = 'sedentary' | 'light' | 'moderate' | 'active' | 'very_active';
export type Goal = 'lose' | 'maintain' | 'gain';
export type TargetsMode = 'auto' | 'manual';

export interface NutritionTargets {
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g: number;
  water_ml: number;
}

export interface ProfileInput {
  sex: Sex;
  birth_date: ISODate;
  height_cm: number;
  weight_kg: number; // enregistré aussi comme pesée du jour si fourni
  activity_level: ActivityLevel;
  goal: Goal;
  weekly_rate_kg: number; // 0 si maintien ; 0.25 à 1 (perte), 0.1 à 0.5 (prise)
  targets_mode: TargetsMode;
  targets?: NutritionTargets; // obligatoire si targets_mode = 'manual'
}

export interface Profile extends Omit<ProfileInput, 'targets'> {
  age: number;
  bmr: number;
  tdee: number;
  targets: NutritionTargets; // objectifs effectifs (auto ou manuels)
  computed_targets: NutritionTargets; // ce que donnerait le calcul automatique
  onboarded: boolean;
  updated_at: ISODateTime;
}

// ───── Objectifs différents les jours d'entraînement et de repos (cyclage, phase 18, shared/cycling.ts) ─────

export type DayType = 'training' | 'rest';
/** 'preset' : écart simple (≈ +10 % / −10 %) ; 'custom' : écart saisi en kcal entre un jour d'entraînement et un jour de repos. */
export type CyclingGapMode = 'preset' | 'custom';
/** 'carbs' : l'écart porte surtout sur les glucides ; 'proportional' : glucides et lipides au prorata. Protéines stables. */
export type CyclingSplit = 'carbs' | 'proportional';
/** Nombre de jours d'entraînement par semaine : celui du programme suivi (repli sur la saisie) ou celui saisi. */
export type TrainingDaysSource = 'program' | 'manual';

export interface CyclingSettings {
  enabled: boolean;
  gap_mode: CyclingGapMode;
  /** Écart personnalisé (kcal) entre jour d'entraînement et jour de repos, 0–1500 (utilisé si gap_mode = 'custom'). */
  gap_kcal: number;
  split: CyclingSplit;
  training_days_source: TrainingDaysSource;
  /** Jours d'entraînement par semaine saisis (1–6). */
  training_days_per_week: number;
}

/** Objectifs des deux types de jours ; la moyenne hebdomadaire reste égale à l'objectif de base (à 1 kcal près). */
export interface CyclingPlan {
  base: NutritionTargets;
  training: NutritionTargets;
  rest: NutritionTargets;
  training_days_per_week: number;
  /** Écart effectivement appliqué (kcal), après les bornes de sécurité. */
  gap_kcal: number;
  weekly_average_kcal: number;
  /** Vrai si l'écart demandé a été réduit par une borne de sécurité (plancher d'énergie ou de glucides). */
  limited: boolean;
}

/** GET/PUT /api/cycling */
export interface CyclingResponse {
  settings: CyclingSettings;
  /** Jours par semaine du programme suivi (null sans programme actif). */
  program_days_per_week: number | null;
  /** Plan calculé (null sans profil). Calculé même désactivé, pour l'aperçu. */
  plan: CyclingPlan | null;
}

/** D'où vient le type d'un jour : choix manuel, séance faite ou en cours, séance prévue, ou aucun signal (repos). */
export type DayTypeSource = 'manual' | 'workout' | 'planned' | 'none';

/** Type d'un jour et objectifs appliqués (GET /api/cycling/days?from=&to=, tableau de bord). */
export interface DayPlan {
  date: ISODate;
  type: DayType;
  source: DayTypeSource;
  /** Type détecté sans tenir compte du choix manuel. */
  detected: DayType;
  /** Cyclage activé : `targets` dépend du type du jour ; sinon objectifs de base. */
  cycling: boolean;
  targets: NutritionTargets | null;
}

/** PUT /api/cycling/day : type choisi pour un jour (prioritaire sur la détection) ; 'auto' revient à la détection. */
export interface DayTypeInput {
  date: ISODate;
  type: DayType | 'auto';
}

/** GET /api/profile → Profile | null (null tant que l'onboarding n'est pas fait). */
export type ProfileResponse = { profile: Profile | null };

/** POST /api/profile/preview (body ProfileInput sans targets) → calcul sans sauvegarde. */
export interface ProfilePreview {
  age: number;
  bmr: number;
  tdee: number;
  targets: NutritionTargets;
  warnings: string[]; // ex. « Rythme de perte élevé… »
}

// ───────────────────────── Corps ─────────────────────────

export interface WeightEntry {
  id: number;
  date: ISODate;
  weight_kg: number;
  note: string | null;
}
export interface WeightInput {
  date: ISODate;
  weight_kg: number;
  note?: string | null;
} // upsert par date
/** GET /api/weights?from=&to= → WeightEntry[] (tableau nu, tri par date croissante). */

export interface Measurement {
  id: number;
  date: ISODate;
  waist_cm: number | null;
  hips_cm: number | null;
  chest_cm: number | null;
  arm_cm: number | null;
  thigh_cm: number | null;
  neck_cm: number | null;
  body_fat_pct: number | null;
}
export type MeasurementInput = Omit<Measurement, 'id'>; // upsert par date
/** GET /api/measurements?from=&to= → Measurement[] (tableau nu, tri par date croissante). */

// ───────────────────────── Nutriments ─────────────────────────

/** Nutriments principaux, toujours pour 100 g dans un aliment, pour la quantité dans une entrée. */
export interface Macros {
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g: number | null;
  sugars_g: number | null;
  sat_fat_g: number | null;
  salt_g: number | null;
}

/**
 * Micronutriments (clé → valeur). Unité fixe par clé, voir MICRONUTRIENTS.
 * Valeurs absentes = inconnues.
 */
export type Micros = Partial<Record<MicroKey, number>>;

export type MicroKey =
  | 'cholesterol_mg'
  | 'sodium_mg'
  | 'potassium_mg'
  | 'calcium_mg'
  | 'magnesium_mg'
  | 'phosphorus_mg'
  | 'iron_mg'
  | 'zinc_mg'
  | 'iodine_ug'
  | 'vit_a_ug'
  | 'vit_b1_mg'
  | 'vit_b2_mg'
  | 'vit_b6_mg'
  | 'vit_b12_ug'
  | 'niacin_mg'
  | 'folate_ug'
  | 'pantothenic_mg'
  | 'vit_c_mg'
  | 'vit_d_ug'
  | 'vit_e_mg'
  | 'alcohol_g'
  | 'water_g';

export const MICRONUTRIENTS: ReadonlyArray<{ key: MicroKey; label: string; unit: 'g' | 'mg' | 'µg' }> = [
  { key: 'cholesterol_mg', label: 'Cholestérol', unit: 'mg' },
  { key: 'sodium_mg', label: 'Sodium', unit: 'mg' },
  { key: 'potassium_mg', label: 'Potassium', unit: 'mg' },
  { key: 'calcium_mg', label: 'Calcium', unit: 'mg' },
  { key: 'magnesium_mg', label: 'Magnésium', unit: 'mg' },
  { key: 'phosphorus_mg', label: 'Phosphore', unit: 'mg' },
  { key: 'iron_mg', label: 'Fer', unit: 'mg' },
  { key: 'zinc_mg', label: 'Zinc', unit: 'mg' },
  { key: 'iodine_ug', label: 'Iode', unit: 'µg' },
  { key: 'vit_a_ug', label: 'Vitamine A', unit: 'µg' },
  { key: 'vit_b1_mg', label: 'Vitamine B1', unit: 'mg' },
  { key: 'vit_b2_mg', label: 'Vitamine B2', unit: 'mg' },
  { key: 'vit_b6_mg', label: 'Vitamine B6', unit: 'mg' },
  { key: 'vit_b12_ug', label: 'Vitamine B12', unit: 'µg' },
  { key: 'niacin_mg', label: 'Niacine (B3)', unit: 'mg' },
  { key: 'folate_ug', label: 'Folates (B9)', unit: 'µg' },
  { key: 'pantothenic_mg', label: 'Acide pantothénique (B5)', unit: 'mg' },
  { key: 'vit_c_mg', label: 'Vitamine C', unit: 'mg' },
  { key: 'vit_d_ug', label: 'Vitamine D', unit: 'µg' },
  { key: 'vit_e_mg', label: 'Vitamine E', unit: 'mg' },
  { key: 'alcohol_g', label: 'Alcool', unit: 'g' },
  { key: 'water_g', label: 'Eau (dans les aliments)', unit: 'g' },
];

// ───────────────────────── Aliments ─────────────────────────

/** Phase 19 : `ciqual` = table Ciqual 2025 de l'ANSES (plats composés et pâtisseries, catalogue partagé). */
export type FoodSource = 'swiss' | 'off' | 'ciqual' | 'custom' | 'recipe' | 'ai';
/** Origine documentée d'une portion du catalogue : 'menuch' = médiane menuCH (Bulletin nutritionnel suisse 2021, OSAV). */
export type ServingSource = 'menuch';

export interface Food extends Macros {
  id: number;
  source: FoodSource;
  source_id: string | null;
  barcode: string | null;
  name: string;
  brand: string | null;
  category: string | null;
  serving_g: number | null; // taille d'une portion, si connue
  serving_label: string | null; // ex. « 1 tranche (30 g) »
  micros: Micros;
  favorite: boolean;
  /** Phase 19 : plat composé (« Restaurant / plats ») — Ciqual, catégorie « Plats » de la base suisse. */
  dish: boolean;
  /** Phase 19 : source officielle de `serving_g` pour un aliment du catalogue (sinon null). */
  serving_source: ServingSource | null;
}

export type FoodInput = Omit<Food, 'id' | 'source' | 'source_id' | 'favorite' | 'dish' | 'serving_source'> & { favorite?: boolean };

export interface FoodSearchResponse {
  items: Food[]; // résultats locaux (base suisse, cache OFF, perso, recettes) puis OFF en ligne, dédoublonnés
  offline: boolean; // true si Open Food Facts n'a pas pu être interrogé
}

/** GET /api/foods/barcode/:code → 200 Food | 404 NOT_FOUND | 503 UPSTREAM_UNAVAILABLE */
export type BarcodeResponse = Food;

// ───────────────────────── Journal ─────────────────────────

export type Meal = 'breakfast' | 'lunch' | 'dinner' | 'snack';
/** Prise supplémentaire définie dans les préférences (`custom_1`, `custom_2`…). */
export type CustomMealKey = `custom_${number}`;
/**
 * Clé de repas du journal (phase 13) : repas standard ou prise supplémentaire. Le serveur n'accepte une clé
 * `custom_<n>` que si elle figure dans les préférences de l'utilisateur (`UserPreferences.meals`), sinon 400.
 */
export type MealKey = Meal | CustomMealKey;
/** Noms de repas suisses (choix de l'utilisateur, 2026-12-02) : dîner = midi, souper = soir. Les clés restent inchangées. */
export const MEALS: ReadonlyArray<{ key: Meal; label: string }> = [
  { key: 'breakfast', label: 'Petit-déjeuner' },
  { key: 'lunch', label: 'Dîner' },
  { key: 'dinner', label: 'Souper' },
  { key: 'snack', label: 'Collations' },
];

export type EntryOrigin = 'search' | 'barcode' | 'photo' | 'manual' | 'favorite' | 'recipe' | 'quick';

/** Élément d'un repas favori / d'une recette / d'une analyse photo. Nutriments POUR 100 G. */
export interface MealItem {
  food_id: number | null;
  name: string;
  quantity_g: number;
  per100: Macros & { micros?: Micros };
}

export interface DiaryEntry extends Macros {
  id: number;
  date: ISODate;
  meal: MealKey;
  food_id: number | null;
  name: string;
  quantity_g: number;
  micros: Micros; // pour la quantité
  per100: Macros & { micros?: Micros };
  origin: EntryOrigin;
  created_at: ISODateTime;
}

/** Création : soit food_id (+ quantity_g), soit name + per100 (+ quantity_g). Le serveur calcule les valeurs. */
export interface DiaryEntryInput {
  date: ISODate;
  meal: MealKey;
  quantity_g: number;
  food_id?: number | null;
  name?: string;
  per100?: Macros & { micros?: Micros };
  origin: EntryOrigin;
}
export interface DiaryEntryUpdate {
  meal?: MealKey;
  quantity_g?: number;
  date?: ISODate;
}

export interface WaterEntry {
  id: number;
  date: ISODate;
  ml: number;
  created_at: ISODateTime;
}

export interface DayTotals extends Macros {
  micros: Micros;
  water_ml: number;
}

export interface DiaryDay {
  date: ISODate;
  entries: DiaryEntry[]; // triées par repas puis création
  water: WaterEntry[];
  totals: DayTotals;
  /** Totaux par repas : les 4 repas standard toujours, plus chaque prise supplémentaire des préférences ou ayant des entrées. */
  byMeal: MealTotals;
  targets: NutritionTargets | null;
}

/** Totaux par repas (repas standard toujours présents ; prises supplémentaires selon les préférences / entrées). */
export type MealTotals = Record<Meal, Macros> & Partial<Record<CustomMealKey, Macros>>;

export interface DiarySummaryDay {
  date: ISODate;
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  water_ml: number;
}

export interface MealFavorite {
  id: number;
  name: string;
  meal: MealKey | null;
  items: MealItem[];
  totals: Macros;
  created_at: ISODateTime;
}
export interface MealFavoriteInput {
  name: string;
  meal?: MealKey | null;
  items: MealItem[];
}

export interface Recipe {
  id: number;
  name: string;
  servings: number;
  notes: string | null;
  items: MealItem[];
  total_g: number;
  per_serving: Macros & { quantity_g: number };
  per100: Macros;
  food_id: number; // aliment 'recipe' associé (recherchable, 1 portion = serving_g)
  created_at: ISODateTime;
  updated_at: ISODateTime;
}
export interface RecipeInput {
  name: string;
  servings: number;
  notes?: string | null;
  items: MealItem[];
}

// ───────────────────────── IA ─────────────────────────

export interface PhotoAnalysisItem {
  name: string; // en français
  quantity_g: number; // estimation
  per100: Macros; // valeurs pour 100 g
  confidence: 'low' | 'medium' | 'high';
  /** Phase 19 : aliment du catalogue ou personnel retenu par la mémoire des corrections (sinon null). */
  food_id?: number | null;
  /** Phase 19 : correction appliquée d'après les habitudes de l'utilisateur (valeurs d'origine de l'IA pour l'annuler). */
  memory?: PhotoMemoryApplied | null;
}

/** Correction mémorisée appliquée à un aliment de l'analyse photo (« corrigé d'après vos habitudes »). */
export interface PhotoMemoryApplied {
  /** Proposition d'origine de l'IA (pour « Annuler »). */
  original: { name: string; quantity_g: number; per100: Macros };
  /** L'aliment a été remplacé (sinon seule la quantité a été ajustée). */
  replaced: boolean;
  /** Facteur de quantité appliqué (1 = inchangée). */
  quantity_factor: number;
}
export interface PhotoAnalysis {
  items: PhotoAnalysisItem[];
  description: string; // description courte du plat
  notes: string | null; // remarques (incertitudes…)
}

export interface ProgramGenerateRequest {
  days_per_week: number; // 2..6
  session_minutes: number; // 30..120
  level: ExerciseLevel;
  goal: TrainingGoal;
  equipment: 'full_gym' | 'home_dumbbells' | 'bodyweight';
  notes?: string; // contraintes libres (blessures, préférences)
}

// ───────────────────────── Exercices ─────────────────────────

export type ExerciseLevel = 'beginner' | 'intermediate' | 'expert';
export type TrainingGoal = 'strength' | 'hypertrophy' | 'fat_loss' | 'general';

export interface Exercise {
  id: string;
  name: string; // nom affiché dans la langue de l'utilisateur (phase 14 : fr/de/it traduits, en = nom d'origine)
  name_en: string;
  category: string; // clé (strength, stretching, cardio…)
  level: ExerciseLevel;
  force: string | null;
  mechanic: string | null;
  equipment: string | null; // clé free-exercise-db (barbell, dumbbell…)
  primary_muscles: string[]; // clés (chest, quadriceps…)
  secondary_muscles: string[];
  instructions: string[]; // catalogue : consignes anglaises d'origine (fr : ancienne traduction en cache) ; perso : saisies
  instructions_lang: AppLocale; // langue des consignes (catalogue : 'en' ; perso : langue de l'utilisateur)
  images: string[]; // URLs absolues côté app : '/media/exercises/<id>/0.jpg'
  custom: boolean;
  /**
   * Phase 18 : mesure d'une série — `reps` (répétitions, défaut) ou `time` (durée en secondes : tenue unipodale,
   * étirement…). Facultatif en lecture d'anciens caches (absent = `reps`).
   */
  measure?: ExerciseMeasure;
  /** Phase 18 : false = exercice sans charge (catalogue maison seniors) : pas de champ charge, aucune progression en charge. */
  loadable?: boolean;
  /** Phase 18 : consignes de sécurité (catalogue maison : appui sur une chaise, arrêter en cas de vertige…). */
  safety?: string[];
}
/** Mesure d'une série (phase 18). */
export type ExerciseMeasure = 'reps' | 'time';
/** Préfixe des identifiants du catalogue maison (exercices rédigés pour l'application, phase 18). */
export const HOUSE_EXERCISE_PREFIX = 'FWA_';
export type ExerciseSummary = Pick<
  Exercise,
  'id' | 'name' | 'equipment' | 'primary_muscles' | 'level' | 'category' | 'images' | 'custom' | 'measure' | 'loadable'
>;
export interface ExerciseInput {
  name: string;
  equipment: string | null;
  primary_muscles: string[];
  secondary_muscles?: string[];
  category?: string;
  instructions?: string[];
}

/** GET /api/exercises/meta : libellés français des clés. */
export interface ExerciseMeta {
  muscles: Array<{ key: string; label: string }>;
  equipment: Array<{ key: string; label: string }>;
  categories: Array<{ key: string; label: string }>;
}

export interface LastPerformance {
  workout_id: string;
  date: ISODateTime;
  /** `duration_s` (phase 18) : durée tenue d'une série d'un exercice au temps. */
  sets: Array<{ reps: number | null; weight_kg: number | null; is_warmup: boolean; equipment_id?: number | null; duration_s?: number | null }>;
  /**
   * Phase 11 — présent si `?equipment_id=` est fourni : true si la séance renvoyée a été faite avec cet équipement,
   * false si repli sur la dernière séance de l'exercice (tout équipement).
   */
  equipment_match?: boolean;
}

export interface ExerciseProgress {
  exercise_id: string;
  /** Phase 11 — présent si `?equipment_id=` est fourni : historique limité aux séries faites avec cet équipement. */
  equipment_id?: number | null;
  sessions: Array<{
    workout_id: string;
    date: ISODateTime;
    best_weight_kg: number; // charge max
    best_e1rm_kg: number; // 1RM estimé (Epley) max de la séance
    volume_kg: number; // Σ reps × charge (hors échauffement)
    sets: number;
    /** Phase 20 : meilleure série sans charge (répétitions) et plus longue durée tenue de la séance (null : aucune). */
    best_reps?: number | null;
    best_duration_s?: number | null;
  }>;
  records: PersonalRecord | null;
}

export interface PersonalRecord {
  exercise_id: string;
  exercise_name: string;
  max_weight_kg: number;
  max_weight_reps: number;
  max_weight_date: ISODateTime;
  best_e1rm_kg: number;
  best_e1rm_date: ISODateTime;
  best_volume_kg: number; // meilleur volume en une séance
  best_volume_date: ISODateTime;
  /**
   * Phase 20 — records au poids du corps (séries sans charge, hors échauffement) : max de répétitions sur une série
   * et plus longue durée tenue (exercices au temps : gainage…). null / absent : aucune série de ce type.
   * Les champs en charge valent 0 quand l'exercice n'a jamais été fait avec une charge.
   */
  max_reps?: number | null;
  max_reps_date?: ISODateTime | null;
  max_duration_s?: number | null;
  max_duration_date?: ISODateTime | null;
}

// ───────────────────────── Modèles & programmes ─────────────────────────

export interface TemplateExercise {
  exercise_id: string;
  sets: number;
  reps: string; // « 8-12 », « 5 », « 30 s »
  rest_s: number;
  notes?: string;
  /**
   * Phase 20 : clé du groupe (superset / circuit) auquel appartient l'exercice (`ExerciseGroup.key`), absente sinon.
   * Les membres d'un groupe sont consécutifs ; leurs séries valent le nombre de tours du groupe.
   */
  group?: string;
}

// ───────────── Supersets et circuits (phase 20, docs/ENTRAINEMENT.md) ─────────────

/** `superset` : 2 exercices ou plus enchaînés (A1, A2) ; `circuit` : plusieurs exercices enchaînés en tours. */
export type ExerciseGroupKind = 'superset' | 'circuit';
/** Clé d'un groupe : une lettre majuscule (« A », « B »…), unique dans un modèle, un jour de programme ou une séance. */
export const EXERCISE_GROUP_KEYS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export const GROUP_MIN_MEMBERS = 2;
export const GROUP_MAX_MEMBERS = 12;
export const GROUP_MAX_ROUNDS = 20;

/**
 * Groupe d'exercices enchaînés sans repos : on fait une série de chaque membre (tour), puis le repos `rest_s`
 * **après le dernier exercice du groupe**, et ainsi de suite pendant `rounds` tours.
 */
export interface ExerciseGroup {
  key: string;
  kind: ExerciseGroupKind;
  rounds: number; // 1..20 (séance : nombre de tours prévu ; les séries de chaque membre font foi)
  rest_s: number; // repos entre deux tours, 0..900 s
}

export interface WorkoutTemplate {
  id: number;
  name: string;
  notes: string | null;
  exercises: TemplateExercise[];
  /** Phase 20 : supersets / circuits (vide si aucun). */
  groups?: ExerciseGroup[];
  created_at: ISODateTime;
  updated_at: ISODateTime;
}
export interface WorkoutTemplateInput {
  name: string;
  notes?: string | null;
  exercises: TemplateExercise[];
  groups?: ExerciseGroup[];
}

export interface ProgramDay {
  name: string; // « Jour A — Haut du corps »
  exercises: TemplateExercise[];
  /** Phase 20 : supersets / circuits du jour (absent ou vide si aucun). */
  groups?: ExerciseGroup[];
}

export interface Program {
  id: number;
  name: string;
  description: string;
  source: 'builtin' | 'ai' | 'custom';
  days_per_week: number;
  level: ExerciseLevel;
  goal: TrainingGoal;
  days: ProgramDay[];
  active: boolean;
  next_day_index: number; // prochain jour à faire (rotation)
  /**
   * Phase 18 : programme doux (seniors : équilibre, prévention des chutes, mobilité, renforcement doux) — mis en avant
   * en mode grand confort, avertissement « en cas de doute, demandez l'avis de votre médecin » au démarrage.
   */
  gentle?: boolean;
  /** Phase 20 : programme à la maison, sans matériel (poids du corps). */
  home?: boolean;
  created_at: ISODateTime;
  updated_at: ISODateTime;
}
export interface ProgramInput {
  name: string;
  description?: string;
  days_per_week: number;
  level: ExerciseLevel;
  goal: TrainingGoal;
  days: ProgramDay[];
}
/** Brouillon renvoyé par l'IA, à relire/modifier puis enregistrer via POST /api/programs. */
export type ProgramDraft = ProgramInput & { source: 'ai'; rationale: string };

// ───────────────────────── Séances ─────────────────────────

export interface WorkoutSet {
  id: string; // UUID client
  exercise_id: string;
  exercise_order: number; // position de l'exercice dans la séance
  set_index: number; // position de la série dans l'exercice
  reps: number | null;
  weight_kg: number | null;
  rest_s: number | null;
  done: boolean;
  is_warmup: boolean;
  completed_at: ISODateTime | null;
  /** Phase 11 (facultatifs, rétrocompatibles) : équipement utilisé (GymEquipment.id de l'utilisateur) et cible du coach. */
  equipment_id?: number | null;
  target_reps?: number | null;
  target_weight_kg?: number | null;
  /** Phase 18 (facultatifs) : exercice au temps — durée tenue et durée cible (secondes, 0..3600). */
  duration_s?: number | null;
  target_duration_s?: number | null;
  /** Phase 20 (facultatif) : clé du superset / circuit de l'exercice (`Workout.groups`), null sinon. */
  group_key?: string | null;
}

export interface Workout {
  id: string; // UUID client
  name: string;
  status: 'active' | 'done';
  started_at: ISODateTime;
  ended_at: ISODateTime | null;
  template_id: number | null;
  program_id: number | null;
  program_day_index: number | null;
  notes: string | null;
  /** Phase 11 (facultatif) : lieu de la séance (GymLocation.id de l'utilisateur). */
  location_id?: number | null;
  /** Phase 20 (facultatif) : supersets / circuits de la séance (membres : séries portant `group_key`). */
  groups?: ExerciseGroup[];
  sets: WorkoutSet[];
  updated_at: ISODateTime;
}

/** PUT /api/workouts/:id : upsert complet (les séries absentes sont supprimées). */
export type WorkoutUpsert = Omit<Workout, 'updated_at'>;

export interface WorkoutSummary {
  id: string;
  name: string;
  status: 'active' | 'done';
  started_at: ISODateTime;
  ended_at: ISODateTime | null;
  duration_s: number | null;
  exercise_count: number;
  set_count: number; // séries faites
  volume_kg: number;
  new_records: number; // nombre de records battus lors de cette séance
}

/** POST /api/workouts/:id/finish → résumé + records battus. */
export interface FinishWorkoutResponse {
  summary: WorkoutSummary;
  /**
   * `value` : kg (weight, e1rm, volume), répétitions (reps : poids du corps, phase 20) ou secondes (duration : durée
   * tenue, phase 20).
   */
  records: Array<{ exercise_id: string; exercise_name: string; kind: RecordKind; value: number }>;
}
export type RecordKind = 'weight' | 'e1rm' | 'volume' | 'reps' | 'duration';

// ───────────────────────── Notifications ─────────────────────────

export interface PushSubscriptionInput {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface RestTimerRequest {
  seconds: number; // 10..900
  exercise_name?: string;
}

export type ReminderKind = 'meal' | 'workout' | 'water' | 'custom';
export interface Reminder {
  id: number;
  kind: ReminderKind;
  label: string;
  time: string; // 'HH:MM' heure locale (fuseau de l'utilisateur)
  days: number[]; // 1 = lundi … 7 = dimanche
  enabled: boolean;
}
export type ReminderInput = Omit<Reminder, 'id'>;

// ───────────────────────── Tableau de bord ─────────────────────────

/** GET /api/dashboard?date=YYYY-MM-DD */
export interface Dashboard {
  date: ISODate;
  targets: NutritionTargets | null;
  totals: DayTotals;
  /** Totaux par repas du jour (comme `DiaryDay.byMeal`), dont les prises supplémentaires. */
  by_meal: MealTotals;
  latest_weight: WeightEntry | null;
  weight_trend_7d_kg: number | null; // variation sur 7 jours
  active_workout: WorkoutSummary | null;
  next_program_day: { program_id: number; program_name: string; day_index: number; day_name: string } | null;
  workouts_this_week: number;
  /**
   * Phase 18 : jour d'entraînement détecté (sans le choix manuel) — séance de musculation ou de cardio faite ou en
   * cours ce jour-là, ou séance prévue (rappel « Séance » actif ce jour de la semaine). Sources :
   * `server/src/services/trainingDay.ts` (`TRAINING_DAY_SOURCES`).
   */
  training_day: boolean;
  /** Phase 18 : type du jour retenu (choix manuel prioritaire) ; `targets` ci-dessus sont déjà ceux de ce jour. */
  day_plan: DayPlan;
  /** Phase 18 : cardio du jour (énergie estimée, jamais ajoutée automatiquement à l'objectif). */
  cardio: CardioDay;
}

// ───────────────────────── Cardio (phase 18) ─────────────────────────

/** Activités cardio. `ride_outdoor` : vélo dehors ; `ride_indoor` : home trainer / vélo d'appartement. */
export type CardioActivity = 'run' | 'ride_outdoor' | 'ride_indoor' | 'walk' | 'hike' | 'swim' | 'row' | 'elliptical' | 'other';
export const CARDIO_ACTIVITIES: ReadonlyArray<CardioActivity> = [
  'run',
  'ride_outdoor',
  'ride_indoor',
  'walk',
  'hike',
  'swim',
  'row',
  'elliptical',
  'other',
];

/** Séance de cardio. Stockage métrique : mètres, secondes ; énergie en kcal (estimation MET, docs/CARDIO.md). */
export interface CardioSession {
  id: string; // UUID client (synchronisation idempotente hors ligne)
  activity: CardioActivity;
  started_at: ISODateTime;
  date: ISODate; // jour local (fuseau de l'utilisateur)
  duration_s: number; // 1..86 400
  distance_m: number | null;
  elevation_m: number | null; // dénivelé positif
  avg_hr: number | null; // fréquence cardiaque moyenne (bpm)
  rpe: number | null; // effort ressenti 1..10
  notes: string | null;
  /** Énergie estimée (kcal) : MET × poids × durée ; null si aucun poids connu. Toujours présentée comme « estimation ». */
  energy_kcal: number | null;
  /** MET retenu pour l'estimation (table docs/CARDIO.md). */
  met: number;
  created_at: ISODateTime;
  updated_at: ISODateTime;
  /** Réponse du PUT seulement : records battus par cette séance ('distance', 'duration', 'pace_1000'…). */
  new_records?: string[];
}

/** PUT /api/cardio/:id (upsert idempotent). `date` est déduite de `started_at` et du fuseau de l'utilisateur. */
export interface CardioSessionInput {
  activity: CardioActivity;
  started_at: ISODateTime;
  duration_s: number;
  distance_m?: number | null;
  elevation_m?: number | null;
  avg_hr?: number | null;
  rpe?: number | null;
  notes?: string | null;
}

/** Records d'une activité (null : données insuffisantes). Allures en s/km, vitesses en km/h (affichage converti). */
export interface CardioRecords {
  activity: CardioActivity;
  sessions: number;
  longest_distance: { session_id: string; date: ISODate; distance_m: number } | null;
  longest_duration: { session_id: string; date: ISODate; duration_s: number } | null;
  /**
   * Meilleure allure moyenne d'une séance d'au moins 1 / 5 / 10 km (les séances ne portent que des totaux : il s'agit
   * de l'allure moyenne de la séance, pas d'un segment). Clés : '1000', '5000', '10000' (mètres).
   */
  best_pace: Partial<Record<CardioPaceDistance, { session_id: string; date: ISODate; pace_s_per_km: number }>>;
}
export type CardioPaceDistance = '1000' | '5000' | '10000';

/** Résumé d'une semaine (lundi → dimanche, dates locales). */
export interface CardioWeek {
  week_start: ISODate;
  sessions: number;
  duration_s: number;
  distance_m: number;
  energy_kcal: number;
}

/** GET /api/cardio/stats?activity=&weeks= */
export interface CardioStats {
  weeks: CardioWeek[]; // du plus ancien au plus récent (semaines vides comprises)
  records: CardioRecords[]; // une entrée par activité pratiquée
  /** Points de progression (activité filtrée, sinon toutes), chronologiques. */
  progress: Array<{ session_id: string; date: ISODate; activity: CardioActivity; distance_m: number | null; duration_s: number; pace_s_per_km: number | null }>;
}

/** Cardio d'un jour (tableau de bord). */
export interface CardioDay {
  sessions: CardioSession[];
  duration_s: number;
  distance_m: number;
  energy_kcal: number; // somme des estimations connues
  /**
   * Énergie à ajouter à l'objectif affiché du jour : `energy_kcal` si la préférence `activity_to_target` est activée,
   * sinon 0 (par défaut, l'objectif n'est jamais modifié, docs/DECISIONS.md).
   */
  added_to_target_kcal: number;
}

/* Routes du cardio (toutes filtrées par utilisateur ; ressource d'autrui → 404) :
 * GET /api/cardio?activity=&limit=&before= → CardioSession[] (plus récentes d'abord ; `before` : started_at exclusif)
 * GET /api/cardio/stats?activity=&weeks= → CardioStats
 * GET /api/cardio/:id → CardioSession ; PUT /api/cardio/:id CardioSessionInput → CardioSession ; DELETE → 204
 */

// ───────────────────────── Batch cooking (phase 9, voir docs/BATCH_COOKING.md — 100 % gratuit, sans IA) ─────────────────────────

/** Sites de recettes par défaut (le serveur peut être configuré autrement via RECIPE_SITES ; l'interface s'en sert pour guider l'import). */
export const DEFAULT_RECIPE_SITES: ReadonlyArray<string> = [
  'fooby.ch',
  'bettybossi.ch',
  'swissmilk.ch',
  'marmiton.org',
  'cuisineaz.com',
  'ricardocuisine.com',
  '750g.com',
];

export type DietTag = 'vegetarian' | 'vegan' | 'gluten_free' | 'lactose_free' | 'pork_free';

export type Appliance =
  | 'oven'
  | 'hob'
  | 'microwave'
  | 'food_processor' // Thermomix, Cookeo, robot cuiseur
  | 'blender'
  | 'pressure_cooker'
  | 'slow_cooker'
  | 'rice_cooker'
  | 'steamer'
  | 'air_fryer'
  | 'grill';
export const APPLIANCES: ReadonlyArray<{ key: Appliance; label: string }> = [
  { key: 'oven', label: 'Four' },
  { key: 'hob', label: 'Plaques de cuisson' },
  { key: 'microwave', label: 'Micro-ondes' },
  { key: 'food_processor', label: 'Robot cuiseur (Thermomix, Cookeo…)' },
  { key: 'blender', label: 'Mixeur / blender' },
  { key: 'pressure_cooker', label: 'Autocuiseur' },
  { key: 'slow_cooker', label: 'Mijoteuse' },
  { key: 'rice_cooker', label: 'Cuiseur à riz' },
  { key: 'steamer', label: 'Cuit-vapeur' },
  { key: 'air_fryer', label: 'Air fryer' },
  { key: 'grill', label: 'Gril / plancha' },
];

export type Aisle =
  | 'fruits_legumes'
  | 'viandes_poissons'
  | 'cremerie_oeufs'
  | 'boulangerie'
  | 'epicerie'
  | 'conserves'
  | 'surgeles'
  | 'epices_condiments'
  | 'boissons'
  | 'autres';
export const AISLES: ReadonlyArray<{ key: Aisle; label: string }> = [
  { key: 'fruits_legumes', label: 'Fruits et légumes' },
  { key: 'viandes_poissons', label: 'Viandes et poissons' },
  { key: 'cremerie_oeufs', label: 'Crèmerie et œufs' },
  { key: 'boulangerie', label: 'Boulangerie' },
  { key: 'epicerie', label: 'Épicerie' },
  { key: 'conserves', label: 'Conserves' },
  { key: 'surgeles', label: 'Surgelés' },
  { key: 'epices_condiments', label: 'Épices et condiments' },
  { key: 'boissons', label: 'Boissons' },
  { key: 'autres', label: 'Autres' },
];

/** GET/PUT /api/batch/kitchen — préférences « Ma cuisine » de l'utilisateur. */
export interface KitchenSettings {
  appliances: Appliance[];
  aisle_order: Aisle[]; // permutation complète de AISLES
}

/** POST /api/batch/plans → 202 BatchPlanSummary (objet nu ; génération asynchrone, limite BATCH_DAILY_LIMIT). */
export interface BatchPlanRequest {
  start_date: ISODate;
  days: number; // 1..7
  meals: Meal[]; // repas couverts chaque jour (au moins 1)
  recipe_count: number; // 1..6 recettes différentes
  same_dish_lunch_dinner: boolean; // autoriser le même plat au dîner et au souper le même jour
  max_session_minutes: number; // 30..360 (temps actif total visé)
  max_recipe_minutes: number; // 15..240 (temps total max par recette)
  diet: DietTag[];
  exclusions: string[]; // ≤ 20, ≤ 40 caractères chacun
  wishes: string[]; // mots-clés d'envies (≤ 10, ≤ 40 caractères)
  extra_people: number; // 0..6
  appliances: Appliance[]; // appareils disponibles pour ce plan (défaut : ceux du profil)
  use_library: boolean; // inclure ma bibliothèque (recettes importées par lien)
}

export type BatchPlanStatus = 'queued' | 'searching' | 'fetching' | 'computing' | 'done' | 'failed';

export interface BatchPlanSummary {
  id: number;
  status: BatchPlanStatus;
  progress: number; // 0..100
  message: string | null; // étape en cours ou erreur, en français
  request: BatchPlanRequest;
  created_at: ISODateTime;
  recipe_titles: string[];
}

/** Ingrédient tel que publié par le site + correspondance calculée (sans IA). */
export interface BatchIngredient {
  original: string; // ligne exacte du site (« 2 oignons émincés »)
  quantity: number | null; // quantité publiée
  unit: string | null; // unité métrique normalisée (g, ml) ou « pièce »
  grams: number | null; // poids pour la recette d'origine
  grams_estimated: boolean; // converti depuis une pièce/cuillère (table embarquée)
  food_id: number | null; // aliment de la base utilisé pour la nutrition
  food_name: string | null;
  aisle: Aisle;
}

/** Recette de la bibliothèque batch (importée par lien ou trouvée par la recherche). */
export interface BatchRecipe {
  id: number;
  title: string; // titre publié
  source_url: string; // URL finale vérifiée
  source_site: string; // ex. « marmiton.org »
  /**
   * Phase 10 : URL **d'origine** (https) de la photo, chargée directement depuis le site (pas de copie ni de proxy ;
   * afficher avec `referrerpolicy="no-referrer"`). Hôte limité aux sites autorisés et à leurs hôtes d'images connus
   * (liste reprise dans la CSP `img-src` du serveur), sinon null.
   */
  image_url: string | null;
  servings_original: number | null;
  prep_minutes: number | null;
  cook_minutes: number | null;
  total_minutes: number | null;
  ingredients: BatchIngredient[];
  steps: string[]; // étapes exactes publiées
  appliances: Appliance[]; // appareils détectés dans les étapes
  diet_flags: DietTag[]; // régimes compatibles d'après les ingrédients
  per100: Macros; // nutrition calculée pour 100 g (poids cru des ingrédients)
  site_nutrition_kcal_per_serving: number | null; // contrôle croisé si publié
  nutrition_coverage: number; // 0..1
  recipe_id: number | null; // copie dans « Mes recettes »
}

export interface BatchMealSlot {
  id: number;
  date: ISODate;
  meal: Meal;
  batch_recipe_id: number;
  recipe_title: string; // titre de la recette (affichage dans le journal)
  image_url: string | null; // URL d'origine, comme BatchRecipe.image_url
  portion_g: number; // portion de l'utilisateur ajustée à son objectif
  nutrition: Macros; // pour la portion
  status: 'planned' | 'logged' | 'skipped';
  logged_entry_id: number | null;
}

export interface ShoppingItem {
  key: string;
  label: string;
  quantity: number | null;
  unit: string | null; // g, kg, ml, l, pièce(s)
  aisle: Aisle;
  checked: boolean;
  from_recipes: number[];
}

export interface BatchPlan extends BatchPlanSummary {
  recipes: BatchRecipe[];
  slots: BatchMealSlot[];
  shopping: ShoppingItem[]; // triée selon l'ordre des rayons de l'utilisateur
  session_steps: Array<{ recipe_id: number; text: string }>; // ordre de préparation (règles)
  targets_per_meal: Partial<Record<Meal, { kcal: number; protein_g: number }>>;
  warnings: string[]; // textes français (repli)
  /** Phase 14 : mêmes avertissements sous forme de codes avec paramètres, dans le même ordre (traduits par le client). */
  warning_codes: BatchWarning[];
  sources_used: Array<{ site: string; ok: boolean; message: string | null }>;
}

/**
 * Avertissement d'un plan (phase 14). Paramètres : `group` = MealGroup, `meal` = Meal ; `grams`, `kcal`, `target`,
 * `site_kcal` en unités métriques (le client convertit selon les préférences) ; `titles` : recettes concernées
 * (`estimated_weights`) ; `reasons` : motifs de rejet (`rejected`). Clé `text` : texte non reconnu (ancien plan),
 * afficher `text` tel quel.
 */
export type BatchWarningKey =
  | 'default_targets' // profil incomplet : objectifs par défaut (2000 kcal, 100 g de protéines)
  | 'recipes_needed' // { minimum, requested }
  | 'session_too_long' // { minutes }
  | 'no_recipe_for_group' // { group }
  | 'few_recipes_for_group' // { count, group }
  | 'no_other_recipe' // { group }
  | 'partial_nutrition' // { title, percent }
  | 'estimated_weights' // titles
  | 'site_kcal_gap' // { title, site_kcal, kcal }
  | 'portion_clamped' // { grams, title, meal, kcal, target }
  | 'rejected' // { count } + reasons
  | 'text';
export type BatchRejectReason =
  | 'not_storable'
  | 'diet' // { diet : vegetarian | vegan | gluten_free | lactose_free | pork_free }
  | 'contains' // { term }
  | 'too_long'
  | 'missing_appliance'
  | 'uncertain_nutrition'
  | 'unknown_energy'
  | 'text'; // { text } : motif non reconnu
export interface BatchWarning {
  key: BatchWarningKey;
  params: Record<string, string | number>;
  titles?: string[];
  reasons?: Array<{ key: BatchRejectReason; count: number; params: Record<string, string | number> }>;
  text: string; // texte français d'origine (repli)
}

/** POST /api/batch/library { url } → BatchRecipe (import par lien, 201) ; 422 si pas de recette structurée. */
export interface BatchImportRequest {
  url: string;
}

/**
 * Corps facultatif de POST /api/batch/slots/:slotId/log (phase 13) : noter le repas prévu dans un autre repas,
 * par exemple une prise supplémentaire `custom_<n>` des préférences (400 si la clé n'y figure pas).
 */
export interface BatchSlotLogRequest {
  meal?: MealKey;
}

/* Routes :
 * GET  /api/batch/plans → BatchPlanSummary[]            GET /api/batch/plans/:id → BatchPlan
 * POST /api/batch/plans → 202 BatchPlanSummary           DELETE /api/batch/plans/:id → 204
 * POST /api/batch/plans/:id/recipes/:recipeId/replace → 202 BatchPlanSummary
 * PATCH /api/batch/plans/:id/shopping/:key { checked } → ShoppingItem
 * POST /api/batch/slots/:slotId/log [BatchSlotLogRequest] → DiaryEntry   POST /api/batch/slots/:slotId/skip → BatchMealSlot
 * GET  /api/batch/slots?date=YYYY-MM-DD → BatchMealSlot[] (repas « prévus » affichés dans le journal)
 * GET  /api/batch/library → BatchRecipe[]   POST /api/batch/library   DELETE /api/batch/library/:id → 204
 * (phase 10 : GET /api/batch/image/:recipeId supprimée — photos chargées depuis le site d'origine)
 * GET/PUT /api/batch/kitchen → KitchenSettings
 */


// ───────────────────────── Lancement public (phase 10, voir docs/LANCEMENT_PUBLIC.md) ─────────────────────────

export type AiFeature = 'photo' | 'program';
export type AiTier = 'free' | 'supporter';
export interface AiFeatureStatus {
  available: boolean;
  tier: AiTier;
  used: number; // dans la période
  limit: number;
  period: 'day' | 'week' | 'month';
  resets_at: ISODateTime;
  /** Raison si indisponible : désactivée par l'admin, quota atteint, budget global atteint, e-mail non vérifié, pas de clé. */
  reason: 'disabled' | 'quota' | 'budget' | 'email_unverified' | 'not_configured' | null;
}

/** GET /api/public/config (public) — ce que l'écran d'accueil doit savoir. */
export interface PublicConfig {
  signup_mode: 'open' | 'invite_only';
  turnstile_site_key: string | null; // null = anti-robots désactivé (développement)
  min_age: number; // 18
  legal_version: string; // version des CGU/confidentialité à accepter
  donation_links: Array<{ kind: 'twint' | 'paypal' | 'stripe'; url: string; label: string }>;
  /**
   * Phase 15 : reconnaissance automatique des dons Stripe (STRIPE_WEBHOOK_SECRET configuré ET lien Stripe présent).
   * Si vrai, le bouton Stripe demande d'abord un lien personnel (POST /api/support/stripe-link) ; sinon il ouvre
   * le lien tel quel et le don est reconnu à la main.
   */
  donations_auto: boolean;
  ai_enabled: boolean;
  emails_enabled: boolean; // false tant que RESEND_API_KEY n'est pas configurée (aucune vérification exigée)
  /**
   * Hôtes autorisés pour les photos des recettes (`image_url`), mêmes que la CSP `img-src` : domaine nu, joker de
   * sous-domaines (« *.marmiton.org ») ou hôte d'images (« assets.afcdn.com »).
   */
  recipe_image_hosts: string[];
}

/** POST /api/auth/signup → 201 MeResponse (session ouverte, e-mail à vérifier). */
export interface SignupRequest {
  email: string;
  username: string;
  display_name: string;
  password?: string; // absent si l'utilisateur choisit une passkey (créée juste après, session restreinte jusque-là)
  invite_code?: string; // obligatoire si signup_mode = invite_only
  birth_year: number; // contrôle de l'âge minimum (18)
  accept_terms: boolean; // CGU + confidentialité (legal_version)
  consent_health_data: boolean; // consentement exprès au traitement de données de santé
  turnstile_token?: string;
  locale?: string; // ex. 'fr-CH'
  timezone?: string; // fuseau IANA du navigateur (phase 12), ignoré s'il est inconnu
  theme?: ThemePreference; // thème choisi avant l'inscription (phase 13)
  comfort?: boolean; // mode « grand confort » choisi avant l'inscription (phase 13)
}
/** POST /api/auth/email/verify { token } → MeResponse ; POST /api/auth/email/resend → 204 (limité). */
export interface EmailVerifyRequest {
  token: string;
}
/** POST /api/auth/password/forgot { email, turnstile_token? } → 204 toujours (anti-énumération). */
export interface ForgotPasswordRequest {
  email: string;
  turnstile_token?: string;
}
/** POST /api/auth/password/reset { token, password } → { status: 'password_reset' } (aucune session ouverte). */
export interface EmailResetRequest {
  token: string;
  password: string;
}
/** POST /api/account/consent { legal_version, consent_health_data: true } → MeResponse */
export interface ConsentRequest {
  legal_version: string;
  consent_health_data: boolean;
}
/** PUT /api/account/email { email } (réauth) → 204 ; un e-mail de vérification est envoyé à la nouvelle adresse. */
export interface EmailChangeRequest {
  email: string;
}

/* ── Super admin (rôle `superadmin` + réauthentification ; aucun accès aux données de santé) ── */
export interface PlatformSettings {
  signup_mode: 'open' | 'invite_only';
  ai_enabled: boolean; // coupure globale
  ai_free_enabled: boolean; // coupure de l'IA gratuite seule
  ai_monthly_budget_chf: number; // coupe-circuit (défaut 30)
  quotas: Record<AiTier, Record<AiFeature, { limit: number; period: 'day' | 'week' | 'month' }>>;
  donation_links: PublicConfig['donation_links'];
  /**
   * Phase 15 : durée du statut « Soutien » après le dernier don, en mois (1..24, défaut SUPPORTER_MONTHS = 3).
   * Facultatif en entrée de PUT (valeur courante conservée si absent), toujours présent en sortie.
   */
  supporter_months: number;
  /** Phase 15 : coûts fixes mensuels (hébergement, nom de domaine…) en CHF, affichés en transparence. Facultatif en entrée. */
  hosting_cost_chf: number;
}
/** GET /api/superadmin/stats */
export interface PlatformStats {
  users_total: number;
  users_active_7d: number;
  users_active_30d: number;
  signups_by_day: Array<{ date: ISODate; count: number }>; // 30 derniers jours
  supporters_active: number;
  ai_cost_month_chf: number;
  ai_calls_month: Record<AiFeature, number>;
  ai_budget_chf: number;
  db_size_mb: number;
  emails_sent_month: number;
}
/** GET /api/superadmin/invite-codes → InviteCodeInfo[] ; la création renvoie aussi `code` (affiché une seule fois). */
export interface InviteCodeInfo {
  id: number;
  uses_total: number;
  uses_left: number;
  created_at: ISODateTime;
  expires_at: ISODateTime;
  revoked: boolean;
  code?: string; // uniquement dans la réponse de création (seul le hachage est conservé)
}
/**
 * POST /api/auth/email/verify sans session (lien ouvert sur un autre appareil) : `{ status: 'email_verified' }` ;
 * avec la session du même compte : MeResponse.
 */
export type EmailVerifyResponse = MeResponse | { status: 'email_verified' };

/** GET /api/superadmin/health — bloc « Configuration » : services actifs ou manquants (aucune donnée personnelle). */
export type PlatformHealthKey = 'emails' | 'turnstile' | 'donations' | 'ai' | 'backups' | 'cloudflare_access';
export type PlatformHealth = Record<PlatformHealthKey, { ok: boolean; message: string }>; // message en français

/** Routes super admin :
 * GET/PUT /api/superadmin/settings → PlatformSettings
 * GET /api/superadmin/stats → PlatformStats
 * GET /api/superadmin/health → PlatformHealth
 * GET /api/superadmin/users?q=&status=&role=&before= → AdminUser[] (+ email, supporter_until)
 * POST /api/superadmin/users/:id/supporter { months: 0..24 } → AdminUser (0 = retirer)
 * POST /api/superadmin/users/:id/reset-email → 204 (envoie un lien de réinitialisation par e-mail)
 * POST /api/superadmin/invite-codes { uses, expires_in_days } → { code } ; GET /api/superadmin/invite-codes ; DELETE …/:id
 * Les routes /api/admin/* existantes restent accessibles au superadmin.
 */

// ───────────────────────── Dons (phase 15, voir docs/DONS.md) ─────────────────────────

/**
 * Un don. Le statut « Soutien » est CALCULÉ : il court jusqu'à `valid_until` (si fixé : reprise des statuts
 * manuels d'avant la phase 15, ou durée choisie avec l'ancienne route `…/supporter`) sinon jusqu'à
 * `donated_at` + `supporter_months` (réglage plateforme), pour le plus tardif des dons `completed` du compte.
 * Aucune donnée de carte ni adresse e-mail du payeur n'est stockée.
 */
export type DonationSource = 'stripe' | 'manual' | 'twint' | 'paypal';
export type DonationStatus = 'completed' | 'refunded' | 'cancelled';
export type DonationCurrency = 'CHF' | 'EUR' | 'USD';

/** Don vu par son auteur (GET /api/support : les siens uniquement). */
export interface UserDonation {
  id: number;
  source: DonationSource;
  amount_cents: number | null; // null : statut repris d'avant la phase 15 (montant inconnu)
  currency: string; // code ISO 4217 en majuscules
  donated_at: ISODateTime;
  status: DonationStatus;
  /** Fin du statut « Soutien » apportée par ce don (null si annulé / remboursé). */
  supporter_until: ISODateTime | null;
}

/** GET /api/support → état du soutien de l'utilisateur et transparence des coûts (agrégats anonymes). */
export interface SupportOverview {
  supporter_until: ISODateTime | null; // fin du statut (passée si expiré), null si aucun don
  active: boolean;
  supporter_months: number;
  donations: UserDonation[]; // les siens uniquement, du plus récent au plus ancien
  /** Mois civil courant (fuseau du serveur), montants en CHF arrondis au centime. */
  costs: {
    month: string; // YYYY-MM
    ai_chf: number;
    hosting_chf: number;
    total_chf: number;
    covered_chf: number; // dons reçus ce mois (CHF ; EUR et USD convertis au taux de la configuration)
  };
  /** Le bouton Stripe obtient un lien personnel (référence opaque) : voir PublicConfig.donations_auto. */
  stripe_auto: boolean;
}

/** POST /api/support/stripe-link → lien Stripe Payment Link avec `client_reference_id` opaque (24 h). 404 si non configuré. */
export interface StripeLinkResponse {
  url: string;
  expires_at: ISODateTime;
}

/** Don vu par le super admin (aucune donnée de santé ; nom du compte rattaché seulement). */
export interface AdminDonation {
  id: number;
  user_id: number | null; // null : non rattaché (référence inconnue/expirée, ou compte supprimé)
  username: string | null;
  display_name: string | null;
  account_deleted: boolean; // le compte rattaché a été supprimé (don conservé pour les totaux, anonymisé)
  source: DonationSource;
  amount_cents: number | null;
  currency: string;
  external_ref: string | null; // identifiant de session Stripe ou référence saisie (TWINT, PayPal)
  donated_at: ISODateTime;
  valid_until: ISODateTime | null;
  status: DonationStatus;
  created_by: number | null; // super admin auteur d'une saisie manuelle
  created_at: ISODateTime;
}

/** POST /api/superadmin/users/:id/donations (saisie manuelle d'un don TWINT / PayPal / autre). */
export interface ManualDonationRequest {
  source: 'twint' | 'paypal' | 'manual';
  amount_cents: number; // 1 .. 10 000 000
  currency: DonationCurrency;
  donated_on?: ISODate; // défaut : aujourd'hui ; ni futur, ni plus de 2 ans
  external_ref?: string | null; // référence de la transaction (facultative, unique par source)
}

/** GET /api/superadmin/donations/stats */
export interface DonationStats {
  by_month: Array<{ month: string; count: number; total_chf: number }>; // 12 derniers mois (YYYY-MM), du plus ancien au plus récent
  supporters_active: number;
  unlinked: number; // dons « completed » à rattacher
  total_chf_12m: number;
}

/** Routes des dons :
 * GET  /api/support → SupportOverview                    POST /api/support/stripe-link → StripeLinkResponse
 * POST /api/webhooks/stripe (public, signature Stripe-Signature, corps brut ≤ 64 Kio) → { received: true }
 * GET  /api/superadmin/donations?status=&unlinked=true&user=&before= → AdminDonation[]
 * GET  /api/superadmin/donations/stats → DonationStats
 * POST /api/superadmin/users/:id/donations ManualDonationRequest → 201 AdminDonation
 * POST /api/superadmin/donations/:id/cancel → AdminDonation
 * PUT  /api/superadmin/donations/:id/user/:userId → AdminDonation (rattache un don non rattaché)
 * POST /api/superadmin/users/:id/supporter { months } reste disponible (compatibilité) : crée un don manuel sans
 * montant valable `months` mois ; 0 annule tous les dons actifs du compte.
 */

// ───────────────────────── Coach (phase 11, voir docs/COACH.md — 100 % gratuit, sans IA) ─────────────────────────

/* Matériel réellement disponible (profils de salle). Toutes les charges en kg ; haltères : charge PAR haltère. */

/** Disques disponibles : poids × nombre de paires (une paire = un disque de chaque côté). */
export interface PlatePair {
  kg: number;
  pairs: number;
}

export type GymEquipmentKind = 'dumbbells' | 'barbell' | 'machine' | 'kettlebells' | 'bands' | 'bodyweight';

/** Réglages d'un équipement, discriminés par `kind` (et `mode` pour les haltères). */
export type GymEquipmentConfig =
  /** Haltères fixes : liste des poids (générateur côté client : 2 à 30 kg par 2 kg, plus ajouts manuels). */
  | { kind: 'dumbbells'; mode: 'fixed'; weights_kg: number[] }
  /** Haltère réglable : poignée + disques pour UN haltère (paires = un disque de chaque côté). */
  | { kind: 'dumbbells'; mode: 'adjustable'; handle_kg: number; plates_kg: PlatePair[] }
  /** Barre (olympique 20, femme 15, EZ 10…) + disques (chargement symétrique par côté). */
  | { kind: 'barbell'; bar_kg: number; plates_kg: PlatePair[] }
  /** Machine / poulie : charges min, min + pas, … ≤ max ; micro-plaque d'appoint facultative (+micro_kg). */
  | { kind: 'machine'; step_kg: number; min_kg: number; max_kg: number; micro_kg?: number | null }
  | { kind: 'kettlebells'; weights_kg: number[] }
  /** Élastiques : niveaux du plus léger au plus résistant (libellés saisis par l'utilisateur). */
  | { kind: 'bands'; levels: string[] }
  /** Poids du corps : lests disponibles (ceinture, gilet…) ; liste vide = sans lest. */
  | { kind: 'bodyweight'; added_weights_kg: number[] };

export type GymEquipment = GymEquipmentConfig & {
  id: number;
  location_id: number;
  name: string; // « Presse à cuisses Technogym », « Haltères », « Barre olympique »
  exercise_ids: string[]; // exercices associés (liens) dans ce lieu
  created_at: ISODateTime;
  updated_at: ISODateTime;
};
/** POST /api/coach/equipment, PUT /api/coach/equipment/:id (le `kind` peut changer ; le lieu doit être à l'utilisateur). */
export type GymEquipmentInput = GymEquipmentConfig & { location_id: number; name: string };

export interface GymLocation {
  id: number;
  name: string; // « Salle » (créé automatiquement à la première utilisation), « Maison », « Hôtel »…
  is_default: boolean; // exactement un lieu par défaut
  equipment: GymEquipment[]; // vide → pas par défaut (barre 2,5 kg, haltères 2 kg, machines 5 kg)
  created_at: ISODateTime;
  updated_at: ISODateTime;
}
/** POST /api/coach/locations, PUT /api/coach/locations/:id. `is_default: true` retire le défaut des autres lieux. */
export interface GymLocationInput {
  name: string;
  is_default?: boolean;
}

/** Lien exercice ↔ équipement d'un lieu (un équipement par exercice et par lieu). */
export interface ExerciseEquipmentLink {
  id: number;
  exercise_id: string;
  equipment_id: number;
  location_id: number; // lieu de l'équipement
  created_at: ISODateTime;
}
/** POST /api/coach/links : crée ou remplace le lien de l'exercice dans le lieu de l'équipement → 201 ExerciseEquipmentLink. */
export interface ExerciseEquipmentLinkInput {
  exercise_id: string;
  equipment_id: number;
}

/* Fourchettes et méthode de progression. */

export type ProgressionMethod = 'double_progression';
/** Origine de la fourchette : réglage de l'exercice, modèle, programme, objectif du profil (ou du programme actif). */
export type ExerciseTargetSource = 'custom' | 'template' | 'program' | 'goal';

export interface ExerciseTarget {
  exercise_id: string;
  rep_min: number;
  rep_max: number;
  work_sets: number; // séries de travail
  method: ProgressionMethod;
  source: ExerciseTargetSource;
  /** Dernière cible enregistrée (séance sauvegardée avec des cibles du coach), null si aucune. */
  last_target: { weight_kg: number | null; reps: number[]; workout_id: string; at: ISODateTime } | null;
  updated_at: ISODateTime | null;
}
/** PUT /api/coach/targets/:exerciseId → ExerciseTarget (source 'custom') ; DELETE → 204 (retour au défaut). */
export interface ExerciseTargetInput {
  rep_min: number; // 1..100
  rep_max: number; // rep_min..100
  work_sets: number; // 1..10
  method?: ProgressionMethod; // défaut 'double_progression'
}

/* Suggestions (double progression, docs/COACH.md §2). */

export type CoachChange = 'increase' | 'reps' | 'same' | 'first_time';

/** Clé de l'explication (traduction côté client) ; `explanation` en est la version française. */
export type CoachReasonKey =
  | 'first_time_loaded' // première fois : série test, charge à choisir
  | 'first_time_bodyweight' // première fois au poids du corps : série test
  | 'increase' // toutes les séries au max → palier suivant
  | 'add_rep' // même charge, +1 rép. sur la première série sous le max
  | 'big_jump' // saut de charge trop grand → +1/+2 rép. au-delà du max avant de monter
  | 'max_load' // aucune charge supérieure disponible sur cet équipement
  | 'hard_session' // une série sous le min : même charge (séance difficile)
  | 'bodyweight_variant' // poids du corps au max sans lest disponible → variante plus difficile
  | 'band_next_level' // élastique au max → niveau suivant
  | 'adjusted' // charge précédente indisponible sur cet équipement → charge réalisable la plus proche
  // Phase 18 — exercices sans charge (catalogue maison) : progression en répétitions ou en durée, jamais en charge.
  | 'gentle_first_time' // première fois : série test, visez {min}–{max} rép.
  | 'gentle_add_rep' // +1 rép. sur la première série sous le max
  | 'gentle_hold' // toutes les séries au max : on garde (ajouter une série si c'est confortable)
  | 'gentle_hard' // une série sous le min : même objectif, sans forcer
  | 'time_first_time' // exercice au temps, première fois : tenez {min} s
  | 'add_time' // +{step} s sur la première série sous la durée max
  | 'time_hold' // toutes les séries à la durée max : on garde
  | 'time_hard'; // une série sous la durée min : même objectif, sans forcer

/** Chargement d'une barre : disques par côté (du plus lourd au plus léger). */
export interface PlateLoading {
  bar_kg: number;
  per_side_kg: number[]; // ex. [15, 2.5] → « 20 kg + de chaque côté : 15 + 2,5 »
  total_kg: number; // charge réalisée (≤ charge demandée si inexacte)
  exact: boolean;
}

export interface CoachSuggestion {
  exercise_id: string;
  equipment_id: number | null; // équipement retenu (lien, dernier utilisé, unique du type) ; null = pas par défaut
  equipment_kind: GymEquipmentKind | null;
  default_steps: boolean; // true : aucun équipement configuré → pas par défaut (inviter à configurer son matériel)
  target: Pick<ExerciseTarget, 'rep_min' | 'rep_max' | 'work_sets' | 'method' | 'source'>;
  weight_kg: number | null; // charge cible (null : à choisir — première fois — ou élastique)
  previous_weight_kg: number | null; // charge de travail de la dernière séance comparable
  delta_kg: number | null; // écart avec la dernière fois (ex. 2.5), null si sans objet
  reps: number[]; // cible de répétitions par série de travail (longueur = work_sets)
  change: CoachChange;
  reason: CoachReasonKey;
  reason_params: Record<string, string | number>;
  explanation: string; // français, court (« Vous avez fait 3×12 la dernière fois → on monte à 62,5 kg. »)
  test_set: boolean; // première fois : faire une série test puis calibrer
  hard_session: boolean; // une série est tombée sous le min la dernière fois
  big_jump: boolean; // palier suivant trop grand (> 10 % ou > 5 kg)
  stagnation: boolean; // 3 séances comparables sans hausse de charge ni du total de répétitions (signal seulement)
  /** Historique utilisé : même exercice et même équipement, repli même exercice, ou aucun. */
  history_match: 'equipment' | 'exercise' | 'none';
  last: { workout_id: string; date: ISODateTime; sets: Array<{ reps: number; weight_kg: number | null; duration_s?: number | null }> } | null;
  plate_loading: PlateLoading | null; // barre configurée uniquement
  next_weight_kg: number | null; // palier suivant réellement disponible au-dessus de la charge cible
  /** Phase 18 : mesure de l'exercice (absent : `reps`). */
  measure?: ExerciseMeasure;
  /** Phase 18 : false = exercice sans charge (aucune progression en charge ; `weight_kg` null). */
  loadable?: boolean;
  /** Phase 18 : exercice au temps — durée cible par série de travail (s) et fourchette de durée ; `reps` reste vide. */
  durations_s?: number[];
  duration_range?: { min_s: number; max_s: number };
}

/**
 * GET /api/coach/suggestions?exercise_ids=a,b,c&location_id=&equipment_ids=&template_id=&program_id=&day_index=
 * → CoachSuggestion[] (même ordre). `exercise_ids` : 1 à 40 ; `location_id` : défaut = lieu par défaut ;
 * `equipment_ids` (facultatif) : liste parallèle, `0` = choix automatique, `-1` = aucun équipement (pas par défaut,
 * historique de l'exercice tout équipement), `n > 0` = équipement de l'utilisateur (sinon 404) ;
 * `template_id` / `program_id`+`day_index` : fourchettes du modèle / programme (sinon réglage de l'exercice,
 * programme actif, objectif du profil).
 */
export type CoachSuggestionsResponse = CoachSuggestion[];

/** Valeurs spéciales de `equipment_ids` (GET /api/coach/suggestions). */
export const COACH_EQUIPMENT_AUTO = 0;
export const COACH_EQUIPMENT_NONE = -1;

/* Historique série par série d'un exercice (docs/COACH.md §1 : « 60 kg × 12, 12, 10 » par séance). */

export interface ExerciseHistorySet {
  set_index: number; // ordre dans l'exercice (échauffements compris)
  reps: number | null;
  weight_kg: number | null; // null : poids du corps / non saisie
  is_warmup: boolean;
  equipment_id: number | null;
  target_reps: number | null; // cible du coach, si la séance en avait une
  target_weight_kg: number | null;
  /** Phase 18 : exercice au temps (durée tenue et durée cible, secondes). */
  duration_s?: number | null;
  target_duration_s?: number | null;
}

export interface ExerciseHistorySession {
  workout_id: string;
  workout_name: string;
  date: ISODateTime; // début de la séance
  location: { id: number; name: string } | null; // null : séance sans lieu ou lieu supprimé
  /** Équipements utilisés pour cet exercice dans la séance (supprimés : absents ; leurs séries gardent equipment_id null). */
  equipment: Array<{ id: number; name: string; kind: GymEquipmentKind }>;
  sets: ExerciseHistorySet[]; // séries faites uniquement, dans l'ordre
}

/**
 * GET /api/exercises/:id/history?equipment_id=&limit=&before= → ExerciseHistoryPage
 * Séances terminées de l'utilisateur contenant l'exercice, de la plus récente à la plus ancienne.
 * `equipment_id` : séries faites avec cet équipement uniquement (équipement d'autrui → 404) ; `limit` : 1..50 (défaut 10) ;
 * `before` : date ISO exclusive (curseur `next_before` de la page précédente).
 */
export interface ExerciseHistoryPage {
  exercise_id: string;
  equipment_id: number | null;
  sessions: ExerciseHistorySession[];
  next_before: ISODateTime | null; // null : plus rien
}

/* « Le coach me propose une séance » (docs/COACH.md §4). */

export type CoachFocus = 'full' | 'upper' | 'lower' | 'push' | 'pull' | 'legs';
export type MovementPattern = 'push' | 'pull' | 'legs' | 'core' | 'other';

/** POST /api/coach/session */
export interface CoachSessionRequest {
  minutes: number; // 20..120
  location_id?: number | null; // défaut : lieu par défaut
  avoid_muscles: string[]; // clés de muscles (douleur) ; exercices touchant ces muscles exclus
  focus?: CoachFocus | null; // absent : jour suivant du programme actif, sinon corps entier équilibré
  comfort?: boolean; // mode senior / grand confort (séance plus courte, machines, fourchettes plus hautes)
  use_program?: boolean; // défaut true : suivre le programme actif s'il existe (ignoré si `focus` est fourni)
  seed?: number; // graine (« proposer une autre séance ») ; défaut : stable pour la journée
}

export type CoachWhyKey = 'program' | 'compound' | 'isolation' | 'practiced' | 'balance' | 'stable' | 'replaced';

export interface CoachSessionExercise {
  exercise: ExerciseSummary;
  pattern: MovementPattern;
  compound: boolean;
  sets: number; // séries de travail
  rest_s: number;
  warmup: Array<{ weight_kg: number; reps: number }>; // échauffement proposé (premier exercice lourd)
  suggestion: CoachSuggestion;
  why: string; // « pourquoi » court en français
  why_keys: CoachWhyKey[];
  why_params: Record<string, string | number>;
}

export interface CoachSessionResponse {
  /** Séance prête (non enregistrée) : à envoyer telle quelle (ou modifiée) à PUT /api/workouts/:id pour démarrer. */
  workout: WorkoutUpsert;
  exercises: CoachSessionExercise[];
  source: 'program' | 'goal';
  program: { program_id: number; program_name: string; day_index: number; day_name: string } | null;
  goal: TrainingGoal;
  level: ExerciseLevel;
  comfort: boolean;
  location_id: number;
  estimated_minutes: number;
  recovering_muscles: string[]; // muscles travaillés lourdement il y a moins de 48 h (évités)
  default_steps: boolean; // au moins un exercice sans matériel configuré
  seed: number;
}

/** Routes du coach (toutes filtrées par utilisateur ; ressource d'autrui → 404) :
 * GET /api/coach/locations → GymLocation[] (crée « Salle » par défaut à la première utilisation)
 * POST /api/coach/locations → 201 GymLocation ; PUT/DELETE /api/coach/locations/:id (→ GymLocation / 204)
 * GET /api/coach/equipment?location_id= → GymEquipment[] ; POST → 201 ; PUT/DELETE /api/coach/equipment/:id
 * GET /api/coach/links?location_id=&exercise_id= → ExerciseEquipmentLink[] ; POST → 201 ; DELETE /api/coach/links/:id → 204
 * GET /api/coach/targets → ExerciseTarget[] (réglages personnalisés) ;
 * GET/PUT/DELETE /api/coach/targets/:exerciseId → ExerciseTarget effectif / ExerciseTarget / 204
 * GET /api/coach/suggestions → CoachSuggestion[] ; POST /api/coach/session → CoachSessionResponse
 * GET /api/exercises/:id/last?equipment_id= et /progress?equipment_id= : historique par équipement.
 * GET /api/exercises/:id/history?equipment_id=&limit=&before= → ExerciseHistoryPage (série par série).
 */

// ───────────────────────── Préférences (phase 12, voir docs/LANCEMENT_PUBLIC.md) ─────────────────────────

export type AppLocale = 'fr' | 'de' | 'it' | 'en';
export const APP_LOCALES: ReadonlyArray<{ key: AppLocale; label: string }> = [
  { key: 'fr', label: 'Français' },
  { key: 'de', label: 'Deutsch' },
  { key: 'it', label: 'Italiano' },
  { key: 'en', label: 'English' },
];
export type UnitSystem = 'metric' | 'imperial';
export type ThemePreference = 'auto' | 'light' | 'dark';

/** Noms des repas : par défaut selon le pays, personnalisables. */
export interface MealSlotPreference {
  key: MealKey; // repas standard ou prise supplémentaire
  label: string | null; // null = libellé par défaut selon langue + pays
  enabled: boolean;
  share: number; // part de l'objectif calorique (0..1), somme ≈ 1
}

/** GET /api/account/preferences → UserPreferences ; PUT accepte Partial<UserPreferences> (objet strict) et renvoie les préférences complètes. */
export interface UserPreferences {
  locale: AppLocale;
  region: string; // code pays ISO 3166-1 alpha-2 (CH, FR, BE, CA, DE, AT, IT, GB, US…)
  timezone: string; // IANA (Europe/Zurich…)
  unit_system: UnitSystem;
  energy_unit: 'kcal' | 'kj';
  theme: ThemePreference;
  comfort: boolean; // mode « grand confort »
  meals: MealSlotPreference[];
  donation_prompts: boolean; // carte de remerciement occasionnelle
  /** Phase 19 : jeûne intermittent affiché (masqué par défaut). */
  fasting: boolean;
  /**
   * Phase 18 : ajouter l'énergie estimée des activités cardio à l'objectif calorique affiché du jour (désactivé par
   * défaut ; l'objectif enregistré n'est jamais modifié). Facultatif en entrée de PUT.
   */
  activity_to_target: boolean;
  /** Phase 22 : régularité et badges affichés (activé par défaut, désactivable). Facultatif en entrée de PUT. */
  badges: boolean;
  /**
   * Phase 22 : saisie vocale proposée (désactivée par défaut ; l'activer suppose d'avoir lu l'avertissement :
   * l'audio est traité par Apple ou Google via le navigateur). Facultatif en entrée de PUT.
   */
  voice_input: boolean;
  /** Phase 22 : visite guidée terminée ou passée. Facultatif en entrée de PUT. */
  tour_done: boolean;
}

// ───────────────────────── Phase 19 « Nutrition + » ─────────────────────────

/**
 * POST /api/diary/copy : copie un repas (`from_meal`) ou toute une journée (`from_meal` absent) vers une date (et un
 * repas pour la copie d'un repas). L'eau n'est jamais copiée. Idempotent : une entrée déjà copiée dans la cible
 * n'est pas recopiée. Date cible au plus J+7 (fuseau de l'utilisateur).
 */
export interface DiaryCopyRequest {
  from_date: ISODate;
  from_meal?: MealKey;
  to_date: ISODate;
  /** Obligatoire avec `from_meal` ; interdit pour la copie d'une journée (chaque repas garde le sien). */
  to_meal?: MealKey;
}
export interface DiaryCopyResponse {
  created: DiaryEntry[];
  /** Entrées déjà présentes dans la cible (copie précédente) : non recopiées. */
  skipped: number;
}

/** Repas récent ou habituel proposé pour un repas vide (calcul serveur, sans IA). */
export interface MealSuggestionSource {
  date: ISODate;
  meal: MealKey;
  count: number; // nombre d'aliments
  kcal: number;
  names: string[]; // aperçu (5 au plus)
}
export interface MealShortcut {
  /** Dernier jour (7 jours au plus avant) où ce repas a été saisi : « Comme hier » / « Comme mardi ». */
  previous: MealSuggestionSource | null;
  /** Même ensemble d'aliments au moins 3 fois sur les 14 derniers jours : « votre petit-déjeuner habituel ». */
  usual: (MealSuggestionSource & { occurrences: number }) | null;
}
/** GET /api/diary/:date/shortcuts → raccourcis des repas vides de ce jour (repas avec des entrées : absents). */
export interface DiaryShortcuts {
  date: ISODate;
  meals: Partial<Record<MealKey, MealShortcut>>;
}

/** Séances de la semaine par type d'activité (point d'extension : cardio). */
export interface WeeklyActivity {
  kind: string; // 'strength' (musculation), 'cardio' (phase 18)
  sessions: number;
  minutes: number;
}
export interface WeeklyReviewDay {
  date: ISODate;
  logged: boolean; // au moins une entrée de journal
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  water_ml: number;
  day_type: DayType;
  targets: NutritionTargets | null;
  /** Énergie à ±10 % de l'objectif du jour (null : jour non saisi, sans objectif ou à venir). */
  in_target: boolean | null;
  future: boolean;
}
export type ReviewInsightKey =
  | 'logging_full'
  | 'logging_good'
  | 'logging_some'
  | 'logging_none'
  | 'target_days'
  | 'energy_above'
  | 'energy_below'
  | 'protein_good'
  | 'protein_low'
  | 'water_good'
  | 'water_low'
  | 'activity'
  | 'weight_change';
export interface ReviewInsight {
  key: ReviewInsightKey;
  tone: 'positive' | 'neutral' | 'tip';
  /** Paramètres métriques (kcal, g, ml, kg, nombres) ; le client les formate dans les unités de l'utilisateur. */
  params: Record<string, number>;
}
/** GET /api/review/week?start=YYYY-MM-DD (lundi ; défaut : semaine précédente complète) → WeeklyReview. */
export interface WeeklyReview {
  week_start: ISODate; // lundi
  week_end: ISODate; // dimanche
  today: ISODate;
  current: boolean; // semaine en cours
  days_elapsed: number; // jours écoulés (aujourd'hui compris)
  days: WeeklyReviewDay[];
  logged_days: number;
  in_target_days: number;
  /** Moyennes des jours saisis (null si aucun) et objectifs moyens des mêmes jours. */
  averages: { kcal: number; protein_g: number; carbs_g: number; fat_g: number } | null;
  target_averages: { kcal: number; protein_g: number; carbs_g: number; fat_g: number } | null;
  water: { avg_ml: number; days_reached: number; target_ml: number | null };
  /** Pesées de la semaine : moyenne, première et dernière, écart avec la moyenne de la semaine précédente. */
  weight: {
    avg_kg: number;
    first_kg: number;
    last_kg: number;
    entries: number;
    previous_avg_kg: number | null;
    change_kg: number | null;
  } | null;
  activities: WeeklyActivity[];
  insights: ReviewInsight[];
  /** Semaine suivante consultable (pas au-delà de la semaine en cours). */
  has_next: boolean;
}
/** GET/PUT /api/review/settings : notification facultative du lundi matin (désactivée par défaut). */
export interface ReviewSettings {
  push_enabled: boolean;
  push_time: string; // HH:MM, heure locale, le lundi
}

export type FastPreset = '12:12' | '14:10' | '16:8' | '18:6' | 'custom';
export interface Fast {
  id: number;
  client_id: string;
  started_at: ISODateTime;
  ended_at: ISODateTime | null;
  target_minutes: number;
  preset: FastPreset;
  notify: boolean;
  /** Jeûne terminé ayant atteint sa durée cible. */
  completed: boolean;
}
/** GET /api/fasts → jeûne en cours, historique (30 derniers terminés), série et statistiques. */
export interface FastingState {
  active: Fast | null;
  history: Fast[];
  /** Jours consécutifs (jusqu'à aujourd'hui ou hier) avec un jeûne terminé ayant atteint sa cible. */
  streak_days: number;
  completed_count: number;
  longest_minutes: number;
}
/** POST /api/fasts : démarre un jeûne (idempotent par `client_id`). */
export interface FastStartRequest {
  client_id: string;
  started_at?: ISODateTime; // défaut : maintenant ; jamais dans le futur
  target_minutes: number; // 60 à 4320
  preset: FastPreset;
  notify?: boolean;
}
/** PUT /api/fasts/:id : corrige le début, la fin (jeûne terminé), la cible ou la notification. */
export interface FastUpdateRequest {
  started_at?: ISODateTime;
  ended_at?: ISODateTime;
  target_minutes?: number;
  preset?: FastPreset;
  notify?: boolean;
}
/** POST /api/fasts/:id/end : termine le jeûne en cours (défaut : maintenant). */
export interface FastEndRequest {
  ended_at?: ISODateTime;
}

/** POST /api/photo-memory/learn : aliments enregistrés après une analyse photo (corrections à mémoriser). */
export interface PhotoLearnItem {
  /** Libellé et quantité proposés à l'origine par l'IA. */
  ai_name: string;
  ai_quantity_g: number;
  /** Valeurs finales enregistrées. */
  name: string;
  quantity_g: number;
  food_id?: number | null;
  per100: Macros;
  /** La correction mémorisée appliquée a été annulée par l'utilisateur : elle est oubliée. */
  undone?: boolean;
}
export interface PhotoLearnResponse {
  learned: number;
  forgotten: number;
}
/** GET /api/photo-memory → corrections mémorisées (profil). */
export interface PhotoMemoryEntry {
  id: number;
  label: string;
  food_id: number | null;
  food_name: string | null;
  quantity_factor: number;
  uses: number;
  applied_count: number;
  updated_at: ISODateTime;
}

// ───────────────────────── Phase 22 « Social et accessibilité » ─────────────────────────
// Voir docs/SOCIAL.md et docs/SECURITE.md §6. Aucun identifiant interne de compte n'est exposé : un autre
// utilisateur n'est désigné que par son **pseudo** et un identifiant public opaque (`public_id`, 128 bits aléatoires).
// Entre amis et dans un groupe : pseudo, avancement des défis, séances terminées (nom, date, durée) seulement.

/** Profil social de l'utilisateur courant (GET/PUT /api/social/profile). `pseudo` null : pas encore choisi. */
export interface SocialProfile {
  pseudo: string | null;
  /** Trouvable par la recherche de pseudo exact (désactivé : réponse identique à « pseudo inconnu »). */
  discoverable: boolean;
  /** Mes séances terminées (nom, date, durée) visibles par mes amis et les membres de mes groupes. */
  show_workouts: boolean;
}
export interface SocialProfileInput {
  pseudo?: string;
  discoverable?: boolean;
  show_workouts?: boolean;
}

/** Relation avec un autre compte, du point de vue de l'utilisateur courant. */
export type SocialRelation = 'none' | 'friend' | 'request_sent' | 'request_received';

/** Autre utilisateur tel qu'il est visible : pseudo et identifiant public uniquement. */
export interface SocialPerson {
  public_id: string;
  pseudo: string;
}

/** POST /api/social/search { pseudo } : pseudo exact. `result` null si inconnu, non trouvable ou bloqué (identique). */
export interface SocialSearchResponse {
  result: (SocialPerson & { relation: SocialRelation }) | null;
}

export interface FriendRequest {
  id: number;
  person: SocialPerson;
  created_at: ISODateTime;
}
export interface Friend extends SocialPerson {
  since: ISODateTime;
}
/** GET /api/social/friends */
export interface FriendsOverview {
  friends: Friend[];
  incoming: FriendRequest[];
  outgoing: FriendRequest[];
  /** Comptes bloqués par l'utilisateur (pseudo actuel). */
  blocked: Array<SocialPerson & { since: ISODateTime }>;
}

/** Séance terminée visible par un ami / un membre de groupe : jamais de charges, de notes ni de données de santé. */
export interface SharedActivity {
  kind: 'workout' | 'cardio';
  /** Nom de la séance (musculation) ; null pour le cardio (voir `activity`). */
  name: string | null;
  activity: CardioActivity | null;
  date: ISODate;
  duration_s: number | null;
}
/** GET /api/social/people/:publicId : ami ou membre d'un groupe commun ; sinon 404. */
export interface PersonActivity {
  person: SocialPerson;
  relation: SocialRelation;
  /** false : la personne ne montre pas ses séances (liste vide). */
  shows_workouts: boolean;
  activities: SharedActivity[];
}

export interface SocialGroupSummary {
  id: number;
  name: string;
  member_count: number;
  is_owner: boolean;
}
export interface SocialGroupMember extends SocialPerson {
  is_owner: boolean;
  is_me: boolean;
}
export interface SocialGroup extends SocialGroupSummary {
  members: SocialGroupMember[];
  /** Invitations en attente (visibles du propriétaire seulement). */
  pending: SocialPerson[];
  challenges: ChallengeSummary[];
}
export interface GroupInvite {
  id: number;
  group_name: string;
  from: SocialPerson;
  created_at: ISODateTime;
}

/** Mesures possibles d'un défi : jamais le poids ni une donnée de santé. */
export type ChallengeMetric = 'workouts' | 'cardio_minutes' | 'logged_days' | 'active_days';
export interface ChallengeInput {
  title: string;
  metric: ChallengeMetric;
  /** Objectif facultatif (même unité que la mesure). */
  target: number | null;
  start_date: ISODate;
  end_date: ISODate;
  /** Classement affiché (désactivable). */
  leaderboard: boolean;
  /** Défi de groupe (tous les membres invités) ou défi entre amis (`friends`, identifiants publics). */
  group_id?: number | null;
  friends?: string[];
}
export type ChallengeStatus = 'upcoming' | 'running' | 'finished';
export interface ChallengeSummary {
  id: number;
  title: string;
  metric: ChallengeMetric;
  target: number | null;
  start_date: ISODate;
  end_date: ISODate;
  leaderboard: boolean;
  status: ChallengeStatus;
  group_name: string | null;
  is_owner: boolean;
  /** 'invited' : invitation à accepter ; 'joined' : participant. */
  my_state: 'invited' | 'joined';
  my_value: number;
}
export interface ChallengeParticipant extends SocialPerson {
  is_me: boolean;
  /** null quand le classement est désactivé (seule ma valeur est affichée). */
  value: number | null;
  /** Rang (1 = premier, ex aequo possibles) ; null sans classement. */
  rank: number | null;
  reached_target: boolean;
}
export interface Challenge extends ChallengeSummary {
  participants: ChallengeParticipant[];
  /** Total des participants (classement activé seulement ; null sinon : aucune valeur d'autrui déduite). */
  total: number | null;
  invited_count: number;
}

/** Catégories partageables avec un coach / un proche (lecture seule). */
export type ShareCategory = 'training' | 'nutrition' | 'weight' | 'measurements';
export type ShareStatus = 'pending' | 'active' | 'revoked' | 'declined' | 'expired' | 'ended';
export interface ShareInput {
  /** Ami choisi (identifiant public) : le partage se fait de compte à compte, entre amis seulement. */
  friend: string;
  categories: ShareCategory[];
  /** Dernier jour inclus (facultatif). */
  expires_on: ISODate | null;
}
export interface ShareUpdate {
  categories?: ShareCategory[];
  expires_on?: ISODate | null;
}
export interface Share {
  id: number;
  /** Autre partie : le coach (partage donné) ou le propriétaire des données (partage reçu). */
  person: SocialPerson;
  categories: ShareCategory[];
  status: ShareStatus;
  expires_on: ISODate | null;
  created_at: ISODateTime;
  accepted_at: ISODateTime | null;
  ended_at: ISODateTime | null;
  last_viewed_at: ISODateTime | null;
}
/** GET /api/shares */
export interface SharesOverview {
  given: Share[];
  received: Share[];
}
/** Journal des consultations d'un partage (propriétaire seulement). */
export interface ShareView {
  at: ISODateTime;
  category: ShareCategory;
}
/** GET /api/shared/:id (coach) : en-tête du partage reçu. */
export interface SharedOverview {
  id: number;
  owner: SocialPerson;
  categories: ShareCategory[];
  expires_on: ISODate | null;
}
export interface SharedTraining {
  workouts: Array<{
    name: string;
    date: ISODate;
    duration_s: number | null;
    exercises: Array<{ name: string; sets: Array<{ reps: number | null; weight_kg: number | null; duration_s: number | null }> }>;
  }>;
  cardio: Array<{ activity: CardioActivity; date: ISODate; duration_s: number; distance_m: number | null }>;
}
export interface SharedNutritionDay {
  date: ISODate;
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  water_ml: number;
  entries: Array<{ meal: MealKey; name: string; quantity_g: number; kcal: number }>;
}
export interface SharedNutrition {
  days: SharedNutritionDay[];
}
export interface SharedWeights {
  weights: Array<{ date: ISODate; weight_kg: number }>;
}
export interface SharedMeasurements {
  measurements: Array<Omit<Measurement, 'id'>>;
}

/** Régularité et badges (GET /api/motivation), calculés à la lecture, sans culpabilisation. */
export type BadgeKey =
  | 'first_workout'
  | 'workouts_10'
  | 'workouts_50'
  | 'workouts_100'
  | 'first_cardio'
  | 'cardio_hours_10'
  | 'logged_days_7'
  | 'logged_days_30'
  | 'logged_days_100'
  | 'active_weeks_4'
  | 'active_weeks_12';
export interface Badge {
  key: BadgeKey;
  earned: boolean;
  value: number;
  target: number;
}
export interface Motivation {
  /** Préférence `badges` : false → aucune donnée calculée (badges et régularité masqués). */
  enabled: boolean;
  /** Jours actifs (séance ou cardio) sur les 7 et 28 derniers jours. */
  active_days_7: number;
  active_days_28: number;
  /** Semaines actives d'affilée jusqu'à cette semaine (ou la précédente si celle-ci n'a pas encore d'activité). */
  active_weeks_streak: number;
  active_weeks_total: number;
  logged_days_total: number;
  badges: Badge[];
}

/** Liste de courses manuelle (phase 22), imprimable. Quantités en métrique (g, kg, ml, l) ou en pièces. */
export type ShoppingUnit = 'g' | 'kg' | 'ml' | 'l' | 'piece';
export interface ShoppingListItem {
  id: number;
  label: string;
  quantity: number | null;
  unit: ShoppingUnit | null;
  checked: boolean;
  position: number;
}
export interface ShoppingListItemInput {
  label: string;
  quantity?: number | null;
  unit?: ShoppingUnit | null;
}
export interface ShoppingListItemUpdate {
  label?: string;
  quantity?: number | null;
  unit?: ShoppingUnit | null;
  checked?: boolean;
}
/** POST /api/shopping/from-recipe : ajoute les ingrédients d'une recette personnelle (grammes × facteur de portions). */
export interface ShoppingFromRecipe {
  recipe_id: number;
  servings?: number;
}

// ───────────────────────── Santé et données (phase 21, docs/DONNEES.md) ─────────────────────────

/**
 * Réglages du suivi bien-être (GET/PUT /api/wellbeing/settings). Par défaut : sommeil, pas, énergie et humeur
 * activés ; tension et fréquence cardiaque au repos désactivées ; carte « Aujourd'hui » désactivée.
 */
export interface WellbeingSettings {
  enabled: boolean;
  vitals_enabled: boolean;
  today_card: boolean;
}

/** Échelle simple de 1 (très mauvais / très bas) à 5 (très bon / très haut). */
export type Scale5 = 1 | 2 | 3 | 4 | 5;

/** Mesures quotidiennes : une valeur par jour et par mesure (null : non renseignée). */
export const WELLBEING_FIELDS = ['sleep_min', 'sleep_quality', 'steps', 'energy', 'mood', 'resting_hr'] as const;
export type WellbeingField = (typeof WELLBEING_FIELDS)[number];

/** Journée de bien-être. Unités : minutes de sommeil, pas, battements par minute. */
export interface WellbeingDay {
  date: ISODate;
  sleep_min: number | null;
  sleep_quality: number | null; // 1 à 5
  steps: number | null;
  energy: number | null; // 1 à 5
  mood: number | null; // 1 à 5
  resting_hr: number | null; // bpm
}

/** PUT /api/wellbeing/day : seules les mesures présentes sont modifiées ; null efface la mesure. */
export type WellbeingDayInput = { date: ISODate } & Partial<Omit<WellbeingDay, 'date'>>;

/** Mesure de tension artérielle (mmHg), plusieurs par jour possibles. */
export interface BloodPressureEntry {
  id: number;
  measured_at: ISODateTime;
  date: ISODate; // jour local
  systolic: number;
  diastolic: number;
  pulse: number | null; // bpm
  note: string | null;
}

export interface BloodPressureInput {
  measured_at: ISODateTime;
  systolic: number;
  diastolic: number;
  pulse?: number | null;
  note?: string | null;
}

/**
 * Routes du bien-être (filtrées par utilisateur ; mesure d'autrui → 404) :
 * GET/PUT /api/wellbeing/settings → WellbeingSettings
 * GET /api/wellbeing?from=&to= → WellbeingDay[] (jours renseignés seulement, 366 jours au plus)
 * PUT /api/wellbeing/day → WellbeingDay | null (null : plus aucune mesure ce jour-là)
 * GET /api/blood-pressure?from=&to= → BloodPressureEntry[] ; POST → 201 BloodPressureEntry ;
 * DELETE /api/blood-pressure/:id → 204
 */

// ── Rapport pour le médecin ou le coach (GET /api/report?from=&to=&sections=a,b) ──

export const REPORT_SECTIONS = ['weight', 'measurements', 'nutrition', 'training', 'cardio', 'wellbeing', 'vitals'] as const;
export type ReportSection = (typeof REPORT_SECTIONS)[number];

export interface ReportStat {
  avg: number | null;
  min: number | null;
  max: number | null;
  count: number;
}

export interface HealthReport {
  from: ISODate;
  to: ISODate;
  generated_at: ISODateTime;
  sections: ReportSection[];
  user: { display_name: string; birth_year: number | null; sex: Sex | null; height_cm: number | null };
  weight?: {
    entries: Array<{ date: ISODate; weight_kg: number }>;
    first: number | null;
    last: number | null;
    change_kg: number | null;
    stat: ReportStat;
  };
  measurements?: { first: Measurement | null; last: Measurement | null; count: number };
  nutrition?: {
    days_logged: number;
    kcal: ReportStat;
    protein_g: ReportStat;
    carbs_g: ReportStat;
    fat_g: ReportStat;
    water_ml: ReportStat;
    target_kcal: number | null;
  };
  training?: {
    sessions: number;
    total_minutes: number;
    per_week: number;
    sets: number;
    recent: Array<{ date: ISODate; name: string; minutes: number; sets: number }>;
  };
  cardio?: {
    sessions: number;
    duration_s: number;
    distance_m: number;
    energy_kcal: number;
    by_activity: Array<{ activity: CardioActivity; sessions: number; duration_s: number; distance_m: number }>;
  };
  wellbeing?: { days: number; sleep_min: ReportStat; sleep_quality: ReportStat; steps: ReportStat; energy: ReportStat; mood: ReportStat };
  vitals?: { systolic: ReportStat; diastolic: ReportStat; pulse: ReportStat; resting_hr: ReportStat; readings: BloodPressureEntry[] };
}

// ── Export CSV et import CSV / JSON (docs/DONNEES.md) ──

/** Domaines de l'export CSV : GET /api/data/export?domain=&from=&to=&sep=semicolon|comma (réauthentification). */
export const EXPORT_DOMAINS = ['diary', 'weights', 'measurements', 'workouts', 'cardio', 'wellbeing', 'blood_pressure'] as const;
export type ExportDomain = (typeof EXPORT_DOMAINS)[number];

/** Types importables depuis un CSV FitWebApp (une table par fichier). */
export const IMPORT_KINDS = ['weights', 'measurements', 'diary', 'wellbeing', 'blood_pressure'] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];

/**
 * Source d'un import : `csv` (CSV FitWebApp, `kind` obligatoire), `json` (export du compte ou format
 * `fitwebapp-import`, y compris les données préparées par l'import Apple Santé dans le navigateur), `mfp`
 * (MyFitnessPal, fichier « Nutrition Summary »).
 */
export type ImportSource = 'csv' | 'json' | 'mfp';
/** Doublons : `skip` garde la valeur existante, `replace` la remplace. */
export type ImportMode = 'skip' | 'replace';

/** POST /api/data/import/preview et POST /api/data/import (5 Mo et 20 000 lignes au plus). */
export interface ImportRequest {
  source: ImportSource;
  kind?: ImportKind;
  content: string;
  mode?: ImportMode;
  /** Origine pour le journal d'audit (`apple_health` : export Apple Santé lu dans le navigateur). */
  origin?: 'file' | 'apple_health';
}

export interface ImportLineError {
  line: number; // ligne du fichier (CSV, en-tête = 1) ou rang de l'élément (JSON, à partir de 1)
  kind: ImportKind | null;
  message: string; // français
  key: string; // clé traduisible (espace `health`, `import.errors.<key>`)
  params?: Record<string, string | number>;
}

export interface ImportKindCount {
  kind: ImportKind;
  rows: number; // lignes valides
  new: number;
  duplicates: number; // déjà présentes en base (ou en double dans le fichier)
}

export interface ImportPreview {
  counts: ImportKindCount[];
  errors: ImportLineError[]; // 200 premières erreurs
  error_count: number;
  sample: Array<{ kind: ImportKind; line: number; values: Record<string, string | number | null>; duplicate: boolean }>;
  separator: ';' | ',' | '\t' | null; // séparateur détecté (CSV)
}

export interface ImportResult {
  imported: number;
  replaced: number;
  skipped: number;
  errors: number;
  counts: ImportKindCount[];
}

// ── Raccourcis iPhone : jetons d'accès personnels (docs/SECURITE.md §6) ──

export const SHORTCUT_SCOPES = ['water:write', 'weight:write', 'steps:write', 'wellbeing:write'] as const;
export type ShortcutScope = (typeof SHORTCUT_SCOPES)[number];
export const SHORTCUT_EXPIRY_DAYS = [30, 90, 180, 365] as const;
export type ShortcutExpiryDays = (typeof SHORTCUT_EXPIRY_DAYS)[number];

export interface ShortcutToken {
  id: number;
  name: string;
  prefix: string; // 8 premiers caractères (« fwa_ab12 »)
  scopes: ShortcutScope[];
  created_at: ISODateTime;
  expires_at: ISODateTime;
  last_used_at: ISODateTime | null;
  use_count: number;
  revoked_at: ISODateTime | null;
  status: 'active' | 'expired' | 'revoked';
}

export interface ShortcutTokenInput {
  name: string;
  scopes: ShortcutScope[];
  expires_days: ShortcutExpiryDays;
}

/**
 * GET /api/shortcut-tokens → ShortcutToken[] ; POST → 201 ShortcutTokenCreated (réauthentification ; le jeton en
 * clair n'est renvoyé qu'ici, une seule fois) ; DELETE /api/shortcut-tokens/:id → 204 (révocation).
 */
export interface ShortcutTokenCreated {
  token: string;
  item: ShortcutToken;
}

/**
 * Routes des Raccourcis (en-tête `Authorization: Bearer <jeton>` uniquement, jamais de cookie ; aucune lecture) :
 * POST /api/shortcuts/water { ml } | { fl_oz } (water:write)
 * POST /api/shortcuts/weight { kg } | { lb } (weight:write)
 * POST /api/shortcuts/steps { steps, date? } (steps:write)
 * POST /api/shortcuts/wellbeing { sleep_min?, sleep_quality?, energy?, mood?, resting_hr?, systolic?, diastolic?, pulse?, date? }
 * (wellbeing:write) → 200 ShortcutResult ; 401 jeton absent, invalide, expiré ou révoqué ; 403 portée manquante ;
 * 429 débit dépassé.
 */
export interface ShortcutResult {
  ok: true;
  message: string; // confirmation dans la langue du compte, sans aucune donnée lue en base
}
