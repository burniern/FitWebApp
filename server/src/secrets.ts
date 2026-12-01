import { randomBytes } from 'node:crypto';
import * as webpush from 'web-push';
import type { Config } from './config';
import { getMeta, setMeta, type Db } from './db/index';

export interface Secrets {
  sessionSecret: string;
  vapidPublicKey: string;
  vapidPrivateKey: string;
}

/**
 * Secrets : variable d'environnement si fournie, sinon valeur stockée dans `meta`,
 * sinon générée au premier démarrage puis stockée.
 */
export function ensureSecrets(db: Db, config: Config): Secrets {
  let sessionSecret = config.sessionSecret ?? getMeta(db, 'session_secret');
  if (!sessionSecret) {
    sessionSecret = randomBytes(32).toString('base64url');
    setMeta(db, 'session_secret', sessionSecret);
  }

  let vapidPublicKey = config.vapidPublicKey ?? getMeta(db, 'vapid_public_key');
  let vapidPrivateKey = config.vapidPrivateKey ?? getMeta(db, 'vapid_private_key');
  if (!vapidPublicKey || !vapidPrivateKey) {
    const keys = webpush.generateVAPIDKeys();
    vapidPublicKey = keys.publicKey;
    vapidPrivateKey = keys.privateKey;
    setMeta(db, 'vapid_public_key', vapidPublicKey);
    setMeta(db, 'vapid_private_key', vapidPrivateKey);
  }
  return { sessionSecret, vapidPublicKey, vapidPrivateKey };
}
