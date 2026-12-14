/**
 * Phase 22 — amis, groupes, défis, partages avec un coach, régularité et liste de courses (hooks React Query).
 * Un autre compte n'est jamais désigné que par son pseudo et son identifiant public opaque.
 */
import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import type {
  Challenge,
  ChallengeInput,
  ChallengeSummary,
  FriendsOverview,
  GroupInvite,
  Motivation,
  PersonActivity,
  Share,
  ShareCategory,
  SharedMeasurements,
  SharedNutrition,
  SharedOverview,
  SharedTraining,
  SharedWeights,
  ShareInput,
  SharesOverview,
  ShareUpdate,
  ShareView,
  ShoppingFromRecipe,
  ShoppingListItem,
  ShoppingListItemInput,
  ShoppingListItemUpdate,
  SocialGroup,
  SocialGroupSummary,
  SocialProfile,
  SocialProfileInput,
  SocialSearchResponse,
} from '@shared/types';
import { api } from './client';

export const socialKeys = {
  all: ['social'] as const,
  profile: ['social', 'profile'] as const,
  friends: ['social', 'friends'] as const,
  person: (publicId: string) => ['social', 'person', publicId] as const,
  groups: ['social', 'groups'] as const,
  group: (id: number) => ['social', 'groups', id] as const,
  groupInvites: ['social', 'group-invites'] as const,
  challenges: ['social', 'challenges'] as const,
  challenge: (id: number) => ['social', 'challenges', id] as const,
  shares: ['shares'] as const,
  shareViews: (id: number) => ['shares', 'views', id] as const,
  shared: (id: number) => ['shared', id] as const,
  sharedPart: (id: number, part: ShareCategory) => ['shared', id, part] as const,
  motivation: ['motivation'] as const,
  shopping: ['shopping'] as const,
};

/** Mutation qui rafraîchit les listes sociales (et éventuellement d'autres clés) après succès. */
function useSocialMutation<T, V>(fn: (v: V) => Promise<T>, extra: QueryKey[] = []) {
  const qc = useQueryClient();
  return useMutation<T, unknown, V>({
    mutationFn: fn,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: socialKeys.all });
      for (const k of extra) void qc.invalidateQueries({ queryKey: k });
    },
  });
}

// ── Profil, recherche, amis ──

export const useSocialProfile = () =>
  useQuery<SocialProfile>({ queryKey: socialKeys.profile, queryFn: () => api<SocialProfile>('GET', '/api/social/profile') });

export function useSaveSocialProfile() {
  const qc = useQueryClient();
  return useMutation<SocialProfile, unknown, SocialProfileInput>({
    mutationFn: (input) => api<SocialProfile>('PUT', '/api/social/profile', input),
    onSuccess: (p) => qc.setQueryData(socialKeys.profile, p),
  });
}

/** Recherche d'un pseudo EXACT (pas d'autocomplétion : aucune énumération possible). */
export const useSearchPseudo = () =>
  useMutation<SocialSearchResponse, unknown, string>({
    mutationFn: (pseudo) => api<SocialSearchResponse>('POST', '/api/social/search', { pseudo }),
  });

export const useFriends = (enabled = true) =>
  useQuery<FriendsOverview>({ queryKey: socialKeys.friends, queryFn: () => api<FriendsOverview>('GET', '/api/social/friends'), enabled });

export const useSendFriendRequest = () =>
  useSocialMutation((publicId: string) => api<{ friend: boolean }>('POST', '/api/social/requests', { public_id: publicId }));
export const useAcceptFriendRequest = () =>
  useSocialMutation((id: number) => api<void>('POST', `/api/social/requests/${id}/accept`));
export const useDeclineFriendRequest = () =>
  useSocialMutation((id: number) => api<void>('POST', `/api/social/requests/${id}/decline`));
export const useCancelFriendRequest = () => useSocialMutation((id: number) => api<void>('DELETE', `/api/social/requests/${id}`));
export const useRemoveFriend = () =>
  useSocialMutation((publicId: string) => api<void>('DELETE', `/api/social/friends/${publicId}`), [socialKeys.shares]);
