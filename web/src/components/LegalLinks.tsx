import { Link } from 'react-router-dom';
import { cn } from '../lib/cn';
import { useTranslation } from 'react-i18next';
import i18n from '../i18n';

export type LegalSlug = 'conditions' | 'confidentialite' | 'mentions' | 'avertissement-medical';
/** Pages légales (libellés courts traduits : `common:legal.<slug>`) ; le contenu est chargé avec la page. */
export const LEGAL_SLUGS: readonly LegalSlug[] = ['conditions', 'confidentialite', 'mentions', 'avertissement-medical'];
export const LEGAL_LINKS: ReadonlyArray<{ slug: LegalSlug; readonly label: string }> = LEGAL_SLUGS.map((slug) => ({
  slug,
  get label() {
    return i18n.t(`common:legal.${slug}`);
  },
}));

/** Liens vers les pages légales (pied de page de la connexion, À propos, inscription, consentement). */
export function LegalLinks({ className }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <nav aria-label={t('legal.nav')} className={cn('flex flex-wrap justify-center gap-x-4 text-sm', className)}>
      {LEGAL_SLUGS.map((slug) => ({ slug, label: t(`legal.${slug}`) })).map((l) => (
        <Link
          key={l.slug}
          to={`/legal/${l.slug}`}
          data-testid={`legal-link-${l.slug}`}
          className="inline-flex min-h-touch min-w-touch items-center justify-center text-muted underline-offset-2 active:text-text"
        >
          {l.label}
        </Link>
      ))}
    </nav>
  );
}
