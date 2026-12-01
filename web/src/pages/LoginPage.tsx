import { useState, type FormEvent } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { LoginRequest, MeResponse } from '@shared/types';
import { api, errorMessage, isApiError, SESSION_EXPIRED_MESSAGE } from '../api/client';
import { queryKeys, useMe } from '../api/hooks';
import { Button, Input, PageSpinner } from '../components';

function loginErrorMessage(e: unknown): string {
  // 401 sans message serveur : le message générique « session expirée » n'a pas de sens ici.
  if (isApiError(e) && e.status === 401 && e.message === SESSION_EXPIRED_MESSAGE) return 'Mot de passe incorrect.';
  return errorMessage(e);
}

export function LoginPage() {
  const me = useMe();
  const qc = useQueryClient();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? '/';
  const [password, setPassword] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const login = useMutation({
    mutationFn: (body: LoginRequest) => api<MeResponse>('POST', '/api/auth/login', body),
    onSuccess: (data) => {
      setPassword('');
      // La connexion renvoie directement la session (MeResponse) ; repli : relecture de /api/auth/me.
      if (data && typeof data === 'object' && 'authenticated' in data) qc.setQueryData(queryKeys.me, data);
      else void qc.invalidateQueries({ queryKey: queryKeys.me });
    },
    onError: (e) => setFormError(loginErrorMessage(e)),
  });

  if (me.isPending) return <PageSpinner />;
  if (me.data) return <Navigate to={from === '/connexion' ? '/' : from} replace />;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!password) {
      setFormError('Saisissez votre mot de passe.');
      return;
    }
    setFormError(null);
    login.mutate({ password });
  };

  return (
    <main className="mx-auto flex min-h-[100dvh] max-w-md flex-col px-6 pb-safe">
      <div className="flex flex-1 flex-col items-center justify-center gap-4 pt-10 text-center">
        <img src="/favicon.svg" alt="" width={88} height={88} className="rounded-2xl" />
        <h1 className="text-3xl font-bold tracking-tight">FitWebApp</h1>
        <p className="text-muted">Nutrition et entraînement, au même endroit.</p>
      </div>
      <form onSubmit={onSubmit} className="flex flex-col gap-4 pb-8" noValidate>
        <Input
          label="Mot de passe"
          type="password"
          name="password"
          autoComplete="current-password"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={formError}
          data-testid="login-password"
        />
        <Button type="submit" size="lg" block loading={login.isPending} data-testid="login-submit">
          Se connecter
        </Button>
      </form>
    </main>
  );
}
