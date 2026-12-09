/**
 * Hooks React Query de la phase 21 « Santé et données » : bien-être, tension, rapport, export CSV, import,
 * jetons des Raccourcis (docs/DONNEES.md, docs/SECURITE.md §6).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  BloodPressureEntry,
  BloodPressureInput,
  ExportDomain,
  HealthReport,
  ImportPreview,
  ImportRequest,
  ImportResult,
  ReportSection,
  ShortcutToken,
  ShortcutTokenCreated,
  ShortcutTokenInput,
  WellbeingDay,
  WellbeingDayInput,
  WellbeingSettings,
} from '@shared/types';
import {
  api,
  ApiErrorClass,
  CSRF_HEADER,
  reauthCancelledMessage,
  requestReauth,
  serverErrorMessage,
} from './client';
import i18n from '../i18n';

export const healthKeys = {
  settings: ['wellbeing-settings'] as const,
  wellbeing: (from: string, to: string) => ['wellbeing', from, to] as const,
  wellbeingAll: ['wellbeing'] as const,
  bp: (from: string, to: string) => ['blood-pressure', from, to] as const,
  bpAll: ['blood-pressure'] as const,
  report: (from: string, to: string, sections: string) => ['report', from, to, sections] as const,
  tokens: ['shortcut-tokens'] as const,
};

/** Réglages par défaut (avant la première réponse du serveur) : identiques au serveur. */
export const DEFAULT_WELLBEING_SETTINGS: WellbeingSettings = { enabled: true, vitals_enabled: false, today_card: false };

export function useWellbeingSettings() {
  return useQuery<WellbeingSettings>({
    queryKey: healthKeys.settings,
    queryFn: () => api<WellbeingSettings>('GET', '/api/wellbeing/settings'),
    staleTime: 5 * 60_000,
  });
}

export function useSaveWellbeingSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (s: WellbeingSettings) => api<WellbeingSettings>('PUT', '/api/wellbeing/settings', s),
    onMutate: async (s) => {
      await qc.cancelQueries({ queryKey: healthKeys.settings });
      const previous = qc.getQueryData<WellbeingSettings>(healthKeys.settings);
      qc.setQueryData(healthKeys.settings, s);
      return { previous };
    },
    onError: (_e, _s, ctx) => {
      if (ctx?.previous) qc.setQueryData(healthKeys.settings, ctx.previous);
    },
    onSuccess: (saved) => qc.setQueryData(healthKeys.settings, saved),
  });
}

export function useWellbeing(from: string, to: string, enabled = true) {
  return useQuery<WellbeingDay[]>({
    queryKey: healthKeys.wellbeing(from, to),
    queryFn: () => api<WellbeingDay[]>('GET', `/api/wellbeing?from=${from}&to=${to}`),
    enabled,
  });
}

export function useSaveWellbeingDay() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: WellbeingDayInput) => api<WellbeingDay | null>('PUT', '/api/wellbeing/day', input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: healthKeys.wellbeingAll }),
  });
}

export function useBloodPressure(from: string, to: string, enabled = true) {
  return useQuery<BloodPressureEntry[]>({
    queryKey: healthKeys.bp(from, to),
    queryFn: () => api<BloodPressureEntry[]>('GET', `/api/blood-pressure?from=${from}&to=${to}`),
    enabled,
  });
}

export function useAddBloodPressure() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: BloodPressureInput) => api<BloodPressureEntry>('POST', '/api/blood-pressure', input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: healthKeys.bpAll }),
  });
}

export function useDeleteBloodPressure() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api<void>('DELETE', `/api/blood-pressure/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: healthKeys.bpAll }),
  });
}

export function useReport(from: string, to: string, sections: readonly ReportSection[], enabled = true) {
  const list = sections.join(',');
  return useQuery<HealthReport>({
    queryKey: healthKeys.report(from, to, list),
    queryFn: () => api<HealthReport>('GET', `/api/report?from=${from}&to=${to}&sections=${list}`),
    enabled: enabled && sections.length > 0,
    staleTime: 60_000,
  });
}

export function useImportPreview() {
  return useMutation({ mutationFn: (req: ImportRequest) => api<ImportPreview>('POST', '/api/data/import/preview', req) });
}

export function useCommitImport() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: ImportRequest) => api<ImportResult>('POST', '/api/data/import', req),
    // Les données importées touchent plusieurs écrans : tout est relu.
    onSuccess: () => void qc.invalidateQueries(),
  });
}

export function useShortcutTokens() {
  return useQuery<ShortcutToken[]>({
    queryKey: healthKeys.tokens,
    queryFn: () => api<ShortcutToken[]>('GET', '/api/shortcut-tokens'),
  });
}

export function useCreateShortcutToken() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ShortcutTokenInput) => api<ShortcutTokenCreated>('POST', '/api/shortcut-tokens', input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: healthKeys.tokens }),
  });
}

export function useRevokeShortcutToken() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api<void>('DELETE', `/api/shortcut-tokens/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: healthKeys.tokens }),
  });
}

export interface CsvDownload {
  filename: string;
  content: string;
}

/**
 * Export CSV (GET /api/data/export) : réponse texte, hors du client JSON. Même gestion que `api()` pour la
 * réauthentification (feuille puis un seul nouvel essai) et les erreurs du serveur.
 */
export async function fetchCsvExport(domain: ExportDomain, from: string, to: string, sep: 'semicolon' | 'comma'): Promise<CsvDownload> {
  const path = `/api/data/export?domain=${domain}&from=${from}&to=${to}&sep=${sep}`;
  const once = async (): Promise<CsvDownload> => {
    let res: Response;
    try {
      res = await fetch(path, { method: 'GET', credentials: 'include', headers: { Accept: 'text/csv, application/json', [CSRF_HEADER]: 'fitwebapp' } });
    } catch {
      throw new ApiErrorClass('NETWORK', i18n.t('errors:network'));
    }
    if (res.ok) {
      const disposition = res.headers.get('Content-Disposition') ?? '';
      const filename = /filename="?([\w.-]+)"?/.exec(disposition)?.[1] ?? `fitwebapp-${domain}.csv`;
      // `ignoreBOM` : la marque d'ordre des octets reste dans le fichier (Excel reconnaît alors l'UTF-8).
      const content = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await res.arrayBuffer());
      return { filename, content };
    }
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    const err = (body as { error?: { code: string; message: string; key?: string; params?: Record<string, string | number> } } | null)?.error;
    if (err) throw new ApiErrorClass(err.code as 'HTTP', serverErrorMessage(err as Parameters<typeof serverErrorMessage>[0]), res.status);
    throw new ApiErrorClass('HTTP', i18n.t('errors:http.other', { status: res.status }), res.status);
  };
  try {
    return await once();
  } catch (e) {
    if (e instanceof ApiErrorClass && e.code === 'REAUTH_REQUIRED') {
      if (!(await requestReauth())) throw new ApiErrorClass('REAUTH_REQUIRED', reauthCancelledMessage(), 403);
      return once();
    }
    throw e;
  }
}
