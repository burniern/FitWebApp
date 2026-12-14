/**
 * Phase 22 — social, défis, partage avec un coach, régularité, liste de courses : tests fonctionnels et de sécurité
 * (énumération, blocage, révocation pendant la consultation, expiration, coach tentant d'écrire, super admin,
 * export et suppression de compte). La matrice IDOR générale est dans idor.test.ts.
 */
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  Challenge,
  FriendsOverview,
  PersonActivity,
  SharedTraining,
  SharedWeights,
  SharesOverview,
  ShareView,
  SocialGroup,
  SocialSearchResponse,
} from '../../shared/types';
import { all, get, run } from '../src/db/index';
import { seedExercises } from '../src/services/seedExercises';
import { request } from './fixtures';
import { createUserWithSession, makeApp, sessionFor, userIdByName, type TestContext } from './helpers';
import { BENCH, workoutBody } from './training.helpers';

let ctx: TestContext;
type Call = ReturnType<typeof request>;
let A: Call;
let B: Call;
let C: Call;

async function user(name: string, pseudo?: string, opts: { role?: 'superadmin' | 'user'; reauth?: boolean } = {}): Promise<Call> {
  const cookie = await createUserWithSession(ctx.app, { username: name, role: opts.role ?? 'user', reauth: opts.reauth });
  const call = request(ctx.app, cookie);
  if (pseudo) expect((await call('PUT', '/api/social/profile', { pseudo })).statusCode).toBe(200);
  return call;
}

async function json<T>(p: Promise<{ statusCode: number; body: string; json: <U>() => U }>, status = 200): Promise<T> {
  const r = await p;
  expect(r.statusCode, r.body).toBe(status);
  return (r.body === '' ? undefined : r.json<T>()) as T;
}

const publicIdOf = (pseudo: string) =>
  get<{ public_id: string }>(ctx.db, 'SELECT public_id FROM social_profiles WHERE pseudo_canonical = ?', pseudo.toLowerCase())!.public_id;

/** Rend deux comptes amis (demande puis acceptation). */
async function befriend(x: Call, y: Call, yPseudo: string): Promise<void> {
  await json(x('POST', '/api/social/requests', { public_id: publicIdOf(yPseudo) }), 201);
  const inc = await json<FriendsOverview>(y('GET', '/api/social/friends'));
  await json(y('POST', `/api/social/requests/${inc.incoming[0]!.id}/accept`));
}

beforeEach(async () => {
  ctx = await makeApp();
  seedExercises(ctx.db);
  A = await user('alice', 'Alicia');
  B = await user('bob', 'Bobby');
  C = await user('carol', 'Caroline');
});
afterEach(async () => {
  await ctx.app.close();
});

describe('pseudo', () => {
  it('validation, unicité insensible à la casse, différent du nom d’utilisateur', async () => {
    const D = await user('dave');
    expect((await D('PUT', '/api/social/profile', { pseudo: 'dave' })).json<{ error: { key: string } }>().error.key).toBe('pseudo_login');
    expect((await D('PUT', '/api/social/profile', { pseudo: 'ALICIA' })).statusCode).toBe(409);
    expect((await D('PUT', '/api/social/profile', { pseudo: '<b>x</b>' })).statusCode).toBe(400);
    expect((await D('PUT', '/api/social/profile', { pseudo: 'Admin' })).statusCode).toBe(400);
    expect((await D('PUT', '/api/social/profile', { pseudo: 'аlice' })).statusCode).toBe(400);
    expect((await D('PUT', '/api/social/profile', { pseudo: 'Dav_e', user_id: 1 })).statusCode).toBe(400);
    expect(await json(D('PUT', '/api/social/profile', { pseudo: '  Dav_e ' }))).toEqual({ pseudo: 'Dav_e', discoverable: true, show_workouts: true });
  });
  it('pseudo déjà pris : le 409 consomme le quota de changements (pas d’oracle d’existence illimité)', async () => {
    const D = await user('dave');
    // Pseudo d'un compte non trouvable : le 409 est inévitable (unicité) mais limité à 10 essais par jour.
    await json(C('PUT', '/api/social/profile', { discoverable: false }));
    for (let i = 0; i < 10; i++) expect((await D('PUT', '/api/social/profile', { pseudo: 'caroline' })).statusCode).toBe(409);
    expect((await D('PUT', '/api/social/profile', { pseudo: 'caroline' })).statusCode).toBe(429);
    expect((await D('PUT', '/api/social/profile', { pseudo: 'Libre_42' })).statusCode).toBe(429);
  });
  it('sans pseudo : pas de recherche, ni demande, ni groupe', async () => {
    const D = await user('dave');
    expect((await D('POST', '/api/social/search', { pseudo: 'Alicia' })).statusCode).toBe(409);
    expect((await D('POST', '/api/social/groups', { name: 'G' })).statusCode).toBe(409);
  });
});

