import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiError, Reminder, ReminderInput } from '../../shared/types';
import { all, get, run, setMeta } from '../src/db/index';
import { isAllowedPushEndpoint } from '../src/services/push';
import { DEFAULT_REMINDERS, localClock, seedDefaultReminders } from '../src/services/reminders';
import { startScheduler, tick, type SchedulerDeps } from '../src/services/scheduler';
import type { PushSender, PushSendOptions, PushTarget } from '../src/types';
import { per100, request } from './fixtures';
import { createUserWithSession, makeApp, sessionFor, userIdByName, type TestContext } from './helpers';

interface SentCall {
  endpoint: string;
  payload: { title: string; body: string; tag?: string; url?: string };
  options: PushSendOptions | undefined;
}

/** PushSender simulé : enregistre les envois ; `failures` force un code d'erreur par endpoint. */
function mockPush() {
  const calls: SentCall[] = [];
  const failures = new Map<string, number>();
  const push: PushSender = {
    async send(target: PushTarget, payload: string, options?: PushSendOptions) {
      const code = failures.get(target.endpoint);
      if (code !== undefined) throw Object.assign(new Error(`HTTP ${code}`), { statusCode: code });
      calls.push({ endpoint: target.endpoint, payload: JSON.parse(payload) as SentCall['payload'], options });
    },
  };
  return { push, calls, failures };
}

const APPLE = 'https://web.push.apple.com/QGuQyavXutnMcRo';
const FCM = 'https://fcm.googleapis.com/fcm/send/abc123';
const KEYS = { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' };

let ctx: TestContext;
let mock: ReturnType<typeof mockPush>;
let api: ReturnType<typeof request>;

afterEach(async () => {
  await ctx.app.close();
});

let userId: number;

async function setup(withPush = true) {
  mock = mockPush();
  ctx = await makeApp({}, withPush ? { push: mock.push } : {});
  api = request(ctx.app, await createUserWithSession(ctx.app, { username: 'pushuser' }));
  userId = userIdByName(ctx.db, 'pushuser');
}

const deps = (): SchedulerDeps => ({ db: ctx.db, push: mock.push, tz: ctx.config.tz });

async function subscribe(endpoint: string) {
  const res = await api('POST', '/api/push/subscribe', { endpoint, keys: KEYS });
  expect(res.statusCode).toBe(201);
}

describe('Abonnements push', () => {
  it('GET /api/push/vapid-key : clé stockée en base, 503 si absente', async () => {
    await setup();
    const none = await api('GET', '/api/push/vapid-key');
    expect(none.statusCode).toBe(503);
    expect(none.json<ApiError>().error.code).toBe('PUSH_DISABLED');
    setMeta(ctx.db, 'vapid_public_key', 'BPUBLIC');
    expect((await api('GET', '/api/push/vapid-key')).json()).toEqual({ publicKey: 'BPUBLIC' });
    expect((await ctx.app.inject({ method: 'GET', url: '/api/push/vapid-key' })).statusCode).toBe(401);
  });

  it('subscribe : upsert par endpoint ; unsubscribe supprime', async () => {
    await setup();
    await subscribe(APPLE);
    await api('POST', '/api/push/subscribe', { endpoint: APPLE, keys: { ...KEYS, auth: 'nouvelleCle' } });
    const rows = all<{ endpoint: string; auth: string }>(ctx.db, 'SELECT endpoint, auth FROM push_subscriptions');
    expect(rows).toEqual([{ endpoint: APPLE, auth: 'nouvelleCle' }]);
    expect((await api('POST', '/api/push/unsubscribe', { endpoint: APPLE })).statusCode).toBe(204);
    expect(all(ctx.db, 'SELECT * FROM push_subscriptions')).toEqual([]);
    expect((await api('POST', '/api/push/unsubscribe', {})).statusCode).toBe(400);
  });

  it('refuse les endpoints hors services push connus (SSRF) et les clés invalides', async () => {
    await setup();
    const bad = [
      'http://web.push.apple.com/x',
      'https://evil.example.com/push',
      'https://fcm.googleapis.com.evil.com/x',
      'https://push.apple.com/x',
      'https://web.push.apple.com:8443/x',
      'https://user:pw@fcm.googleapis.com/x',
      'https://127.0.0.1/x',
      'pas une url',
    ];
    for (const endpoint of bad) {
      const res = await api('POST', '/api/push/subscribe', { endpoint, keys: KEYS });
      expect(res.statusCode, endpoint).toBe(400);
      expect(res.json<ApiError>().error.code).toBe('VALIDATION');
    }
    expect((await api('POST', '/api/push/subscribe', { endpoint: APPLE, keys: { p256dh: 'a b', auth: 'x' } })).statusCode).toBe(400);
    expect((await api('POST', '/api/push/subscribe', { endpoint: APPLE })).statusCode).toBe(400);
    expect(all(ctx.db, 'SELECT * FROM push_subscriptions')).toEqual([]);

    for (const ok of [
      APPLE,
      FCM,
      'https://updates.push.services.mozilla.com/wpush/v2/abc',
      'https://wns2-par02p.notify.windows.com/w/?token=abc',
    ]) {
      expect(isAllowedPushEndpoint(ok), ok).toBe(true);
    }
  });
});

describe('POST /api/push/test', () => {
  it('503 PUSH_DISABLED sans abonnement', async () => {
    await setup();
    const res = await api('POST', '/api/push/test');
    expect(res.statusCode).toBe(503);
    expect(res.json<ApiError>().error).toEqual({ code: 'PUSH_DISABLED', message: 'Aucun appareil abonné aux notifications', key: 'push_no_device' });
  });

  it('envoie à tous les abonnements ; supprime ceux qui répondent 410/404', async () => {
    await setup();
    await subscribe(APPLE);
    await subscribe(FCM);
    await subscribe('https://updates.push.services.mozilla.com/wpush/v2/x');
    mock.failures.set(FCM, 410);
    mock.failures.set('https://updates.push.services.mozilla.com/wpush/v2/x', 500);
    const res = await api('POST', '/api/push/test');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ sent: 1, failed: 2 });
    expect(mock.calls).toHaveLength(1);
    expect(mock.calls[0]!.payload).toMatchObject({ body: 'Notifications activées ✅' });
    // 410 → supprimé ; 500 → conservé
    expect(all<{ endpoint: string }>(ctx.db, 'SELECT endpoint FROM push_subscriptions ORDER BY id').map((r) => r.endpoint)).toEqual([
      APPLE,
      'https://updates.push.services.mozilla.com/wpush/v2/x',
    ]);
  });

  it('503 si le serveur n’a pas d’envoi push configuré', async () => {
    await setup(false);
    await subscribe(APPLE);
    expect((await api('POST', '/api/push/test')).statusCode).toBe(503);
  });
});

