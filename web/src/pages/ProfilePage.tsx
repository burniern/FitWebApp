import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api, errorMessage } from '../api/client';
import { queryKeys, useHealth } from '../api/hooks';
import { Button, Card, useToast } from '../components';
import { IconProfile } from '../components/icons';
import { PlaceholderPage } from './PlaceholderPage';

export function ProfilePage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const health = useHealth();

  const logout = useMutation({
    mutationFn: () => api<unknown>('POST', '/api/auth/logout'),
    onSuccess: () => {
      qc.clear();
      qc.setQueryData(queryKeys.me, null);
      navigate('/connexion', { replace: true });
    },
    onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
  });

  return (
    <PlaceholderPage
      title="Profil"
      icon={<IconProfile />}
      description="Profil et objectifs, notifications et rappels, recettes et favoris."
    >
      <div className="flex flex-col gap-4">
        <Card title="À propos">
          <p className="text-sm text-muted">
            FitWebApp
            {health.data ? (
              <>
                {' '}
                — version <span className="tabular-nums">{health.data.version}</span>
              </>
            ) : null}
          </p>
          <ul className="mt-3 flex flex-col gap-1 text-xs text-muted">
            <li>Source : Base de données suisse des valeurs nutritives, OSAV, naehrwertdaten.ch (V 7.1).</li>
            <li>Produits emballés : Open Food Facts (licence ODbL), contributeurs d’Open Food Facts.</li>
            <li>Exercices et images : free-exercise-db (yuhonas), domaine public (Unlicense).</li>
          </ul>
        </Card>
        <Button variant="danger" block loading={logout.isPending} onClick={() => logout.mutate()} data-testid="logout">
          Se déconnecter
        </Button>
      </div>
    </PlaceholderPage>
  );
}