describe('recherche : pas d’énumération', () => {
  it('pseudo exact seulement ; inconnu, non trouvable, bloqué, soi-même et invalide → réponse identique', async () => {
    const found = await json<SocialSearchResponse>(A('POST', '/api/social/search', { pseudo: 'bobby' }));
    expect(found.result).toEqual({ public_id: publicIdOf('Bobby'), pseudo: 'Bobby', relation: 'none' });
    // Préfixe : rien.
    const bodies: string[] = [];
    const search = async (pseudo: string) => {
      const r = await A('POST', '/api/social/search', { pseudo });
      expect(r.statusCode).toBe(200);
      bodies.push(r.body);
    };
    await search('bob');
    await search('inconnu42');
    await search('Alicia');
    await search('%');
    await json(C('PUT', '/api/social/profile', { discoverable: false }));
    await search('Caroline');
    const D = await user('dave', 'Davide');
    await json(D('POST', '/api/social/blocks', { public_id: publicIdOf('Alicia') }), 204);
    await search('Davide');
    expect(new Set(bodies)).toEqual(new Set(['{"result":null}']));
    // Le bloqueur ne trouve pas non plus le compte bloqué.
    expect((await json<SocialSearchResponse>(D('POST', '/api/social/search', { pseudo: 'Alicia' }))).result).toBeNull();
  });
  it('limitée à 30 recherches par heure (persistée en base)', async () => {
    for (let i = 0; i < 30; i++) expect((await A('POST', '/api/social/search', { pseudo: `x${i}yz` })).statusCode).toBe(200);
    const r = await A('POST', '/api/social/search', { pseudo: 'Bobby' });
    expect(r.statusCode).toBe(429);
    expect(r.json<{ error: { code: string } }>().error.code).toBe('RATE_LIMITED');
    ctx.clock.now = new Date(ctx.clock.now.getTime() + 3_601_000);
    expect((await A('POST', '/api/social/search', { pseudo: 'Bobby' })).statusCode).toBe(200);
  });
});

describe('demandes d’ami', () => {
  it('acceptée : amis des deux côtés, demande croisée = acceptation mutuelle', async () => {
    await befriend(A, B, 'Bobby');
    expect((await json<FriendsOverview>(A('GET', '/api/social/friends'))).friends.map((f) => f.pseudo)).toEqual(['Bobby']);
    expect((await json<FriendsOverview>(B('GET', '/api/social/friends'))).friends.map((f) => f.pseudo)).toEqual(['Alicia']);
    await json(A('POST', '/api/social/requests', { public_id: publicIdOf('Caroline') }), 201);
    const mutual = await json<{ friend: boolean }>(C('POST', '/api/social/requests', { public_id: publicIdOf('Alicia') }), 201);
    expect(mutual.friend).toBe(true);
    expect((await A('POST', '/api/social/requests', { public_id: publicIdOf('Bobby') })).statusCode).toBe(409);
  });
  it('refusée : reste « en attente » pour l’expéditeur, aucun renvoi pendant 30 jours, même après annulation', async () => {
    const sent = await json<{ request: { id: number } }>(A('POST', '/api/social/requests', { public_id: publicIdOf('Bobby') }), 201);
    await json(B('POST', `/api/social/requests/${sent.request.id}/decline`), 204);
    expect((await json<FriendsOverview>(A('GET', '/api/social/friends'))).outgoing).toHaveLength(1);
    expect((await json<FriendsOverview>(B('GET', '/api/social/friends'))).incoming).toEqual([]);
    await json(A('DELETE', `/api/social/requests/${sent.request.id}`), 204);
    await json(A('POST', '/api/social/requests', { public_id: publicIdOf('Bobby') }), 201);
    expect((await json<FriendsOverview>(B('GET', '/api/social/friends'))).incoming).toEqual([]);
    ctx.clock.now = new Date(ctx.clock.now.getTime() + 31 * 86_400_000);
    A = request(ctx.app, sessionFor(ctx.app, 'alice'));
    B = request(ctx.app, sessionFor(ctx.app, 'bob'));
    await json(A('POST', '/api/social/requests', { public_id: publicIdOf('Bobby') }), 201);
    expect((await json<FriendsOverview>(B('GET', '/api/social/friends'))).incoming).toHaveLength(1);
  });
  it('20 demandes par jour au plus', async () => {
    for (let i = 0; i < 20; i++) {
      const u = await user(`user${i}`, `Pseudo${i}`);
      void u;
      expect((await A('POST', '/api/social/requests', { public_id: publicIdOf(`Pseudo${i}`) })).statusCode).toBe(201);
    }
    expect((await A('POST', '/api/social/requests', { public_id: publicIdOf('Bobby') })).statusCode).toBe(429);
  });
  it('identifiant public inconnu ou mal formé → 404 / 400', async () => {
    expect((await A('POST', '/api/social/requests', { public_id: 'A'.repeat(22) })).statusCode).toBe(404);
    expect((await A('POST', '/api/social/requests', { public_id: '1' })).statusCode).toBe(400);
  });
});

