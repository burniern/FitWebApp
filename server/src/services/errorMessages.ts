/**
 * Catalogue des messages d'erreur du serveur (phase 14) : clé stable → texte français de référence.
 *
 * Les réponses d'erreur portent `{ code, message, key?, params? }` (shared/types.ts `ApiError`). Le client traduit
 * `key` avec l'espace de noms `server` (`web/src/locales/<langue>/server.json`, section `errors`), avec repli sur le
 * code (`codes.<CODE>`) puis sur le message français. Une erreur levée sans clé explicite reçoit la clé dont le texte
 * français est identique (`errorKeyOf`) : il suffit d'ajouter le texte ici pour qu'il devienne traduisible.
 * Paramètres : `{{nom}}` (syntaxe i18next), remplacés par `params.nom`.
 *
 * Un test vérifie que chaque texte est identique à `web/src/locales/fr/server.json` (`errors.<clé>`).
 */
export const ERROR_MESSAGES = {
  // ── Ressources introuvables ──
  resource_not_found: 'Ressource introuvable.',
  food_not_found: 'Aliment introuvable.',
  recipe_not_found: 'Recette introuvable.',
  plan_not_found: 'Plan introuvable.',
  plan_recipe_not_found: 'Recette introuvable dans ce plan.',
  template_not_found: 'Modèle de séance introuvable.',
  diary_entry_not_found: 'Entrée du journal introuvable.',
  water_not_found: 'Ajout d’eau introuvable.',
  meal_favorite_not_found: 'Repas favori introuvable.',
  slot_not_found: 'Repas prévu introuvable.',
  shopping_item_not_found: 'Article introuvable.',
  program_not_found: 'Programme introuvable.',
  exercise_not_found: 'Exercice introuvable.',
  workout_not_found: 'Séance introuvable.',
  cardio_not_found: 'Séance de cardio introuvable.',
  set_not_found: 'Série introuvable.',
  weight_not_found: 'Pesée introuvable.',
  measurement_not_found: 'Mensuration introuvable.',
  location_not_found: 'Lieu introuvable.',
  equipment_not_found: 'Équipement introuvable.',
  user_not_found: 'Utilisateur introuvable.',
  session_not_found: 'Session introuvable.',
  passkey_not_found: 'Passkey introuvable.',
  link_invalid: 'Lien invalide, expiré ou déjà utilisé.',
  reset_link_invalid: 'Lien de réinitialisation invalide, expiré ou déjà utilisé.',
  invitation_invalid: 'Invitation invalide, expirée ou déjà utilisée.',
  off_product_not_found: 'Produit introuvable dans Open Food Facts. Vous pouvez le créer manuellement.',

  // ── Connexion et compte ──
  session_expired: 'Session absente ou expirée. Veuillez vous reconnecter.',
  auth_required: 'Authentification requise.',
  code_incorrect: 'Code incorrect.',
  login_step_expired: 'Étape de connexion expirée. Recommencez avec votre mot de passe.',
  passkey_verify_failed: 'La passkey n’a pas pu être vérifiée. Réessayez.',
  passkey_request_expired: 'Demande de passkey expirée. Recommencez.',
  passkey_register_failed: 'La passkey n’a pas pu être enregistrée. Réessayez.',
  passkey_already_registered: 'Cette passkey est déjà enregistrée.',
  reauth_required: 'Confirmez votre identité pour effectuer cette action.',
  twofa_required: 'Configurez d’abord la double authentification (obligatoire pour les comptes d’administration).',
  consent_required: 'Acceptez d’abord les conditions d’utilisation et le traitement de vos données de santé.',
  health_consent_required: 'Votre consentement au traitement de vos données de santé est nécessaire pour utiliser FitWebApp.',
  terms_updated: 'Les conditions ont été mises à jour entre-temps : rechargez la page et relisez-les.',
  username_taken: 'Ce nom d’utilisateur est déjà pris.',
  email_refused: 'Cette adresse ne peut pas être associée à votre compte. Choisissez-en une autre.',
  email_disposable: 'Les adresses e-mail jetables ne sont pas acceptées : utilisez une adresse durable.',
  email_change_limit: 'Trop de changements d’adresse demandés. Réessayez dans une heure.',
  email_send_failed: 'L’e-mail n’a pas pu être envoyé. Réessayez plus tard ou générez un lien dans l’administration des comptes.',
  too_many_requests_pending: 'Trop de demandes en cours. Réessayez dans quelques minutes.',
  turnstile_failed: 'La vérification anti-robot a échoué ou a expiré. Recommencez la vérification puis réessayez.',
  turnstile_unavailable: 'La vérification anti-robot est momentanément indisponible. Réessayez dans un instant.',
  last_2fa_method: 'Impossible : c’est votre dernière méthode de double authentification. Ajoutez-en une autre d’abord.',
  totp_already_configured: 'L’application d’authentification est déjà configurée.',
  totp_already_configured_disable: 'L’application d’authentification est déjà configurée. Désactivez-la d’abord.',
  totp_setup_expired: 'Configuration expirée : recommencez (nouveau QR code).',
  totp_not_configured: 'Aucune application d’authentification n’est configurée.',
  twofa_first: 'Configurez d’abord une double authentification.',
  no_2fa_password_only: 'Aucune double authentification n’est configurée : saisissez seulement votre mot de passe.',
  no_totp_use_other: 'Aucune application d’authentification n’est configurée : utilisez un code de secours ou votre passkey.',
  no_password_use_passkey: 'Ce compte n’a pas de mot de passe : confirmez avec votre passkey.',
  no_passkey: 'Aucune passkey n’est enregistrée pour ce compte.',

  // ── Intelligence artificielle ──
  ai_disabled_no_key: 'Les fonctions IA sont désactivées : aucune clé API Anthropic n’est configurée (ANTHROPIC_API_KEY).',
  ai_disabled: 'Les fonctions IA sont momentanément désactivées. Toutes les autres fonctions restent disponibles.',
  ai_email_unverified: 'Confirmez d’abord votre adresse e-mail (lien reçu par e-mail) pour utiliser les fonctions IA.',
  ai_budget: 'Le budget mensuel de l’IA est atteint : les fonctions IA reprendront le mois prochain. Toutes les autres fonctions restent disponibles.',
  ai_daily_cap: 'Quota quotidien d’analyses IA atteint ({{limit}}/jour).',
  ai_quota_photo_day: 'Quota IA atteint ({{limit}} analyse(s) de photo par jour). Prochain renouvellement : {{date}}.',
  ai_quota_photo_week: 'Quota IA atteint ({{limit}} analyse(s) de photo par semaine). Prochain renouvellement : {{date}}.',
  ai_quota_photo_month: 'Quota IA atteint ({{limit}} analyse(s) de photo par mois). Prochain renouvellement : {{date}}.',
  ai_quota_program_day: 'Quota IA atteint ({{limit}} programme(s) généré(s) par jour). Prochain renouvellement : {{date}}.',
  ai_quota_program_week: 'Quota IA atteint ({{limit}} programme(s) généré(s) par semaine). Prochain renouvellement : {{date}}.',
  ai_quota_program_month: 'Quota IA atteint ({{limit}} programme(s) généré(s) par mois). Prochain renouvellement : {{date}}.',
  ai_rate_limited: 'Limite d’utilisation de l’API Claude atteinte. Réessayez dans quelques minutes.',
  ai_credit_exhausted: 'Quota ou crédit API épuisé : rechargez le crédit de votre compte Anthropic.',
  ai_unavailable: 'Le service d’analyse IA est momentanément indisponible. Réessayez plus tard.',
  ai_invalid_response: 'Réponse de l’IA invalide. Réessayez.',
  ai_unreadable_response: 'Réponse de l’IA illisible. Réessayez.',
  ai_incomplete: 'La réponse de l’IA est incomplète. Réessayez.',
  ai_incomplete_photo: 'La réponse de l’IA est incomplète. Réessayez avec une photo plus simple.',
  ai_photo_failed: 'L’analyse IA a échoué. Réessayez ou saisissez le repas manuellement.',
  ai_photo_unreadable: 'Cette photo n’a pas pu être analysée. Essayez avec une autre photo de votre repas, ou saisissez-le manuellement.',
  ai_no_food: 'Aucun aliment reconnu sur la photo. Cadrez le repas de plus près, avec un bon éclairage, ou saisissez-le manuellement.',
  ai_program_incomplete: 'Le programme proposé par l’IA est incomplet. Réessayez.',
  ai_program_empty_day: 'Le programme proposé par l’IA contient un jour sans exercice valide. Réessayez.',
  ai_request_refused: 'L’IA n’a pas pu traiter cette demande. Reformulez vos remarques et réessayez.',
  photo_too_large: 'Photo trop volumineuse (4 Mo au maximum).',
  photo_heic: 'Format HEIC non pris en charge : envoyez la photo en JPEG (l’application la convertit automatiquement).',
  photo_format: 'Format d’image non pris en charge (JPEG, PNG ou WebP).',

  // ── Nutrition ──
  off_unavailable: 'Open Food Facts est injoignable pour le moment. Réessayez plus tard ou saisissez l’aliment manuellement.',
  food_only_personal_delete: 'Seuls les aliments personnels peuvent être supprimés.',
  food_is_recipe: 'Cet aliment est une recette : modifiez la recette elle-même.',
  copy_too_far: 'Copie impossible au-delà de 7 jours à l’avance.',
  copy_target_meal: 'Choisissez le repas de destination.',
  copy_same_meal: 'Choisissez un autre jour ou un autre repas.',
  copy_day_keeps_meals: 'La copie d’une journée garde le repas de chaque aliment.',
  copy_same_day: 'Choisissez un autre jour.',
  copy_empty: 'Rien à copier : ce repas est vide.',
  review_monday: 'La semaine commence un lundi.',
  review_future: 'Ce bilan n’est pas encore disponible.',
  fast_not_found: 'Jeûne introuvable.',
  fast_already_active: 'Un jeûne est déjà en cours : terminez-le d’abord.',
  fast_already_ended: 'Ce jeûne est déjà terminé.',
  fast_start_future: 'Le début du jeûne ne peut pas être dans le futur.',
  fast_end_future: 'La fin du jeûne ne peut pas être dans le futur.',
  fast_end_before_start: 'La fin du jeûne doit suivre son début.',
  fast_too_long: 'Durée de jeûne trop longue (72 heures au maximum).',
  fast_end_active: 'Terminez d’abord le jeûne en cours pour indiquer sa fin.',
  photo_memory_not_found: 'Correction mémorisée introuvable.',

  // ── Batch cooking ──
  batch_plan_generating: 'Le plan est en cours de génération : réessayez dans un instant.',
  batch_slot_logged: 'Ce repas est déjà noté dans le journal : supprimez l’entrée pour l’ignorer.',
  batch_no_recipe: 'Aucune recette structurée trouvée sur cette page.',
  batch_https_only: 'Seules les adresses https sont acceptées.',
  batch_site_not_allowed: 'Ce site n’est pas autorisé. Sites acceptés : {{sites}}.',
  batch_daily_limit: 'Limite quotidienne de générations de batch cooking atteinte ({{limit}} par jour). Réessayez demain.',

  // ── Entraînement ──
  exercises_unknown: 'Exercice(s) inconnu(s) : {{ids}}.',
  workout_id_mismatch: 'L’identifiant de la séance ne correspond pas à l’URL.',
  workout_set_conflict: 'Une série porte l’identifiant d’une série d’une autre séance.',
  coach_max_locations: '{{max}} lieux au maximum.',
  coach_max_equipment: '{{max}} équipements au maximum.',

  // ── Notifications ──
  push_not_configured: 'Notifications non configurées sur le serveur.',
  push_no_vapid: 'Notifications non configurées (clé VAPID absente).',
  push_no_device: 'Aucun appareil abonné aux notifications',

  // ── Dons (phase 15) ──
  donation_not_found: 'Don introuvable.',
  donation_card_not_configured: 'Le don par carte n’est pas configuré.',
  donation_ref_exists: 'Cette référence de don est déjà enregistrée.',
  donation_already_refunded: 'Ce don a déjà été remboursé.',
  donation_already_linked: 'Ce don est déjà rattaché à un compte.',
  donation_deleted_account: 'Ce don provient d’un compte supprimé.',
  donation_date_future: 'Date du don : pas dans le futur.',
  donation_date_too_old: 'Date du don : deux ans au plus.',

  // ── Social et partage (phase 22) ──
  person_not_found: 'Personne introuvable.',
  friend_request_not_found: 'Demande introuvable.',
  group_not_found: 'Groupe introuvable.',
  group_invite_not_found: 'Invitation introuvable.',
  challenge_not_found: 'Défi introuvable.',
  share_not_found: 'Partage introuvable.',
  pseudo_required: 'Choisissez d’abord un pseudo.',
  pseudo_taken: 'Ce pseudo est déjà pris.',
  pseudo_length: 'Pseudo : 3 à 24 caractères.',
  pseudo_characters: 'Pseudo : lettres sans accents, chiffres, « _ », « . » ou « - » (pas au début ni à la fin).',
  pseudo_reserved: 'Ce pseudo est réservé.',
  pseudo_login: 'Le pseudo doit être différent de votre nom d’utilisateur et de votre adresse e-mail.',
  you_blocked: 'Vous avez bloqué ce compte. Débloquez-le d’abord.',
  already_friends: 'Vous êtes déjà amis.',
  friends_limit: 'Nombre maximal d’amis atteint.',
  groups_limit: 'Nombre maximal de groupes atteint.',
  already_member: 'Cette personne fait déjà partie du groupe.',
  group_full: 'Le groupe est complet (20 personnes au plus, invitations comprises).',
  challenge_period_order: 'Période du défi : la fin doit suivre le début.',
  challenge_period_too_long: 'Période du défi : 92 jours au plus.',
  challenge_period_too_old: 'Période du défi : début au plus 7 jours dans le passé.',
  challenge_period_too_far: 'Période du défi : début au plus 92 jours dans le futur.',
  challenge_target_too_high: 'Objectif trop élevé pour cette mesure.',
  challenge_needs_participants: 'Choisissez un groupe ou au moins un ami.',
  challenge_finished: 'Ce défi est terminé.',
  challenge_owner_leave: 'Vous avez créé ce défi : supprimez-le plutôt.',
  share_exists: 'Un partage est déjà en cours avec cette personne.',
  share_ended: 'Ce partage est terminé.',
  share_revoke_first: 'Révoquez d’abord ce partage.',
  share_expiry_past: 'Date de fin du partage : aujourd’hui ou plus tard.',
  share_expiry_too_far: 'Date de fin du partage : un an au plus.',
  shared_range_too_long: 'Période : 31 jours au plus.',
  shopping_full: 'Liste de courses pleine (300 articles au plus).',
  quantity_too_large: 'Quantité trop grande.',
  // ── Santé et données (phase 21) ──
  bp_not_found: 'Mesure de tension introuvable.',
  shortcut_token_not_found: 'Jeton introuvable.',
  shortcut_max_tokens: '{{max}} jetons actifs au maximum : révoquez-en un d’abord.',
  import_kind_missing: 'Type de données à importer manquant ou inconnu.',
  import_too_large: 'Fichier trop volumineux (5 Mo au maximum).',
  diastolic_below_systolic: 'La tension diastolique doit être inférieure à la systolique.',

  // ── Requêtes ──
  csrf: 'Requête refusée par la protection anti-falsification (CSRF).',
  payload_too_large: 'Requête ou fichier trop volumineux.',
  unsupported_media_type: 'Type de contenu non pris en charge.',
  too_many_requests: 'Trop de requêtes. Réessayez plus tard.',
  bad_request: 'Requête invalide.',
  internal: 'Erreur interne du serveur.',
} as const;

export type ErrorMessageKey = keyof typeof ERROR_MESSAGES;

const BY_TEXT: ReadonlyMap<string, ErrorMessageKey> = new Map(
  (Object.entries(ERROR_MESSAGES) as Array<[ErrorMessageKey, string]>)
    .filter(([, text]) => !text.includes('{{'))
    .map(([key, text]) => [text, key]),
);

/** Clé du catalogue dont le texte français (sans paramètre) est exactement `message`, sinon undefined. */
export function errorKeyOf(message: string): ErrorMessageKey | undefined {
  return BY_TEXT.get(message);
}

/** Texte français d'une clé, paramètres substitués (`{{nom}}`). */
export function errorText(key: ErrorMessageKey, params: Record<string, string | number> = {}): string {
  return ERROR_MESSAGES[key].replace(/\{\{(\w+)\}\}/g, (m, name: string) => (name in params ? String(params[name]) : m));
}
