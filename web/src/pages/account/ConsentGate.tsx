import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { errorMessage } from '../../api/client';
import { useLogout } from '../../api/account';
import { useAcceptConsent, usePublicConfig } from '../../api/public';
import { Button, PageSpinner } from '../../components';
import { ConsentCheckbox, HealthConsentLabel, TermsLabel } from '../../components/account/ConsentCheckbox';
import { SIGNUP_TEXTS } from '../../lib/signup';
import { LegalLinks } from '../../components/LegalLinks';
import { PublicShell } from '../../components/account/PublicShell';

const TEXTS = {
  // Même écran pour un compte créé avant la phase 10 (aucun consentement) et pour une nouvelle version des documents.
  title: 'Avant de continuer',
  intro: 'Pour utiliser FitWebApp, merci de lire et d’accepter nos conditions (elles ont pu évoluer depuis votre dernière visite).',
  summary: [
    'L’app reste gratuite, sans publicité, financée par des dons.',
    'Vos données de santé servent uniquement à votre suivi et ne sont jamais vendues.',
    'L’assistant IA est facultatif ; ses résultats sont à vérifier.',
    'Vous pouvez exporter ou supprimer vos données à tout moment.',
  ],
  submit: 'Accepter et continuer',
  logout: 'Se déconnecter',
  retry: 'Réessayer',
} as const;

/** Écran bloquant affiché quand `me.needs_consent` (aucun consentement enregistré, ou nouvelle version des documents légaux). */
export function ConsentGate() {
  const config = usePublicConfig();
  const accept = useAcceptConsent();
  const logout = useLogout();
  const navigate = useNavigate();
  const [terms, setTerms] = useState(false);
  const [health, setHealth] = useState(false);
  const [errors, setErrors] = useState<{ terms?: string; health?: string; form?: string }>({});

  if (config.isPending) return <PageSpinner />;

  const submit = () => {
    const next: typeof errors = {};
    if (!terms) next.terms = SIGNUP_TEXTS.termsRequired;
    if (!health) next.health = SIGNUP_TEXTS.healthRequired;
    setErrors(next);
    if (next.terms || next.health) return;
    if (!config.data) {
      void config.refetch();
      setErrors({ form: errorMessage(config.error) });
      return;
    }
    accept.mutate(
      { legal_version: config.data.legal_version, consent_health_data: true },
      { onError: (e) => setErrors({ form: errorMessage(e) }) },
    );
  };

  return (
    <PublicShell title={TEXTS.title} subtitle={TEXTS.intro}>
      <div className="flex flex-col gap-4 pb-8" data-testid="consent-gate">
        <ul className="flex list-disc flex-col gap-1.5 rounded-2xl bg-surface p-4 pl-8 text-sm leading-relaxed">
          {TEXTS.summary.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ul>
        <LegalLinks />
        <ConsentCheckbox checked={terms} onChange={setTerms} error={errors.terms} testId="consent-terms">
          <TermsLabel />
        </ConsentCheckbox>
        <ConsentCheckbox checked={health} onChange={setHealth} error={errors.health} testId="consent-health">
          <HealthConsentLabel />
        </ConsentCheckbox>
        {errors.form && (
          <p role="alert" className="rounded-xl bg-danger/15 p-3 text-sm text-danger">
            {errors.form}
          </p>
        )}
        <Button size="lg" block loading={accept.isPending} onClick={submit} data-testid="consent-submit">
          {TEXTS.submit}
        </Button>
        <Button
          variant="ghost"
          block
          loading={logout.isPending}
          onClick={() => logout.mutate(undefined, { onSuccess: () => navigate('/connexion', { replace: true }) })}
        >
          {TEXTS.logout}
        </Button>
      </div>
    </PublicShell>
  );
}
