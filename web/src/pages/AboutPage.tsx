import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useHealth } from '../api/hooks';
import { Card, PageHeader } from '../components';
import { IconChevronRight, IconHeart } from '../components/icons';
import { LegalLinks } from '../components/LegalLinks';

const SOURCES: ReadonlyArray<{ key: 'foods' | 'dishes' | 'portions' | 'products' | 'exercises' | 'ai'; href: string }> = [
  { key: 'foods', href: 'https://naehrwertdaten.ch' },
  { key: 'dishes', href: 'https://doi.org/10.57745/RDMHWY' },
  { key: 'portions', href: 'https://www.blv.admin.ch/dam/fr/sd-web/1qzTDVEF8KaC/menuch-portionsgroessen-fr.pdf' },
  { key: 'products', href: 'https://world.openfoodfacts.org' },
  { key: 'exercises', href: 'https://github.com/yuhonas/free-exercise-db' },
  { key: 'ai', href: 'https://www.anthropic.com' },
];

export function AboutPage() {
  const { t } = useTranslation(['profile', 'common']);
  const health = useHealth();
  return (
    <>
      <PageHeader title={t('about.title')} back />
      <div className="flex flex-col gap-4 pb-4">
        <Card>
          <p className="font-semibold">{t('common:appName')}</p>
          <p className="text-sm text-muted">
            {t('about.tagline')}
            {health.data && (
              <>
                {' '}
                {t('about.version')} <span className="tabular-nums">{health.data.version}</span>
              </>
            )}
          </p>
        </Card>
        <Card title={t('about.sources')}>
          <ul className="flex flex-col gap-4" data-testid="about-sources">
            {SOURCES.map((s) => (
              <li key={s.key}>
                <p className="text-sm font-semibold text-text">{t(`about.items.${s.key}.title`)}</p>
                <p className="text-sm text-muted">{t(`about.items.${s.key}.text`)}</p>
                {s.href && (
                  <a
                    href={s.href}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex min-h-touch items-center break-all text-sm font-medium text-accent"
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
          className="flex min-h-touch-lg items-center gap-3 rounded-2xl border border-divider bg-surface px-4 active:bg-surface2"
        >
          <IconHeart className="text-accent" />
          <span className="flex-1 font-medium">{t('support.title')}</span>
          <IconChevronRight size={20} className="text-muted" />
        </Link>
        <Card title={t('common:legal.nav')}>
          <LegalLinks className="justify-start" />
        </Card>
        <p className="px-2 text-xs text-muted">{t('about.disclaimer')}</p>
      </div>
    </>
  );
}
