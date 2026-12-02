import { Link } from 'react-router-dom';
import { useHealth } from '../api/hooks';
import { Card, PageHeader } from '../components';
import { IconChevronRight, IconHeart } from '../components/icons';
import { LegalLinks } from '../components/LegalLinks';

const SOURCES: ReadonlyArray<{ title: string; text: string; href?: string }> = [
  {
    title: 'Aliments',
    text: 'Source : Base de données suisse des valeurs nutritives, Office fédéral de la sécurité alimentaire et des affaires vétérinaires (OSAV), naehrwertdaten.ch',
    href: 'https://naehrwertdaten.ch',
  },
  {
    title: 'Produits emballés',
    text: 'Données produits : Open Food Facts, licence ODbL',
    href: 'https://world.openfoodfacts.org',
  },
  {
    title: 'Exercices',
    text: 'Exercices : free-exercise-db (domaine public, Unlicense)',
    href: 'https://github.com/yuhonas/free-exercise-db',
  },
  {
    title: 'Intelligence artificielle',
    text: 'Assistant facultatif : analyse des photos de repas et proposition de programmes par Claude (Anthropic). Les résultats sont des estimations à vérifier.',
    href: 'https://www.anthropic.com',
  },
];

export function AboutPage() {
  const health = useHealth();
  return (
    <>
      <PageHeader title="À propos" back />
      <div className="flex flex-col gap-4">
        <Card>
          <p className="font-semibold">FitWebApp</p>
          <p className="text-sm text-muted">
            Suivi nutrition et entraînement, gratuit pour tous et sans publicité grâce aux dons.
            {health.data && (
              <>
                {' '}
                Version <span className="tabular-nums">{health.data.version}</span>.
              </>
            )}
          </p>
        </Card>
        <Card title="Sources des données">
          <ul className="flex flex-col gap-4" data-testid="about-sources">
            {SOURCES.map((s) => (
              <li key={s.title}>
                <p className="text-sm font-semibold text-text">{s.title}</p>
                <p className="text-sm text-muted">{s.text}</p>
                {s.href && (
                  <a
                    href={s.href}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex min-h-[48px] items-center text-sm font-medium text-accent"
                  >
                    {s.href.replace(/^https:\/\/(www\.)?/, '')}
                  </a>
                )}
              </li>
            ))}
          </ul>
        </Card>
        <Link
          to="/soutenir"
          data-testid="about-support-link"
          className="flex min-h-[56px] items-center gap-3 rounded-2xl border border-border/60 bg-surface px-4 active:bg-surface2"
        >
          <IconHeart className="text-accent" />
          <span className="flex-1 font-medium">Soutenir l’app</span>
          <IconChevronRight size={20} className="text-muted" />
        </Link>
        <Card title="Informations légales">
          <LegalLinks className="justify-start" />
        </Card>
        <p className="px-2 text-xs text-muted">
          Les valeurs calculées (métabolisme, objectifs) sont des estimations et ne remplacent pas l’avis d’un professionnel de
          santé.
        </p>
      </div>
    </>
  );
}
