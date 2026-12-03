/** Horodatages des comptes (sessions, journal, invitations) selon la locale de l'utilisateur. */
import i18n from '../i18n';
import { dateFormat } from './format';

function toDate(v: string | Date): Date | null {
  const d = typeof v === 'string' ? new Date(v) : v;
  return Number.isNaN(d.getTime()) ? null : d;
}

/** « 1 décembre 2026 à 14:05 » */
export function formatDateTime(v: string | Date | null | undefined): string {
  if (!v) return '—';
  const d = toDate(v);
  return d ? dateFormat({ day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(d) : '—';
}

export function formatDay(v: string | Date | null | undefined): string {
  if (!v) return '—';
  const d = toDate(v);
  return d ? dateFormat({ day: 'numeric', month: 'long', year: 'numeric' }).format(d) : '—';
}

/** « à l'instant », « il y a 5 min », « il y a 3 h », « il y a 2 j », sinon date complète. */
export function formatAgo(v: string | Date | null | undefined, now: number = Date.now()): string {
  if (!v) return '—';
  const d = toDate(v);
  if (!d) return '—';
  const s = Math.round((now - d.getTime()) / 1000);
  if (s < 60) return i18n.t('common:ago.now');
  if (s < 3600) return i18n.t('common:ago.minutes', { n: Math.floor(s / 60) });
  if (s < 86_400) return i18n.t('common:ago.hours', { n: Math.floor(s / 3600) });
  if (s < 7 * 86_400) return i18n.t('common:ago.days', { n: Math.floor(s / 86_400) });
  return formatDay(d);
}
