/** Horodatages des comptes (sessions, journal, invitations) au format fr-CH. */

const DATE_TIME = new Intl.DateTimeFormat('fr-CH', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const DATE_ONLY = new Intl.DateTimeFormat('fr-CH', { day: 'numeric', month: 'long', year: 'numeric' });

function toDate(v: string | Date): Date | null {
  const d = typeof v === 'string' ? new Date(v) : v;
  return Number.isNaN(d.getTime()) ? null : d;
}

/** « 1 décembre 2026 à 14:05 » */
export function formatDateTime(v: string | Date | null | undefined): string {
  if (!v) return '—';
  const d = toDate(v);
  return d ? DATE_TIME.format(d) : '—';
}

export function formatDay(v: string | Date | null | undefined): string {
  if (!v) return '—';
  const d = toDate(v);
  return d ? DATE_ONLY.format(d) : '—';
}

/** « à l'instant », « il y a 5 min », « il y a 3 h », « il y a 2 j », sinon date complète. */
export function formatAgo(v: string | Date | null | undefined, now: number = Date.now()): string {
  if (!v) return '—';
  const d = toDate(v);
  if (!d) return '—';
  const s = Math.round((now - d.getTime()) / 1000);
  if (s < 60) return 'à l’instant';
  if (s < 3600) return `il y a ${Math.floor(s / 60)} min`;
  if (s < 86_400) return `il y a ${Math.floor(s / 3600)} h`;
  if (s < 7 * 86_400) return `il y a ${Math.floor(s / 86_400)} j`;
  return formatDay(d);
}
