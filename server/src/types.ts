import type { BetaMessage, MessageCreateParamsNonStreaming } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import type { HealthResponse, UserRole } from '../../shared/types';
import type { Config } from './config';
import type { Db } from './db/index';
import type { Mailer } from './services/mailer';
import type { PasswordHasher } from './services/passwords';

/**
 * Sous-ensemble du client Anthropic utilisé par l'app (simulable dans les tests) : `client.beta.messages.create`
 * non streamé, pour bénéficier du repli serveur en cas de refus (`betas: ['server-side-fallback-2026-07-01']`,
 * `fallbacks: 'default'`). Une instance `new Anthropic()` satisfait ce type.
 */
/** Options de requête du SDK utilisées par l'app (sous-ensemble de RequestOptions). */
export interface ClaudeRequestOptions {
  timeout?: number;
  maxRetries?: number;
  signal?: AbortSignal;
}

export interface ClaudeClient {
  beta: {
    messages: {
      create(params: MessageCreateParamsNonStreaming, options?: ClaudeRequestOptions): Promise<BetaMessage>;
    };
  };
}

/** Abonnement Web Push tel que stocké en base. */
export interface PushTarget {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/** Options d'envoi Web Push (durée de vie côté service push, urgence). */
export interface PushSendOptions {
  /** Durée de conservation par le service push si l'appareil est injoignable (secondes). */
  ttl?: number;
  urgency?: 'very-low' | 'low' | 'normal' | 'high';
}

/**
 * Envoi Web Push (adaptateur autour de web-push, simulé dans les tests).
 * En cas d'échec, l'erreur levée porte `statusCode` (réponse HTTP du service push) si disponible :
 * 404/410 signifient que l'abonnement n'existe plus.
 */
export interface PushSender {
  send(target: PushTarget, payload: string, options?: PushSendOptions): Promise<void>;
}

export type FetchFn = typeof fetch;

/** Source de l'état du téléchargement des images d'exercices (exposé par /api/health). */
export interface ExerciseImagesStatus {
  state(): HealthResponse['exerciseImages'];
}

/** Dépendances injectées dans buildApp (aucune dépendance globale cachée). */
export interface AppDeps {
  config: Config;
  db: Db;
  claude: ClaudeClient | null;
  fetch: FetchFn;
  push: PushSender | null;
  now: () => Date;
  exerciseImages: ExerciseImagesStatus | null;
  /** Hachage des mots de passe (scrypt, coût réduit dans les tests). */
  passwords: PasswordHasher;
  /** Envoi d'e-mails (Resend ; simulé dans les tests). */
  mailer: Mailer;
}

/** Utilisateur authentifié de la requête (résolu depuis la session ; le rôle vient toujours de la base). */
export interface RequestUser {
  id: number;
  role: UserRole;
  /** Session restreinte (recalculée à chaque requête) : configuration de la 2FA uniquement. */
  restricted: boolean;
}

declare module 'fastify' {
  interface FastifyInstance {
    deps: AppDeps;
    /** Batch cooking : file de génération (services/batchService.ts). */
    batch: import('./services/batchService').BatchService;
    /** Récupération sûre des pages et images de recettes. */
    recipeFetcher: import('./services/recipeFetcher').RecipeFetcher;
  }
  interface FastifyRequest {
    /** Identifiant (sha256) de la session authentifiée, null sinon. */
    sessionId: string | null;
    /** Utilisateur de la session, null sur les routes publiques. */
    user: RequestUser | null;
  }
}