describe('Planificateur : minuteur de repos', () => {
  it('envoyé une seule fois à échéance (TTL 60 s, urgence haute)', async () => {
    await setup();
    await subscribe(APPLE);
    await api('POST', '/api/push/rest-timer', { seconds: 90, exercise_name: 'Squat à la barre' });
    const t0 = ctx.clock.now.getTime();

    expect((await tick(deps(), new Date(t0 + 89_000))).restTimers).toBe(0);
    expect(mock.calls).toHaveLength(0);

    expect((await tick(deps(), new Date(t0 + 95_000))).restTimers).toBe(1);
    expect(mock.calls).toHaveLength(1);
    expect(mock.calls[0]!.payload).toEqual({
      title: 'Repos terminé 💪',
      body: 'Place à la série suivante : Squat à la barre',
      tag: 'rest-timer',
      url: '/entrainement/seance',
    });
    expect(mock.calls[0]!.options).toEqual({ ttl: 60, urgency: 'high' });

    await tick(deps(), new Date(t0 + 110_000));
    expect(mock.calls).toHaveLength(1);
    expect(get<{ sent: number }>(ctx.db, 'SELECT sent FROM scheduled_pushes')?.sent).toBe(1);
  });

  it('minuteur annulé : rien n’est envoyé', async () => {
    await setup();
    await subscribe(APPLE);
    await api('POST', '/api/push/rest-timer', { seconds: 60 });
    expect((await api('DELETE', '/api/push/rest-timer')).statusCode).toBe(204);
    await tick(deps(), new Date(ctx.clock.now.getTime() + 61_000));
    expect(mock.calls).toHaveLength(0);
  });

  it('en retard de plus de 2 min : supprimé sans envoi', async () => {
    await setup();
    await subscribe(APPLE);
    await api('POST', '/api/push/rest-timer', { seconds: 60 });
    await tick(deps(), new Date(ctx.clock.now.getTime() + 60_000 + 121_000));
    expect(mock.calls).toHaveLength(0);
    expect(all(ctx.db, 'SELECT * FROM scheduled_pushes')).toEqual([]);
  });
});

