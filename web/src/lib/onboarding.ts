const SKIP_KEY = 'fw-onboarding-skipped';

/** Permet de passer temporairement l'onboarding (jusqu'à la fermeture de l'onglet). */
export function skipOnboardingForSession(): void {
  try {
    sessionStorage.setItem(SKIP_KEY, '1');
  } catch {
    /* stockage indisponible */
  }
}

export function isOnboardingSkipped(): boolean {
  try {
    return sessionStorage.getItem(SKIP_KEY) === '1';
  } catch {
    return false;
  }
}
