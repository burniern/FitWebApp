import type { FastifyInstance } from 'fastify';
import { userIdOf } from '../plugins/auth';
import { idParamSchema } from '../services/dates';
import {
  acceptGroupInvite,
  challengeInputSchema,
  createChallenge,
  createGroup,
  declineGroupInvite,
  deleteChallenge,
  deleteGroup,
  getChallenge,
  getGroup,
  groupInputSchema,
  groupInviteSchema,
  inviteToGroup,
  joinChallenge,
  leaveChallenge,
  leaveGroup,
  listChallenges,
  listGroupInvites,
  listGroups,
  removeGroupMember,
  renameGroup,
} from '../services/groups';
import {
  acceptFriendRequest,
  blockPerson,
  cancelFriendRequest,
  declineFriendRequest,
  ensureProfile,
  friendsOverview,
  personActivity,
  publicIdBodySchema,
  publicIdParamSchema,
  removeFriend,
  searchPseudo,
  searchSchema,
  sendFriendRequest,
  socialProfileSchema,
  toSocialProfile,
  unblockPerson,
  updateProfile,
} from '../services/social';
import { z } from 'zod';

const memberParams = z.object({ id: idParamSchema.shape.id, publicId: publicIdParamSchema.shape.publicId }).strict();

/**
 * Social (phase 22, docs/SOCIAL.md) : profil, recherche de pseudo exact, demandes, amis, blocages, activité visible,
 * groupes et défis. `user_id` toujours celui de la session ; autre compte désigné par son identifiant public.
 */
export async function socialRoutes(app: FastifyInstance): Promise<void> {
  const { db, config } = app.deps;
  const now = () => app.deps.now();

  // ───────── Profil ─────────
  app.get('/api/social/profile', async (request) => toSocialProfile(ensureProfile(db, userIdOf(request), now())));
  app.put('/api/social/profile', async (request) => updateProfile(db, userIdOf(request), socialProfileSchema.parse(request.body ?? {}), now()));

  // ───────── Recherche et demandes ─────────
  app.post('/api/social/search', async (request) => {
    const { pseudo } = searchSchema.parse(request.body ?? {});
    return searchPseudo(db, userIdOf(request), pseudo, now());
  });
  app.get('/api/social/friends', async (request) => friendsOverview(db, userIdOf(request), now()));
  app.post('/api/social/requests', async (request, reply) => {
    const { public_id } = publicIdBodySchema.parse(request.body ?? {});
    const res = sendFriendRequest(db, userIdOf(request), public_id, now());
    return reply.status(201).send(res);
  });
  app.post('/api/social/requests/:id/accept', async (request) => {
    const { id } = idParamSchema.parse(request.params);
    return acceptFriendRequest(db, userIdOf(request), id, now());
  });
  app.post('/api/social/requests/:id/decline', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    declineFriendRequest(db, userIdOf(request), id, now());
    return reply.status(204).send();
  });
  app.delete('/api/social/requests/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    cancelFriendRequest(db, userIdOf(request), id);
    return reply.status(204).send();
  });

  // ───────── Amis, blocages, activité ─────────
  app.delete('/api/social/friends/:publicId', async (request, reply) => {
    const { publicId } = publicIdParamSchema.parse(request.params);
    removeFriend(db, userIdOf(request), publicId, now());
    return reply.status(204).send();
  });
  app.post('/api/social/blocks', async (request, reply) => {
    const { public_id } = publicIdBodySchema.parse(request.body ?? {});
    blockPerson(db, userIdOf(request), public_id, now());
    return reply.status(204).send();
  });
  app.delete('/api/social/blocks/:publicId', async (request, reply) => {
    const { publicId } = publicIdParamSchema.parse(request.params);
    unblockPerson(db, userIdOf(request), publicId);
    return reply.status(204).send();
  });
  app.get('/api/social/people/:publicId', async (request) => {
    const { publicId } = publicIdParamSchema.parse(request.params);
    return personActivity(db, userIdOf(request), publicId, now(), config.tz);
  });

  // ───────── Groupes ─────────
  app.get('/api/social/groups', async (request) => listGroups(db, userIdOf(request)));
  app.post('/api/social/groups', async (request, reply) => {
    const { name } = groupInputSchema.parse(request.body ?? {});
    return reply.status(201).send(createGroup(db, userIdOf(request), name, now()));
  });
  app.get('/api/social/groups/:id', async (request) => {
    const { id } = idParamSchema.parse(request.params);
    return getGroup(db, userIdOf(request), id, now(), config.tz);
  });
  app.patch('/api/social/groups/:id', async (request) => {
    const { id } = idParamSchema.parse(request.params);
    const { name } = groupInputSchema.parse(request.body ?? {});
    return renameGroup(db, userIdOf(request), id, name, now());
  });
  app.delete('/api/social/groups/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    deleteGroup(db, userIdOf(request), id);
    return reply.status(204).send();
  });
  app.post('/api/social/groups/:id/invites', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const { public_id } = groupInviteSchema.parse(request.body ?? {});
    return reply.status(201).send(inviteToGroup(db, userIdOf(request), id, public_id, now()));
  });
  app.post('/api/social/groups/:id/leave', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    leaveGroup(db, userIdOf(request), id, now());
    return reply.status(204).send();
  });
  app.delete('/api/social/groups/:id/members/:publicId', async (request, reply) => {
    const { id, publicId } = memberParams.parse(request.params);
    removeGroupMember(db, userIdOf(request), id, publicId);
    return reply.status(204).send();
  });
  app.get('/api/social/group-invites', async (request) => listGroupInvites(db, userIdOf(request)));
  app.post('/api/social/group-invites/:id/accept', async (request) => {
    const { id } = idParamSchema.parse(request.params);
    return acceptGroupInvite(db, userIdOf(request), id, now());
  });
  app.post('/api/social/group-invites/:id/decline', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    declineGroupInvite(db, userIdOf(request), id);
    return reply.status(204).send();
  });

  // ───────── Défis ─────────
  app.get('/api/social/challenges', async (request) => listChallenges(db, userIdOf(request), now(), config.tz));
  app.post('/api/social/challenges', async (request, reply) => {
    const input = challengeInputSchema.parse(request.body ?? {});
    return reply.status(201).send(createChallenge(db, userIdOf(request), input, now(), config.tz));
  });
  app.get('/api/social/challenges/:id', async (request) => {
    const { id } = idParamSchema.parse(request.params);
    return getChallenge(db, userIdOf(request), id, now(), config.tz);
  });
  app.post('/api/social/challenges/:id/join', async (request) => {
    const { id } = idParamSchema.parse(request.params);
    return joinChallenge(db, userIdOf(request), id, now(), config.tz);
  });
  app.post('/api/social/challenges/:id/leave', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    leaveChallenge(db, userIdOf(request), id);
    return reply.status(204).send();
  });
  app.delete('/api/social/challenges/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    deleteChallenge(db, userIdOf(request), id);
    return reply.status(204).send();
  });
}