const reminder = (over: Partial<ReminderInput> = {}): ReminderInput => ({
  kind: 'custom',
  label: 'Étirements',
  time: '08:00',
  days: [1, 2, 3, 4, 5, 6, 7],
  enabled: true,
  ...over,
});

describe('Routes /api/reminders', () => {
  it('CRUD et validation', async () => {
    await setup();
    expect((await api('GET', '/api/reminders')).json()).toEqual([]);
    const res = await api('POST', '/api/reminders', reminder({ days: [5, 1, 1, 3], label: '  Étirements  ' }));
    expect(res.statusCode).toBe(201);
    const r = res.json<Reminder>();
    expect(r).toEqual({ id: r.id, kind: 'custom', label: 'Étirements', time: '08:00', days: [1, 3, 5], enabled: true });

    const upd = await api('PUT', `/api/reminders/${r.id}`, reminder({ kind: 'water', label: 'Eau', time: '21:15', enabled: false }));
    expect(upd.statusCode).toBe(200);
    expect(upd.json<Reminder>()).toMatchObject({ kind: 'water', time: '21:15', enabled: false });
    expect((await api('GET', '/api/reminders')).json<Reminder[]>()).toHaveLength(1);

    const bads: Array<Partial<ReminderInput> | Record<string, unknown>> = [
      { time: '24:00' },
      { time: '8:00' },
      { time: '08:60' },
      { days: [] },
      { days: [0] },
      { days: [8] },
      { label: '' },
      { label: 'x'.repeat(61) },
      { kind: 'sleep' },
      { enabled: 'oui' },
    ];
    for (const bad of bads) {
      const b = await api('POST', '/api/reminders', { ...reminder(), ...bad });
      expect(b.statusCode, JSON.stringify(bad)).toBe(400);
    }
    expect((await api('PUT', '/api/reminders/999', reminder())).statusCode).toBe(404);
    expect((await api('DELETE', `/api/reminders/${r.id}`)).statusCode).toBe(204);
    expect((await api('DELETE', `/api/reminders/${r.id}`)).statusCode).toBe(404);
  });

  it('rappels par défaut : créés désactivés une seule fois, jamais recréés', async () => {
    await setup();
    expect(seedDefaultReminders(ctx.db, userId)).toBe(6);
    const list = (await api('GET', '/api/reminders')).json<Reminder[]>();
    expect(list).toHaveLength(DEFAULT_REMINDERS.length);
    expect(list.every((r) => !r.enabled)).toBe(true);
    expect(list.map((r) => [r.kind, r.time])).toEqual([
      ['meal', '08:00'],
      ['water', '10:00'],
      ['meal', '12:30'],
      ['water', '15:00'],
      ['workout', '18:00'],
      ['meal', '19:30'],
    ]);
    expect(list.find((r) => r.kind === 'workout')?.days).toEqual([1, 3, 5]);
    // Tout supprimé : pas de recréation au redémarrage suivant.
    run(ctx.db, 'DELETE FROM reminders');
    expect(seedDefaultReminders(ctx.db, userId)).toBe(0);
    expect(all(ctx.db, 'SELECT * FROM reminders')).toEqual([]);
  });

  it('rappels par défaut : rien si des rappels existent déjà', async () => {
    await setup();
    await api('POST', '/api/reminders', reminder());
    expect(seedDefaultReminders(ctx.db, userId)).toBe(0);
    expect((await api('GET', '/api/reminders')).json<Reminder[]>()).toHaveLength(1);
  });
});

async function setProfile(targets: Record<string, number>) {
  const res = await api('PUT', '/api/profile', {
    sex: 'male', birth_date: '1996-01-01', height_cm: 180, weight_kg: 80, activity_level: 'moderate',
    goal: 'maintain', weekly_rate_kg: 0, targets_mode: 'manual', targets,
  });
  expect(res.statusCode, res.body).toBe(200);
}