export const useBlockPerson = () =>
  useSocialMutation((publicId: string) => api<void>('POST', '/api/social/blocks', { public_id: publicId }), [socialKeys.shares]);
export const useUnblockPerson = () => useSocialMutation((publicId: string) => api<void>('DELETE', `/api/social/blocks/${publicId}`));

export const usePerson = (publicId: string) =>
  useQuery<PersonActivity>({
    queryKey: socialKeys.person(publicId),
    queryFn: () => api<PersonActivity>('GET', `/api/social/people/${publicId}`),
  });

// ── Groupes ──

export const useGroups = () =>
  useQuery<SocialGroupSummary[]>({ queryKey: socialKeys.groups, queryFn: () => api<SocialGroupSummary[]>('GET', '/api/social/groups') });
export const useGroup = (id: number) =>
  useQuery<SocialGroup>({ queryKey: socialKeys.group(id), queryFn: () => api<SocialGroup>('GET', `/api/social/groups/${id}`) });
export const useGroupInvites = () =>
  useQuery<GroupInvite[]>({ queryKey: socialKeys.groupInvites, queryFn: () => api<GroupInvite[]>('GET', '/api/social/group-invites') });
export const useCreateGroup = () => useSocialMutation((name: string) => api<SocialGroup>('POST', '/api/social/groups', { name }));
export const useRenameGroup = () =>
  useSocialMutation(({ id, name }: { id: number; name: string }) => api<SocialGroup>('PATCH', `/api/social/groups/${id}`, { name }));
export const useDeleteGroup = () => useSocialMutation((id: number) => api<void>('DELETE', `/api/social/groups/${id}`));
export const useInviteToGroup = () =>
  useSocialMutation(({ id, publicId }: { id: number; publicId: string }) =>
    api<unknown>('POST', `/api/social/groups/${id}/invites`, { public_id: publicId }),
  );
export const useLeaveGroup = () => useSocialMutation((id: number) => api<void>('POST', `/api/social/groups/${id}/leave`));
export const useRemoveGroupMember = () =>
  useSocialMutation(({ id, publicId }: { id: number; publicId: string }) => api<void>('DELETE', `/api/social/groups/${id}/members/${publicId}`));
export const useAcceptGroupInvite = () => useSocialMutation((id: number) => api<unknown>('POST', `/api/social/group-invites/${id}/accept`));
export const useDeclineGroupInvite = () => useSocialMutation((id: number) => api<void>('POST', `/api/social/group-invites/${id}/decline`));

// ── Défis ──

export const useChallenges = () =>
  useQuery<ChallengeSummary[]>({ queryKey: socialKeys.challenges, queryFn: () => api<ChallengeSummary[]>('GET', '/api/social/challenges') });
export const useChallenge = (id: number) =>
  useQuery<Challenge>({ queryKey: socialKeys.challenge(id), queryFn: () => api<Challenge>('GET', `/api/social/challenges/${id}`) });
export const useCreateChallenge = () =>
  useSocialMutation((input: ChallengeInput) => api<Challenge>('POST', '/api/social/challenges', input));
export const useJoinChallenge = () => useSocialMutation((id: number) => api<Challenge>('POST', `/api/social/challenges/${id}/join`));
export const useLeaveChallenge = () => useSocialMutation((id: number) => api<void>('POST', `/api/social/challenges/${id}/leave`));
export const useDeleteChallenge = () => useSocialMutation((id: number) => api<void>('DELETE', `/api/social/challenges/${id}`));

// ── Partages avec un coach / un proche ──

function useShareMutation<T, V>(fn: (v: V) => Promise<T>) {
  const qc = useQueryClient();
  return useMutation<T, unknown, V>({
    mutationFn: fn,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: socialKeys.shares });
      void qc.invalidateQueries({ queryKey: ['shared'] });
    },
  });
}

export const useShares = () =>
  useQuery<SharesOverview>({ queryKey: socialKeys.shares, queryFn: () => api<SharesOverview>('GET', '/api/shares') });
export const useShareViews = (id: number, enabled: boolean) =>
  useQuery<ShareView[]>({ queryKey: socialKeys.shareViews(id), queryFn: () => api<ShareView[]>('GET', `/api/shares/${id}/views`), enabled });
