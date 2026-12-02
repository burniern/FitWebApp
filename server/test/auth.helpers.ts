/** Comptes de test complets (mot de passe, TOTP) et connexion par l'API. */
import type { LightMyRequestResponse } from 'fastify';
import { expect } from 'vitest';
import type { ApiError, LoginResponse } from '../../shared/types';
import { encryptTotp } from '../src/services/authFlow';
import { base32Decode } from '../src/services/crypto';
import { generateTotpSecret, totpAt } from '../src/services/totp';
import { createUser } from '../src/services/users';
import { sessionCookie, type TestContext } from './helpers';

export const STRONG_PASSWORD = 'cheval-agrafe-correct-batterie';

export interface Account {
  id: number;
  username: string;
  password: string;
  totpSecret: string | null;
}

export async function createAccount(
  ctx: TestContext,
  opts: {
    username: string;
    password?: string | null;
    totp?: boolean;
    role?: 'superadmin' | 'admin' | 'user';
    status?: 'active' | 'pending' | 'disabled';
    email?: string;
    emailVerified?: boolean;
    consent?: boolean;
  },
): Promise<Account> {
  const password = opts.password === undefined ? STRONG_PASSWORD : opts.password;
  const hash = password === null ? null : await ctx.app.deps.passwords.hash(password);
  const id = createUser(
    ctx.db,
    {
      username: opts.username,
      role: opts.role ?? 'user',
      status: opts.status ?? 'active',
      password_hash: hash,
      email: opts.email ?? null,
      email_verified_at: opts.email && opts.emailVerified !== false ? ctx.clock.now.toISOString() : null,
      consent_version: opts.consent === false ? null : ctx.config.legalVersion,
      health_consent: opts.consent !== false,
    },
    ctx.clock.now.toISOString(),
    { withDefaultReminders: false },
  );
  let totpSecret: string | null = null;
  if (opts.totp ?? true) {
    totpSecret = generateTotpSecret();
    ctx.db
      .prepare('UPDATE users SET totp_secret_enc = ? WHERE id = ?')
      .run(encryptTotp(ctx.config.encryptionKey, id, totpSecret), id);
  }
  return { id, username: opts.username, password: password ?? '', totpSecret };
}

/** Code TOTP courant (horloge de test), décalé de `offsetSteps` pas de 30 s. */
export function totpCode(ctx: TestContext, secret: string, offsetSteps = 0): string {
  return totpAt(base32Decode(secret), ctx.clock.now.getTime() + offsetSteps * 30_000);
}

export const post = (ctx: TestContext, url: string, payload: object, extra: { cookie?: string; ip?: string } = {}) =>
  ctx.app.inject({
    method: 'POST',
    url,
    payload,
    ...(extra.cookie ? { cookies: { fw_session: extra.cookie } } : {}),
    ...(extra.ip ? { headers: { 'cf-connecting-ip': extra.ip } } : {}),
  });

export async function passwordStep(ctx: TestContext, a: Account, ip?: string): Promise<string> {
  const res = await post(ctx, '/api/auth/login', { username: a.username, password: a.password }, { ip });
  expect(res.statusCode, res.body).toBe(200);
  const body = res.json<LoginResponse>();
  if (body.status !== 'totp_required') throw new Error('ticket attendu');
  return body.ticket;
}

/** Connexion complète mot de passe + TOTP ; renvoie le jeton du cookie. */
export async function loginFull(ctx: TestContext, a: Account): Promise<string> {
  const ticket = await passwordStep(ctx, a);
  const res = await post(ctx, '/api/auth/login/totp', { ticket, code: totpCode(ctx, a.totpSecret!) });
  expect(res.statusCode, res.body).toBe(200);
  return sessionCookie(res);
}

export const errorOf = (res: LightMyRequestResponse) => res.json<ApiError>().error;

export const advance = (ctx: TestContext, ms: number) => {
  ctx.clock.now = new Date(ctx.clock.now.getTime() + ms);
};