describe('Planificateur : rappels (Europe/Zurich, UTC+1 en décembre)', () => {
  // 2026-12-01 est un mardi (jour ISO 2). Horloge de test : 10:00Z = 11:00 à Zurich.
  async function setupReminder(over: Partial<ReminderInput>) {
    await setup();
    ctx.clock.now = new Date('2026-12-01T05:00:00Z'); // 06:00 locale : création avant l'heure
    await subscribe(APPLE);
    const r = (await api('POST', '/api/reminders', reminder(over))).json<Reminder>();
    return r;
  }

  it('heure locale : utilitaire de fuseau', () => {
    expect(localClock(new Date('2026-12-01T23:30:00Z'), 'Europe/Zurich')).toEqual({ date: '2026-12-02', minutes: 30, isoDay: 3 });
    expect(localClock(new Date('2026-07-05T06:15:00Z'), 'Europe/Zurich')).toEqual({ date: '2026-07-05', minutes: 8 * 60 + 15, isoDay: 7 });
  });

  it('déclenché à l’heure locale, une seule fois par jour, puis le lendemain', async () => {
    const r = await setupReminder({ time: '08:00', label: 'Étirements' });
    await tick(deps(), new Date('2026-12-01T06:59:45Z')); // 07:59 locale
    expect(mock.calls).toHaveLength(0);
    expect((await tick(deps(), new Date('2026-12-01T07:00:10Z'))).reminders).toBe(1); // 08:00 locale
    expect(mock.calls[0]!.payload).toEqual({ title: 'Étirements', body: '', tag: `reminder-${r.id}`, url: '/' });
    expect(mock.calls[0]!.options).toEqual({ ttl: 3600, urgency: 'normal' });
    await tick(deps(), new Date('2026-12-01T07:00:25Z'));
    await tick(deps(), new Date('2026-12-01T07:20:00Z'));
    expect(mock.calls).toHaveLength(1);
    expect(get<{ last_fired_on: string }>(ctx.db, 'SELECT last_fired_on FROM reminders')?.last_fired_on).toBe('2026-12-01');
    await tick(deps(), new Date('2026-12-02T07:05:00Z'));
    expect(mock.calls).toHaveLength(2);
  });

  it('jour non concerné ou rappel désactivé : pas d’envoi', async () => {
    await setupReminder({ time: '08:00', days: [1, 3] }); // lundi, mercredi
    await api('POST', '/api/reminders', reminder({ time: '08:00', enabled: false }));
    await tick(deps(), new Date('2026-12-01T07:01:00Z')); // mardi
    expect(mock.calls).toHaveLength(0);
    await tick(deps(), new Date('2026-12-02T07:01:00Z')); // mercredi
    expect(mock.calls).toHaveLength(1);
  });

  it('retard de plus de 30 min (serveur éteint) : ignoré pour aujourd’hui', async () => {
    await setupReminder({ time: '08:00' });
    await tick(deps(), new Date('2026-12-01T07:31:00Z')); // 08:31 locale
    expect(mock.calls).toHaveLength(0);
    await tick(deps(), new Date('2026-12-01T07:40:00Z'));
    expect(mock.calls).toHaveLength(0);
    await tick(deps(), new Date('2026-12-02T07:30:00Z')); // lendemain, 30 min pile : envoyé
    expect(mock.calls).toHaveLength(1);
  });

  it('créé après l’heure du jour : pas d’envoi immédiat', async () => {
    await setup();
    await subscribe(APPLE);
    ctx.clock.now = new Date('2026-12-01T07:05:00Z'); // 08:05 locale
    await api('POST', '/api/reminders', reminder({ time: '08:00' }));
    await tick(deps(), new Date('2026-12-01T07:06:00Z'));
    expect(mock.calls).toHaveLength(0);
  });

  it('repas : kcal restantes du jour', async () => {
    await setupReminder({ kind: 'meal', label: 'Dîner', time: '12:30' });
    const targets = { kcal: 2000, protein_g: 150, carbs_g: 200, fat_g: 70, fiber_g: 30, water_ml: 2750 };
    await setProfile(targets);
    const entry = await api('POST', '/api/diary/entries', {
      date: '2026-12-01', meal: 'breakfast', quantity_g: 250, name: 'Muesli', per100: per100(460, 10, 60, 5), origin: 'manual',
    });
    expect(entry.statusCode, entry.body).toBe(201);
    await tick(deps(), new Date('2026-12-01T11:30:00Z'));
    expect(mock.calls).toHaveLength(1);
    expect(mock.calls[0]!.payload).toMatchObject({
      title: 'Dîner',
      body: 'Il vous reste 850 kcal aujourd’hui. Pensez à noter votre repas.',
      url: '/journal',
    });
  });

  it('eau : quantité bue / objectif, rien si l’objectif est atteint', async () => {
    await setupReminder({ kind: 'water', label: 'Eau', time: '10:00' });
    const targets = { kcal: 2000, protein_g: 150, carbs_g: 200, fat_g: 70, fiber_g: 30, water_ml: 2750 };
    await setProfile(targets);
    await api('POST', '/api/diary/water', { date: '2026-12-01', ml: 1250 });
    await tick(deps(), new Date('2026-12-01T09:00:00Z'));
    const nf = new Intl.NumberFormat('fr-CH');
    expect(mock.calls[0]!.payload).toEqual({
      title: 'Hydratation 💧',
      body: `Vous avez bu ${nf.format(1250)} ml sur ${nf.format(2750)} ml.`,
      tag: expect.stringMatching(/^reminder-/) as unknown as string,
      url: '/',
    });

    await api('POST', '/api/diary/water', { date: '2026-12-02', ml: 3000 });
    await tick(deps(), new Date('2026-12-02T09:00:00Z'));
    expect(mock.calls).toHaveLength(1);
  });

  it('séance : prochain jour du programme actif', async () => {
    await setupReminder({ kind: 'workout', label: 'Séance', time: '18:00' });
    const now = '2026-11-01T00:00:00.000Z';
    run(
      ctx.db,
      `INSERT INTO programs (user_id, name, source, days_per_week, days, created_at, updated_at)
       VALUES (?, 'Full body', 'custom', 2, ?, ?, ?)`,
      userId,
      JSON.stringify([{ name: 'Jour A', exercises: [] }, { name: 'Jour B', exercises: [] }]),
      now,
      now,
    );
    run(
      ctx.db,
      `INSERT INTO user_program_state (user_id, program_id, active, next_day_index, updated_at)
       SELECT ?, id, 1, 1, ? FROM programs WHERE name = 'Full body'`,
      userId,
      now,
    );
    await tick(deps(), new Date('2026-12-01T17:00:00Z'));
    expect(mock.calls[0]!.payload).toMatchObject({ title: 'Séance', body: 'Au programme : Jour B (Full body).', url: '/entrainement' });
  });
});

