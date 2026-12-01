import { useNavigate } from 'react-router-dom';
import { Button, EmptyState, PageHeader } from '../components';
import { IconSparkle } from '../components/icons';
import { skipOnboardingForSession } from '../lib/onboarding';

/** Placeholder de l'assistant d'onboarding (phase 2). */
export function WelcomePage() {
  const navigate = useNavigate();
  return (
    <main className="mx-auto flex min-h-[100dvh] max-w-lg flex-col px-4 pb-safe">
      <PageHeader title="Bienvenue" />
      <EmptyState
        icon={<IconSparkle />}
        title="Bientôt disponible"
        description="L'assistant de configuration (profil, objectifs caloriques et macros) arrive dans une prochaine version."
        className="flex-1"
      />
      <div className="pb-6">
        <Button
          variant="secondary"
          block
          data-testid="onboarding-skip"
          onClick={() => {
            skipOnboardingForSession();
            navigate('/', { replace: true });
          }}
        >
          Continuer sans configurer
        </Button>
      </div>
    </main>
  );
}
