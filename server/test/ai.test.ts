import Anthropic from '@anthropic-ai/sdk';
import type { BetaMessage, MessageCreateParamsNonStreaming } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { afterEach, describe, expect, it } from 'vitest';
import type { ApiError, MeResponse, PhotoAnalysis } from '../../shared/types';
import { all, run } from '../src/db/index';
import type { ClaudeClient } from '../src/types';
import { createUserWithSession, makeApp, userIdByName, type TestContext } from './helpers';

let ctx: TestContext;
afterEach(async () => {
  await ctx.app.close();
});

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)]);
const HEIC = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypheic', 'latin1'), Buffer.alloc(32, 1)]);

function multipart(file: Buffer, field = 'photo', filename = 'repas.jpg', type = 'image/jpeg') {
  const boundary = '----fwtest' + Math.random().toString(16).slice(2);
  const payload = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${filename}"\r\nContent-Type: ${type}\r\n\r\n`,
    ),
    file,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return { payload, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

function message(text: string, extra: Partial<BetaMessage> = {}): BetaMessage {
  return {
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model: 'claude-opus-5-5',
    content: [{ type: 'text', text, citations: null }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: 1500, output_tokens: 300 },
    ...extra,
  } as unknown as BetaMessage;
}

const VALID = {
  description: 'Assiette de riz au poulet et brocolis',
  notes: 'Quantité d’huile difficile à estimer.',
  items: [
    { name: 'Riz basmati cuit', quantity_g: 180.4, confidence: 'high', kcal: 130, protein_g: 2.7, carbs_g: 28, fat_g: 0.3, fiber_g: 0.4, sugars_g: 0.1, sat_fat_g: 0.1, salt_g: 0 },
    { name: 'Blanc de poulet grillé', quantity_g: 120, confidence: 'medium', kcal: 165, protein_g: 31, carbs_g: 0, fat_g: 3.6, fiber_g: 0, sugars_g: 0, sat_fat_g: 1, salt_g: 0.2 },
  ],
};

function fakeClaude(impl: (p: MessageCreateParamsNonStreaming) => Promise<BetaMessage>) {
  const calls: MessageCreateParamsNonStreaming[] = [];
  const client: ClaudeClient = {
    beta: {
      messages: {
        create: async (p) => {
          calls.push(p);
          return impl(p);
        },
      },
    },
  };
  return { client, calls };
}

async function setup(claude: ClaudeClient | null) {
  ctx = await makeApp({ anthropicApiKey: claude ? 'sk-test' : undefined }, { claude });
  const cookie = await createUserWithSession(ctx.app);
  return (file = JPEG, field = 'photo', type = 'image/jpeg') => {
    const { payload, headers } = multipart(file, field, 'repas', type);
    return ctx.app.inject({ method: 'POST', url: '/api/ai/analyze-photo', cookies: { fw_session: cookie }, payload, headers });
  };
}

type ApiErrorInstance = InstanceType<typeof Anthropic.APIError>;
const apiError = (Cls: abstract new (...a: never[]) => ApiErrorInstance, status: number, type: string, msg: string) =>
  new (Cls as unknown as new (s: number, e: object, m: string, h: Headers) => ApiErrorInstance)(
    status,
    { type: 'error', error: { type, message: msg } },
    msg,
    new Headers(),
  );

describe('POST /api/ai/analyze-photo', () => {
  it('401 sans session', async () => {
    ctx = await makeApp();
    const { payload, headers } = multipart(JPEG);
    expect((await ctx.app.inject({ method: 'POST', url: '/api/ai/analyze-photo', payload, headers })).statusCode).toBe(401);
  });

  it('sans clé API → 503 AI_DISABLED', async () => {
    const send = await setup(null);
    const res = await send();
    expect(res.statusCode).toBe(503);
    expect(res.json<ApiError>().error.code).toBe('AI_DISABLED');
  });

  it('réponse valide : PhotoAnalysis normalisée, requête conforme, usage journalisé', async () => {
    const { client, calls } = fakeClaude(async () => message(JSON.stringify(VALID)));
    const send = await setup(client);
    const res = await send();
    expect(res.statusCode).toBe(200);
    const a = res.json<PhotoAnalysis>();
    expect(a).toEqual({
      description: 'Assiette de riz au poulet et brocolis',
      notes: 'Quantité d’huile difficile à estimer.',
      items: [
        {
          name: 'Riz basmati cuit',
          quantity_g: 180,
          confidence: 'high',
          per100: { kcal: 130, protein_g: 2.7, carbs_g: 28, fat_g: 0.3, fiber_g: 0.4, sugars_g: 0.1, sat_fat_g: 0.1, salt_g: 0 },
        },
        {
          name: 'Blanc de poulet grillé',
          quantity_g: 120,
          confidence: 'medium',
          per100: { kcal: 165, protein_g: 31, carbs_g: 0, fat_g: 3.6, fiber_g: 0, sugars_g: 0, sat_fat_g: 1, salt_g: 0.2 },
        },
      ],
    });

    const p = calls[0]! as MessageCreateParamsNonStreaming & { fallbacks?: unknown };
    // Modèle de la fonction photo (Claude Haiku 5.5) : aucun repli serveur (ni bêta, ni `fallbacks`).
    expect(p.model).toBe('claude-haiku-5-5');
    expect(p.max_tokens).toBe(16000);
    expect(p.betas).toBeUndefined();
    expect(p.fallbacks).toBeUndefined();
    expect(p.output_config?.effort).toBe('medium');
    expect(p.output_config?.format?.type).toBe('json_schema');
    expect(p.system).toMatch(/expert en nutrition/);
    const content = p.messages[0]!.content as Array<{ type: string; source?: { type: string; media_type: string; data: string } }>;
    expect(content[0]!.source).toEqual({ type: 'base64', media_type: 'image/jpeg', data: JPEG.toString('base64') });

    expect(all(ctx.db, 'SELECT kind, model, input_tokens, output_tokens FROM ai_usage')).toEqual([
      { kind: 'photo', model: 'claude-opus-5-5', input_tokens: 1500, output_tokens: 300 },
    ]);
  });

  it('PNG accepté avec son type réel ; valeurs aberrantes bornées ; notes vides → null', async () => {
    const odd = { description: 'x', notes: ' ', items: [{ ...VALID.items[0], quantity_g: -5, kcal: 2000, protein_g: 150 }] };
    const { client, calls } = fakeClaude(async () => message(JSON.stringify(odd)));
    const send = await setup(client);
    const a = (await send(PNG, 'photo', 'image/png')).json<PhotoAnalysis>();
    expect(a.notes).toBeNull();
    expect(a.items[0]).toMatchObject({ quantity_g: 1, per100: { kcal: 1000, protein_g: 100 } });
    const content = calls[0]!.messages[0]!.content as Array<{ source?: { media_type: string } }>;
    expect(content[0]!.source!.media_type).toBe('image/png');
  });

  it('aucun aliment → 422 AI_UNRECOGNIZED', async () => {
    const { client } = fakeClaude(async () => message(JSON.stringify({ description: 'Un paysage', notes: 'Pas de nourriture.', items: [] })));
    const send = await setup(client);
    const res = await send();
    expect(res.statusCode).toBe(422);
    expect(res.json<ApiError>().error).toMatchObject({ code: 'AI_UNRECOGNIZED' });
    expect(res.json<ApiError>().error.message).toMatch(/Aucun aliment reconnu/);
  });

  it('refus (stop_reason refusal) → 422 AI_UNRECOGNIZED', async () => {
    const { client } = fakeClaude(async () => message('', { stop_reason: 'refusal', content: [] }));
    const send = await setup(client);
    const res = await send();
    expect(res.statusCode).toBe(422);
    expect(res.json<ApiError>().error.code).toBe('AI_UNRECOGNIZED');
  });

  it('max_tokens ou JSON invalide → 502 AI_ERROR', async () => {
    const { client } = fakeClaude(async () => message('{"items": [', { stop_reason: 'max_tokens' }));
    let send = await setup(client);
    expect((await send()).json<ApiError>().error.code).toBe('AI_ERROR');
    await ctx.app.close();
    send = await setup(fakeClaude(async () => message('pas du JSON')).client);
    const res = await send();
    expect(res.statusCode).toBe(502);
    await ctx.app.close();
    send = await setup(fakeClaude(async () => message(JSON.stringify({ items: 'non' }))).client);
    expect((await send()).statusCode).toBe(502);
  });

  it('RateLimitError → 429 AI_QUOTA', async () => {
    const send = await setup(
      fakeClaude(async () => {
        throw apiError(Anthropic.RateLimitError, 429, 'rate_limit_error', 'Rate limited');
      }).client,
    );
    const res = await send();
    expect(res.statusCode).toBe(429);
    expect(res.json<ApiError>().error.code).toBe('AI_QUOTA');
  });

  it('crédit épuisé (402 billing_error ou ancien 400) → 402 AI_QUOTA', async () => {
    let send = await setup(
      fakeClaude(async () => {
        throw apiError(Anthropic.PaymentRequiredError, 402, 'billing_error', 'Billing problem');
      }).client,
    );
    let res = await send();
    expect(res.statusCode).toBe(402);
    expect(res.json<ApiError>().error).toMatchObject({ code: 'AI_QUOTA', message: expect.stringMatching(/crédit API épuisé/) });
    await ctx.app.close();
    send = await setup(
      fakeClaude(async () => {
        throw apiError(Anthropic.BadRequestError, 400, 'invalid_request_error', 'Your credit balance is too low to access the Anthropic API.');
      }).client,
    );
    res = await send();
    expect(res.statusCode).toBe(402);
  });

  it('connexion impossible / surcharge → 503 AI_ERROR ; autre 400 → 502', async () => {
    let send = await setup(
      fakeClaude(async () => {
        throw new Anthropic.APIConnectionError({ message: 'Connection error.' });
      }).client,
    );
    expect((await send()).statusCode).toBe(503);
    await ctx.app.close();
    send = await setup(
      fakeClaude(async () => {
        throw apiError(Anthropic.InternalServerError, 529, 'overloaded_error', 'Overloaded');
      }).client,
    );
    const res = await send();
    expect(res.statusCode).toBe(503);
    expect(res.json<ApiError>().error.code).toBe('AI_ERROR');
    await ctx.app.close();
    send = await setup(
      fakeClaude(async () => {
        throw apiError(Anthropic.BadRequestError, 400, 'invalid_request_error', 'messages: bad');
      }).client,
    );
    expect((await send()).statusCode).toBe(502);
  });

  it('formats refusés : HEIC (message dédié), fichier inconnu, champ manquant, JSON, trop volumineux', async () => {
    const { client, calls } = fakeClaude(async () => message(JSON.stringify(VALID)));
    const send = await setup(client);
    const heic = await send(HEIC, 'photo', 'image/heic');
    expect(heic.statusCode).toBe(415);
    expect(heic.json<ApiError>().error.message).toMatch(/HEIC/);
    expect((await send(Buffer.from('bonjour'), 'photo', 'text/plain')).statusCode).toBe(415);
    expect((await send(JPEG, 'image')).statusCode).toBe(400);
    expect((await send(Buffer.alloc(0))).statusCode).toBe(400);

    const big = Buffer.concat([JPEG, Buffer.alloc(4 * 1024 * 1024, 1)]);
    const tooBig = await send(big);
    expect(tooBig.statusCode).toBe(413);
    expect(tooBig.json<ApiError>().error.message).toMatch(/4 Mo/);

    const ok = await send(Buffer.concat([JPEG, Buffer.alloc(3 * 1024 * 1024, 1)]));
    expect(ok.statusCode).toBe(200);

    const cookie = (await createUserWithSession(ctx.app));
    const asJson = await ctx.app.inject({ method: 'POST', url: '/api/ai/analyze-photo', cookies: { fw_session: cookie }, payload: { photo: 'x' } });
    expect(asJson.statusCode).toBe(400);
    expect(calls).toHaveLength(1);
  });
});

describe('quota quotidien d’appels IA (par utilisateur)', () => {
  const AI_PROGRAM_BODY = { days_per_week: 3, session_minutes: 45, level: 'beginner', goal: 'general', equipment: 'bodyweight' };

  it('limite atteinte → 429 AI_QUOTA avant tout appel à Claude ; par utilisateur, remise à zéro le jour suivant', async () => {
    const { client, calls } = fakeClaude(async () => message(JSON.stringify(VALID)));
    ctx = await makeApp({ anthropicApiKey: 'sk-test', aiDailyLimit: 2 }, { claude: client });
    const alice = await createUserWithSession(ctx.app, { username: 'alice' });
    const bob = await createUserWithSession(ctx.app, { username: 'bob' });
    const send = (cookie: string) => {
      const { payload, headers } = multipart(JPEG);
      return ctx.app.inject({ method: 'POST', url: '/api/ai/analyze-photo', cookies: { fw_session: cookie }, payload, headers });
    };
    expect((await send(alice)).statusCode).toBe(200);
    expect((await send(alice)).statusCode).toBe(200);
    const blocked = await send(alice);
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json<ApiError>().error).toMatchObject({
      code: 'AI_QUOTA',
      message: 'Quota quotidien d’analyses IA atteint (2/jour).',
      details: { reason: 'quota' },
    });
    expect(calls).toHaveLength(2);
    // La génération de programme partage le même quota.
    const prog = await ctx.app.inject({
      method: 'POST',
      url: '/api/ai/generate-program',
      cookies: { fw_session: alice },
      payload: AI_PROGRAM_BODY,
    });
    expect(prog.statusCode).toBe(429);
    expect(calls).toHaveLength(2);
    // Quota propre à chaque utilisateur.
    expect((await send(bob)).statusCode).toBe(200);
    expect(all(ctx.db, 'SELECT user_id FROM ai_usage ORDER BY id').map((r) => (r as { user_id: number }).user_id)).toEqual([
      userIdByName(ctx.db, 'alice'),
      userIdByName(ctx.db, 'alice'),
      userIdByName(ctx.db, 'bob'),
    ]);
    // Jour suivant (minuit à Zurich) : quota disponible.
    ctx.clock.now = new Date('2026-12-01T23:30:00Z');
    expect((await send(alice)).statusCode).toBe(200);
    const me = (await ctx.app.inject({ method: 'GET', url: '/api/auth/me', cookies: { fw_session: alice } })).json<MeResponse>();
    expect(me.ai).toEqual({ daily_limit: 2, used_today: 1, enabled: true });
  });

  it('limite propre à l’utilisateur (users.ai_daily_limit) ; 0 = IA bloquée', async () => {
    const { client, calls } = fakeClaude(async () => message(JSON.stringify(VALID)));
    ctx = await makeApp({ anthropicApiKey: 'sk-test', aiDailyLimit: 40 }, { claude: client });
    const cookie = await createUserWithSession(ctx.app, { username: 'zoe' });
    run(ctx.db, "UPDATE users SET ai_daily_limit = 0 WHERE username = 'zoe'");
    const { payload, headers } = multipart(JPEG);
    const res = await ctx.app.inject({ method: 'POST', url: '/api/ai/analyze-photo', cookies: { fw_session: cookie }, payload, headers });
    expect(res.statusCode).toBe(429);
    expect(res.json<ApiError>().error.message).toBe('Quota quotidien d’analyses IA atteint (0/jour).');
    expect(calls).toHaveLength(0);
  });

  it('requêtes simultanées : jamais plus d’appels que la limite', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { client, calls } = fakeClaude(async () => {
      await gate;
      return message(JSON.stringify(VALID));
    });
    ctx = await makeApp({ anthropicApiKey: 'sk-test', aiDailyLimit: 1 }, { claude: client });
    const cookie = await createUserWithSession(ctx.app);
    const send = () => {
      const { payload, headers } = multipart(JPEG);
      return ctx.app.inject({ method: 'POST', url: '/api/ai/analyze-photo', cookies: { fw_session: cookie }, payload, headers });
    };
    const first = send();
    await new Promise((r) => setTimeout(r, 20));
    const second = await send();
    expect(second.statusCode).toBe(429);
    release();
    expect((await first).statusCode).toBe(200);
    expect(calls).toHaveLength(1);
  });
});