describe('visibilité limitée entre amis', () => {
  it('séances terminées (nom, date, durée) seulement ; jamais poids, repas, charges ni notes', async () => {
    await json(A('PUT', '/api/profile', {
      sex: 'female', birth_date: '1990-05-05', height_cm: 168, weight_kg: 62, activity_level: 'light', goal: 'maintain', weekly_rate_kg: 0, targets_mode: 'auto',
    }));
    await json(A('POST', '/api/weights', { date: '2026-11-30', weight_kg: 61.5, note: 'SECRET' }));
    const w = randomUUID();
    await json(A('PUT', `/api/workouts/${w}`, { ...workoutBody(w, [{ exercise_id: BENCH, reps: 5, weight_kg: 97.5 }], { name: 'Jambes', started_at: '2026-11-30T08:00:00.000Z' }), notes: 'SECRET' }));
    await json(A('POST', `/api/workouts/${w}/finish`));
    await json(A('PUT', `/api/cardio/${randomUUID()}`, { activity: 'run', started_at: '2026-11-30T17:00:00.000Z', duration_s: 1800, distance_m: 5000, notes: 'SECRET' }));
    expect((await B('GET', `/api/social/people/${publicIdOf('Alicia')}`)).statusCode).toBe(404);
    await befriend(A, B, 'Bobby');
    const res = await B('GET', `/api/social/people/${publicIdOf('Alicia')}`);
    const act = res.json<PersonActivity>();
    expect(act.activities.map((a) => [a.kind, a.name, a.activity, a.date])).toEqual([
      ['cardio', null, 'run', '2026-11-30'],
      ['workout', 'Jambes', null, '2026-11-30'],
    ]);
    expect(res.body).not.toMatch(/SECRET|97\.5|61\.5|5000|weight|distance|kcal/);
    // L'option « ne pas montrer mes séances ».
    await json(A('PUT', '/api/social/profile', { show_workouts: false }));
    expect((await json<PersonActivity>(B('GET', `/api/social/people/${publicIdOf('Alicia')}`))).activities).toEqual([]);
    // Retrait d'ami : plus rien.
    await json(B('DELETE', `/api/social/friends/${publicIdOf('Alicia')}`), 204);
    expect((await B('GET', `/api/social/people/${publicIdOf('Alicia')}`)).statusCode).toBe(404);
  });
});