describe('Phase 5 — relecture : sécurité et robustesse', () => {
  it('routes push et rappels : 401 sans session', async () => {
    await setup();
    for (const [method, url] of [
      ['GET', '/api/push/vapid-key'],
      ['POST', '/api/push/subscribe'],
      ['POST', '/api/push/unsubscribe'],
      ['POST', '/api/push/test'],
      ['POST', '/api/push/rest-timer'],
      ['DELETE', '/api/push/rest-timer'],
      ['GET', '/api/reminders'],
      ['POST', '/api/reminders'],
      ['PUT', '/api/reminders/1'],
      ['DELETE', '/api/reminders/1'],
    ] as const) {
      const res = await ctx.app.inject({ method, url, payload: method === 'GET' || method === 'DELETE' ? undefined : {} });
      expect(res.statusCode, `${method} ${url}`).toBe(401);
    }
  });

  it('SSRF : un abonnement non autorisé présent en base n’est jamais contacté (supprimé)', async () => {
    await setup();
    await subscribe(APPLE);
    run(
      ctx.db,
      'INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, user_agent, created_at) VALUES (?, ?, ?, ?, NULL, ?)',
      userId,
      'http://192.168.1.1:5000/admin',
      KEYS.p256dh,
      KEYS.auth,
      new Date().toISOString(),
    );
    expect(isAllowedPushEndpoint('https://web.push.apple.com./x')).toBe(false);
    const res = await api('POST', '/api/push/test');
    expect(res.json()).toEqual({ sent: 1, failed: 0 });
    expect(mock.calls.map((c) => c.endpoint)).toEqual([APPLE]);
    expect(all<{ endpoint: string }>(ctx.db, 'SELECT endpoint FROM push_subscriptions').map((r) => r.endpoint)).toEqual([APPLE]);
  });

  it('minuteur de repos : deux passages simultanés n’envoient qu’une notification', async () => {
    await setup();
    await subscribe(APPLE);
    await api('POST', '/api/push/rest-timer', { seconds: 30 });
    const at = new Date(ctx.clock.now.getTime() + 31_000);
    const [a, b] = await Promise.all([tick(deps(), at), tick(deps(), at)]);
    expect(a.restTimers + b.restTimers).toBe(1);
    expect(mock.calls).toHaveLength(1);
  });

  it('un nouveau minuteur remplace le précédent (une seule notification)', async () => {
    await setup();
    await subscribe(APPLE);
    await api('POST', '/api/push/rest-timer', { seconds: 30 });
    await api('POST', '/api/push/rest-timer', { seconds: 60, exercise_name: 'Squat' });
    expect(all(ctx.db, 'SELECT * FROM scheduled_pushes')).toHaveLength(1);
    await tick(deps(), new Date(ctx.clock.now.getTime() + 61_000));
    expect(mock.calls).toHaveLength(1);
    expect(mock.calls[0]!.payload.body).toContain('Squat');
  });

  it('changement d’heure (Europe/Zurich) : printemps envoyé, automne sans doublon', async () => {
    await setup();
    await subscribe(APPLE);
    // 28 mars 2027 : 02:00 → 03:00 ; un rappel à 02:30 n'existe pas, envoyé à 03:00 (30 min de « retard »).
    ctx.clock.now = new Date('2027-03-27T12:00:00Z');
    api = request(ctx.app, sessionFor(ctx.app, 'pushuser')); // session expirée (inactivité) entre-temps
    await api('POST', '/api/reminders', reminder({ time: '02:30' }));
    await tick(deps(), new Date('2027-03-28T00:59:00Z')); // 01:59 locale
    expect(mock.calls).toHaveLength(0);
    await tick(deps(), new Date('2027-03-28T01:00:00Z')); // 03:00 locale (CEST)
    expect(mock.calls).toHaveLength(1);

    // 31 octobre 2027 : 02:30 se produit deux fois → une seule notification.
    mock.calls.length = 0;
    ctx.clock.now = new Date('2027-10-30T12:00:00Z');
    run(ctx.db, 'DELETE FROM reminders');
    api = request(ctx.app, sessionFor(ctx.app, 'pushuser')); // session expirée entre-temps
    expect((await api('POST', '/api/reminders', reminder({ time: '02:30' }))).statusCode).toBe(201);
    await tick(deps(), new Date('2027-10-31T00:30:00Z')); // 02:30 CEST
    await tick(deps(), new Date('2027-10-31T01:30:00Z')); // 02:30 CET
    expect(mock.calls).toHaveLength(1);
  });

  it('startScheduler : une exception n’arrête pas le planificateur ; arrêt propre', async () => {
    await setup();
    const log = vi.fn();
    // Base défaillante → chaque passage lève une exception (attrapée et journalisée). Un fuseau invalide ne
    // suffit plus : il est remplacé par le fuseau par défaut (phase 12).
    const broken = {
      prepare: () => {
        throw new Error('base indisponible');
      },
    } as unknown as typeof ctx.db;
    const stop = startScheduler({ db: broken, push: mock.push, tz: 'Fuseau/Inexistant', log }, () => new Date(), 5);
    await vi.waitFor(() => expect(log.mock.calls.length).toBeGreaterThanOrEqual(3));
    expect(log.mock.calls[0]![0]).toBe('Erreur du planificateur de notifications');
    stop();
    const n = log.mock.calls.length;
    await new Promise((r) => setTimeout(r, 30));
    expect(log.mock.calls.length).toBeLessThanOrEqual(n + 1);
  });

  it('startScheduler : pas de chevauchement si un envoi est lent', async () => {
    await setup();
    await subscribe(APPLE);
    let inFlight = 0;
    let maxInFlight = 0;
    let release: () => void = () => undefined;
    const slow: PushSender = {
      send: () => {
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        return new Promise<void>((r) => {
          release = () => {
            inFlight--;
            r();
          };
        });
      },
    };
    await api('POST', '/api/push/rest-timer', { seconds: 10 });
    const at = new Date(ctx.clock.now.getTime() + 11_000);
    const tickSpy = vi.fn(() => at);
    const stop = startScheduler({ db: ctx.db, push: slow, tz: ctx.config.tz }, tickSpy, 5);
    await vi.waitFor(() => expect(inFlight).toBe(1));
    await new Promise((r) => setTimeout(r, 40));
    // Pendant l'envoi lent, aucun nouveau passage n'a démarré.
    expect(tickSpy).toHaveBeenCalledTimes(1);
    release();
    await vi.waitFor(() => expect(tickSpy.mock.calls.length).toBeGreaterThan(1));
    stop();
    expect(maxInFlight).toBe(1);
  });
});
