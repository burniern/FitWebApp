import type { BetaMessage, MessageCreateParamsNonStreaming } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import type { HealthResponse } from '../../shared/types';
import type { Config } from './config';
import type { Db } from './db/index';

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

/** Envoi Web Push (adaptateur autour de web-push, simulé dans les tests). */
export interface PushSender {
  send(target: PushTarget, payload: string): Promise<void>;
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
}

declare module 'fastify' {
  interface FastifyInstance {
    deps: AppDeps;
  }
  interface FastifyRequest {
    /** Identifiant (sha256) de la session authentifiée, null sinon. */
    sessionId: string | null;
  }
}