describe('blocage', () => {
  it('le bloqué ne voit plus rien, ses demandes ne sont jamais délivrées, partages et invitations retirés', async () => {
    await befriend(A, B, 'Bobby');
    const group = await json<{ id: number }>(A('POST', '/api/social/groups', { name: 'Course' }), 201);
    await json(A('POST', `/api/social/groups/${group.id}/invites`, { public_id: publicIdOf('Bobby') }), 201);
    const share = await json<{ id: number }>(A('POST', '/api/shares', { friend: publicIdOf('Bobby'), categories: ['weight'], expires_on: null }), 201);
    await json(A('POST', '/api/social/blocks', { public_id: publicIdOf('Bobby') }), 204);
    expect((await json<FriendsOverview>(A('GET', '/api/social/friends'))).blocked.map((b) => b.pseudo)).toEqual(['Bobby']);
    const bView = await json<FriendsOverview>(B('GET', '/api/social/friends'));
    expect(bView).toEqual({ friends: [], incoming: [], outgoing: [], blocked: [] });
    expect(await json(B('GET', '/api/social/group-invites'))).toEqual([]);
    expect((await json<SharesOverview>(B('GET', '/api/shares'))).received).toEqual([]);
    expect((await B('POST', `/api/shares/${share.id}/accept`)).statusCode).toBe(404);
    expect((await B('GET', `/api/social/people/${publicIdOf('Alicia')}`)).statusCode).toBe(404);
    // B renvoie une demande : « en attente » pour lui, jamais délivrée à A.
    await json(B('POST', '/api/social/requests', { public_id: publicIdOf('Alicia') }), 201);
    expect((await json<FriendsOverview>(B('GET', '/api/social/friends'))).outgoing).toHaveLength(1);
    expect((await json<FriendsOverview>(A('GET', '/api/social/friends'))).incoming).toEqual([]);
    // A ne peut pas lui écrire tant qu'il est bloqué.
    expect((await A('POST', '/api/social/requests', { public_id: publicIdOf('Bobby') })).statusCode).toBe(409);
    // Déblocage : la demande envoyée pendant le blocage n'apparaît pas.
    await json(A('DELETE', `/api/social/blocks/${publicIdOf('Bobby')}`), 204);
    expect((await json<FriendsOverview>(A('GET', '/api/social/friends'))).incoming).toEqual([]);
  });
  it('blocage silencieux : la demande en attente du bloqué reste « en attente » chez lui, jamais délivrée', async () => {
    const sent = await json<{ request: { id: number } }>(B('POST', '/api/social/requests', { public_id: publicIdOf('Alicia') }), 201);
    const before = await json<FriendsOverview>(B('GET', '/api/social/friends'));
    await json(A('POST', '/api/social/blocks', { public_id: publicIdOf('Bobby') }), 204);
    // Rien ne change pour le bloqué : même vue qu'avant le blocage.
    expect(await json<FriendsOverview>(B('GET', '/api/social/friends'))).toEqual(before);
    expect((await json<FriendsOverview>(A('GET', '/api/social/friends'))).incoming).toEqual([]);
    expect((await A('POST', `/api/social/requests/${sent.request.id}/accept`)).statusCode).toBe(404);
    // Renvoi : même réponse, toujours non délivrée ; recherche du bloqueur : réponse identique à un inconnu.
    await json(B('POST', '/api/social/requests', { public_id: publicIdOf('Alicia') }), 201);
    expect((await json<SocialSearchResponse>(B('POST', '/api/social/search', { pseudo: 'Alicia' }))).result).toBeNull();
    expect((await json<FriendsOverview>(A('GET', '/api/social/friends'))).incoming).toEqual([]);
    // Défi, invitation de groupe, partage vers le bloqueur : impossibles (pas amis) → 404.
    expect((await B('POST', '/api/shares', { friend: publicIdOf('Alicia'), categories: ['weight'], expires_on: null })).statusCode).toBe(404);
    const g = await json<{ id: number }>(B('POST', '/api/social/groups', { name: 'G' }), 201);
    expect((await B('POST', `/api/social/groups/${g.id}/invites`, { public_id: publicIdOf('Alicia') })).statusCode).toBe(404);
    const ch = await B('POST', '/api/social/challenges', {
      title: 'T', metric: 'workouts', target: null, start_date: '2026-12-01', end_date: '2026-12-10', leaderboard: true,
      friends: [publicIdOf('Alicia')],
    });
    expect(ch.statusCode).toBe(404);
    // Déblocage : la demande « muted » est effacée, jamais délivrée.
    await json(A('DELETE', `/api/social/blocks/${publicIdOf('Bobby')}`), 204);
    expect((await json<FriendsOverview>(A('GET', '/api/social/friends'))).incoming).toEqual([]);
  });
  it('dans un groupe commun, les comptes bloqués ne se voient pas', async () => {
    await befriend(A, B, 'Bobby');
    await befriend(A, C, 'Caroline');
    const g = await json<{ id: number }>(A('POST', '/api/social/groups', { name: 'Club' }), 201);
    for (const [who, p] of [[B, 'Bobby'], [C, 'Caroline']] as const) {
      await json(A('POST', `/api/social/groups/${g.id}/invites`, { public_id: publicIdOf(p) }), 201);
      const inv = await json<Array<{ id: number }>>(who('GET', '/api/social/group-invites'));
      await json(who('POST', `/api/social/group-invites/${inv[0]!.id}/accept`));
    }
    expect((await B('GET', `/api/social/people/${publicIdOf('Caroline')}`)).statusCode).toBe(200);
    await json(C('POST', '/api/social/blocks', { public_id: publicIdOf('Bobby') }), 204);
    const seenByB = await json<SocialGroup>(B('GET', `/api/social/groups/${g.id}`));
    expect(seenByB.members.map((m) => m.pseudo)).toEqual(['Alicia', 'Bobby']);
    expect((await B('GET', `/api/social/people/${publicIdOf('Caroline')}`)).statusCode).toBe(404);
  });
});