export const useCreateShare = () => useShareMutation((input: ShareInput) => api<Share>('POST', '/api/shares', input));
export const useUpdateShare = () =>
  useShareMutation(({ id, update }: { id: number; update: ShareUpdate }) => api<Share>('PATCH', `/api/shares/${id}`, update));
export const useRevokeShare = () => useShareMutation((id: number) => api<Share>('POST', `/api/shares/${id}/revoke`));
export const useDeleteShare = () => useShareMutation((id: number) => api<void>('DELETE', `/api/shares/${id}`));
export const useAcceptShare = () => useShareMutation((id: number) => api<Share>('POST', `/api/shares/${id}/accept`));
export const useDeclineShare = () => useShareMutation((id: number) => api<void>('POST', `/api/shares/${id}/decline`));
export const useEndShare = () => useShareMutation((id: number) => api<void>('POST', `/api/shares/${id}/end`));

/** Lecture seule côté coach ; vérifiée par le serveur à CHAQUE requête (partage actif, catégorie accordée). */
export const useSharedOverview = (id: number) =>
  useQuery<SharedOverview>({ queryKey: socialKeys.shared(id), queryFn: () => api<SharedOverview>('GET', `/api/shared/${id}`) });

type SharedPayload = { training: SharedTraining; nutrition: SharedNutrition; weight: SharedWeights; measurements: SharedMeasurements };
export function useSharedPart<C extends ShareCategory>(id: number, part: C, enabled: boolean) {
  const path = part === 'weight' ? 'weight' : part;
  return useQuery<SharedPayload[C]>({
    queryKey: socialKeys.sharedPart(id, part),
    queryFn: () => api<SharedPayload[C]>('GET', `/api/shared/${id}/${path}`),
    enabled,
  });
}

// ── Régularité et badges ──

export const useMotivation = (enabled = true) =>
  useQuery<Motivation>({ queryKey: socialKeys.motivation, queryFn: () => api<Motivation>('GET', '/api/motivation'), enabled });

// ── Liste de courses ──

function useShoppingMutation<T, V>(fn: (v: V) => Promise<T>) {
  const qc = useQueryClient();
  return useMutation<T, unknown, V>({
    mutationFn: fn,
    onSuccess: () => void qc.invalidateQueries({ queryKey: socialKeys.shopping }),
  });
}
export const useShopping = () =>
  useQuery<ShoppingListItem[]>({ queryKey: socialKeys.shopping, queryFn: () => api<ShoppingListItem[]>('GET', '/api/shopping/items') });
export const useAddShoppingItem = () =>
  useShoppingMutation((input: ShoppingListItemInput) => api<ShoppingListItem>('POST', '/api/shopping/items', input));
/** Mise à jour optimiste (case cochée immédiatement, retour arrière en cas d'erreur). */
export function useUpdateShoppingItem() {
  const qc = useQueryClient();
  return useMutation<ShoppingListItem, unknown, { id: number; update: ShoppingListItemUpdate }, { previous?: ShoppingListItem[] }>({
    mutationFn: ({ id, update }) => api<ShoppingListItem>('PATCH', `/api/shopping/items/${id}`, update),
    onMutate: async ({ id, update }) => {
      await qc.cancelQueries({ queryKey: socialKeys.shopping });
      const previous = qc.getQueryData<ShoppingListItem[]>(socialKeys.shopping);
      qc.setQueryData<ShoppingListItem[]>(socialKeys.shopping, (list) => list?.map((i) => (i.id === id ? { ...i, ...update } : i)));
      return { previous };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.previous) qc.setQueryData(socialKeys.shopping, ctx.previous);
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: socialKeys.shopping }),
  });
}
export const useDeleteShoppingItem = () => useShoppingMutation((id: number) => api<void>('DELETE', `/api/shopping/items/${id}`));
export const useClearShopping = () =>
  useShoppingMutation((checkedOnly: boolean) => api<void>('POST', '/api/shopping/clear', { checked_only: checkedOnly }));
export const useAddRecipeToShopping = () =>
  useShoppingMutation((input: ShoppingFromRecipe) => api<ShoppingListItem[]>('POST', '/api/shopping/from-recipe', input));
