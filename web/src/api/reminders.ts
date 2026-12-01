/** Hooks React Query : rappels (`['reminders']`) et état des notifications de l'appareil (`['push-status']`). */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Reminder, ReminderInput } from '@shared/types';
import { getStatus, type PushStatus } from '../lib/push';
import { toReminderInput } from '../lib/reminders';
import { api } from './client';

export const notifKeys = {
  reminders: ['reminders'] as const,
  pushStatus: ['push-status'] as const,
};

export function usePushStatus() {
  return useQuery<PushStatus>({
    queryKey: notifKeys.pushStatus,
    queryFn: getStatus,
    staleTime: 0,
    retry: false,
  });
}

export function useReminders() {
  return useQuery<Reminder[]>({
    queryKey: notifKeys.reminders,
    queryFn: () => api<Reminder[]>('GET', '/api/reminders'),
  });
}

/** Création (id absent) ou mise à jour complète d'un rappel. */
export function useSaveReminder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id?: number; input: ReminderInput }) =>
      id === undefined
        ? api<Reminder>('POST', '/api/reminders', input)
        : api<Reminder>('PUT', `/api/reminders/${id}`, input),
    onSuccess: (saved) => {
      qc.setQueryData<Reminder[]>(notifKeys.reminders, (old) => {
        if (!old) return [saved];
        return old.some((r) => r.id === saved.id) ? old.map((r) => (r.id === saved.id ? saved : r)) : [...old, saved];
      });
      void qc.invalidateQueries({ queryKey: notifKeys.reminders });
    },
  });
}

/** Activation / désactivation immédiate et optimiste (retour arrière en cas d'erreur). */
export function useToggleReminder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ reminder, enabled }: { reminder: Reminder; enabled: boolean }) =>
      api<Reminder>('PUT', `/api/reminders/${reminder.id}`, { ...toReminderInput(reminder), enabled }),
    onMutate: async ({ reminder, enabled }) => {
      await qc.cancelQueries({ queryKey: notifKeys.reminders });
      const previous = qc.getQueryData<Reminder[]>(notifKeys.reminders);
      qc.setQueryData<Reminder[]>(notifKeys.reminders, (old) =>
        old?.map((r) => (r.id === reminder.id ? { ...r, enabled } : r)),
      );
      return { previous };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.previous) qc.setQueryData(notifKeys.reminders, ctx.previous);
    },
    onSuccess: (saved) => {
      qc.setQueryData<Reminder[]>(notifKeys.reminders, (old) => old?.map((r) => (r.id === saved.id ? saved : r)));
    },
  });
}

export function useDeleteReminder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api<void>('DELETE', `/api/reminders/${id}`),
    onSuccess: (_d, id) => {
      qc.setQueryData<Reminder[]>(notifKeys.reminders, (old) => old?.filter((r) => r.id !== id));
      void qc.invalidateQueries({ queryKey: notifKeys.reminders });
    },
  });
}