describe('groupes et défis', () => {
  it('invitation d’amis seulement, 20 personnes au plus, propriété transmise en quittant', async () => {
    const g = await json<{ id: number }>(A('POST', '/api/social/groups', { name: 'Marche' }), 201);
    expect((await A('POST', `/api/social/groups/${g.id}/invites`, { public_id: publicIdOf('Bobby') })).statusCode).toBe(404);
    await befriend(A, B, 'Bobby');
    await json(A('POST', `/api/social/groups/${g.id}/invites`, { public_id: publicIdOf('Bobby') }), 201);
    const inv = await json<Array<{ id: number }>>(B('GET', '/api/social/group-invites'));
    await json(B('POST', `/api/social/group-invites/${inv[0]!.id}/accept`));
    // B (membre) ne peut ni renommer, ni supprimer, ni inviter.
    expect((await B('PATCH', `/api/social/groups/${g.id}`, { name: 'X' })).statusCode).toBe(404);
    expect((await B('DELETE', `/api/social/groups/${g.id}`)).statusCode).toBe(404);
    // Remplissage jusqu'à 20 (membres + invitations).
    for (let i = 0; i < 18; i++) {
      const u = await user(`membre${i}`, `Coureur${i}`);
      await befriend(A, u, `Coureur${i}`);
      expect((await A('POST', `/api/social/groups/${g.id}/invites`, { public_id: publicIdOf(`Coureur${i}`) })).statusCode).toBe(201);
    }
    await befriend(A, C, 'Caroline');
    const full = await A('POST', `/api/social/groups/${g.id}/invites`, { public_id: publicIdOf('Caroline') });
    expect(full.statusCode).toBe(409);
    // A quitte : B devient propriétaire.
    await json(A('POST', `/api/social/groups/${g.id}/leave`), 204);
    expect((await json<SocialGroup>(B('GET', `/api/social/groups/${g.id}`))).is_owner).toBe(true);
    expect((await A('GET', `/api/social/groups/${g.id}`)).statusCode).toBe(404);
  });
  it('défi : mesure d’activité, classement désactivable (aucune valeur d’autrui), aucun poids', async () => {
    await befriend(A, B, 'Bobby');
    expect((await A('POST', '/api/social/challenges', { title: 'Poids', metric: 'weight', target: null, start_date: '2026-12-01', end_date: '2026-12-10', leaderboard: true, friends: [publicIdOf('Bobby')] })).statusCode).toBe(400);
    const body = { title: 'Décembre', metric: 'workouts', target: 2, start_date: '2026-12-01', end_date: '2026-12-31', leaderboard: false, friends: [publicIdOf('Bobby')] };
    const ch = await json<Challenge>(A('POST', '/api/social/challenges', body), 201);
    expect(ch.invited_count).toBe(1);
    await json(B('POST', `/api/social/challenges/${ch.id}/join`));
    for (const who of [A, A, B]) {
      const w = randomUUID();
      await json(who('PUT', `/api/workouts/${w}`, workoutBody(w, [{ exercise_id: BENCH, reps: 5, weight_kg: 50 }], { started_at: '2026-12-01T09:00:00.000Z' })));
      await json(who('POST', `/api/workouts/${w}/finish`));
    }
    const seenByB = await json<Challenge>(B('GET', `/api/social/challenges/${ch.id}`));
    expect(seenByB.participants.map((p) => [p.pseudo, p.value, p.rank])).toEqual([['Alicia', null, null], ['Bobby', 1, null]]);
    expect(seenByB.total).toBeNull();
    // Avec classement : valeurs et rangs.
    const ranked = await json<Challenge>(A('POST', '/api/social/challenges', { ...body, leaderboard: true }), 201);
    await json(B('POST', `/api/social/challenges/${ranked.id}/join`));
    const r = await json<Challenge>(B('GET', `/api/social/challenges/${ranked.id}`));
    expect(r.participants.map((p) => [p.pseudo, p.value, p.rank, p.reached_target])).toEqual([['Alicia', 2, 1, true], ['Bobby', 1, 2, false]]);
    expect(r.total).toBe(3);
    // Un non-participant non membre : 404 ; le créateur ne « quitte » pas.
    expect((await C('GET', `/api/social/challenges/${ch.id}`)).statusCode).toBe(404);
    expect((await A('POST', `/api/social/challenges/${ch.id}/leave`)).statusCode).toBe(409);
  });
});

