/** Soutien (phase 15) : « Mon soutien » et lien Stripe personnel (référence opaque). */
import { useMutation, useQuery } from '@tanstack/react-query';
import type { StripeLinkResponse, SupportOverview } from '@shared/types';
import { api } from './client';

export const supportKeys = {
  overview: ['support'] as const,
};

/** `GET /api/support` : statut, date d'expiration, ses dons, transparence des coûts. */
export function useSupportOverview() {
  return useQuery<SupportOverview>({
    queryKey: supportKeys.overview,
    queryFn: () => api<SupportOverview>('GET', '/api/support'),
  });
}

/** `POST /api/support/stripe-link` : lien Payment Link avec `client_reference_id` opaque (24 h). */
export function useStripeLink() {
  return useMutation({
    mutationFn: () => api<StripeLinkResponse>('POST', '/api/support/stripe-link', {}),
  });
}
