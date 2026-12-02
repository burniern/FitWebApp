import { useEffect, useSyncExternalStore } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useBatchPlan, useBatchShoppingSync } from '../../api/batch';
import { isTerminalStatus } from '../../lib/batch';
import { getWatchedPlan, setWatchedPlan, subscribeWatchedPlan } from '../../lib/batchWatch';
import { useToast } from '../Toast';

/**
 * Tâches de fond du batch cooking (dans la zone connectée) :
 * - rejoue les coches de courses faites hors ligne au retour du réseau ;
 * - si l'utilisateur a quitté l'écran de suivi, le prévient dans l'app quand le plan est prêt
 *   (la notification Web Push, elle, est envoyée par le serveur).
 */
export function BatchWatcher() {
  useBatchShoppingSync();
  const id = useSyncExternalStore(subscribeWatchedPlan, getWatchedPlan, () => null);
  const { pathname } = useLocation();
  const onPlanPage = id !== null && pathname === `/nutrition/batch/${id}`;
  const plan = useBatchPlan(id !== null && !onPlanPage ? id : null);
  const toast = useToast();
  const navigate = useNavigate();
  const status = plan.data?.status;

  useEffect(() => {
    if (id === null || onPlanPage || !status || !isTerminalStatus(status)) return;
    setWatchedPlan(null);
    if (status === 'done') {
      toast.show('Votre plan de batch cooking est prêt.', {
        variant: 'success',
        duration: 8000,
        action: { label: 'Voir', onClick: () => navigate(`/nutrition/batch/${id}`) },
      });
    } else {
      toast.show('La génération du plan de batch cooking a échoué.', {
        variant: 'error',
        action: { label: 'Voir', onClick: () => navigate(`/nutrition/batch/${id}`) },
      });
    }
  }, [id, onPlanPage, status, toast, navigate]);

  // Plan supprimé ou inaccessible : on arrête de le suivre.
  useEffect(() => {
    if (plan.isError && id !== null && !onPlanPage) setWatchedPlan(null);
  }, [plan.isError, id, onPlanPage]);

  return null;
}