describe('partage avec un coach', () => {
  async function activeShare(categories: string[], expires_on: string | null = null): Promise<number> {
    await befriend(A, B, 'Bobby');
    const s = await json<{ id: number }>(A('POST', '/api/shares', { friend: publicIdOf('Bobby'), categories, expires_on }), 201);
    await json(B('POST', `/api/shares/${s.id}/accept`));
    return s.id;
  }

  it('lecture des catégories accordées seulement, journalisée et visible du propriétaire', async () => {
    await json(A('POST', '/api/weights', { date: '2026-11-30', weight_kg: 61.5 }));
    await json(A('POST', '/api/measurements', { date: '2026-11-30', waist_cm: 70 }));
    const id = await activeShare(['weight', 'training']);
    // Non accepté → déjà testé par IDOR ; ici, accepté.
    expect((await json<SharedWeights>(B('GET', `/api/shared/${id}/weight`))).weights).toEqual([{ date: '2026-11-30', weight_kg: 61.5 }]);
    await json<SharedTraining>(B('GET', `/api/shared/${id}/training`));
    expect((await B('GET', `/api/shared/${id}/measurements`)).statusCode).toBe(404);
    expect((await B('GET', `/api/shared/${id}/nutrition`)).statusCode).toBe(404);
    const views = await json<ShareView[]>(A('GET', `/api/shares/${id}/views`));
    expect(views.map((v) => v.category).sort()).toEqual(['training', 'weight']);
    // Le coach ne voit pas le journal ; aucune entrée du journal d'audit ne nomme le coach.
    expect((await B('GET', `/api/shares/${id}/views`)).statusCode).toBe(404);
    const auditRows = all<{ details: string }>(ctx.db, "SELECT details FROM audit_log WHERE event LIKE 'share_%'");
    expect(auditRows.length).toBe(1);
    expect(JSON.stringify(auditRows)).not.toMatch(/Bobby|bob/);
  });

  it('révocation pendant la consultation : la requête suivante répond 404', async () => {
    await json(A('POST', '/api/weights', { date: '2026-11-30', weight_kg: 61.5 }));
    const id = await activeShare(['weight']);
    expect((await B('GET', `/api/shared/${id}/weight`)).statusCode).toBe(200);
    await json(A('POST', `/api/shares/${id}/revoke`));
    expect((await B('GET', `/api/shared/${id}/weight`)).statusCode).toBe(404);
    expect((await B('GET', `/api/shared/${id}`)).statusCode).toBe(404);
    expect((await json<SharesOverview>(B('GET', '/api/shares'))).received).toEqual([]);
    expect((await json<SharesOverview>(A('GET', '/api/shares'))).given[0]!.status).toBe('revoked');
  });

  it('expiration : accessible jusqu’au dernier jour inclus, puis 404', async () => {
    const id = await activeShare(['weight'], '2026-12-02');
    expect((await B('GET', `/api/shared/${id}/weight`)).statusCode).toBe(200);
    ctx.clock.now = new Date('2026-12-02T22:00:00Z'); // 23:00 à Zurich, dernier jour
    expect((await B('GET', `/api/shared/${id}/weight`)).statusCode).toBe(200);
    ctx.clock.now = new Date('2026-12-02T23:30:00Z'); // 00:30 le 3 à Zurich
    expect((await B('GET', `/api/shared/${id}/weight`)).statusCode).toBe(404);
    expect((await json<SharesOverview>(A('GET', '/api/shares'))).given[0]!.status).toBe('expired');
  });

  it('le coach n’écrit jamais : aucune méthode d’écriture sur /api/shared, ressources du propriétaire → 404', async () => {
    const weight = await json<{ id: number }>(A('POST', '/api/weights', { date: '2026-11-30', weight_kg: 61.5 }));
    const id = await activeShare(['weight', 'training', 'nutrition', 'measurements']);
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) {
      for (const path of ['', '/weight', '/training', '/nutrition', '/measurements']) {
        expect((await B(method, `/api/shared/${id}${path}`, { weight_kg: 1 })).statusCode, `${method} ${path}`).toBe(404);
      }
    }
    expect((await B('DELETE', `/api/weights/${weight.id}`)).statusCode).toBe(404);
    // Le coach ne peut pas modifier le partage (catégories, révocation, suppression) : 404.
    expect((await B('PATCH', `/api/shares/${id}`, { categories: ['weight'] })).statusCode).toBe(404);
    expect((await B('POST', `/api/shares/${id}/revoke`)).statusCode).toBe(404);
    expect(get(ctx.db, 'SELECT weight_kg FROM weights WHERE id = ?', weight.id)).toEqual({ weight_kg: 61.5 });
  });

  it('retrait d’ami : partages révoqués ; partage entre non-amis impossible', async () => {
    const id = await activeShare(['weight']);
    await json(A('DELETE', `/api/social/friends/${publicIdOf('Bobby')}`), 204);
    expect((await B('GET', `/api/shared/${id}/weight`)).statusCode).toBe(404);
    expect((await A('POST', '/api/shares', { friend: publicIdOf('Caroline'), categories: ['weight'], expires_on: null })).statusCode).toBe(404);
  });

  it('le super admin n’a accès ni aux contenus partagés ni au journal des consultations', async () => {
    const id = await activeShare(['weight']);
    const S = await user('root1', undefined, { role: 'superadmin', reauth: true });
    run(ctx.db, "INSERT INTO passkeys (id, user_id, public_key, name, created_at) VALUES ('k-root', ?, x'00', 'k', 'x')", userIdByName(ctx.db, 'root1'));
    for (const url of [`/api/shared/${id}`, `/api/shared/${id}/weight`, `/api/shares/${id}/views`]) {
      expect((await S('GET', url)).statusCode, url).toBe(404);
    }
    const stats = await S('GET', '/api/superadmin/stats');
    expect(stats.body).not.toMatch(/61\.5|Bobby|Alicia/);
  });
});

