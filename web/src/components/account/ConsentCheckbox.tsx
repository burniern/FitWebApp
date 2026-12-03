import { Trans } from 'react-i18next';
import { useId, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { cn } from '../../lib/cn';

/** Case à cocher de consentement (zone tactile ≥ 48 px, message d'erreur associé). */
export function ConsentCheckbox({
  checked,
  onChange,
  children,
  error,
  testId,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  children: ReactNode;
  error?: string | null;
  testId: string;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <div
        className={cn(
          'flex min-h-touch items-start gap-3 rounded-xl border bg-surface2 p-3',
          error ? 'border-danger' : 'border-transparent',
        )}
      >
        <input
          id={id}
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          className="mt-0.5 h-6 w-6 shrink-0 accent-accent"
          data-testid={testId}
        />
        <label htmlFor={id} className="text-sm leading-relaxed">
          {children}
        </label>
      </div>
      {error && (
        <p id={`${id}-error`} role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

/** Texte du consentement CGU + confidentialité (liens ouverts dans l'app). */
export function TermsLabel() {
  return (
    <Trans
      ns="auth"
      i18nKey="consent.terms"
      components={{
        terms: <Link to="/legal/conditions" target="_blank" className="font-semibold text-accent underline" />,
        privacy: <Link to="/legal/confidentialite" target="_blank" className="font-semibold text-accent underline" />,
      }}
    />
  );
}

/** Consentement exprès aux données de santé, avec l'explication du pourquoi. */
export function HealthConsentLabel() {
  return (
    <Trans
      ns="auth"
      i18nKey="consent.health"
      components={{ strong: <span className="font-semibold" />, muted: <span className="text-muted" /> }}
    />
  );
}
