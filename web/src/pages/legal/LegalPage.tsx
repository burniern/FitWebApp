import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { IconBack } from '../../components/icons';
import { LegalLinks } from '../../components/LegalLinks';
import { formatDay } from '../../lib/datetime';
import { isLegalSlug, legalDocument, legalDraftNotice } from './content';

/** `/legal/:page` : accessible sans connexion. Colonne de lecture confortable (≈ 70 caractères) sur grand écran. */
export function LegalPage() {
  const { t } = useTranslation(['legal', 'common']);
  const { page } = useParams();
  const navigate = useNavigate();
  if (!isLegalSlug(page)) return <Navigate to="/legal/conditions" replace />;
  const doc = legalDocument(page);
  const back = () => (window.history.length > 1 ? navigate(-1) : navigate('/connexion'));
  return (
    <main className="mx-auto flex min-h-[100dvh] w-full max-w-2xl flex-col px-4 pb-safe pt-safe" data-testid={`legal-${page}`}>
      <header className="sticky top-safe z-20 -mx-4 flex min-h-touch-lg items-center gap-1 bg-bg/90 px-4 py-2 backdrop-blur">
        <button
          type="button"
          onClick={back}
          aria-label={t('common:actions.back')}
          className="-ms-3 flex min-h-touch min-w-touch items-center justify-center rounded-full hover:bg-surface2 active:bg-surface2"
        >
          <IconBack />
        </button>
        <h1 className="min-w-0 flex-1 break-words text-2xl font-bold tracking-tight">{doc.title}</h1>
      </header>
      <p role="note" className="mb-4 rounded-xl border border-carbs/40 bg-carbs/10 p-3 text-sm" data-testid="legal-draft">
        {legalDraftNotice()}
      </p>
      <p className="mb-4 text-sm text-muted">{t('updated', { date: formatDay(doc.updated) })}</p>
      <article className="flex flex-col gap-5 pb-6">
        {doc.sections.map((s) => (
          <section key={s.title} className="flex flex-col gap-2">
            <h2 className="text-lg font-semibold">{s.title}</h2>
            {s.paragraphs?.map((p) => (
              <p key={p} className="leading-relaxed text-text/90">
                {p}
              </p>
            ))}
            {s.items && (
              <ul className="flex list-disc flex-col gap-1.5 ps-5 leading-relaxed text-text/90">
                {s.items.map((i) => (
                  <li key={i}>{i}</li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </article>
      <LegalLinks className="border-t border-divider pt-2" />
    </main>
  );
}