describe('export et suppression du compte', () => {
  it('export : section « social » sans identifiant ni donnée des autres comptes', async () => {
    await befriend(A, B, 'Bobby');
    await json(B('POST', '/api/weights', { date: '2026-11-30', weight_kg: 88.8 }));
    await json(A('POST', '/api/shares', { friend: publicIdOf('Bobby'), categories: ['weight'], expires_on: null }), 201);
    const X = await user('alice2', 'Alicia2', { reauth: true });
    await befriend(X, B, 'Bobby');
    const res = await X('GET', '/api/account/export');
    expect(res.statusCode).toBe(200);
    const social = res.json<{ social: { friends: Array<{ pseudo: string }> } }>().social;
    expect(social.friends).toEqual([{ pseudo: 'Bobby', since: expect.any(String) }]);
    expect(res.body).not.toMatch(/88\.8|"bob"/);
    expect(res.body).not.toContain(publicIdOf('Bobby'));
  });
  it('suppression : tout est effacé, retrait des groupes, propriété transmise', async () => {
    await befriend(A, B, 'Bobby');
    const g = await json<{ id: number }>(A('POST', '/api/social/groups', { name: 'Club' }), 201);
    await json(A('POST', `/api/social/groups/${g.id}/invites`, { public_id: publicIdOf('Bobby') }), 201);
    await json(B('POST', `/api/social/group-invites/${(await json<Array<{ id: number }>>(B('GET', '/api/social/group-invites')))[0]!.id}/accept`));
    await json(A('POST', '/api/shares', { friend: publicIdOf('Bobby'), categories: ['weight'], expires_on: null }), 201);
    const uid = userIdByName(ctx.db, 'alice');
    run(ctx.db, 'DELETE FROM users WHERE id = ?', uid);
    const group = await json<SocialGroup>(B('GET', `/api/social/groups/${g.id}`));
    expect(group.is_owner).toBe(true);
    expect(group.members.map((m) => m.pseudo)).toEqual(['Bobby']);
    expect((await json<FriendsOverview>(B('GET', '/api/social/friends'))).friends).toEqual([]);
    expect((await json<SharesOverview>(B('GET', '/api/shares'))).received).toEqual([]);
    for (const t of ['friendships', 'friend_requests', 'shares', 'group_members', 'social_profiles']) {
      const n = get<{ n: number }>(ctx.db, `SELECT COUNT(*) AS n FROM ${t} WHERE ${t === 'friendships' ? 'user_a = ? OR user_b = ?' : t === 'friend_requests' ? 'from_id = ? OR to_id = ?' : t === 'shares' ? 'owner_id = ? OR viewer_id = ?' : 'user_id = ? OR user_id = ?'}`, uid, uid)!.n;
      expect(n, t).toBe(0);
    }
  });
});

