import type Anthropic from '@anthropic-ai/sdk';
import type { Config } from './config';
import type { Db } from './db/index';

/** Sous-ensemble du client Anthropic utilisé par l'app (simulable dans les tests). */
export type ClaudeClient = Pick<Anthropic, 'messages'>;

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

/** Dépendances injectées dans buildApp (aucune dépendance globale cachée). */
export interface AppDeps {
  config: Config;
  db: Db;
  claude: ClaudeClient | null;
  fetch: FetchFn;
  push: PushSender | null;
  now: () => Date;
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
