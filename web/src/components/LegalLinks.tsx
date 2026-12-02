import { Link } from 'react-router-dom';
import { cn } from '../lib/cn';

/** Pages légales (libellés courts) ; le contenu est chargé à la demande avec la page. */
export const LEGAL_LINKS: ReadonlyArray<{ slug: string; label: string }> = [
  { slug: 'conditions', label: 'Conditions' },
  { slug: 'confidentialite', label: 'Confidentialité' },
  { slug: 'mentions', label: 'Mentions légales' },
  { slug: 'avertissement-medical', label: 'Avertissement médical' },
];

/** Liens vers les pages légales (pied de page de la connexion, À propos, inscription, consentement). */
export function LegalLinks({ className }: { className?: string }) {
  return (
    <nav aria-label="Informations légales" className={cn('flex flex-wrap justify-center gap-x-4 text-sm', className)}>
      {LEGAL_LINKS.map((l) => (
        <Link
          key={l.slug}
          to={`/legal/${l.slug}`}
          data-testid={`legal-link-${l.slug}`}
          className="inline-flex min-h-[48px] items-center text-muted underline-offset-2 active:text-text"
        >
          {l.label}
        </Link>
      ))}
    </nav>
  );
}