describe('régularité, badges et liste de courses', () => {
  it('badges calculés, désactivables', async () => {
    const w = randomUUID();
    await json(A('PUT', `/api/workouts/${w}`, workoutBody(w, [{ exercise_id: BENCH, reps: 5, weight_kg: 50 }], { started_at: '2026-11-30T09:00:00.000Z' })));
    await json(A('POST', `/api/workouts/${w}/finish`));
    const m = await json<{ enabled: boolean; badges: Array<{ key: string; earned: boolean }>; active_weeks_streak: number }>(A('GET', '/api/motivation'));
    expect(m.enabled).toBe(true);
    expect(m.badges.find((b) => b.key === 'first_workout')?.earned).toBe(true);
    expect(m.active_weeks_streak).toBe(1);
    await json(A('PUT', '/api/account/preferences', { badges: false }));
    expect(await json(A('GET', '/api/motivation'))).toMatchObject({ enabled: false, badges: [] });
  });
  it('liste de courses : fusion, recette personnelle, recette d’autrui → 404, nettoyage', async () => {
    await json(A('POST', '/api/shopping/items', { label: 'Riz', quantity: 500, unit: 'g' }), 201);
    const merged = await json<{ quantity: number; unit: string }>(A('POST', '/api/shopping/items', { label: 'riz', quantity: 0.7, unit: 'kg' }), 201);
    expect(merged).toMatchObject({ quantity: 1.2, unit: 'kg' });
    const recipe = await json<{ id: number }>(
      B('POST', '/api/recipes', { name: 'Soupe', servings: 2, items: [{ food_id: null, name: 'Carottes', quantity_g: 400, per100: { kcal: 40, protein_g: 1, carbs_g: 8, fat_g: 0 } }] }),
      201,
    );
    expect((await A('POST', '/api/shopping/from-recipe', { recipe_id: recipe.id })).statusCode).toBe(404);
    const added = await json<Array<{ label: string; quantity: number }>>(B('POST', '/api/shopping/from-recipe', { recipe_id: recipe.id, servings: 4 }), 201);
    expect(added).toMatchObject([{ label: 'Carottes', quantity: 800 }]);
    expect((await A('POST', '/api/shopping/items', { label: '<script>' })).statusCode).toBe(400);
    const items = await json<Array<{ id: number }>>(A('GET', '/api/shopping/items'));
    await json(A('PATCH', `/api/shopping/items/${items[0]!.id}`, { checked: true }));
    await json(A('POST', '/api/shopping/clear', { checked_only: true }), 204);
    expect(await json(A('GET', '/api/shopping/items'))).toEqual([]);
  });
  it('préférences : saisie vocale désactivée et visite guidée non vue par défaut', async () => {
    expect(await json(A('GET', '/api/account/preferences'))).toMatchObject({ badges: true, voice_input: false, tour_done: false });
  });
});
