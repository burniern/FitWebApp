import { useHealth } from '../api/hooks';
import { Card, PageHeader } from '../components';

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
    text: 'Analyse des photos de repas et génération de programmes par Claude (Anthropic).',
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
            Suivi nutrition et entraînement personnel.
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
        <p className="px-2 text-xs text-muted">
          Les valeurs calculées (métabolisme, objectifs) sont des estimations et ne remplacent pas l’avis d’un professionnel de
          santé.
        </p>
      </div>
    </>
  );
}
